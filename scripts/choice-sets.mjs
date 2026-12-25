// PF2E — scripts/choice-sets.mjs
// Pure helpers for the ChoiceSet rule element: the choices an effect asks for when it is added to a sheet,
// and the item's rules rewritten with the picked values.
import { extractRules } from './rule-elements.mjs';
import { choiceLabel } from './utils.mjs';
import { RANK_KEYS, SKILL_ABILITIES } from './config.mjs';
import { isWeaponRanged, itemData, kebab, strikeOptions } from './checks.mjs';
import { evaluatePredicate } from './predicate.mjs';
import choiceIndex from './choice-index.json' with { type: 'json' };

export { choiceLabel };

const isValue = (v) => typeof v === 'string' || typeof v === 'number';

/** The flag a ChoiceSet without one gets: the item name in camelCase. */
const camel = (name) => {
  const [first = '', ...rest] = String(name || '').split(/[^A-Za-z0-9]+/).filter(Boolean);
  return [first.toLowerCase(), ...rest.map((w) => w[0].toUpperCase() + w.slice(1))].join('');
};

const capitalize = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const traitsOf = (data) => (Array.isArray(data.traits) ? data.traits : (data.traits?.value ?? []));

/** Roll options of an owned item, for the predicate of an ownedItems choice. */
function ownedOptions(item) {
  if (item.type === 'weapon') {
    const idata = itemData(item);
    return strikeOptions(item, idata, isWeaponRanged(idata));
  }
  return [`item:type:${item.type}`, `item:slug:${kebab(item.name)}`, ...traitsOf(itemData(item)).map((t) => `item:trait:${String(t).toLowerCase()}`)];
}

/**
 * The choices of an object form of `choices`: the actor's items (`ownedItems`, `attacks`) or its skills (`config: "skills"`).
 * `{choice|value}` in a predicate stands for the candidate's slug (skills only).
 */
function objectChoices(spec, items, sd) {
  const { predicate } = spec;
  if (Array.isArray(spec.filter)) {
    const entry = choiceIndex[`${spec.itemType ?? 'feat'}:${JSON.stringify(spec.filter)}`];
    return (entry?.entries ?? [])
      .filter(([, , level]) => !entry.levelCap || level <= sd.level)
      .map(([name, uuid]) => ({ label: name, value: spec.slugsAsValues ? kebab(name) : name, uuid }));
  }
  if (spec.config === 'skills') {
    const options = new Set(Object.keys(SKILL_ABILITIES).map((slug) => {
      const rank = sd.skills?.[slug]?.effectiveRank || sd.skills?.[slug]?.rank || 'U';
      return `skill:${slug}:rank:${Math.max(0, RANK_KEYS.indexOf(rank))}`;
    }));
    return Object.keys(SKILL_ABILITIES)
      .filter((slug) => !predicate || evaluatePredicate(JSON.parse(JSON.stringify(predicate).replaceAll('{choice|value}', slug)), options))
      .map((slug) => ({ label: capitalize(slug), value: slug }));
  }
  if (spec.ownedItems === true || spec.attacks === true) {
    const types = spec.attacks === true ? ['weapon'] : (Array.isArray(spec.types) ? spec.types : ['weapon']);
    return items
      .filter((i) => types.includes(i?.type) && i.id != null && (!predicate || evaluatePredicate(predicate, ownedOptions(i))))
      .map((i) => ({ label: i.name, value: i.id }));
  }
  return [];
}

/**
 * The ChoiceSet rules of an item that have choices to pick from. Plain value lists always count. The object forms
 * (`ownedItems`, `attacks`, `config: "skills"`) need the actor: `items` are its items, `sd` its prepared system data,
 * and without `sd` they are ignored. A `filter` picks from the pack index (scripts/choice-index.json). Other configs and choice predicates stay unsupported.
 */
export function pendingChoices(item, { items = [], sd = null } = {}) {
  const out = [];
  extractRules(item).forEach((rule, index) => {
    if (rule?.key !== 'ChoiceSet') return;
    const choices = Array.isArray(rule.choices)
      ? rule.choices
        .map((c) => (isValue(c) ? { label: String(c), value: c } : isValue(c?.value) ? { label: c.label ?? String(c.value), value: c.value } : null))
        .filter(Boolean)
      : (sd && rule.choices && typeof rule.choices === 'object' ? objectChoices(rule.choices, items, sd) : []);
    if (!choices.length) return;
    out.push({ index, flag: rule.flag || camel(item?.name), rollOption: rule.rollOption, choices });
  });
  return out;
}

const EXACT = /^@item\.flags\.(?:system|pf2e)\.rulesSelections\.([\w$-]+)$/;
const PLACEHOLDER = /\{item\|flags\.(?:system|pf2e)\.rulesSelections\.([\w$-]+)\}/g;
const REFERENCE = /@item\.flags\.(?:system|pf2e)\.rulesSelections\.([\w$-]+)/g;

/** Replaces the picked choice references inside any value of a rule. */
function substitute(value, picks) {
  if (typeof value === 'string') {
    const exact = value.match(EXACT);
    if (exact && Object.hasOwn(picks, exact[1])) return picks[exact[1]];
    const swap = (match, flag) => (Object.hasOwn(picks, flag) ? String(picks[flag]) : match);
    return value.replace(PLACEHOLDER, swap).replace(REFERENCE, swap);
  }
  if (Array.isArray(value)) return value.map((v) => substitute(v, picks));
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, substitute(v, picks)]));
  return value;
}

/**
 * A deep copy of the item's data with the picks applied to its rules. `picks` maps flag -> value. A resolved
 * ChoiceSet becomes a RollOption when it has a rollOption, and is removed otherwise. `name` is the item name,
 * which gives the flag of a ChoiceSet that has none.
 */
export function applyChoices(data, picks, name = '') {
  const copy = JSON.parse(JSON.stringify(data ?? {}));
  const next = [];
  for (const raw of extractRules(copy)) {
    const rule = substitute(raw, picks);
    if (rule?.key === 'ChoiceSet') {
      const flag = rule.flag || camel(name);
      if (Object.hasOwn(picks, flag)) {
        if (typeof rule.rollOption === 'string') next.push({ key: 'RollOption', option: `${rule.rollOption}:${picks[flag]}` });
        continue;
      }
    }
    next.push(rule);
  }
  extractRules(copy).splice(0, Infinity, ...next);
  return copy;
}

const GRANT_PICK = /^\{item\|flags\.(?:system|pf2e)\.rulesSelections\.([\w$-]+)\}$/;

/**
 * Collects Compendium UUIDs from GrantItem rules on resolved item data, resolving `{item|flags...rulesSelections.<flag>}`
 * via `pickedUuids` and filtering static grants by `predicate` against `options` (plus any RollOptions on `data`).
 */
export function collectGrantedUuids(data, pickedUuids = {}, options = [], rawData = null) {
  const rules = extractRules(data);
  const rawRules = rawData ? extractRules(rawData) : rules;
  const optionSet = new Set(options);
  for (const rule of rules) {
    if (rule?.key === 'RollOption' && !rule.toggleable && typeof rule.option === 'string' && evaluatePredicate(rule.predicate, optionSet)) {
      optionSet.add(rule.option.trim());
    }
  }
  const out = [];
  for (const rule of rawRules) {
    if (rule?.key !== 'GrantItem' || typeof rule.uuid !== 'string') continue;
    const match = rule.uuid.match(GRANT_PICK);
    if (!match) continue;
    const uuid = pickedUuids[match[1]];
    if (typeof uuid === 'string' && uuid.startsWith('Compendium.') && evaluatePredicate(rule.predicate, optionSet) && !out.includes(uuid)) {
      out.push(uuid);
    }
  }
  for (const rule of rules) {
    if (rule?.key !== 'GrantItem' || typeof rule.uuid !== 'string') continue;
    if (!rule.uuid.startsWith('Compendium.')) continue;
    if (evaluatePredicate(rule.predicate, optionSet) && !out.includes(rule.uuid)) {
      out.push(rule.uuid);
    }
  }
  return out;
}
