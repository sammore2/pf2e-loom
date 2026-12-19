// PF2E — scripts/battle-form.mjs
// Battle forms (animal form and kin): while the BattleForm effect is on the sheet, its overrides replace derived values.
// Pure: reads the items and never writes to them.
import { evaluateValue } from './formula.mjs';
import { evaluatePredicate } from './predicate.mjs';
import { buildRuleContext, extractRules } from './rule-elements.mjs';

// Values that may be formulas ("16 + @actor.level"); other keys are text, flags or structure.
const FORMULA_KEYS = new Set(['modifier', 'value', 'range', 'dice', 'tempHP']);

const isObj = (v) => !!v && typeof v === 'object' && !Array.isArray(v);

/** Overrides of the bracket win over the base ones, key by key (one level deep). */
function mergeOverrides(base, extra) {
  const out = { ...base };
  for (const [k, v] of Object.entries(extra)) out[k] = isObj(v) && isObj(base[k]) ? { ...base[k], ...v } : v;
  return out;
}

/** Turns the formula values into numbers; one that does not evaluate is dropped, so nothing becomes NaN. */
function resolveNumbers(node, ctx) {
  if (Array.isArray(node)) return node.map((n) => resolveNumbers(n, ctx));
  if (!isObj(node)) return node;
  const out = {};
  for (const [k, v] of Object.entries(node)) {
    if (FORMULA_KEYS.has(k) && (typeof v === 'string' || typeof v === 'number')) {
      const n = evaluateValue(v, ctx);
      if (n !== null) out[k] = n;
    } else {
      out[k] = resolveNumbers(v, ctx);
    }
  }
  return out;
}

/**
 * Overrides of the first battle form whose predicate passes, with its bracket for the effect's level.
 *
 * @param {any[]} items Items of the actor (or one compendium entry)
 * @param {Iterable<string>} options Roll options the predicates are checked against
 * @param {Record<string, any>|null} sd Actor systemData, for @actor.* formulas
 * @returns {Record<string, any>|null} Resolved overrides, or null when no battle form is active
 */
export function activeBattleForm(items = [], options = [], sd = null) {
  const optionsSet = new Set(options);
  for (const item of items || []) {
    if (!item) continue;
    for (const rule of extractRules(item)) {
      if (rule?.key !== 'BattleForm' || !evaluatePredicate(rule.predicate, optionsSet)) continue;
      const ctx = buildRuleContext(sd, item);
      let overrides = isObj(rule.overrides) ? rule.overrides : {};
      // The highest bracket that starts at or below the effect's level
      const bracket = (Array.isArray(rule.brackets) ? rule.brackets : [])
        .filter((b) => isObj(b?.value) && Number(b.start) <= ctx.item.level)
        .sort((a, b) => Number(a.start) - Number(b.start))
        .pop();
      if (bracket) overrides = mergeOverrides(overrides, bracket.value);
      return resolveNumbers(overrides, ctx);
    }
  }
  return null;
}

/**
 * Strikes of a battle form in the shape of collectRuleElements().strikes. The attack is the form's modifier
 * and the damage is its dice plus its modifier: no Strength or other ability is added (isDirect).
 *
 * @param {Record<string, any>} form Overrides from activeBattleForm()
 * @param {Record<string, any>|null} [actorSd]
 */
export function battleFormStrikes(form, actorSd = null) {
  const out = [];
  for (const [key, s] of Object.entries(form.strikes ?? {})) {
    const damage = isObj(s?.damage) ? s.damage : {};
    const die = String(damage.die || '');
    if (!/^d\d+$/.test(die)) continue;
    const count = Number(damage.dice) > 0 ? Number(damage.dice) : 1;
    const mod = Number(damage.modifier) || 0;
    const traits = Array.isArray(s.traits) ? s.traits : [];
    const label = s.label && !String(s.label).startsWith('PF2E.') ? String(s.label) : key.replace(/-/g, ' ');
    out.push({
      id: `strike-form-${key}`,
      name: label.replace(/\b\w/g, (c) => c.toUpperCase()),
      type: 'weapon',
      imgUrl: s.img || '',
      system: {
        category: s.category || 'unarmed',
        damage: `${count}${die}${mod ? ` ${mod > 0 ? '+' : '-'} ${Math.abs(mod)}` : ''}`,
        damageType: damage.damageType || 'bludgeoning',
        rank: actorSd?.attacksRank || actorSd?.martialRank || 'T',
        traits,
        agile: traits.includes('agile'),
        finesse: traits.includes('finesse'),
        actions: '1',
        group: s.group || null,
        range: null,
        isDirect: true,
        attackBonus: Number(s.modifier) || 0,
      },
    });
  }
  return out;
}
