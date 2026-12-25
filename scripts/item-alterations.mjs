// PF2E — scripts/item-alterations.mjs
// Pure: trait changes from ItemAlteration and AdjustStrike rule elements. No Loom SDK dependencies.
import { extractRules } from './rule-elements.mjs';
import { evaluatePredicate } from './predicate.mjs';
import { getItemType } from './utils.mjs';

const SELF_REFS = ['{item|id}', '{item|_id}'];

const idOf = (item) => String(item?.id ?? item?._id ?? '');
const sameItem = (a, b) => a === b || (idOf(a) !== '' && idOf(a) === idOf(b));

/** `melee` and `weapon` are the same kind of item for alterations. */
const typeKey = (type) => (type === 'melee' ? 'weapon' : type);

/** Only plain words are traits: placeholders such as {item|id} or @actor values are skipped. */
function plainValue(value) {
  if (typeof value !== 'string') return null;
  const v = value.trim().toLowerCase();
  if (!v || v.includes('{') || v.includes('@')) return null;
  return v;
}

/** An ItemAlteration `itemId` names the target, or the rule's own item through a self reference. */
function targetsItem(ref, source, target) {
  const id = String(ref ?? '');
  if (!id) return false;
  if (SELF_REFS.includes(id)) return sameItem(source, target);
  return id === idOf(target);
}

/** The actor's derived roll options as a list (they may be stored as an array or a Set). */
export function derivedRollOptions(sd) {
  const opts = sd?.derived?.rollOptions;
  return Array.isArray(opts) || opts instanceof Set ? [...opts] : [];
}

/**
 * Traits of a weapon or spell after the actor's ItemAlteration (traits) and AdjustStrike (weapon) rules.
 * `options` holds the roll options (actor, situation and the target's own options) for the predicates.
 * `property` is 'traits' or 'other-tags'. Returns a new array; the item and its traits are not changed.
 */
export function alterTraits(item, traits, items, options, property = 'traits') {
  let out = Array.isArray(traits) ? traits.map((t) => String(t)) : [];
  const list = Array.isArray(items) ? items : [];
  const sources = list.some((i) => sameItem(i, item)) ? list : [...list, item];
  const type = typeKey(getItemType(item));
  const optionSet = options instanceof Set ? options : new Set(options ?? []);
  const isWeapon = type === 'weapon';

  for (const source of sources) {
    for (const rule of extractRules(source)) {
      if (!rule || typeof rule !== 'object') continue;
      let applies = false;
      if (rule.key === 'ItemAlteration') {
        const itemType = typeKey(String(rule.itemType ?? '').toLowerCase());
        applies = rule.property === property && (itemType === type || targetsItem(rule.itemId, source, item));
      } else if (rule.key === 'AdjustStrike' && isWeapon && property === 'traits') {
        applies = (rule.property === 'traits' || rule.property === 'weapon-traits')
          && evaluatePredicate(rule.definition, optionSet);
      }
      if (!applies || !evaluatePredicate(rule.predicate, optionSet)) continue;

      const value = plainValue(rule.value);
      if (!value) continue;
      const mode = String(rule.mode ?? '').toLowerCase();
      if (mode === 'add') {
        if (!out.some((t) => t.toLowerCase() === value)) out = [...out, value];
      } else if (mode === 'remove' || mode === 'subtract') {
        out = out.filter((t) => t.toLowerCase() !== value);
      }
    }
  }
  return out;
}
