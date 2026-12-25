// PF2E — scripts/prepare-data.mjs
// Derived-data pass for one actor row: merge defaults, then compute totals
// through pure functions and deterministic modifier resolution.
import { mergeDefaults, resolveActorPortrait } from './utils.mjs';
import { getDefaultData } from './schema.mjs';
import { getSetting } from './settings.mjs';
import { SKILL_ABILITIES, SAVE_ABILITIES, ATTRIBUTE_KEYS } from './config.mjs';
import {
  clampLevel,
  proficiencyBonus,
  skillTotal,
  armorClass,
  saveTotal,
  perceptionTotal,
  classDC,
  spellAttack,
  spellDC,
  maxHP,
  dyingThreshold,
} from './rules.mjs';
import { CONDITION_IDS, CONDITION_METADATA, getConditionModifiers } from './conditions.mjs';
import { createModifier, resolveModifiers } from './modifiers.mjs';
import { getHeldShield, itemsArray, getWornArmor, itemRunes, resolveArmorStats, shieldHp } from './equipment.mjs';
import { applyClassGrants, applyEidolonGrants, syncSpellPools, maxRank } from './progression.mjs';
import { collectRuleElements } from './rule-elements.mjs';
import { situationalOptions } from './checks.mjs';
import { armorRuneEffects } from './runes.mjs';
import { aurasOn } from './battlefield.mjs';
import { embeddedItems } from './creature-items.mjs';
import { activeBattleForm } from './battle-form.mjs';
import { calculateActorBulk } from './actions.mjs';

function num(v) {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

function abilityMod(sd, key) {
  return num(sd.abilities?.[key]?.value);
}

function skillEntryTotal(sd, key) {
  if (key === 'perception') return num(sd.perception?.total);
  return num(sd.skills?.[key]?.total);
}

const kebab = (s) => String(s || '').toLowerCase().replace(/['’]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

/** Proficiency ranks that rules give (Canny Acumen, Armor Proficiency), on top of the class's. */
function applyRuleRanks(sd, ranks, wornArmor) {
  const raise = (holder, rank) => { if (holder && rank) holder.effectiveRank = maxRank(holder.effectiveRank || holder.rank, rank); };
  for (const key of Object.keys(SAVE_ABILITIES)) raise(sd.saves?.[key], ranks[key]);
  raise(sd.perception, ranks.perception);
  raise(sd.spellcasting, ranks.spellcasting);
  raise(sd.armor, ranks[(wornArmor?.system ?? wornArmor?.data)?.category || 'unarmored']);
  sd.derived.attackRanks = { ...sd.derived.attackRanks };
  for (const key of ['unarmed', 'simple', 'martial', 'advanced']) {
    if (ranks[key]) sd.derived.attackRanks[key] = maxRank(sd.derived.attackRanks[key], ranks[key]);
  }
}

/** Compendium creatures list { type, value } entries under `attributes`: read as { type: value }. */
function listedValues(list) {
  return Object.fromEntries((Array.isArray(list) ? list : []).filter((e) => e?.type).map((e) => [String(e.type).toLowerCase(), num(e.value)]));
}

/**
 * Prepares derived statistics for an actor's systemData.
 * Performs all calculations on a clone unless inPlace is true, ensuring the original
 * object is never mutated destructively.
 *
 * @param {Record<string, any>} inputSd
 * @param {any[]} rawItems
 * @param {{ inPlace?: boolean, type?: string }} [opts]
 * @returns {Record<string, any>} Prepared systemData clone
 */
export function prepareActor(inputSd, rawItems = [], opts = {}) {
  const sd = opts.inPlace ? inputSd : JSON.parse(JSON.stringify(inputSd || {}));
  const items = itemsArray(rawItems);
  const isNpc = opts.type === 'npc' || sd.isDirect === true;

  // Resolve level: NPCs support negative levels and >20 without clamping
  const rawLevel = Math.floor(num(sd.level));
  const level = isNpc ? rawLevel : clampLevel(rawLevel || 1);
  sd.level = level;

  const withoutLevel = getSetting('proficiencyWithoutLevel', false) === true;

  // Normalize ability values
  for (const k of ATTRIBUTE_KEYS) {
    if (sd.abilities?.[k]) sd.abilities[k].value = num(sd.abilities[k].value);
  }

  // Apply Class grants to effective ranks (does not overwrite base stored ranks)
  const classItem = items.find((i) => i?.type === 'class');
  applyClassGrants(sd, classItem, items);
  if (!isNpc) syncSpellPools(sd, items);
  if (sd.summonerId) applyEidolonGrants(sd);

  // Extract condition modifiers and rule elements from items
  const initialOptions = situationalOptions(sd);
  if (sd.details?.sanctification) initialOptions.push(`self:${sd.details.sanctification}`);
  const wornArmor = getWornArmor(items);
  // An eidolon has its summoner's runes: armor potency on AC, resilient on saves (copied by eidolon.mjs)
  const armorRunes = isNpc ? {} : itemRunes(wornArmor);
  const runes = sd.summonerId ? sd.runes || {} : { ac: armorRunes.potency };
  sd.derived = { ...sd.derived, armorPotency: num(armorRunes.potency) };
  const ruleElements = collectRuleElements(items, initialOptions, sd);
  // Conditions that an effect or feature gives last as long as it does; they are not written to the sheet
  sd.derived.conditions = {};
  for (const grant of ruleElements.grants) {
    const slug = CONDITION_IDS[String(grant.uuid).match(/conditionitems\.Item\.(\w+)$/)?.[1]];
    if (slug && !sd.conditions?.[slug]) sd.derived.conditions[slug] = grant.value || (CONDITION_METADATA[slug]?.valued ? 1 : true);
  }
  const conditionMods = getConditionModifiers({ ...sd.derived.conditions, ...sd.conditions });
  const allMods = [...conditionMods, ...ruleElements.modifiers];
  // Resilient is an item bonus to saves
  if (armorRunes.resilient) allMods.push(createModifier({ id: 'rune-resilient', slug: 'resilient', label: 'Resilient', type: 'item', value: armorRunes.resilient, selectors: ['saves'] }));
  if (sd.rollOptions?.cover) allMods.push(createModifier({ id: 'cover', slug: 'cover', label: 'Cover', type: 'circumstance', value: 2, selectors: ['ac', 'reflex'] }));
  const shield = getHeldShield(items);
  if (shield && sd.rollOptions?.['self:shield:raised'] && shieldHp(shield).value > shieldHp(shield).brokenThreshold) {
    allMods.push(createModifier({ id: 'raised-shield', slug: 'raised-shield', label: shield.name, type: 'circumstance', value: num((shield.system ?? shield.data)?.acBonus), selectors: ['ac'] }));
  }
  const armorProperty = armorRuneEffects(armorRunes.property || []);
  if (armorProperty.skills.stealth) allMods.push(createModifier({ id: 'rune-shadow', slug: 'shadow', label: 'Shadow', type: 'item', value: armorProperty.skills.stealth, selectors: ['stealth'] }));
  if (armorProperty.skills.slick && ['action:escape', 'action:squeeze'].some((o) => initialOptions.includes(o))) {
    allMods.push(createModifier({ id: 'rune-slick', slug: 'slick', label: 'Slick', type: 'item', value: armorProperty.skills.slick, selectors: ['acrobatics'] }));
  }
  if (!isNpc) applyRuleRanks(sd, ruleElements.ranks, wornArmor);

  sd.derived.flags = ruleElements.flags;
  sd.derived.resistances = ruleElements.resistances;
  sd.derived.weaknesses = ruleElements.weaknesses;
  for (const [type, value] of Object.entries(armorProperty.resistances)) sd.derived.resistances[type] = Math.max(sd.derived.resistances[type] ?? 0, value);
  sd.derived.immunities = [...new Set([...Object.keys(listedValues(sd.attributes?.immunities)), ...ruleElements.immunities])];
  for (const [key, target] of [['resistances', sd.derived.resistances], ['weaknesses', sd.derived.weaknesses]]) {
    for (const [type, value] of Object.entries(listedValues(sd.attributes?.[key]))) target[type] = Math.max(target[type] ?? 0, value);
  }
  sd.derived.auras = ruleElements.auras || [];
  sd.derived.specialResources = ruleElements.specialResources || [];
  sd.derived.rollOptions = ruleElements.rollOptions;
  sd.derived.toggles = ruleElements.toggles;
  // Speed bonus from rule elements (land-speed / all-speeds / speed selectors), in feet.
  sd.derived.speedBonus = resolveModifiers(allMods, ['speed'], ruleElements.rollOptions).total;
  if (!isNpc) {
    // Rule-element skill upgrades: derived effective rank, never below the stored one (before skill totals)
    for (const [key, upgrade] of Object.entries(ruleElements.skillRanks)) {
      const entry = sd.skills?.[key];
      if (entry) entry.effectiveRank = maxRank(entry.effectiveRank || entry.rank, upgrade);
    }
    sd.derived.baseSpeeds = ruleElements.baseSpeeds;
    sd.derived.senses = ruleElements.senses;
  }

  // Equip armor: worn armor sets armor stats; unequipped/inventory armors do not modify AC
  const armorStats = resolveArmorStats(wornArmor, sd.armor);

  sd.armor = sd.armor || {};
  if (wornArmor) {
    sd.armor.acBonus = armorStats.acBonus;
    sd.armor.dexCap = armorStats.dexCap;
    sd.armor.checkPenalty = armorStats.checkPenalty;
    sd.armor.speedPenalty = armorStats.speedPenalty;
    sd.armor.category = armorStats.category;
  } else if (!isNpc) {
    // If character has no worn armor, reset item bonus and dex cap
    sd.armor.acBonus = 0;
    sd.armor.dexCap = null;
    sd.armor.checkPenalty = 0;
    sd.armor.speedPenalty = 0;
    sd.armor.category = 'unarmored';
  }

  if (ruleElements.dexCap !== null && ruleElements.dexCap !== undefined) {
    sd.armor.dexCap = sd.armor.dexCap === null || sd.armor.dexCap === undefined
      ? ruleElements.dexCap
      : Math.min(num(sd.armor.dexCap), ruleElements.dexCap);
  }

  // Meeting the armor's Strength removes its check penalty and 5 feet of its Speed penalty
  const strongEnough = armorStats.strength !== null && armorStats.strength > 0 && abilityMod(sd, 'str') >= armorStats.strength;
  const checkPenalty = strongEnough ? 0 : num(sd.armor.checkPenalty);
  if (!isNpc) {
    const speedPenalty = Math.max(0, num(sd.armor.speedPenalty) - (strongEnough ? 5 : 0));
    const ancestry = items.find((i) => i?.type === 'ancestry');
    const base = Math.max(num(sd.speed ?? sd.movement?.land) || num((ancestry?.system ?? ancestry?.data)?.speed) || 25, num(ruleElements.baseSpeeds.land));
    sd.derived.landSpeed = Math.max(5, base + sd.derived.speedBonus - speedPenalty);
  }
  // Untrained Improvisation and the like: a proficiency bonus that counts only when it beats the actor's own
  const betterProficiency = (selectors, rank) => Math.max(0, ...ruleElements.proficiencyMods
    .filter((p) => p.selectors.some((s) => selectors.includes(s))).map((p) => p.value - proficiencyBonus(rank, level, withoutLevel)));
  // 1. Skills
  for (const key of Object.keys(SKILL_ABILITIES)) {
    const entry = sd.skills?.[key];
    if (!entry) continue;
    const attrKey = SKILL_ABILITIES[key];
    const baseRank = entry.effectiveRank || entry.rank || 'U';

    // A stat block gives the skill's total
    const base = isNpc && entry.base !== undefined ? num(entry.base) : skillTotal(abilityMod(sd, attrKey), baseRank, level, {
      item: num(entry.item),
      // The armor's penalty is for Strength and Dexterity skills only
      penalty: (['str', 'dex'].includes(attrKey) ? checkPenalty : 0) + num(entry.penalty),
      extra: num(entry.extra) + betterProficiency([key], baseRank),
      withoutLevel,
    });

    const res = resolveModifiers(allMods, ['all-checks', key, `${attrKey}-checks`], ruleElements.rollOptions);
    entry.total = base + res.total;
    entry.breakdown = res.breakdown;
  }

  // 2. Lore
  if (Array.isArray(sd.lore)) {
    for (const entry of sd.lore) {
      const base = isNpc && entry.base !== undefined ? num(entry.base) : skillTotal(abilityMod(sd, 'int'), entry.rank || 'U', level, {
        item: num(entry.item),
        penalty: 0,
        extra: num(entry.extra) + betterProficiency(['lore'], entry.rank || 'U'),
        withoutLevel,
      });
      const res = resolveModifiers(allMods, ['all-checks', 'lore', 'int-checks', `${kebab(entry.name)}-lore`, `lore-${kebab(entry.name)}`], ruleElements.rollOptions);
      entry.total = base + res.total;
      entry.breakdown = res.breakdown;
    }
  }

  // 3. Armor Class
  const effectiveArmorRank = sd.armor.effectiveRank || sd.armor.rank || 'U';
  let baseAC;
  if (isNpc && (sd.direct?.ac !== undefined || (sd.isDirect && sd.armor.value !== undefined))) {
    baseAC = num(sd.direct?.ac ?? sd.armor.value);
  } else {
    baseAC = armorClass({
      dex: abilityMod(sd, 'dex'),
      dexCap: sd.armor.dexCap,
      rank: effectiveArmorRank,
      level,
      item: num(sd.armor.acBonus),
      extra: num(sd.armor.extra),
      withoutLevel,
    });
  }
  const acRes = resolveModifiers(allMods, ['ac'], ruleElements.rollOptions);
  sd.armor.value = baseAC + acRes.total + num(runes.ac);
  sd.armor.breakdown = acRes.breakdown;

  // 4. Saves
  for (const [saveKey, attrKey] of Object.entries(SAVE_ABILITIES)) {
    const entry = sd.saves?.[saveKey];
    if (!entry) continue;
    const effectiveRank = entry.effectiveRank || entry.rank || 'U';

    let baseSave;
    if (isNpc && (sd.direct?.saves?.[saveKey] !== undefined || (sd.isDirect && entry.total !== undefined))) {
      baseSave = num(sd.direct?.saves?.[saveKey] ?? entry.total);
    } else {
      baseSave = saveTotal(abilityMod(sd, attrKey), effectiveRank, level, {
        extra: num(entry.extra),
        withoutLevel,
      });
    }

    const saveRes = resolveModifiers(allMods, ['all-checks', 'saves', saveKey, `${attrKey}-checks`], ruleElements.rollOptions);
    entry.total = baseSave + saveRes.total + num(runes.resilient);
    entry.breakdown = saveRes.breakdown;
  }

  // 5. Perception
  if (sd.perception) {
    const effectivePercRank = sd.perception.effectiveRank || sd.perception.rank || 'U';
    let basePerc;
    if (isNpc && (sd.direct?.perception !== undefined || (sd.isDirect && sd.perception.total !== undefined))) {
      basePerc = num(sd.direct?.perception ?? sd.perception.total);
    } else {
      basePerc = perceptionTotal(abilityMod(sd, 'wis'), effectivePercRank, level, {
        extra: num(sd.perception.extra),
        withoutLevel,
      });
    }
    const percRes = resolveModifiers(allMods, ['all-checks', 'perception', 'wis-checks'], ruleElements.rollOptions);
    sd.perception.total = basePerc + percRes.total;
    sd.perception.breakdown = percRes.breakdown;
  }

  // 6. Class DC
  if (sd.classDC) {
    const keyAttr = ATTRIBUTE_KEYS.includes(sd.classDC.keyAttr) ? abilityMod(sd, sd.classDC.keyAttr) : 0;
    const baseCDC = classDC(keyAttr, sd.classDC.effectiveRank || sd.classDC.rank || 'U', level, {
      extra: num(sd.classDC.extra),
      withoutLevel,
    });
    const cdcRes = resolveModifiers(allMods, ['class-dc', `${sd.classDC.keyAttr}-checks`], ruleElements.rollOptions);
    sd.classDC.value = baseCDC + cdcRes.total;
    sd.classDC.breakdown = cdcRes.breakdown;
  }

  // 7. Spellcasting
  if (sd.spellcasting) {
    const attrKey = ATTRIBUTE_KEYS.includes(sd.spellcasting.attribute) ? sd.spellcasting.attribute : 'int';
    const castMod = abilityMod(sd, attrKey);
    const castRank = sd.spellcasting.effectiveRank || sd.spellcasting.rank || 'U';
    const baseAtk = spellAttack(castMod, castRank, level, {
      extra: num(sd.spellcasting.extra),
      withoutLevel,
    });
    const atkRes = resolveModifiers(allMods, ['spell-attack', 'attack', `${attrKey}-checks`], ruleElements.rollOptions);
    sd.spellcasting.attack = baseAtk + atkRes.total;

    const baseDC = spellDC(castMod, castRank, level, {
      extra: num(sd.spellcasting.extra),
      withoutLevel,
    });
    const dcRes = resolveModifiers(allMods, ['spell-dc', `${attrKey}-checks`], ruleElements.rollOptions);
    sd.spellcasting.dc = baseDC + dcRes.total;
  }

  if (Array.isArray(sd.extraSpellcasting)) {
    for (const entry of sd.extraSpellcasting) {
      if (!entry || typeof entry !== 'object') continue;
      const attrKey = ATTRIBUTE_KEYS.includes(entry.attribute) ? entry.attribute : 'int';
      const castMod = abilityMod(sd, attrKey);
      const castRank = entry.rank || 'T';
      const baseAtk = entry.directAttack ?? spellAttack(castMod, castRank, level, { extra: num(entry.extra), withoutLevel });
      const atkRes = resolveModifiers(allMods, ['spell-attack', 'attack', `${attrKey}-checks`], ruleElements.rollOptions);
      entry.attack = baseAtk + atkRes.total;
      const baseDC = entry.directDc ?? spellDC(castMod, castRank, level, { extra: num(entry.extra), withoutLevel });
      const dcRes = resolveModifiers(allMods, ['spell-dc', `${attrKey}-checks`], ruleElements.rollOptions);
      entry.dc = baseDC + dcRes.total;
    }
  }

  // An eidolon's abilities use its summoner's spell DC
  if (sd.summonerId && num(sd.sharedDC) && sd.spellcasting) {
    sd.spellcasting.effectiveRank = 'T';
    sd.spellcasting.dc = num(sd.sharedDC);
    sd.spellcasting.attack = sd.spellcasting.dc - 10;
  }

  // 8. Max HP (ancestry + class + con) - drained penalty
  const ancestryItem = items.find((i) => i?.type === 'ancestry');
  if (sd.hp && (ancestryItem || classItem)) {
    const ancestryHp = ruleElements.values['system.attributes.ancestryhp'] ?? num(ancestryItem?.system?.hp ?? ancestryItem?.data?.hp);
    const hpBonus = resolveModifiers(allMods, ['hp'], ruleElements.rollOptions).total
      + num(ruleElements.values['system.attributes.hp.max']) + num(ruleElements.values['system.attributes.hp.flat'])
    const classHp = num(classItem?.system?.hp ?? classItem?.data?.hp);
    let calculatedMax = maxHP({ ancestryHp, classHp, conMod: abilityMod(sd, 'con'), level, extra: num(sd.hp.extra) + hpBonus });
    sd.derived.hpMaxWithoutDrained = calculatedMax;

    // Drained condition reduces max HP by level * drained value
    const drained = num(sd.conditions?.drained?.value ?? sd.conditions?.drained);
    if (drained > 0) {
      calculatedMax = Math.max(1, calculatedMax - (drained * level));
    }

    sd.hp.max = calculatedMax;
    if (num(sd.hp.value) > sd.hp.max) sd.hp.value = sd.hp.max;
  }

  // 9. Dying Threshold (4 - doomed)
  const doomed = num(sd.conditions?.doomed);
  sd.derived.dyingMax = Math.max(0, dyingThreshold(doomed) + (num(ruleElements.values['system.attributes.dying.max']) || 4) - 4);
  sd.derived.recoveryDC = num(ruleElements.values['system.attributes.dying.recoveryDC']);

  // 10. Initiative
  const initSkill = sd.initiative?.skill || 'perception';
  let initTotal = skillEntryTotal(sd, initSkill);
  if (initTotal === null || initTotal === undefined) initTotal = num(sd.perception?.total);
  const initRes = resolveModifiers(allMods, ['initiative'], ruleElements.rollOptions);
  sd.derived.initiative = initTotal + num(sd.initiative?.extra) + initRes.total;

  // 11. Bulk and Encumbrance (PF2e Remaster)
  const strMod = abilityMod(sd, 'str');
  sd.derived.bulk = calculateActorBulk(items, strMod, {
    encumbered: num(ruleElements.values['inventory.bulk.encumberedAfterAddend']), max: num(ruleElements.values['inventory.bulk.maxAddend']),
  });

  // 12. Battle form (animal form...): its overrides replace AC, speeds and size; a skill only when higher; senses and
  // resistances/weaknesses merge in. Only this prepared copy changes, never the stored actor.
  const form = activeBattleForm(items, ruleElements.rollOptions, sd);
  if (form) {
    if (form.armorClass?.modifier !== undefined) sd.armor.value = form.armorClass.modifier + acRes.total;
    const speeds = form.speeds ?? {};
    if (speeds.land !== undefined) sd.speed = speeds.land;
    sd.movement = { ...sd.movement, ...speeds };
    sd.derived.baseSpeeds = { ...sd.derived.baseSpeeds, ...speeds };
    if (form.size) sd.traits = { ...sd.traits, size: form.size };
    for (const [key, s] of Object.entries(form.skills ?? {})) {
      const entry = sd.skills?.[key];
      if (entry && s.modifier > num(entry.total)) entry.total = s.modifier;
    }
    sd.derived.senses = sd.derived.senses || [];
    for (const [key, v] of Object.entries(form.senses ?? {})) {
      const type = key.replace(/([a-z])([A-Z])/g, '$1-$2').toLowerCase();
      const entry = { type, acuity: v?.acuity || '', range: num(v?.range) };
      const idx = sd.derived.senses.findIndex((s) => s.type === type);
      if (idx < 0) sd.derived.senses.push(entry);
      else if (entry.range > sd.derived.senses[idx].range) sd.derived.senses[idx] = entry;
    }
    for (const [list, target] of [[form.resistances, sd.derived.resistances], [form.weaknesses, sd.derived.weaknesses]]) {
      for (const { type, value } of list ?? []) {
        for (const t of [type].flat()) target[t] = Math.max(target[t] ?? 0, value ?? 0);
      }
    }
  }

  return sd;
}

/** Stored data with the calculated Hit Points: the stored maximum may be the default, or missing on a compendium creature. */
export function withPreparedHp(sd, prepared) {
  if (prepared?.hp) sd.hp = { ...sd.hp, value: num(prepared.hp.value), max: num(prepared.hp.max), temp: num(prepared.hp.temp) };
  return sd;
}

export function normalizeCompendiumActorData(sd, type) {
  if (!sd || typeof sd !== 'object') return sd;

  // Common level normalization from ORC details.level.value
  if (sd.details?.level?.value !== undefined && sd.level === undefined) {
    sd.level = num(sd.details.level.value);
  }

  // Common HP normalization from ORC attributes.hp
  if (sd.attributes?.hp && (!sd.hp || (sd.hp.max === 10 && sd.attributes.hp.max !== undefined && num(sd.attributes.hp.max) !== 10))) {
    sd.hp = {
      ...(sd.hp || {}),
      value: num(sd.attributes.hp.value ?? sd.attributes.hp.max),
      max: num(sd.attributes.hp.max),
      temp: num(sd.attributes.hp.temp),
      details: sd.attributes.hp.details || '',
    };
  }

  // Hazards and vehicles keep their saves where the roll looks for them
  if (type === 'hazard' || type === 'vehicle') {
    for (const k of Object.keys(SAVE_ABILITIES)) {
      if (sd.saves?.[k]?.value !== undefined && !sd.saves[k].total) sd.saves[k].total = num(sd.saves[k].value);
    }
  }

  if (type === 'npc' || type === 'character') {
    const hasOrcStats = sd.attributes?.ac?.value !== undefined || sd.saves?.fortitude?.value !== undefined || sd.perception?.mod !== undefined;
    if (hasOrcStats) {
      sd.isDirect = true;
      sd.direct = sd.direct || {};
    }
    if (sd.attributes?.ac?.value !== undefined) {
      const acVal = num(sd.attributes.ac.value);
      sd.armor = { ...(sd.armor || {}), value: acVal };
      if (sd.direct) sd.direct.ac = acVal;
    }
    if (sd.abilities) {
      for (const k of ATTRIBUTE_KEYS) {
        if (sd.abilities[k] && sd.abilities[k].mod !== undefined && !sd.abilities[k].value) {
          sd.abilities[k].value = num(sd.abilities[k].mod);
        }
      }
    }
    if (sd.saves) {
      for (const k of Object.keys(SAVE_ABILITIES)) {
        if (sd.saves[k] && sd.saves[k].value !== undefined) {
          const val = num(sd.saves[k].value);
          sd.saves[k].total = val;
          if (sd.direct) {
            sd.direct.saves = sd.direct.saves || {};
            sd.direct.saves[k] = val;
          }
        }
      }
    }
    if (sd.perception && sd.perception.mod !== undefined) {
      const pVal = num(sd.perception.mod);
      sd.perception.total = pVal;
      if (sd.direct) sd.direct.perception = pVal;
    }
    if (sd.skills) {
      for (const [k, entry] of Object.entries(sd.skills)) {
        if (entry && typeof entry === 'object' && entry.base !== undefined) {
          entry.total = num(entry.base);
          if (!entry.rank || entry.rank === 'U') entry.rank = 'T';
        }
      }
    }
    if (sd.details?.publicNotes && !sd.notes) {
      sd.notes = sd.details.publicNotes;
    }
  } else if (type === 'hazard') {
    if (sd.details?.isComplex !== undefined) {
      sd.complexity = sd.details.isComplex ? 'complex' : 'simple';
    }
    if (sd.attributes?.ac?.value !== undefined) sd.ac = num(sd.attributes.ac.value);
    if (sd.attributes?.hardness !== undefined) sd.hardness = num(sd.attributes.hardness);
    if (sd.attributes?.stealth) {
      sd.stealth = sd.stealth || {};
      if (sd.attributes.stealth.dc !== undefined) sd.stealth.dc = num(sd.attributes.stealth.dc);
      else if (sd.attributes.stealth.value !== undefined) sd.stealth.dc = 10 + num(sd.attributes.stealth.value);
    }
    if (sd.details?.disable && !sd.disable) sd.disable = sd.details.disable;
    if (sd.details?.routine && !sd.routine) sd.routine = sd.details.routine;
    if (sd.details?.reset && !sd.reset) sd.reset = sd.details.reset;
    if (sd.details?.description && !sd.description) sd.description = sd.details.description;
  } else if (type === 'vehicle') {
    if (sd.details?.price !== undefined && !sd.price) sd.price = `${sd.details.price} gp`;
    if (sd.attributes?.ac?.value !== undefined) sd.ac = num(sd.attributes.ac.value);
    if (sd.attributes?.hardness !== undefined) sd.hardness = num(sd.attributes.hardness);
    if (sd.attributes?.collisionDC?.value !== undefined) sd.collisionDC = num(sd.attributes.collisionDC.value);
    if (sd.attributes?.collisionDamage?.value !== undefined) sd.collisionDamage = String(sd.attributes.collisionDamage.value);
    if (sd.details?.crew !== undefined && sd.crew === undefined) sd.crew = sd.details.crew;
    if (sd.details?.passengers !== undefined && sd.passengers === undefined) sd.passengers = sd.details.passengers;
    if (sd.details?.pilotingCheck && !sd.pilotingCheck) sd.pilotingCheck = sd.details.pilotingCheck;
    if (sd.details?.speed !== undefined && !sd.speed) sd.speed = sd.details.speed;
    if (sd.details?.description && !sd.description) sd.description = sd.details.description;
  }

  return sd;
}

export function prepareActorRow(row) {
  if (!row) return row;
  const cloneRow = JSON.parse(JSON.stringify(row));
  if (!cloneRow.systemData && cloneRow.data && typeof cloneRow.data === 'object') {
    cloneRow.systemData = cloneRow.data;
  }
  const sd = cloneRow.systemData;
  if (!sd) return row;
  if (!itemsArray(cloneRow.items).length && sd.embeddedItems) cloneRow.items = embeddedItems(sd);
  normalizeCompendiumActorData(sd, cloneRow.type);
  mergeDefaults(sd, getDefaultData(cloneRow.type));
  cloneRow.avatarUrl = resolveActorPortrait(cloneRow, row);
  if (cloneRow.type !== 'character' && cloneRow.type !== 'npc') return cloneRow;
  if (!sd.abilities) return cloneRow;
  // Effects put on an unlinked token are kept in its own data
  const extra = [...(Array.isArray(sd.tokenEffects) ? sd.tokenEffects : []), ...(cloneRow.withoutAuras ? [] : aurasOn(cloneRow.id))];
  if (extra.length) cloneRow.items = [...itemsArray(cloneRow.items), ...extra.filter((e) => !itemsArray(cloneRow.items).some((i) => i.name === e.name))];
  cloneRow.systemData = prepareActor(sd, cloneRow.items || [], { inPlace: true, type: cloneRow.type });
  return cloneRow;
}

// Fetches an actor WITH its embedded items and runs the derived-data pass on a clone.
export async function fetchPreparedActor(id) {
  const { api } = await import('/_loom/sdk/index.js');
  const raw = await api.get(`/actors/${id}?populate=true`);
  if (!raw) return null;
  const row = JSON.parse(JSON.stringify(raw));
  row.items = row.items || [];
  return prepareActorRow(row);
}
