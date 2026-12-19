// PF2E — tests/rule-suboptions.test.mjs
// Toggleable RollOption rules with suboptions: the chosen value, the on/off state and mergeable rules.
import test from 'node:test';
import assert from 'node:assert/strict';
import { collectRuleElements } from '../scripts/rule-elements.mjs';

const item = (id, name, rules) => ({ id, name, type: 'feat', system: { rules } });
const actionCost = (suboptions, extra = {}) => ({
  key: 'RollOption', option: 'action-cost', toggleable: true, alwaysActive: true, suboptions, ...extra,
});
const ONE_TWO = [{ label: 'PF2E.OneAction', value: '1' }, { label: 'PF2E.TwoActions', value: '2' }];

test('an always-active toggle with suboptions defaults to the first one', () => {
  const result = collectRuleElements([item('spell', 'Spell', [actionCost(ONE_TWO)])], [], { rollOptions: {}, rollSuboptions: {} });
  assert.deepEqual(result.toggles, [{
    option: 'action-cost',
    label: 'Spell',
    active: true,
    alwaysActive: true,
    suboptions: [
      { value: '1', label: 'One Action', selected: true },
      { value: '2', label: 'Two Actions', selected: false },
    ],
  }]);
  assert.ok(result.rollOptions.includes('action-cost'));
  assert.ok(result.rollOptions.includes('action-cost:1'));
  assert.ok(!result.rollOptions.includes('action-cost:2'));
});

test('the stored suboption is the one added when chosen', () => {
  const result = collectRuleElements([item('spell', 'Spell', [actionCost(ONE_TWO)])], [], { rollOptions: {}, rollSuboptions: { 'action-cost': '2' } });
  assert.equal(result.toggles[0].suboptions.find((s) => s.selected).value, '2');
  assert.ok(result.rollOptions.includes('action-cost:2'));
  assert.ok(!result.rollOptions.includes('action-cost:1'));
});

test('a toggle that is off adds no options, but is still listed', () => {
  const rule = actionCost(ONE_TWO, { alwaysActive: false });
  const result = collectRuleElements([item('spell', 'Spell', [rule])], [], { rollOptions: {}, rollSuboptions: { 'action-cost': '2' } });
  assert.equal(result.toggles[0].active, false);
  assert.equal(result.toggles[0].alwaysActive, false);
  assert.equal(result.toggles[0].suboptions.find((s) => s.selected).value, '2');
  assert.ok(!result.rollOptions.some((o) => o.startsWith('action-cost')));
});

test('a FlatModifier predicated on a suboption applies only with that suboption', () => {
  const spell = item('spell', 'Spell', [actionCost(ONE_TWO)]);
  const bonus = item('bonus', 'Bonus', [{ key: 'FlatModifier', selector: 'damage', value: 2, predicate: ['action-cost:2'], label: 'Bonus' }]);
  const one = collectRuleElements([spell, bonus], [], { rollOptions: {}, rollSuboptions: {} });
  const two = collectRuleElements([spell, bonus], [], { rollOptions: {}, rollSuboptions: { 'action-cost': '2' } });
  assert.equal(one.modifiers.length, 0);
  assert.equal(two.modifiers.length, 1);
  assert.equal(two.modifiers[0].value, 2);
});

test('mergeable rules for the same option give one toggle with both suboptions', () => {
  const first = item('a', 'First', [actionCost([{ label: 'PF2E.OneAction', value: '1' }], { mergeable: true })]);
  const second = item('b', 'Second', [actionCost([{ label: 'PF2E.TwoActions', value: '2' }, { label: 'PF2E.OneAction', value: '1' }], { mergeable: true })]);
  const result = collectRuleElements([first, second], [], { rollOptions: {}, rollSuboptions: {} });
  assert.equal(result.toggles.length, 1);
  assert.deepEqual(result.toggles[0].suboptions.map((s) => s.value), ['1', '2']);
});
