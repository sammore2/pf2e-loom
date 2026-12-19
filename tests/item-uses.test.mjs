import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { readTrigger, recordUse, usePeriod, usesLeft } from '../scripts/item-uses.mjs';

describe('item uses', () => {
  it('spends a daily use until the rest count changes', () => {
    const freq = { max: 1, per: 'day' };
    const saved = recordUse(freq, undefined, { sd: { restCount: 2 } });
    assert.deepEqual(usesLeft(freq, saved, { sd: { restCount: 2 } }), { left: 0, max: 1 });
    assert.deepEqual(usesLeft(freq, saved, { sd: { restCount: 3 } }), { left: 1, max: 1 });
  });

  it('a per-turn use is fresh on another turn and untracked out of combat', () => {
    const freq = { max: 1, per: 'turn' };
    const saved = recordUse(freq, undefined, { turnKey: 'c:a:1' });
    assert.deepEqual(usesLeft(freq, saved, { turnKey: 'c:a:1' }), { left: 0, max: 1 });
    assert.deepEqual(usesLeft(freq, saved, { turnKey: 'c:a:2' }), { left: 1, max: 1 });
    assert.equal(usesLeft(freq, saved, {}), null);
    assert.equal(usePeriod('round', {}), null);
  });

  it('a ten-minute use comes back after ten minutes', () => {
    const freq = { max: 1, per: 'PT10M' };
    const saved = recordUse(freq, undefined, { now: 1000 });
    assert.deepEqual(saved, { stamp: 'time', used: 1, at: 1000 });
    assert.deepEqual(usesLeft(freq, saved, { now: 1599 }), { left: 0, max: 1 });
    assert.deepEqual(usesLeft(freq, saved, { now: 1600 }), { left: 1, max: 1 });
    assert.equal(usePeriod('PT10M', {}), null);
  });

  it('reads the trigger from the compendium text', () => {
    assert.equal(readTrigger({ system: { description: { value: '<p><strong>Trigger</strong> An enemy hits you...</p><p>Effect</p>' } } }), 'An enemy hits you...');
    assert.equal(readTrigger({ system: { descriptionSource: '<p>@UUID[Compendium.x]{Out} <strong>Trigger</strong> <em>You</em> <a>see</a> <b>@UUID[Compendium.a.b]{Lbl}</b>.</p>' } }), 'You see Lbl.');
    assert.equal(readTrigger({ system: { description: { value: `<p><strong>Trigger</strong> ${'a'.repeat(200)}</p>` } } }).length, 160);
    assert.equal(readTrigger({ system: {} }), '');
  });
});
