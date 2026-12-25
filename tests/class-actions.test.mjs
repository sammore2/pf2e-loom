import test from 'node:test';
import assert from 'node:assert/strict';
import { classActionOptions, classEffectItem } from '../scripts/class-actions.mjs';

test('Overdrive gives crafting DC and outcome values from Intelligence and level', () => {
  const sd = { level: 7, abilities: { int: { value: 4 } } };
  const result = classActionOptions({ name: 'Overdrive' }, sd);
  assert.equal(result.check.skill, 'crafting');
  assert.deepEqual(result.options.map((o) => o.value), [6, 4, 1]);
});

test('Exploit Vulnerability gives 2 plus half the level for Personal Antithesis and Mortal Weakness', () => {
  const result = classActionOptions({ name: 'Exploit Vulnerability' }, { level: 5 });
  assert.equal(result.check, null);
  assert.equal(result.options[0].key, 'personalAntithesis');
  assert.equal(result.options[0].value, 4);
  assert.equal(result.options[1].key, 'mortalWeakness');
  assert.equal(result.options[1].value, 4);
});

test('unrelated items get no class action', () => {
  assert.equal(classActionOptions({ name: 'Fireball' }, { level: 5 }), null);
});
