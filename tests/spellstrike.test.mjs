// PF2E — tests/spellstrike.test.mjs
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { spellstrikeSpells } from '../scripts/spellstrike.mjs';
import { dailyPreparation } from '../scripts/spellcasting.mjs';

const spell = (id, time, traits, extra = {}) => ({ id, type: 'spell', name: id, system: { time: { value: time }, traits, ...extra } });
const ids = (list) => list.map((s) => s.id);

describe('Spellstrike spell list', () => {
  it('a 2-action attack cantrip is in; a range counts by its minimum', () => {
    const items = [spell('shock', '2', ['cantrip', 'attack']), spell('ranged', '1 to 3', ['attack'])];
    const sd = { spellcasting: { type: 'spontaneous' }, spellSlots: { 1: { value: 1, max: 1 } } };
    assert.deepEqual(ids(spellstrikeSpells(items, sd)), ['shock', 'ranged']);
  });

  it('a 3-action spell is out, even with an attack', () => {
    const items = [spell('big', '3', ['attack'])];
    assert.deepEqual(spellstrikeSpells(items, { spellcasting: { type: 'spontaneous' }, spellSlots: { 1: { value: 1 } } }), []);
  });

  it('a spell with no spell attack and no save is out', () => {
    const items = [spell('plain', '2', ['cantrip'])];
    assert.deepEqual(spellstrikeSpells(items, { spellcasting: { type: 'spontaneous' } }), []);
  });

  it('a save counts as a spell that can be used', () => {
    const items = [spell('saver', '2', [], { defense: { save: { statistic: 'reflex' } }, rank: 1 })];
    const sd = { spellcasting: { type: 'spontaneous' }, spellSlots: { 1: { value: 1 } } };
    assert.deepEqual(ids(spellstrikeSpells(items, sd)), ['saver']);
  });

  it('a prepared spell needs an unspent slot holding it', () => {
    const items = [spell('fire', '2', ['attack'], { rank: 1 })];
    const spent = { spellcasting: { type: 'prepared' }, spellSlots: { 1: { value: 1 } }, preparedSlots: { 1: [{ spellId: 'fire', expended: true }] } };
    const free = { spellcasting: { type: 'prepared' }, spellSlots: { 1: { value: 1 } }, preparedSlots: { 1: [{ spellId: 'fire', expended: false }] } };
    assert.deepEqual(spellstrikeSpells(items, spent), []);
    assert.deepEqual(ids(spellstrikeSpells(items, free)), ['fire']);
  });

  it('dailyPreparation recharges Spellstrike when it is defined', () => {
    const { systemData } = dailyPreparation({ spellstrikeSpent: true });
    assert.equal(systemData.spellstrikeSpent, false);
    assert.equal('spellstrikeSpent' in dailyPreparation({}).systemData, false);
  });
});
