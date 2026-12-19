// PF2E — scripts/degree-adjustments.mjs
// Pure helpers for the AdjustDegreeOfSuccess rule element: which selectors a roll answers to, and the adjusted degree.
import { extractRules, evaluatePredicate } from './rule-elements.mjs';

const DEGREES = ['critFailure', 'failure', 'success', 'critSuccess'];
const ADJUSTMENT_KEY = { critFailure: 'criticalFailure', failure: 'failure', success: 'success', critSuccess: 'criticalSuccess' };

// Shift from the original degree index (0..3) that each adjustment value gives.
const SHIFTS = new Map([
  ['one-degree-better', () => 1],
  ['one-degree-worse', () => -1],
  ['two-degrees-better', () => 2],
  ['two-degrees-worse', () => -2],
  ['to-critical-success', (d) => 3 - d],
  ['to-success', (d) => 2 - d],
  ['to-failure', (d) => 1 - d],
  ['to-critical-failure', (d) => -d],
]);

/**
 * Returns the AdjustDegreeOfSuccess entries of the items whose selector is in `selectors` and whose predicate passes.
 *
 * @param {any[]} items Actor items
 * @param {Iterable<string>} selectors Foundry selectors that apply to the roll
 * @param {Set<string>|string[]} options Active roll options
 * @returns {{ adjustment: Record<string, string>, source: string }[]}
 */
export function collectDegreeAdjustments(items, selectors, options = []) {
  const wanted = new Set([...selectors].map((s) => String(s).toLowerCase()));
  const optionSet = options instanceof Set ? options : new Set(options || []);
  const out = [];
  for (const item of items || []) {
    for (const rule of extractRules(item)) {
      if (rule?.key !== 'AdjustDegreeOfSuccess' || !rule.adjustment || typeof rule.adjustment !== 'object') continue;
      const ruleSelectors = Array.isArray(rule.selector) ? rule.selector : [rule.selector];
      if (!ruleSelectors.some((s) => wanted.has(String(s ?? '').toLowerCase()))) continue;
      if (!evaluatePredicate(rule.predicate, optionSet)) continue;
      out.push({ adjustment: rule.adjustment, source: item.name });
    }
  }
  return out;
}

/**
 * Foundry selectors that a roll answers to, built from the roll meta and its type.
 *
 * @param {Record<string, any>} meta
 * @param {string} rollType
 * @returns {string[]}
 */
export function rollSelectors(meta, rollType) {
  const selectors = ['check'];
  if (rollType === 'save') {
    selectors.push('saving-throw');
    if (meta?.save) selectors.push(String(meta.save).toLowerCase());
  } else if (rollType === 'skill') {
    selectors.push('skill-check');
    if (meta?.skill) {
      const skill = String(meta.skill).toLowerCase();
      selectors.push(skill, `${skill}-check`);
    }
  } else if (rollType === 'perception') {
    selectors.push('perception', 'perception-check');
  } else if (rollType === 'attack') {
    selectors.push('attack', 'attack-roll', 'strike-attack-roll');
  } else if (rollType === 'spellAttack') {
    selectors.push('attack', 'attack-roll', 'spell-attack-roll');
  }
  return selectors;
}

/**
 * Applies collected adjustments to a degree. Only the largest improvement and the largest worsening count.
 *
 * @param {string|null} degree One of critFailure, failure, success, critSuccess
 * @param {{ adjustment: Record<string, string>, source: string }[]} adjustments
 * @returns {{ degree: string|null, source: string|null }} source names the item that moved the degree, null when unchanged
 */
export function applyDegreeAdjustments(degree, adjustments) {
  const start = DEGREES.indexOf(degree);
  if (start < 0 || !Array.isArray(adjustments)) return { degree, source: null };

  let bestUp = 0;
  let upSource = null;
  let bestDown = 0;
  let downSource = null;
  for (const { adjustment, source } of adjustments) {
    if (!adjustment || typeof adjustment !== 'object') continue;
    // A specific key overrides `all` for this degree.
    const value = adjustment[ADJUSTMENT_KEY[degree]] ?? adjustment.all;
    const shift = SHIFTS.get(value)?.(start);
    if (!shift) continue;
    if (shift > 0 && shift > bestUp) {
      bestUp = shift;
      upSource = source ?? null;
    } else if (shift < 0 && -shift > bestDown) {
      bestDown = -shift;
      downSource = source ?? null;
    }
  }

  const end = Math.min(3, Math.max(0, start + bestUp - bestDown));
  if (end === start) return { degree, source: null };
  return { degree: DEGREES[end], source: end > start ? upSource : downSource };
}
