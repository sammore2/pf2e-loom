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

test('Arcane Cascade, Unleash Psyche, Devise a Strategem, and Taunt generate class effects', () => {
  const cascade = classActionOptions({ name: 'Arcane Cascade' }, { level: 7 });
  assert.equal(cascade.options[0].value, 2);
  assert.equal(cascade.options[0].type, 'status');

  const psyche = classActionOptions({ name: 'Unleash Psyche' }, { level: 5 });
  assert.equal(psyche.options[0].value, 6);
  const effect = classEffectItem('Unleash Psyche', psyche.options[0]);
  assert.equal(effect.data.rules[0].selector, 'spell-damage');
  assert.equal(effect.data.rules[0].type, 'status');

  const strat = classActionOptions({ name: 'Devise a Strategem' }, { level: 3, abilities: { int: { value: 4 } } });
  assert.equal(strat.options[0].value, 4);

  const taunt = classActionOptions({ name: 'Taunt' }, { level: 1 });
  assert.equal(taunt.options[0].value, -1);

  const immanence = classActionOptions({ name: 'Shift Immanence' }, { level: 9 });
  assert.equal(immanence.options[0].value, 3);

  const curse = classActionOptions({ name: 'Cursebound' }, { level: 1 });
  assert.deepEqual(curse.options.map((o) => o.value), [-1, -2, -3, -4]);
});

test('unrelated items get no class action', () => {
  assert.equal(classActionOptions({ name: 'Fireball' }, { level: 5 }), null);
});
