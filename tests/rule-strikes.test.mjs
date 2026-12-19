// PF2E — tests/rule-strikes.test.mjs
// Unit tests for the Strike rule element (claws, jaws, stance attacks) collected as synthetic weapons.
import test from 'node:test';
import assert from 'node:assert/strict';
import { collectRuleElements } from '../scripts/rule-elements.mjs';

const CLAW = {
  key: 'Strike',
  baseType: 'claw',
  category: 'unarmed',
  damage: { base: { damageType: 'slashing', dice: 1, die: 'd4' } },
  group: 'brawling',
  label: 'PF2E.BattleForm.Attack.Claw',
  predicate: ['armament:claw'],
  slug: 'claw',
  range: null,
  traits: ['agile', 'finesse', 'unarmed'],
};

const itemWith = (rule, extra = {}) => ({ id: 'stance1', name: 'Dragon Form', system: { rules: [rule] }, ...extra });

test('Strike — claw without predicate becomes a Claw weapon', () => {
  const { predicate, ...rule } = CLAW;
  const { strikes } = collectRuleElements([itemWith(rule)]);
  assert.equal(strikes.length, 1);
  const s = strikes[0];
  assert.equal(s.id, 'strike-stance1-0');
  assert.equal(s.name, 'Claw');
  assert.equal(s.type, 'weapon');
  assert.equal(s.system.damage, '1d4');
  assert.equal(s.system.damageType, 'slashing');
  assert.equal(s.system.agile, true);
  assert.equal(s.system.finesse, true);
  assert.equal(s.system.category, 'unarmed');
});

test('Strike — unmet predicate gives no strike', () => {
  const { strikes } = collectRuleElements([itemWith(CLAW)]);
  assert.deepEqual(strikes, []);
});

test('Strike — placeholder damage type gives no strike', () => {
  const rule = { ...CLAW, predicate: undefined, damage: { base: { damageType: '{item|flags.x}', dice: 1, die: 'd4' } } };
  const { strikes } = collectRuleElements([itemWith(rule)]);
  assert.deepEqual(strikes, []);
});
