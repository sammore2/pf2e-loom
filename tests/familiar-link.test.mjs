import { test } from 'node:test';
import assert from 'node:assert/strict';
import { familiarStats, grantsFamiliar } from '../scripts/familiar.mjs';

test('grantsFamiliar accepts a granting feat and rejects an upgrade or a non-feat', () => {
  assert.equal(grantsFamiliar({ type: 'feat', name: 'Familiar' }), true);
  assert.equal(grantsFamiliar({ type: 'feat', name: 'Enhanced Familiar' }), false);
  assert.equal(grantsFamiliar({ type: 'action', name: 'Familiar' }), false);
});

test('familiarStats gives a level 4 master its familiar max HP and follows its saves', () => {
  const stats = familiarStats({ level: 4, armor: { value: 18 }, saves: { reflex: { total: 9 } } });
  assert.equal(stats.hp.max, 20);
  assert.equal(stats.level, 4);
  assert.equal(stats.ac.value, 18);
  assert.equal(stats.saves.reflex.total, 9);
  assert.equal(stats.saves.fortitude.total, 4);
});
