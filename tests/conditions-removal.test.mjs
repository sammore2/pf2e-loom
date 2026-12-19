import test from 'node:test';
import assert from 'node:assert/strict';
import { withRemovedConditions } from '../scripts/utils.mjs';

test('withRemovedConditions names removed keys as -=key and keeps the rest', () => {
  const before = { dying: 1, frightened: 2 };
  const after = { frightened: 2, hidden: true };
  assert.deepEqual(withRemovedConditions(before, after), { frightened: 2, hidden: true, '-=dying': null });
});
