import { test } from 'node:test';
import assert from 'node:assert/strict';
import { alchemyChoices, hasVials, vialState } from '../scripts/alchemy.mjs';
import { dailyPreparation } from '../scripts/spellcasting.mjs';

const int = (value) => ({ abilities: { int: { value } } });

test('vial maximum is 2 + Intelligence, and a stored count stays within it', () => {
  assert.deepEqual(vialState(int(4)), { value: 6, max: 6 });
  assert.deepEqual(vialState({ ...int(4), versatileVials: 0 }), { value: 0, max: 6 });
  assert.deepEqual(vialState({ ...int(1), versatileVials: 9 }), { value: 3, max: 3 });
  assert.equal(vialState(int(-5)).max, 1);
});

test('hasVials looks for the vials or the Quick Alchemy action', () => {
  assert.equal(hasVials([{ name: 'Versatile Vials' }]), true);
  assert.equal(hasVials([{ name: 'Quick Alchemy' }]), true);
  assert.equal(hasVials([{ name: 'Fireball' }]), false);
});

test('choices respect level, the alchemical trait and formula names', () => {
  const entries = [
    { name: "Alchemist's Fire", type: 'consumable', level: 1, traits: ['alchemical', 'consumable'] },
    { name: "Alchemist's Fire (Greater)", type: 'consumable', level: 3, traits: ['alchemical'] },
    { name: 'Smoke Bomb', type: 'consumable', level: 1, traits: ['consumable'] },
    { name: 'Elixir of Life', type: 'consumable', level: 9, traits: ['alchemical'] },
    { name: 'Healing Potion', type: 'consumable', level: 2, traits: ['alchemical'] },
  ];
  assert.deepEqual(alchemyChoices(entries, 3).map((e) => e.name), ["Alchemist's Fire (Greater)", 'Healing Potion', "Alchemist's Fire"]);
  assert.deepEqual(alchemyChoices(entries, 3, ["Alchemist's Fire"]).map((e) => e.name), ["Alchemist's Fire (Greater)", "Alchemist's Fire"]);
  assert.deepEqual(alchemyChoices(entries, 3, ['Healing Potion']).map((e) => e.name), ['Healing Potion']);
});

test('daily preparation refills the vials to the maximum', () => {
  assert.equal(dailyPreparation({ ...int(2), versatileVials: 0 }).systemData.versatileVials, 4);
  assert.equal(dailyPreparation({ ...int(2) }).systemData.versatileVials, undefined);
});

test('the list of alchemical items matches the equipment pack', async () => {
  const { DatabaseSync } = await import('node:sqlite');
  const { readFileSync } = await import('node:fs');
  const index = JSON.parse(readFileSync(new URL('../scripts/alchemy-items.json', import.meta.url)));
  const rows = new DatabaseSync('packs-orc/equipment.sqlite', { readOnly: true }).prepare("select name, data from entries where type = 'consumable'").all();
  const alchemical = rows.filter((r) => {
    const { traits } = JSON.parse(r.data);
    return (Array.isArray(traits) ? traits : traits?.value || []).includes('alchemical');
  }).map((r) => r.name);
  assert.deepEqual(Object.keys(index).sort(), [...new Set(alchemical)].sort());
});
