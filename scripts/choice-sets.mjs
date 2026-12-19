// PF2E — scripts/choice-sets.mjs
// Pure helpers for the ChoiceSet rule element: the choices an effect asks for when it is added to a sheet,
// and the item's rules rewritten with the picked values.
import { extractRules } from './rule-elements.mjs';

const isValue = (v) => typeof v === 'string' || typeof v === 'number';

/** The flag a ChoiceSet without one gets: the item name in camelCase. */
const camel = (name) => {
  const [first = '', ...rest] = String(name || '').split(/[^A-Za-z0-9]+/).filter(Boolean);
  return [first.toLowerCase(), ...rest.map((w) => w[0].toUpperCase() + w.slice(1))].join('');
};

/**
 * The ChoiceSet rules of an item that list their choices. Choice predicates are ignored, and so is every other
 * form of `choices` (objects, config strings): those stay unsupported.
 */
export function pendingChoices(item) {
  const out = [];
  extractRules(item).forEach((rule, index) => {
    if (rule?.key !== 'ChoiceSet' || !Array.isArray(rule.choices)) return;
    const choices = rule.choices
      .map((c) => (isValue(c) ? { label: String(c), value: c } : isValue(c?.value) ? { label: c.label ?? String(c.value), value: c.value } : null))
      .filter(Boolean);
    if (!choices.length) return;
    out.push({ index, flag: rule.flag || camel(item?.name), rollOption: rule.rollOption, choices });
  });
  return out;
}

/** Labels are often untranslated keys such as PF2E.TraitFire: shown as words, without the Trait, Damage or Skill prefix. */
export function choiceLabel(choice) {
  const label = String(choice?.label ?? choice ?? '');
  if (!label.startsWith('PF2E.')) return label;
  const key = label.split('.').at(-1).replace(/^(Trait|Damage|Skill)(?=[A-Z])/, '');
  return key.replace(/([a-z0-9])([A-Z])/g, '$1 $2').trim();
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
