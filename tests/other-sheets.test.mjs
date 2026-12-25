import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { readFileSync, readdirSync } from 'node:fs';
import { buildInitialCharacter, levelUpCharacter } from '../scripts/character-builder.mjs';
import { prepareActorRow } from '../scripts/prepare-data.mjs';
import { mitigationFromActor } from '../scripts/damage.mjs';
import { familiarStats } from '../scripts/familiar.mjs';
import { applyToTarget } from '../scripts/chat-card.mjs';

const pack = (name, entry) => {
  const db = new DatabaseSync(new URL(`../packs-orc/${name}.sqlite`, import.meta.url), { readOnly: true });
  const row = db.prepare('SELECT name, type, data FROM entries WHERE name = ?').get(entry);
  db.close();
  return { ...row, data: JSON.parse(row.data) };
};

test('a new character gets both feats, the ancestry size, senses and languages, and 15 gp', () => {
  const feat = (name) => ({ name, data: { level: { value: 1 } } });
  const { systemData, itemsToCreate } = buildInitialCharacter({}, { ancestryItem: pack('ancestries', 'Goblin'), classItem: pack('classes', 'Fighter'), featItems: [feat('Goblin Song'), feat('Sudden Charge')] });
  assert.deepEqual(itemsToCreate.filter((i) => i.type === 'feat').map((i) => i.name), ['Goblin Song', 'Sudden Charge']);
  assert.equal(systemData.traits.size, 'sm');
  assert.deepEqual(systemData.traits.senses, ['darkvision']);
  assert.deepEqual(systemData.details.languages, ['common', 'goblin']);
  assert.equal(systemData.currency.gp, 15);
});

test('from +4 on it takes two boosts to raise an attribute', () => {
  const up = (sd, level) => levelUpCharacter({ ...sd, level }, { boosts: ['str', 'dex'] }).systemData;
  const five = up({ abilities: { str: { value: 4 }, dex: { value: 3 } } }, 4);
  assert.deepEqual([five.abilities.str.value, five.abilities.dex.value], [4, 4]);
  const ten = up(five, 9);
  assert.deepEqual([ten.abilities.str.value, ten.abilities.dex.value], [5, 4]);
});

test('a level up heals only what the level gives, whatever maximum was stored', () => {
  const { systemData } = levelUpCharacter({ level: 4, abilities: { con: { value: 2 } }, hp: { value: 20, max: 10 } }, { classItem: pack('classes', 'Fighter'), ancestryItem: pack('ancestries', 'Human') });
  assert.equal(systemData.hp.value, 32);
});

test('hazards and vehicles from the compendium keep saves, immunities and resistances', () => {
  const sd = prepareActorRow({ type: 'vehicle', systemData: pack('vehicles', 'Firefly').data, items: [] }).systemData;
  assert.equal(sd.saves.fortitude.total, 12);
  const mitigation = mitigationFromActor(sd);
  assert.ok(mitigation.immunities.includes('critical-hits'));
  assert.equal(mitigation.resistances.electricity, 10);
});

test('damage to a vehicle takes off its Hardness', async (t) => {
  t.after(() => { delete globalThis.window; });
  const puts = [];
  const doc = { id: 'v', type: 'vehicle', name: 'V', systemData: pack('vehicles', 'Firefly').data };
  globalThis.window = { Loom: { showToast() {}, api: { get: async (u) => (u.startsWith('/actors/v') ? structuredClone(doc) : null), put: async (u, b) => { puts.push(b); } } } };
  await applyToTarget('v', { amount: 12, damageType: 'fire' });
  assert.equal(puts[0].systemData.hp.value, 53);
});

test('a familiar uses its master\'s casting attribute, or Charisma', () => {
  const abilities = { int: { value: 4 }, cha: { value: 1 }, dex: { value: 3 } };
  assert.equal(familiarStats({ level: 3, abilities, spellcasting: { attribute: 'int', rank: 'T' } }).skills.stealth.total, 7);
  assert.equal(familiarStats({ level: 3, abilities }).perception.total, 4);
});

test('no sheet handles its own data-action clicks: the window sends them to onAction already', () => {
  const dir = new URL('../scripts/', import.meta.url);
  for (const file of readdirSync(dir).filter((f) => /-(sheet|dialog)\.mjs$/.test(f) || f === 'gm-tools-sheet.mjs')) {
    const text = readFileSync(new URL(file, dir), 'utf8');
    assert.doesNotMatch(text, /addEventListener\('click'[^;]*\n[^;]*closest\('\[data-action\]'\)/, file);
    if (/extends LoomHandlebarsMixin/.test(text)) assert.match(text, /static PARTS/, file);
  }
});
