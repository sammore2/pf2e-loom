// PF2E — tests/strike-actions.test.mjs
// Unit tests for reading the Strikes an ability tells its user to make, and the weapons they can use.
import test from 'node:test';
import assert from 'node:assert/strict';
import { readStrikes, strikeChoices, UNARMED_STRIKE } from '../scripts/strike-actions.mjs';

test('reads the Strikes of Flurry of Blows, Double Slice and Vicious Swing', () => {
  assert.deepEqual(readStrikes('<p>Make two unarmed Strikes. If both hit the same creature, combine their damage.</p>'), { count: 2, kind: 'unarmed' });
  assert.deepEqual(readStrikes('<p>You lash out at your foe with both weapons. Make two Strikes, one with each.</p>'), { count: 2, kind: '' });
  assert.deepEqual(readStrikes('<p>Make a melee Strike. This counts as two attacks for your multiple attack penalty.</p>'), { count: 1, kind: 'melee' });
});

test('skips Trigger and Requirements paragraphs and conditional sentences', () => {
  assert.equal(readStrikes('<p><strong>Trigger</strong> An enemy hits you with a melee Strike.</p>'), null);
  assert.equal(readStrikes('<p><strong>Requirements</strong> You are holding a shield.</p><p>Make a Strike.</p>').count, 1);
  assert.equal(readStrikes('When you make a melee Strike, you gain 1 temporary Hit Point.'), null);
  assert.equal(readStrikes('You need not make a Strike against the same foe.'), null);
});

test('reads links by their label and the "Strike twice" wording', () => {
  assert.deepEqual(readStrikes('<p>Make a @UUID[Compendium.pf2e.actions.Item.abc]{Strike} with it.</p>'), { count: 1, kind: '' });
  assert.deepEqual(readStrikes('<p>Strike twice with your claws.</p>'), { count: 2, kind: '' });
  assert.equal(readStrikes('<p>Nothing to strike here.</p>'), null);
});

test('chooses the weapons of a kind and falls back to all of them', () => {
  const sword = { id: 's', type: 'weapon', name: 'Sword', system: { category: 'martial', traits: [] } };
  const bow = { id: 'b', type: 'weapon', name: 'Bow', system: { category: 'martial', range: { value: '60 feet' }, traits: [] } };
  const stowed = { id: 'x', type: 'weapon', name: 'Dagger', system: { equipmentState: 'stowed', category: 'simple' } };
  const names = (list) => list.map((w) => w.name);
  assert.deepEqual(names(strikeChoices([sword, bow, stowed], [], 'melee', 'Fist')), ['Sword', 'Fist']);
  assert.deepEqual(names(strikeChoices([sword, bow, stowed], [], 'ranged', 'Fist')), ['Bow']);
  assert.deepEqual(names(strikeChoices([sword, bow], [], 'unarmed', 'Fist')), ['Fist']);
  assert.deepEqual(names(strikeChoices([sword], [], 'ranged', 'Fist')), ['Sword', 'Fist']);
  assert.deepEqual(UNARMED_STRIKE('Fist').system.category, 'unarmed');
});
