// PF2E — scripts/turn-start.mjs
// Pure start-of-turn rules: fast healing (FastHealing rule elements) and expiring Quick Alchemy items. No SDK.
import { extractRules, buildRuleContext } from './rule-elements.mjs';
import { evaluatePredicate } from './predicate.mjs';
import { evaluateValue } from './formula.mjs';

/**
 * HP an actor regains at the start of its turn: the highest applicable FastHealing value, capped at max.
 * Fast healing does not work at 0 HP; `type: 'regeneration'` does.
 *
 * @param {Record<string, any>} sd Prepared actor systemData (hp.max and derived.rollOptions set)
 * @param {any[]} items Items owned by the actor
 * @returns {number} HP to add (0 when nothing applies)
 */
export function turnStartHealing(sd, items = []) {
  const value = Number(sd?.hp?.value) || 0;
  const max = Number(sd?.hp?.max) || 0;
  if (max <= value) return 0;
  const options = new Set(sd?.derived?.rollOptions || []);
  const ctx = buildRuleContext(sd, null);
  let best = 0;
  for (const item of items) {
    for (const rule of extractRules(item)) {
      if (rule?.key !== 'FastHealing') continue;
      if (value <= 0 && rule.type !== 'regeneration') continue;
      if (!evaluatePredicate(rule.predicate, options)) continue;
      const amount = evaluateValue(rule.value, ctx);
      if (amount !== null && amount > best) best = amount;
    }
  }
  return Math.min(best, max - value);
}

/**
 * Items that expire at the start of their owner's turn: Quick Alchemy items.
 *
 * @param {any[]} items
 * @returns {any[]}
 */
export function turnStartExpiredItems(items = []) {
  return items.filter((i) => ((i?.system || i?.data || {}).temporary === 'quick-alchemy'));
}
