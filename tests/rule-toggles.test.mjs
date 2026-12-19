// PF2E — tests/rule-toggles.test.mjs
// Roll option toggles, item-option predicates on Strike damage, and AdjustModifier rule elements.
import test from 'node:test';
import assert from 'node:assert/strict';
import { prepareActorRow as prepareRow } from '../scripts/prepare-data.mjs';
import { buildDamage as damageOf } from '../scripts/checks.mjs';

test('a bonus that needs an active effect reaches the damage of a Strike', () => {
  const effect = { id: 'e', name: 'Effect: Rage', type: 'effect', system: { rules: [] } };
  const rage = { id: 'r', name: 'Rage', type: 'action', system: { rules: [{ key: 'FlatModifier', selector: 'strike-damage', slug: 'rage', value: 2, predicate: ['self:effect:rage'] }] } };
  const axe = { id: 'a', name: 'Axe', type: 'weapon', system: { damage: '1d8', category: 'martial', rank: 'T' } };
  const formula = (items) => damageOf(prepareRow({ id: 'p', type: 'character', items, systemData: { level: 1, abilities: { str: { value: 4 } } } }), axe).formula;
  assert.notEqual(formula([rage, effect, axe]), formula([rage, axe]));
});
import { collectRuleElements } from '../scripts/rule-elements.mjs';
import { buildDamage } from '../scripts/checks.mjs';

const item = (id, name, rules, system = {}) => ({ id, name, type: 'feat', system: { ...system, rules } });
const weapon = (name, traits = []) => ({
  id: name.toLowerCase(),
  name,
  type: 'weapon',
  system: { damage: '1d6', damageType: 'slashing', traits, category: 'simple', group: 'sword', range: '' },
});
const actorWith = (items) => ({ type: 'character', systemData: { abilities: { str: { value: 0 } } }, items });

test('a toggleable RollOption is listed and feeds its modifier only when switched on', () => {
  const feat = item('furious', 'Furious Focus', [
    { key: 'RollOption', option: 'furious-strike', toggleable: true, domain: 'melee-strike-damage', label: 'PF2E.Furious' },
    { key: 'FlatModifier', selector: 'damage', value: 2, predicate: ['furious-strike'], label: 'Furious' },
  ]);

  const off = collectRuleElements([feat], [], { rollOptions: {} });
  assert.deepEqual(off.toggles, [{ option: 'furious-strike', label: 'Furious Focus', active: false, alwaysActive: false, suboptions: [] }]);
  assert.equal(off.modifiers.length, 0);

  const on = collectRuleElements([feat], [], { rollOptions: { 'furious-strike': true } });
  assert.deepEqual(on.toggles, [{ option: 'furious-strike', label: 'Furious Focus', active: true, alwaysActive: false, suboptions: [] }]);
  assert.equal(on.modifiers.length, 1);
  assert.equal(on.modifiers[0].value, 2);
});

test('a FlatModifier with an item trait predicate applies to an agile weapon only', () => {
  const feat = item('agile-bonus', 'Agile Bonus', [
    { key: 'FlatModifier', selector: 'strike-damage', value: 2, predicate: ['item:trait:agile'], label: 'Agile Bonus' },
  ]);
  const actor = actorWith([feat]);

  assert.match(buildDamage(actor, weapon('Rapier', ['agile'])).formula, / \+ 2$/);
  assert.doesNotMatch(buildDamage(actor, weapon('Club')).formula, / \+ 2$/);
});

test('Rage halves its +2 damage to +1 with an agile weapon', () => {
  const rage = item('rage', 'Rage', [
    { key: 'FlatModifier', selector: 'strike-damage', value: 2, slug: 'rage', label: 'Rage' },
    { key: 'AdjustModifier', mode: 'multiply', predicate: ['item:trait:agile'], selector: 'strike-damage', slug: 'rage', value: 0.5 },
  ]);
  const actor = actorWith([rage]);

  assert.match(buildDamage(actor, weapon('Rapier', ['agile'])).formula, / \+ 1$/);
  assert.match(buildDamage(actor, weapon('Club')).formula, / \+ 2$/);
});

test('an AdjustModifier with no matching modifier adds nothing', () => {
  const feat = item('lonely', 'Lonely', [
    { key: 'AdjustModifier', mode: 'add', selector: 'damage', slug: 'nothing', value: 3 },
  ]);
  const result = collectRuleElements([feat], [], {});
  assert.equal(result.modifiers.length, 0);
});
