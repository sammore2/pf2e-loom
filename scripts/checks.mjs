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
import { isEquipped, itemRunes } from './equipment.mjs';
import { weaponRune } from './runes.mjs';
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
export function situationalOptions(sd) {
  // contextOptions: what this one roll is about (the target, the action or spell behind it), set by the roll engine
  const options = Array.isArray(sd?.contextOptions) ? [...sd.contextOptions] : [];
  if (sd?.rollOptions?.offGuard || sd?.rollOptions?.flanking) options.push('target:off-guard', 'target:flat-footed', 'target:condition:off-guard');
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
  if (items.length === 0) return { modifiers: [], mapRules: [], rollTwice: [], martialProficiencies: [], abilityMods: [] };
  return collectRuleElements(items, [...situationalOptions(sd), ...extraOptions], sd);
}

export const kebab = (s) => String(s || '').toLowerCase().replace(/['’]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');

/** Roll options describing the weapon of a Strike (`item:*` predicates). */
export function strikeOptions(item, idata, ranged, rank = null) {
  const data = idata || {};
  const traits = Array.isArray(data.traits) ? data.traits.map((t) => String(t).toLowerCase()).filter(Boolean) : [];
  if (data.agile && !traits.includes('agile')) traits.push('agile');
  if (data.finesse && !traits.includes('finesse')) traits.push('finesse');
  const options = ['item:type:weapon', ranged ? 'item:ranged' : 'item:melee', ...(data.otherTags || []).map((t) => `item:tag:${t}`)];
  if (item?.id) options.push(`item:id:${item.id}`);
  if (data.damageType) options.push(`item:damage:type:${data.damageType}`);
  if (isEquipped(item, 'held')) options.push('item:equipped');
  if (traits.some((t) => ['magical', 'arcane', 'divine', 'occult', 'primal'].includes(t)) || itemRunes(item).potency) options.push('item:magical');
  if (rank) options.push(`item:proficiency:rank:${RANK_ORDER[rank] ?? 0}`);
  for (const t of traits) options.push(`item:trait:${t}`, `item:${t}`);
  if (data.category) options.push(`item:category:${String(data.category).toLowerCase()}`);
  if (data.group) options.push(`item:group:${String(data.group).toLowerCase()}`);
  const name = kebab(item?.name);
  if (name) options.push(`item:slug:${name}`, `item:base:${data.baseItem || name}`, `item:${data.baseItem || name}`);
  return options;
}

/** Selectors that reach an item picked by a ChoiceSet: `<id>-<suffix>`, lowercased like the selectors of rules. */
const itemSelectors = (item, suffixes) => (item?.id ? suffixes.map((s) => `${String(item.id)}-${s}`.toLowerCase()) : []);

/**
 * Weapon data with the traits altered by item rule elements (ItemAlteration, AdjustStrike).
 * Agile and finesse follow the altered traits; the weapon's own data is not changed.
 */
/** Ways to use a weapon that its traits offer: { twoHands: die, versatile: damage types, thrown: range }. */
export function weaponModes(idata) {
  const traits = (idata?.traits || []).map(String);
  const after = (name) => traits.filter((t) => t.startsWith(`${name}-`)).map((t) => t.slice(name.length + 1));
  const types = { b: 'bludgeoning', p: 'piercing', s: 'slashing' };
  return { twoHands: after('two-hand')[0] || '', fatalAim: after('fatal-aim')[0] || '', versatile: after('versatile').map((t) => types[t] || t), thrown: Number(after('thrown')[0]) || 0 };
}

/** The weapon as the player is using it (chosen on the sheet, kept in `weaponModes`). */
function inMode(sd, item, idata) {
  const mode = sd?.weaponModes?.[item?.id];
  if (!mode) return idata;
  const can = weaponModes(idata);
  const out = { ...idata, traits: [...(idata.traits || [])] };
  if (mode.twoHands && can.twoHands) out.damage = String(out.damage || '').replace(/d\d+/, can.twoHands);
  if (mode.twoHands && can.fatalAim) out.traits.push(`fatal-${can.fatalAim}`);
  if (can.versatile.includes(mode.versatile)) out.damageType = mode.versatile;
  if (mode.thrown && can.thrown) Object.assign(out, { isRanged: true, range: can.thrown });
  return out;
}

function alteredWeapon(actor, sd, item, rawData, { thrown = false, isRanged = false } = {}) {
  const idata = inMode(sd, item, rawData);
  const traits = Array.isArray(idata.traits) ? [...idata.traits] : [];
  if (idata.agile && !traits.includes('agile')) traits.push('agile');
  if (idata.finesse && !traits.includes('finesse')) traits.push('finesse');
  const weapon = { ...idata, traits };
  const ranged = isWeaponRanged(weapon, { thrown, isRanged });
  const options = [...situationalOptions(sd), ...strikeOptions(item, weapon, ranged), ...derivedRollOptions(sd)];
  const altered = alterTraits(item, traits, itemsArray(actor?.items), options);
  const final = { ...idata, traits: altered, agile: altered.includes('agile'), finesse: altered.includes('finesse') };
  const tagOptions = [...situationalOptions(sd), ...strikeOptions(item, final, ranged), ...derivedRollOptions(sd)];
  final.otherTags = alterTraits(item, idata.otherTags || idata.traits?.otherTags || [], itemsArray(actor?.items), tagOptions, 'other-tags');
  return final;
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
  // `thrown-20` is a melee weapon that can be thrown; a bare `thrown` (javelin) is a ranged weapon
  const isThrown = (idata?.traits || []).some((t) => String(t).startsWith('thrown-')) || !!idata?.thrown;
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

/** The weapon's own runes; unarmed attacks use those of the equipped handwraps of mighty blows. */
function strikeRunes(actor, item, idata) {
  const own = itemRunes(item);
  if (idata.category !== 'unarmed' || own.potency || own.striking) return own;
  const wraps = itemsArray(actor?.items).find((i) => /handwraps of mighty blows/i.test(i?.name || '') && isEquipped(i));
  return wraps ? itemRunes(wraps) : own;
}

/** Proficiency rank with a weapon: its own, its category's and what MartialProficiency rules give. */
export function strikeRank(actor, item, idata, ranged) {
  const sd = actorData(actor);
  const attackRanks = sd.derived?.attackRanks || {};
  let rank = maxRank(idata.rank, attackRanks[idata.category]);
  const options = [...situationalOptions(sd), ...strikeOptions(item, idata, ranged, rank)];
  const optionSet = new Set(options);
  for (const mp of actorRuleElements(actor, sd, options).martialProficiencies) {
    if (evaluatePredicate(mp.definition, optionSet)) rank = maxRank(rank, mp.rank || attackRanks[mp.sameAs] || 'U');
  }
  return rank;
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

  const rank = strikeRank(actor, item, idata, ranged);
  const options = [...situationalOptions(sd), ...strikeOptions(item, idata, ranged, rank)];
  const kind = ranged ? 'ranged' : 'melee';
  const extraSelectors = ['strike-attack-roll', `${kind}-strike-attack-roll`, `${attrKey}-attack`,
    ...(idata.category ? [`${idata.category}-attack-roll`] : []), ...(idata.group ? [`${idata.group}-group-attack-roll`] : []),
    `${kebab(item?.name)}-attack`, ...itemSelectors(item, ['attack', 'attack-roll'])];
  const runes = isDirect || eidolonUnarmed(sd, idata) ? null : strikeRunes(actor, item, idata);
  let base = 0;
  if (isDirect) {
    base = num(directBonus);
  } else {
    const better = actorRuleElements(actor, sd, options).abilityMods
      .filter((a) => a.selectors.some((s) => ['attack', `${kind}-attack`, ...extraSelectors].includes(s))).map((a) => a.value);
    const attrMod = Math.max(num(sd.abilities?.[attrKey]?.value), ...better);
    const prof = proficiencyBonus(rank, level, withoutLevel);
    const itemBonus = num(idata.attackBonus);
    base = attrMod + prof + itemBonus + (eidolonUnarmed(sd, idata) ? num(sd.runes?.attack) : 0);
  }

  const traits = Array.isArray(idata.traits) ? [...idata.traits] : [];

  return buildCheck(actor, {
    statistic: 'attack',
    selector: ranged ? 'ranged-attack' : 'melee-attack',
    label: `Attack: ${item?.name || 'Weapon'}`,
    attackIndex,
    agile: !!idata.agile,
    isDirect: true,
    directTotal: base,
    withoutLevelOverride: withoutLevel,
    // The rune is an item bonus, so it does not add to another one
    extraModifiers: runes?.potency
      ? [...extraModifiers, createModifier({ id: `rune-${item?.id}`, slug: 'weapon-potency', label: `+${runes.potency}`, type: 'item', value: runes.potency, selectors: ['attack'] })]
      : extraModifiers,
    traits,
    extraOptions: options,
    extraSelectors,
  });
}

/** The property runes a Strike with this weapon has. */
export function strikeRuneEffects(actor, item) {
  return strikeRunes(actor, item, itemData(item)).property.map(weaponRune).filter(Boolean);
}

const DIE_STEPS = [4, 6, 8, 10, 12];

/**
 * Builds damage formula and metadata for a weapon item. `extra` lists damage of other types, rolled apart so that
 * resistances and weaknesses reach each type, and `persistent` what the target keeps burning or bleeding with.
 */
export function buildDamage(actor, item, { critical = false, thrown = false, isRanged = false, attackIndex = 0 } = {}) {
  const sd = actorData(actor);
  const idata = alteredWeapon(actor, sd, item, itemData(item), { thrown, isRanged });
  let dmgFormula = String(idata.damage || '').trim();
  if (!dmgFormula && idata.damageRolls) {
    const rolls = Object.values(idata.damageRolls).map((r) => r.damage || r.formula).filter(Boolean);
    dmgFormula = rolls.join(' + ');
  }
  if (!dmgFormula) return null;
  // Melee and thrown attacks add Str modifier to damage; normal ranged does not
  // For NPCs with direct formulas (e.g. 2d8+5), do not double add Str
  const isNpcDirect = isStatBlock(actor, sd) || item?.type === 'melee' || !!idata.isDirect;
  const runes = isNpcDirect || eidolonUnarmed(sd, idata) ? null : strikeRunes(actor, item, idata);
  if (runes?.striking) dmgFormula = dmgFormula.replace(/^(\d+)d/, (_, n) => `${Math.max(Number(n), 1 + runes.striking)}d`);
  // Striking rune: the dice are multiplied (striking 2, greater 3, major 4)
  if (eidolonUnarmed(sd, idata) && num(sd.runes?.striking) > 0) dmgFormula = dmgFormula.replace(/^(\d+)d/, (_, n) => `${Number(n) * (1 + num(sd.runes.striking))}d`);

  const ranged = isWeaponRanged(idata, { thrown, isRanged });
  const isThrown = (idata?.traits || []).some((t) => String(t).startsWith('thrown')) || !!idata?.thrown;

  // Roll options of the weapon and situation, for predicates on modifiers and damage dice
  const rank = strikeRank(actor, item, idata, ranged);
  const options = [...situationalOptions(sd), ...strikeOptions(item, idata, ranged, rank)];
  // The weapon's own `<id>-damage` selector reaches a modifier of a ChoiceSet that picked this weapon
  const kind = ranged ? 'ranged' : 'melee';
  const damageSelectors = [`${kind}-damage`, 'damage', 'attack-damage', 'strike-damage', `${kind}-strike-damage`,
    idata.category === 'unarmed' ? 'unarmed-damage' : 'weapon-damage', ...(idata.group ? [`${idata.group}-weapon-group-damage`] : []),
    `${kebab(item?.name)}-damage`, ...itemSelectors(item, ['damage', `${kind}-damage`])];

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
  const typedDice = [];
  const persistent = [];
  const baseType = idata.damageType || '';
  const splashRolls = [];
  const addDice = (dice, type, isPersistent = false) => {
    if (isPersistent) persistent.push({ formula: dice, type });
    else if (type && type !== 'precision' && baseType && type !== baseType) typedDice.push({ formula: dice, type });
    else extraNormalDice.push(dice);
  };
  // The other damage of a stat block's attack
  for (const e of idata.extraDamage || []) {
    if (e.category === 'splash') splashRolls.push(e.formula);
    else addDice(e.formula, e.type, e.category === 'persistent');
  }
  const known = new Set([...options, ...derivedRollOptions(sd)]);
  const ignores = new Set();
  let splashDice = false;
  for (const rune of (runes?.property || []).map(weaponRune)) {
    if (!rune) continue;
    for (const [dice, type, needs] of rune.dice || []) if (!needs || known.has(needs)) addDice(dice, type);
    for (const [dice, type, needs] of rune.persistent || []) if (!needs || known.has(needs)) addDice(dice, type, true);
    if (critical && rune.critPersistent) addDice(...rune.critPersistent, true);
    if (rune.ignores) ignores.add(rune.ignores);
    if (rune.splashDice) splashDice = true;
  }

  for (const dd of rules.damageDice || []) {
    const matchesSelector = (dd.selectors || []).some((s) => selectors.includes(s));
    if (!matchesSelector) continue;

    const diceStr = `${dd.diceNumber}${dd.dieSize}`;
    if (dd.critical === true) {
      if (critical) extraCritDice.push(diceStr);
    } else if (dd.critical === false) {
      if (!critical) addDice(diceStr, dd.damageType, dd.category === 'persistent');
    } else {
      addDice(diceStr, dd.damageType, dd.category === 'persistent');
    }
  }

  // DamageAlteration rules (dice-faces, damage-type)
  let finalDamageType = idata.damageType || '';
  for (const alt of rules.damageAlterations || []) {
    if (!alt.selectors.some((s) => selectors.includes(s))) continue;
    if (alt.property === 'damage-type' && typeof alt.value === 'string' && !alt.value.includes('{')) {
      finalDamageType = alt.value.trim().toLowerCase();
    } else if (alt.property === 'dice-number' && alt.value !== null) {
      dmgFormula = dmgFormula.replace(/(\d+)d/, (m, c) => {
        const n = { add: Number(c) + alt.value, subtract: Number(c) - alt.value, override: alt.value, upgrade: Math.max(Number(c), alt.value), downgrade: Math.min(Number(c), alt.value) }[alt.mode];
        return n >= 1 ? `${Math.floor(n)}d` : m;
      });
    } else if (alt.property === 'dice-faces') {
      // Without a value an upgrade is one step
      const step = DIE_STEPS.indexOf(Number(dmgFormula.match(/d(\d+)/)?.[1]));
      const targetFaces = alt.value ?? (step < 0 ? null : DIE_STEPS[Math.min(4, Math.max(0, step + (alt.mode === 'downgrade' ? -1 : 1)))]);
      if (!DIE_STEPS.includes(targetFaces)) continue;
      dmgFormula = dmgFormula.replace(/(\d+)d(\d+)/, (m, c, f) => {
        const cur = Number(f);
        if (alt.mode === 'upgrade' && targetFaces <= cur) return m;
        if (alt.mode === 'downgrade' && targetFaces >= cur) return m;
        return `${c}d${targetFaces}`;
      });
    }
  }

  const traits = (idata.traits || []).map(String);
  const traitDie = (name) => Number(traits.find((t) => t.startsWith(`${name}-d`))?.split('-d')[1]) || 0;
  // A stat block may write the number of deadly dice (deadly-2d8)
  const written = traits.find((t) => /^deadly-\d+d\d+$/.test(t))?.slice(7);
  if (critical && written) extraCritDice.push(written);
  if (critical && (!isNpcDirect || item?.type === 'melee')) {
    // Fatal turns every weapon die into its size and adds one; deadly adds dice, more with better striking runes
    const fatal = traitDie('fatal');
    if (fatal) {
      dmgFormula = dmgFormula.replace(/(\d+)d\d+/, `$1d${fatal}`);
      extraCritDice.push(`1d${fatal}`);
    }
    const striking = runes?.striking ?? num(sd.runes?.striking);
    if (traitDie('deadly')) extraCritDice.push(`${Math.max(1, striking)}d${traitDie('deadly')}`);
  }

  // Strength (or a better attribute from a rule, like a thief's Dexterity); ranged attacks add it only when thrown or propulsive
  const better = rules.abilityMods.filter((a) => a.selectors.some((s) => selectors.includes(s))).map((a) => a.value);
  const str = num(sd.abilities?.str?.value);
  let attribute = 0;
  if (!isNpcDirect) {
    if (!ranged || isThrown) attribute = Math.max(str, ...better);
    else if (traits.includes('propulsive')) attribute = str > 0 ? Math.floor(str / 2) : str;
    attribute += num(sd.derived?.specialization);
  }
  let formula = weaponDamageFormula(dmgFormula, attribute);
  if (extraNormalDice.length > 0) {
    formula = `${formula} + ${extraNormalDice.join(' + ')}`;
  }
  // damageBonus: a flat bonus of the weapon, e.g. the status bonus of an Elemental Blast with 2 actions
  // A bonus of another type ("1 fire") is rolled with the damage of that type
  let typedBonus = 0;
  for (const m of resolved.applied) {
    if (!m.damageType || !baseType || m.damageType === baseType || m.value <= 0) continue;
    typedDice.push({ formula: String(m.value), type: m.damageType });
    typedBonus += m.value;
  }
  // Forceful: the second attack of the turn hits harder, the third twice as much. Backstabber: precision damage to an off-guard target.
  let traitBonus = 0;
  if (!isNpcDirect) {
    const dice = Number(dmgFormula.match(/^(\d+)d/)?.[1]) || 1;
    if (idata.traits?.includes('forceful')) traitBonus += dice * Math.min(2, Math.max(0, attackIndex));
    if (idata.traits?.includes('backstabber') && known.has('target:condition:off-guard')) traitBonus += (runes?.potency ?? 0) >= 3 ? 2 : 1;
  }
  const flat = resolved.total + traitBonus - typedBonus + num(idata.damageBonus) + num(readValue(idata.bonusDamage));
  if (flat !== 0) {
    formula = `${formula} ${flat >= 0 ? '+' : '-'} ${Math.abs(flat)}`;
  }

  if (critical) {
    formula = `2 * (${formula})`;
    if (extraCritDice.length > 0) {
      formula = `${formula} + ${extraCritDice.join(' + ')}`;
    }
  }

  // Splash is never doubled
  const diceCount = Number(dmgFormula.match(/^(\d+)d/)?.[1]) || 1;
  const splash = isNpcDirect ? 0 : num(readValue(idata.splashDamage)) + (splashDice ? diceCount : 0);
  if (splash > 0) formula = `${formula} + ${splash}`;
  if (splashRolls.length) formula = `${formula} + ${splashRolls.join(' + ')}`;

  const extra = [...new Set(typedDice.map((d) => d.type))].map((type) => {
    const dice = typedDice.filter((d) => d.type === type).map((d) => d.formula).join(' + ');
    return { type, formula: critical ? `2 * (${dice})` : dice, ...(ignores.has(type) ? { ignores: type } : {}) };
  });

  return {
    formula,
    extra,
    persistent,
    critical: !!critical,
    isRanged: ranged,
    damageType: finalDamageType,
    label: `Damage: ${item?.name || 'Weapon'}${critical ? ' (Critical)' : ''}`,
    breakdown: resolved.breakdown,
  };
}

