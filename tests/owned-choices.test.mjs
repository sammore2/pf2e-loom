// PF2E — tests/owned-choices.test.mjs
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { applyChoices, pendingChoices } from '../scripts/choice-sets.mjs';
import { buildDamage } from '../scripts/checks.mjs';

const weapon = (id, name, system = {}) => ({ id, name, type: 'weapon', system: { damage: '1d6', traits: [], ...system } });
const choiceItem = (choices, flag = 'pick') => ({ name: 'Pick', system: { rules: [{ key: 'ChoiceSet', flag, choices }] } });

describe('owned choices', () => {
  it('lists only the owned weapons, by id and name', () => {
    const items = [weapon('w1', 'Longsword'), { id: 'a1', name: 'Chain Mail', type: 'armor', system: {} }, weapon('w2', 'Dagger')];
    for (const choices of [{ ownedItems: true, types: ['weapon'] }, { attacks: true }]) {
      const [pending] = pendingChoices(choiceItem(choices), { items, sd: {} });
      assert.deepEqual(pending.choices, [{ label: 'Longsword', value: 'w1' }, { label: 'Dagger', value: 'w2' }]);
    }
  });

  it('needs the actor: without it the object forms give nothing', () => {
    assert.deepEqual(pendingChoices(choiceItem({ ownedItems: true })), []);
    assert.deepEqual(pendingChoices(choiceItem({ config: 'skills' })), []);
  });

  it('filters the weapons by the predicate on each one', () => {
    const predicate = [{ or: ['item:base:sickle', 'item:group:axe'] }, { not: 'item:trait:consumable' }];
    const items = [
      weapon('s', 'Sickle'),
      weapon('ba', 'Battle Axe', { group: 'axe' }),
      weapon('sw', 'Sword', { group: 'sword' }),
      weapon('ha', 'Hand Axe', { group: 'axe', traits: ['consumable'] }),
    ];
    const [pending] = pendingChoices(choiceItem({ ownedItems: true, predicate, types: ['weapon'] }), { items, sd: {} });
    assert.deepEqual(pending.choices.map((c) => c.value), ['s', 'ba']);
  });

  it('offers the skills whose rank passes the predicate', () => {
    const item = choiceItem({ config: 'skills', predicate: ['skill:{choice|value}:rank:0'] }, 'skill');
    const [pending] = pendingChoices(item, { sd: { skills: { acrobatics: { rank: 'T' }, arcana: { rank: 'U' } } } });
    assert.equal(pending.choices.length, 15);
    assert.deepEqual(pending.choices[0], { label: 'Arcana', value: 'arcana' });
    assert.ok(!pending.choices.some((c) => c.value === 'acrobatics'));
  });

  it('ignores a filter it does not support', () => {
    assert.deepEqual(pendingChoices(choiceItem({ filter: ['x'] }), { items: [weapon('w1', 'Longsword')], sd: {} }), []);
  });

  it('a picked weapon gets the effect on its own damage only', () => {
    const sword = weapon('wA', 'Longsword', { damage: '1d8' });
    const other = weapon('wB', 'Dagger', { damage: '1d4' });
    const effect = {
      name: 'Sharpen',
      type: 'effect',
      system: {
        rules: [
          { key: 'ChoiceSet', flag: 'weapon', choices: { ownedItems: true, types: ['weapon'] } },
          { key: 'FlatModifier', selector: '{item|flags.system.rulesSelections.weapon}-damage', value: 2, type: 'item' },
        ],
      },
    };
    const [pending] = pendingChoices(effect, { items: [sword, other], sd: {} });
    const picked = applyChoices(effect, { [pending.flag]: 'wA' }, effect.name);
    const actor = { systemData: {}, items: [sword, other, { id: 'fx', name: 'Sharpen', type: 'effect', system: picked.system }] };
    assert.equal(buildDamage(actor, sword).formula, '1d8 + 2');
    assert.equal(buildDamage(actor, other).formula, '1d4');
  });
});