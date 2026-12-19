// PF2E — scripts/progression.mjs
// Provenance-based grants from Class, Ancestry, and Background items.
import { ATTRIBUTE_KEYS, SAVE_KEYS } from './config.mjs';
import { getWornArmor } from './equipment.mjs';
import { CASTERS, classSpellSlots, casterRank } from './progression-tables.mjs';
import { num } from './utils.mjs';

export const RANK_ORDER = { U: 0, T: 1, E: 2, M: 3, L: 4 };
const RANK_BY_NUMBER = ['U', 'T', 'E', 'M', 'L'];

// Compendium data stores ranks as 0-4, sheets store them as letters.
function rankLetter(rank) {
  return typeof rank === 'number' ? (RANK_BY_NUMBER[rank] ?? 'U') : String(rank || 'U').toUpperCase();
}

/**
 * Returns the higher of two proficiency ranks without destroying base rank.
 * @param {string|number} a
 * @param {string|number} b
 * @returns {string}
 */
export function maxRank(a, b) {
  const rankA = rankLetter(a);
  const rankB = rankLetter(b);
  const valA = RANK_ORDER[rankA] ?? 0;
  const valB = RANK_ORDER[rankB] ?? 0;
  return valA >= valB ? rankA : rankB;
}

function itemData(item) {
  return item?.system ?? item?.data ?? {};
}

export function itemTraits(item) {
  const traits = itemData(item).traits;
  return Array.isArray(traits) ? traits : (Array.isArray(traits?.value) ? traits.value : []);
}

function classSlug(classItem) {
  return String(itemData(classItem).slug || classItem?.name || '').trim().toLowerCase();
}

function ownedFocusSpells(items) {
  return items.filter((i) => i?.type === 'spell' && itemTraits(i).includes('focus') && !itemTraits(i).includes('cantrip'));
}

/**
 * Resolves effective proficiency ranks granted by the class item and by the class features the actor owns.
 * Preserves the actor's original base rank while ensuring class minimums are met.
 */
export function applyClassGrants(sd, classItem, items = []) {
  if (!classItem) return;
  const cdata = itemData(classItem);
  const slug = classSlug(classItem);
  const grants = {};
  const grant = (key, rank) => { grants[key] = maxRank(grants[key], rank); };

  for (const [key, rank] of Object.entries(cdata.savingThrows ?? cdata.saves ?? {})) grant(key, rank);
  grant('perception', cdata.perception);
  const armorCategories = ['unarmored', 'light', 'medium', 'heavy'];
  for (const key of armorCategories) {
    grant(key, cdata.defenses && typeof cdata.defenses === 'object' ? cdata.defenses[key] : cdata.defenses);
  }
  for (const key of ['unarmed', 'simple', 'martial', 'advanced']) {
    grant(key, cdata.attacks && typeof cdata.attacks === 'object' ? cdata.attacks[key] : cdata.attacks);
  }
  for (const item of items) {
    for (const [key, entry] of Object.entries(itemData(item).subfeatures?.proficiencies ?? {})) grant(key, entry?.rank);
  }

  for (const key of SAVE_KEYS) {
    if (sd.saves?.[key]) sd.saves[key].effectiveRank = maxRank(grants[key], sd.saves[key].rank);
  }
  if (sd.perception) sd.perception.effectiveRank = maxRank(grants.perception, sd.perception.rank);
  if (sd.armor) {
    const category = itemData(getWornArmor(items)).category || 'unarmored';
    sd.armor.effectiveRank = maxRank(grants[category], sd.armor.rank);
  }
  sd.derived = sd.derived || {};
  sd.derived.attackRanks = { unarmed: grants.unarmed, simple: grants.simple, martial: grants.martial, advanced: grants.advanced };

  const bestAttribute = (keys) => keys.filter((k) => ATTRIBUTE_KEYS.includes(k))
    .reduce((best, k) => (!best || num(sd.abilities?.[k]) > num(sd.abilities?.[best]) ? k : best), '');
  if (sd.classDC && cdata.keyAbility) {
    sd.classDC.keyAttr = sd.classDC.keyAttr || bestAttribute(cdata.keyAbility.value ?? []);
    sd.classDC.effectiveRank = maxRank(maxRank(grants[slug], 'T'), sd.classDC.rank);
  }

  const caster = CASTERS[slug];
  if (caster && sd.spellcasting && (caster.slots || ownedFocusSpells(items).length)) {
    const names = new Set(items.map((i) => i?.name));
    sd.spellcasting.attribute = bestAttribute(caster.attributes);
    sd.spellcasting.type = sd.spellcasting.type || caster.type || 'focus';
    sd.spellcasting.tradition = sd.spellcasting.tradition || caster.tradition;
    sd.spellcasting.effectiveRank = maxRank(
      maxRank(grants.spellcasting, casterRank(caster, num(sd.level) || 1, names)),
      sd.spellcasting.rank,
    );
  }
}

/** Proficiencies an eidolon gets from its summoner's class features, which all come at fixed levels. */
export function applyEidolonGrants(sd) {
  const level = num(sd.level);
  const ranks = {
    fortitude: level >= 11 ? 'M' : 'E', reflex: level >= 9 ? 'E' : 'T', will: level >= 15 ? 'M' : 'E',
    perception: level >= 3 ? 'E' : 'T',
    unarmored: level >= 19 ? 'M' : level >= 11 ? 'E' : 'T',
    unarmed: level >= 13 ? 'M' : level >= 5 ? 'E' : 'T',
  };
  for (const key of SAVE_KEYS) {
    if (sd.saves?.[key]) sd.saves[key].effectiveRank = maxRank(ranks[key], sd.saves[key].rank);
  }
  if (sd.perception) sd.perception.effectiveRank = maxRank(ranks.perception, sd.perception.rank);
  if (sd.armor) sd.armor.effectiveRank = maxRank(ranks.unarmored, sd.armor.rank);
  // Eidolon Weapon Specialization, doubled by the greater one
  const specialization = level < 7 ? 0 : (ranks.unarmed === 'M' ? 3 : 2) * (level >= 15 ? 2 : 1);
  sd.derived = { ...sd.derived, attackRanks: { unarmed: ranks.unarmed }, specialization };
}

// `auto` remembers the size the class gave, so a size typed by the player survives as a difference on top of it.
function syncPool(holder, key, base) {
  const pool = holder[key] || { value: 0, max: 0 };
  const max = num(pool.max);
  const delta = base - (pool.auto ?? (max > 0 ? base : 0));
  if (delta) {
    pool.max = Math.max(0, max + delta);
    pool.value = Math.max(0, Math.min(pool.max, num(pool.value) + delta));
  }
  pool.auto = base;
  holder[key] = pool;
}

/**
 * Sizes spell slots and the Focus Pool for the actor's class and level, in place and idempotently.
 * New slots start full; spent slots stay spent. Has to run before anything writes these pools.
 */
export function syncSpellPools(sd, items = []) {
  const classItem = items.find((i) => i?.type === 'class');
  if (!classItem) return sd;
  const caster = CASTERS[classSlug(classItem)];
  const names = new Set(items.map((i) => i?.name));
  const slots = classSpellSlots(caster, num(sd.level) || 1, names);
  sd.spellSlots = sd.spellSlots || {};
  for (let rank = 1; rank <= 10; rank++) syncPool(sd.spellSlots, rank, slots[rank] || 0);
  // The pool holds one point per focus spell known, up to 3.
  syncPool(sd, 'focus', Math.min(3, Math.max(caster?.focus || 0, ownedFocusSpells(items).length)));
  return sd;
}
