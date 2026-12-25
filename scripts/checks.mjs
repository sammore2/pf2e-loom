// PF2E — scripts/checks.mjs
// Single source of truth for constructing checks and strikes for sheets, dialogs, and rolls.
import { ATTRIBUTE_KEYS, SKILL_ABILITIES, SAVE_ABILITIES, SAVE_KEYS } from './config.mjs';
import { proficiencyBonus, multipleAttackPenalty, weaponDamageFormula } from './rules.mjs';
import { getSetting } from './settings.mjs';
import { getConditionModifiers } from './conditions.mjs';
import { createModifier, resolveModifiers } from './modifiers.mjs';
import { collectRuleElements } from './rule-elements.mjs';
import { evaluatePredicate } from './predicate.mjs';
import { maxRank, RANK_ORDER } from './progression.mjs';
import { itemsArray, readValue } from './utils.mjs';
import { alterTraits, derivedRollOptions } from './item-alterations.mjs';

function num(v) {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

function actorData(actor) {
  return actor?.systemData ?? actor?.data ?? actor ?? {};
}

/** Item data with compendium weapons (damage `{dice, die, damageType}`, wrapped traits) flattened to the sheet's shape. */
export function itemData(item) {
  const data = item?.system ?? item?.data ?? item ?? {};
  if (!data.damage || typeof data.damage !== 'object') return data;
  const traits = Array.isArray(data.traits) ? data.traits : (data.traits?.value ?? []);
  return {
    ...data,
    traits,
    damage: data.damage.die ? `${num(data.damage.dice) || 1}${data.damage.die}` : '',
    damageType: data.damage.damageType || data.damageType || '',
    agile: data.agile || traits.includes('agile'),
    finesse: data.finesse || traits.includes('finesse'),
    range: readValue(data.range),
  };
}

/** Roll options from the sheet's situational toggles (off-guard, cover, flanking). */
function situationalOptions(sd) {
  const options = [];
  if (sd?.rollOptions?.offGuard) options.push('target:off-guard', 'target:flat-footed');
  if (sd?.rollOptions?.cover) options.push('self:cover');
  if (sd?.rollOptions?.flanking) options.push('self:flanking');
  return options;
}

/**
 * Modifiers coming from the rule elements of the actor's items. The actor may be a
 * prepared row carrying `items` (array or collection); without items this is empty.
 */
function actorRuleElements(actor, sd, extraOptions = []) {
  const raw = actor?.items;
  const items = Array.isArray(raw) ? raw : Array.isArray(raw?.contents) ? raw.contents : [];
  if (items.length === 0) return { modifiers: [], mapRules: [], rollTwice: [] };
  return collectRuleElements(items, [...situationalOptions(sd), ...extraOptions], sd);
}

export const kebab = (s) => String(s || '').toLowerCase().replace(/['’]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

/** Roll options describing the weapon of a Strike (`item:*` predicates). */
export function strikeOptions(item, idata, ranged, rank = null) {
  const data = idata || {};
  const traits = Array.isArray(data.traits) ? data.traits.map((t) => String(t).toLowerCase()).filter(Boolean) : [];
  if (data.agile && !traits.includes('agile')) traits.push('agile');
  if (data.finesse && !traits.includes('finesse')) traits.push('finesse');
  const options = ['item:type:weapon', ranged ? 'item:ranged' : 'item:melee'];
  if (rank) options.push(`item:proficiency:rank:${RANK_ORDER[rank] ?? 0}`);
  for (const t of traits) options.push(`item:trait:${t}`, `item:${t}`);
  if (data.category) options.push(`item:category:${String(data.category).toLowerCase()}`);
  if (data.group) options.push(`item:group:${String(data.group).toLowerCase()}`);
  const name = kebab(item?.name);
  if (name) options.push(`item:slug:${name}`, `item:base:${name}`);
  return options;
}

/** Selectors that reach an item picked by a ChoiceSet: `<id>-<suffix>`, lowercased like the selectors of rules. */
const itemSelectors = (item, suffixes) => (item?.id ? suffixes.map((s) => `${String(item.id)}-${s}`.toLowerCase()) : []);

/**
 * Weapon data with the traits altered by item rule elements (ItemAlteration, AdjustStrike).
 * Agile and finesse follow the altered traits; the weapon's own data is not changed.
 */
function alteredWeapon(actor, sd, item, idata, { thrown = false, isRanged = false } = {}) {
  const traits = Array.isArray(idata.traits) ? [...idata.traits] : [];
  if (idata.agile && !traits.includes('agile')) traits.push('agile');
  if (idata.finesse && !traits.includes('finesse')) traits.push('finesse');
  const weapon = { ...idata, traits };
  const ranged = isWeaponRanged(weapon, { thrown, isRanged });
  const options = [...situationalOptions(sd), ...strikeOptions(item, weapon, ranged), ...derivedRollOptions(sd)];
  const altered = alterTraits(item, traits, itemsArray(actor?.items), options);
  return { ...idata, traits: altered, agile: altered.includes('agile'), finesse: altered.includes('finesse') };
}

export function isProficiencyWithoutLevel() {
  return getSetting('proficiencyWithoutLevel', false) === true;
}

/**
 * Resolves the effective level of an actor.
 * Characters are clamped to 1-20, while NPCs preserve their actual level (e.g. -1 or 22).
 */
export function resolveActorLevel(actor) {
  const sd = actorData(actor);
  const type = actor?.type;
  const raw = Math.floor(num(sd.level));
  if (type === 'npc') return raw;
  if (raw < 1) return 1;
  if (raw > 20) return 20;
  return raw;
}

/**
 * Determines whether a weapon/attack is ranged.
 * An empty string or '0' represents melee.
 * Thrown weapons are melee by default unless explicitly thrown.
 */
export function isWeaponRanged(idata, opts = {}) {
  if (opts.thrown || opts.isRanged) return true;
  if (idata?.isRanged === true) return true;
  if (idata?.isRanged === false) return false;
  const isThrown = (idata?.traits || []).some((t) => String(t).startsWith('thrown')) || !!idata?.thrown;
  if (isThrown && !opts.thrown) return false;
  const rangeText = String(idata?.range ?? '').trim();
  return rangeText !== '' && rangeText !== '0';
}

/**
 * Resolves the attack attribute for a weapon.
 * Finesse weapons pick Dex if higher than Str for attacks, but melee damage keeps Str.
 */
export function resolveAttackAttribute(sd, idata, opts = {}) {
  const override = String(idata?.attackAttribute || '').toLowerCase();
  if (ATTRIBUTE_KEYS.includes(override)) return override;
  if (isWeaponRanged(idata, opts)) return 'dex';
  if (idata?.finesse) {
    const str = num(sd.abilities?.str?.value);
    const dex = num(sd.abilities?.dex?.value);
    return dex > str ? 'dex' : 'str';
  }
  return 'str';
}

/**
 * Builds a check context with all applied modifiers, MAP, and final total.
 */
export function buildCheck(actor, {
  statistic,
  selector,
  label = 'Check',
  dc = null,
  extraModifiers = [],
  traits = [],
  attackIndex = 0,
  agile = false,
  isDirect = false,
  directTotal = null,
  withoutLevelOverride = null,
  extraOptions = [],
  extraSelectors = [],
} = {}) {
  const sd = actorData(actor);
  const withoutLevel = withoutLevelOverride !== null ? withoutLevelOverride : isProficiencyWithoutLevel();
  const level = resolveActorLevel(actor);

  const selectors = ['all-checks'];
  if (statistic) selectors.push(statistic.toLowerCase());
  if (selector) selectors.push(selector.toLowerCase());
  selectors.push(...extraSelectors);

  // Base value determination
  let base = 0;
  if (isDirect && directTotal !== null) {
    base = num(directTotal);
  }

  // Collect modifiers from conditions and extras
  const conditionMods = getConditionModifiers(sd.conditions);
  const rules = actorRuleElements(actor, sd, extraOptions);
  const allMods = [...conditionMods, ...rules.modifiers, ...extraModifiers];

  // Multiple attack penalty if applicable. A MultipleAttackPenalty rule (e.g. Flurry) replaces it when milder.
  let map = multipleAttackPenalty(attackIndex, agile);
  let mapSource = null;
  if (attackIndex > 0) {
    for (const r of rules.mapRules) {
      if (!r.selectors.some((s) => selectors.includes(s))) continue;
      const value = attackIndex >= 2 ? r.value * 2 : r.value;
      if (value > map) {
        map = value;
        mapSource = r.source;
      }
    }
  }
  if (map !== 0) {
    allMods.push(createModifier({
      id: `map-${attackIndex}`,
      slug: 'multiple-attack-penalty',
      label: mapSource ? `MAP ${attackIndex + 1} (${mapSource})` : `MAP ${attackIndex + 1}`,
      type: 'untyped',
      value: map,
      selectors,
    }));
  }

  const resolved = resolveModifiers(allMods, selectors, extraOptions);
  const total = base + resolved.total;
  const formula = total !== 0 ? `1d20 + ${total}` : '1d20';

  return {
    statistic,
    label,
    base,
    dc: dc !== null && dc !== undefined ? num(dc) : null,
    traits,
    attackIndex,
    map,
    total,
    formula,
    totalModifier: resolved.total,
    applied: resolved.applied,
    suppressed: resolved.suppressed,
    breakdown: resolved.breakdown,
  };
}

/** An eidolon's unarmed Strikes carry its summoner's runes (see summonerRunes in eidolon.mjs). */
const eidolonUnarmed = (sd, idata) => Boolean(sd.summonerId) && idata.category === 'unarmed';

/** Eidolons and companions are stored as npcs, but their Strikes are computed like a character's. */
const isStatBlock = (actor, sd) => actor?.type === 'npc' && !sd.summonerId && !sd.masterId;

/**
 * Builds a Strike attack structure for a weapon item on an actor.
 */
export function buildStrike(actor, item, { attackIndex = 0, withoutLevelOverride = null, extraModifiers = [], thrown = false, isRanged = false } = {}) {
  const sd = actorData(actor);
  const idata = alteredWeapon(actor, sd, item, itemData(item), { thrown, isRanged });
  const level = resolveActorLevel(actor);
  const withoutLevel = withoutLevelOverride !== null ? withoutLevelOverride : isProficiencyWithoutLevel();

  const ranged = isWeaponRanged(idata, { thrown, isRanged });
  const attrKey = resolveAttackAttribute(sd, idata, { thrown, isRanged });
  const isNpcDirect = !!(idata.isDirect || sd.isDirect || isStatBlock(actor, sd) || item?.type === 'melee');
  const directBonus = idata.bonus?.value ?? idata.bonus ?? (isNpcDirect ? idata.attackBonus : undefined);
  const isDirect = isNpcDirect && directBonus !== undefined && directBonus !== null;

  let rank = maxRank(idata.rank, sd.derived?.attackRanks?.[idata.category]);
  const baseStrikeOpts = [...situationalOptions(sd), ...strikeOptions(item, idata, ranged, rank)];
  const mpList = actorRuleElements(actor, sd, baseStrikeOpts).martialProficiencies || [];
  if (mpList.length) {
    const optSet = new Set([...(sd.derived?.rollOptions || []), ...baseStrikeOpts]);
    for (const mp of mpList) {
      if (evaluatePredicate(mp.definition, optSet)) rank = maxRank(rank, mp.rank);
    }
  }
  let base = 0;
  if (isDirect) {
    base = num(directBonus);
  } else {
    const attrMod = num(sd.abilities?.[attrKey]?.value);
    const prof = proficiencyBonus(rank, level, withoutLevel);
    const itemBonus = num(idata.attackBonus);
    base = attrMod + prof + itemBonus + (eidolonUnarmed(sd, idata) ? num(sd.runes?.attack) : 0);
  }

  const traits = Array.isArray(idata.traits) ? [...idata.traits] : [];

  const selectors = ['all-checks', 'attack', 'strike', `${attrKey}-checks`];
  if (ranged) selectors.push('ranged-attack');
  else selectors.push('melee-attack');

  return buildCheck(actor, {
    statistic: 'attack',
    selector: ranged ? 'ranged-attack' : 'melee-attack',
    label: `Attack: ${item?.name || 'Weapon'}`,
    attackIndex,
    agile: !!idata.agile,
    isDirect: true,
    directTotal: base,
    withoutLevelOverride: withoutLevel,
    extraModifiers,
    traits,
    extraOptions: [...situationalOptions(sd), ...strikeOptions(item, idata, ranged, rank)],
    extraSelectors: itemSelectors(item, ['attack', 'attack-roll']),
  });
}

/**
 * Builds damage formula and metadata for a weapon item.
 */
export function buildDamage(actor, item, { critical = false, thrown = false, isRanged = false } = {}) {
  const sd = actorData(actor);
  const idata = alteredWeapon(actor, sd, item, itemData(item), { thrown, isRanged });
  let dmgFormula = String(idata.damage || '').trim();
  if (!dmgFormula && idata.damageRolls) {
    const rolls = Object.values(idata.damageRolls).map((r) => r.damage || r.formula).filter(Boolean);
    dmgFormula = rolls.join(' + ');
  }
  if (!dmgFormula) return null;
  // Striking rune: the dice are multiplied (striking 2, greater 3, major 4)
  if (eidolonUnarmed(sd, idata) && num(sd.runes?.striking) > 0) dmgFormula = dmgFormula.replace(/^(\d+)d/, (_, n) => `${Number(n) * (1 + num(sd.runes.striking))}d`);

  const ranged = isWeaponRanged(idata, { thrown, isRanged });
  const isThrown = (idata?.traits || []).some((t) => String(t).startsWith('thrown')) || !!idata?.thrown;

  // Melee and thrown attacks add Str modifier to damage; normal ranged does not
  // For NPCs with direct formulas (e.g. 2d8+5), do not double add Str
  const isNpcDirect = isStatBlock(actor, sd) || item?.type === 'melee' || !!idata.isDirect;
  const strMod = isNpcDirect ? 0 : num(sd.abilities?.str?.value) + num(sd.derived?.specialization);
  const addStr = !isNpcDirect && (!ranged || (thrown && isThrown));
  const baseFormula = weaponDamageFormula(dmgFormula, strMod, !addStr);

  // Roll options of the weapon and situation, for predicates on modifiers and damage dice
  let rank = maxRank(idata.rank, sd.derived?.attackRanks?.[idata.category]);
  const baseStrikeOpts = [...situationalOptions(sd), ...strikeOptions(item, idata, ranged, rank)];
  const mpList = actorRuleElements(actor, sd, baseStrikeOpts).martialProficiencies || [];
  if (mpList.length) {
    const optSet = new Set([...(sd.derived?.rollOptions || []), ...baseStrikeOpts]);
    for (const mp of mpList) {
      if (evaluatePredicate(mp.definition, optSet)) rank = maxRank(rank, mp.rank);
    }
  }
  const options = [...situationalOptions(sd), ...strikeOptions(item, idata, ranged, rank)];
  // The weapon's own `<id>-damage` selector reaches a modifier of a ChoiceSet that picked this weapon
  const damageSelectors = [...(ranged ? ['ranged-damage', 'damage'] : ['melee-damage', 'damage']), ...itemSelectors(item, ['damage'])];

  // Condition and item rule modifiers to damage (e.g. enfeebled, flat modifiers)
  const conditionMods = getConditionModifiers(sd.conditions);
  const resolved = resolveModifiers(
    [...conditionMods, ...actorRuleElements(actor, sd, options).modifiers],
    damageSelectors,
    options,
  );

  // Extra damage dice from Rule Elements (e.g. Sneak Attack, Deadly, Flaming)
  const rawItems = actor?.items;
  const items = Array.isArray(rawItems) ? rawItems : Array.isArray(rawItems?.contents) ? rawItems.contents : [];
  const rules = collectRuleElements(items, options, sd);
  const selectors = damageSelectors;

  const extraCritDice = [];
  const extraNormalDice = [];

  for (const dd of rules.damageDice || []) {
    const matchesSelector = (dd.selectors || []).some((s) => selectors.includes(s));
    if (!matchesSelector) continue;

    const diceStr = `${dd.diceNumber}${dd.dieSize}`;
    if (dd.critical === true) {
      if (critical) extraCritDice.push(diceStr);
    } else if (dd.critical === false) {
      if (!critical) extraNormalDice.push(diceStr);
    } else {
      extraNormalDice.push(diceStr);
    }
  }

  // DamageAlteration rules (dice-faces, damage-type)
  let finalDamageType = idata.damageType || '';
  for (const alt of rules.damageAlterations || []) {
    if (!alt.selectors.some((s) => selectors.includes(s))) continue;
    if (alt.property === 'damage-type' && typeof alt.value === 'string' && !alt.value.includes('{')) {
      finalDamageType = alt.value.trim().toLowerCase();
    } else if (alt.property === 'dice-faces' && typeof alt.value === 'string' && /^d\d+$/.test(alt.value.trim())) {
      const targetFaces = Number(alt.value.trim().slice(1));
      dmgFormula = dmgFormula.replace(/(\d+)d(\d+)/, (m, c, f) => {
        const cur = Number(f);
        if (alt.mode === 'upgrade' && targetFaces <= cur) return m;
        if (alt.mode === 'downgrade' && targetFaces >= cur) return m;
        return `${c}d${targetFaces}`;
      });
    }
  }

  let formula = weaponDamageFormula(dmgFormula, strMod, !addStr);
  if (extraNormalDice.length > 0) {
    formula = `${formula} + ${extraNormalDice.join(' + ')}`;
  }
  // damageBonus: a flat bonus of the weapon, e.g. the status bonus of an Elemental Blast with 2 actions
  const flat = resolved.total + num(idata.damageBonus);
  if (flat !== 0) {
    formula = `${formula} ${flat >= 0 ? '+' : '-'} ${Math.abs(flat)}`;
  }

  if (critical) {
    formula = `2 * (${formula})`;
    if (extraCritDice.length > 0) {
      formula = `${formula} + ${extraCritDice.join(' + ')}`;
    }
  }

  return {
    formula,
    critical: !!critical,
    isRanged: ranged,
    damageType: finalDamageType,
    label: `Damage: ${item?.name || 'Weapon'}${critical ? ' (Critical)' : ''}`,
    breakdown: resolved.breakdown,
  };
}

