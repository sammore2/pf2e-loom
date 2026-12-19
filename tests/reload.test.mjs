// PF2E — tests/reload.test.mjs
// Unit tests for reloadState: the loaded rounds of a reloading weapon.
import test from 'node:test';
import assert from 'node:assert/strict';
import { reloadState } from '../scripts/reload.mjs';

const crossbow = { id: 'xb', system: { reload: { value: '1' }, ammo: { capacity: 3 } } };

test('reloadState', async (t) => {
  await t.test('a weapon without reload has no state', () => {
    assert.equal(reloadState({ id: 'sw', system: {} }, {}), null);
  });

  await t.test('defaults to full and reads the stored count', () => {
    assert.deepEqual(reloadState(crossbow, {}), { cost: '1', capacity: 3, loaded: 3 });
    assert.equal(reloadState(crossbow, { weaponLoads: { xb: 1 } }).loaded, 1);
  });

  await t.test('clamps a stored count into the capacity', () => {
    assert.equal(reloadState(crossbow, { weaponLoads: { xb: 9 } }).loaded, 3);
    assert.equal(reloadState(crossbow, { weaponLoads: { xb: -2 } }).loaded, 0);
  });
});
