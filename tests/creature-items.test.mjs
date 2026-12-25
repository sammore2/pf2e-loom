import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { convertActor, convertAttack } from '../tools/build-creature-items.mjs';
import { embeddedItems, registerCreatureHooks, strikeItems, unpackCreature } from '../scripts/creature-items.mjs';
import { prepareActorRow } from '../scripts/prepare-data.mjs';
import { buildDamage, buildStrike } from '../scripts/checks.mjs';
import { readItemMechanics } from '../scripts/item-actions.mjs';
import { consumeSpellResource, dailyPreparation, validateSpellCast } from '../scripts/spellcasting.mjs';
import { normalizeItemData, readDescription } from '../scripts/utils.mjs';

const creature = (name, pack = 'pathfinder-monster-core') => {
  const db = new DatabaseSync(new URL(`../packs-orc/${pack}.sqlite`, import.meta.url), { readOnly: true });
  const row = db.prepare('SELECT id, name, type, data FROM entries WHERE name = ?').get(name);
  db.close();
  return { id: row.id, name: row.name, type: row.type, systemData: JSON.parse(row.data) };
};

test('a compendium creature has its attacks, its skills as printed and abilities with buttons', () => {
  const row = prepareActorRow(creature('Goblin Warrior'));
  const strikes = strikeItems(row.items);
  assert.deepEqual(strikes.map((i) => [i.name, i.type, buildStrike(row, i).total]), [['Dogslicer', 'melee', 7], ['Shortbow', 'melee', 7]]);
  assert.equal(buildStrike(row, strikes[0], { attackIndex: 1 }).total, 3);
  assert.deepEqual([buildDamage(row, strikes[0]).formula, buildDamage(row, strikes[0]).damageType], ['1d6', 'slashing']);
  assert.equal(buildDamage(row, strikes[1], { critical: true }).formula, '2 * (1d6) + 1d10');
  const yamaraj = prepareActorRow(creature('Yamaraj'));
  assert.equal(yamaraj.systemData.skills.athletics.total, 38);
  const drinker = yamaraj.items.find((i) => i.name === 'Lightning Drinker');
  assert.deepEqual(readItemMechanics(yamaraj, drinker).damages.map((d) => [d.formula, d.type]), [['2d12', 'electricity']]);
});

test('the numbers of a stat block already count its gear, and its options start as the source has them', () => {
  assert.equal(prepareActorRow(creature('Grandmaster', 'pathfinder-npc-core')).systemData.armor.value, 40);
  const golem = creature('Golem', 'pathfinder-monster-core-2');
  assert.equal(prepareActorRow(golem).systemData.perception.total, 16);
  golem.systemData.rollOptions = { rested: false };
  assert.equal(prepareActorRow(golem).systemData.perception.total, 14);
});

test('each damage of an attack keeps its own type, and persistent damage is apart', () => {
  const data = convertAttack({
    bonus: { value: 12 }, traits: { value: ['agile', 'deadly-2d8'] }, attackEffects: { value: ['improved-grab'] },
    damageRolls: { a: { damage: '2d6 + 4', damageType: 'slashing' }, b: { damage: '1d6', damageType: 'fire' }, c: { damage: '1d4', damageType: 'bleed', category: 'persistent' }, d: { damage: '2', damageType: 'acid', category: 'splash' } },
  }, new Map());
  assert.deepEqual(data.attackEffects, ['Improved Grab']);
  const dmg = buildDamage({ type: 'npc', systemData: {}, items: [] }, { id: 'x', name: 'Claw', type: 'melee', data }, { critical: true });
  assert.equal(dmg.formula, '2 * (2d6+4) + 2d8 + 2');
  assert.deepEqual(dmg.extra, [{ type: 'fire', formula: '2 * (1d6)' }]);
  assert.deepEqual(dmg.persistent, [{ formula: '1d4', type: 'bleed' }]);
});

test('a creature casts with its printed DC, and its innate spells run out until it rests', () => {
  const row = prepareActorRow(creature('Yamaraj'));
  const spell = row.items.find((i) => i.name === 'Chain Lightning');
  assert.equal(row.systemData.extraSpellcasting.find((e) => e.id === spell.data.entryId).dc, 44);
  assert.deepEqual([spell.data.castRank, spell.data.uses], [8, 3]);
  let sd = row.systemData;
  for (let i = 0; i < 3; i++) sd = consumeSpellResource(sd, spell).systemData;
  assert.equal(validateSpellCast(sd, spell).reason, 'no-uses');
  assert.ok(validateSpellCast(dailyPreparation(sd).systemData, spell).canCast);
});

test('text of a book without the ORC License stays out', () => {
  const item = (publication) => ({ name: 'X', type: 'action', system: { description: { value: '<p>text</p>' }, publication } });
  const doc = (license, items = []) => ({ items, system: { details: { publication: { license, title: 'Book' } } } });
  assert.equal(convertActor(doc('OGL'), {}), null);
  const { embeddedItems: out } = convertActor(doc('ORC', [item({ license: 'OGL', title: 'Old Book' }), item({ license: 'OGL', title: '' })]), {});
  assert.deepEqual(out.map((i) => i.data.description), ['', '<p>text</p>']);
});

test('the client that made the actor turns the list into items once, and clears it from the token too', async (t) => {
  t.after(() => { delete globalThis.window; });
  const calls = [];
  const hooks = {};
  const api = {
    post: async (u, b) => { calls.push(['post', u, b.name]); },
    put: async (u, b) => { calls.push(['put', u, b.systemData]); },
    get: async () => [{ id: 'c1', systemData: { embeddedItems: [] } }, { id: 'c2', systemData: {} }],
  };
  globalThis.window = { Loom: { api, user: { id: 'other' }, LoomHooks: { on: (name, fn) => { hooks[name] = fn; } } } };
  registerCreatureHooks();
  const actor = { id: 'a', ownership: '{"gm":3}', systemData: { embeddedItems: [{ name: 'Jaws', type: 'melee', data: {} }, { name: 'Bark', type: 'action', data: {} }] } };
  hooks['actor.created'](actor);
  assert.equal(calls.length, 0);
  assert.deepEqual(await Promise.all([unpackCreature(actor), unpackCreature(actor)]), [true, false]);
  const drop = { '-=embeddedItems': null };
  assert.deepEqual(calls, [['post', '/actors/a/items', 'Jaws'], ['post', '/actors/a/items', 'Bark'], ['put', '/actors/a', drop], ['put', '/cast/c1', drop]]);
  assert.deepEqual(embeddedItems(actor.systemData).map((i) => i.id), ['embedded-0', 'embedded-1']);
});

test('an ability dropped on a sheet keeps its roll buttons, and its text reads clean', () => {
  const text = '<p>It deals @Damage[2d6[fire]] damage and @Damage[1d4[persistent,bleed]]{1d4 bleed}.</p>';
  const data = normalizeItemData({ description: { value: text } }, 'action');
  assert.equal(readItemMechanics({ systemData: {} }, { type: 'action', data }).damages.length, 2);
  assert.equal(readDescription(text), 'It deals 2d6 fire damage and 1d4 bleed.');
});
