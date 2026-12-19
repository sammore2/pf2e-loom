import test from 'node:test';
import assert from 'node:assert/strict';
import { turnStartHealing, turnStartExpiredItems } from '../scripts/turn-start.mjs';

const fastHealing = (rule = {}) => ({ name: 'Regenerating', type: 'effect', data: { rules: [{ key: 'FastHealing', value: 5, ...rule }] } });
const sd = (value, max = 20, rollOptions = []) => ({ hp: { value, max }, derived: { rollOptions } });

test('fast healing restores the highest applicable amount, capped at max', () => {
  const items = [fastHealing({ value: 3 }), fastHealing({ value: 5 })];
  assert.equal(turnStartHealing(sd(10), items), 5);
  assert.equal(turnStartHealing(sd(18), items), 2);
  assert.equal(turnStartHealing(sd(20), items), 0);
});

test('fast healing does not work at 0 HP, regeneration does', () => {
  assert.equal(turnStartHealing(sd(0), [fastHealing()]), 0);
  assert.equal(turnStartHealing(sd(0), [fastHealing({ type: 'regeneration' })]), 5);
});

test('a FastHealing rule applies only when its predicate holds, and an unevaluable value is skipped', () => {
  const gated = fastHealing({ predicate: ['self:effect:rage'] });
  assert.equal(turnStartHealing(sd(10, 20, []), [gated]), 0);
  assert.equal(turnStartHealing(sd(10, 20, ['self:effect:rage']), [gated]), 5);
  assert.equal(turnStartHealing(sd(10), [fastHealing({ value: 'nope' })]), 0);
});

test('only Quick Alchemy items expire at the start of the turn', () => {
  const quick = { id: 'q1', system: { temporary: 'quick-alchemy' } };
  const legacy = { id: 'q2', data: { temporary: 'quick-alchemy' } };
  const kept = { id: 'k1', system: { temporary: 'other' } };
  assert.deepEqual(turnStartExpiredItems([quick, kept, legacy, null]).map((i) => i.id), ['q1', 'q2']);
});
