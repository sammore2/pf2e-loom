import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { registerTileSupport, tileTests } from '../scripts/tile-support.mjs';
import { registerTokenConditionHooks } from '../scripts/token-conditions.mjs';
import { strikeMotion } from '../scripts/roll-engine.mjs';

const manifest = JSON.parse(readFileSync(new URL('../ruleset.json', import.meta.url), 'utf8'));

function host(docs) {
  const puts = [];
  const on = {};
  const listen = (name, fn) => { on[name] = fn; };
  globalThis.window = { Loom: {
    user: { isGM: true }, showToast() {}, LoomHooks: { on: listen }, socket: { on: listen },
    api: { get: async (url) => structuredClone(docs[url.split('?')[0]] ?? null), put: async (url, body) => { puts.push([url, body]); } },
  } };
  return { puts, on };
}

test('every item type of the packs is declared, so the server keeps it, and gear can be looted', () => {
  const db = new DatabaseSync(new URL('../packs-orc/equipment.sqlite', import.meta.url), { readOnly: true });
  const types = db.prepare('SELECT DISTINCT type FROM entries').all().map((r) => r.type);
  db.close();
  for (const type of types) assert.ok(manifest.itemTypes.includes(type) && manifest.loot.itemTypes.includes(type), type);
});

test('tile tests pass by degree of success, and passive Perception needs no dice', async (t) => {
  t.after(() => { delete globalThis.window; });
  host({ '/cast/t': { id: 't', type: 'npc', systemData: { level: 1, attributes: { ac: { value: 15 } }, perception: { mod: 6 } } } });
  const roll = (natural, total) => ({ total, terms: [{ kind: 'dice', count: 1, faces: 20, rolls: [natural] }] });
  assert.equal(tileTests.passed(roll(10, 15), 15), true);
  assert.equal(tileTests.passed(roll(20, 14), 15), true);
  assert.equal(tileTests.passed(roll(1, 16), 15), false);
  assert.deepEqual(await tileTests.roll({ testId: 'passive:perception', tokenId: 't', difficulty: 16, tag: 'x' }), { passed: true, total: 16 });
});

test('a tile that hurts a token goes through temporary Hit Points; other attributes are left to the Loom', async (t) => {
  t.after(() => { delete globalThis.window; });
  const { puts, on } = host({ '/cast/t': { id: 't', type: 'npc', systemData: { hp: { value: 20, max: 20, temp: 3 } } } });
  registerTileSupport();
  assert.equal(on.preTileAttribute({ castId: 't', attribute: 'speed', delta: -5, setTo: null }), undefined);
  assert.equal(on.preTileAttribute({ castId: 't', attribute: 'hp', delta: -8, setTo: null }), false);
  await new Promise((r) => setTimeout(r, 20));
  assert.deepEqual([puts[0][1].systemData.hp.value, puts[0][1].systemData.hp.temp], [15, 0]);
});

test('a marker put on a token reaches the sheet and keeps persistent damage', async (t) => {
  t.after(() => { delete globalThis.window; });
  const persistentDamage = [{ formula: '1d6', damageType: 'fire' }];
  const { puts, on } = host({
    '/cast/t': { id: 't', isLinked: true, actorId: 'a', statusMarkers: ['frightened'] },
    '/actors/a': { id: 'a', systemData: { conditions: { prone: true, persistentDamage } } },
  });
  registerTokenConditionHooks();
  await on['cast.updated']({ id: 't', statusMarkers: ['frightened'] });
  assert.deepEqual(puts[0], ['/actors/a', { systemData: { conditions: { persistentDamage, frightened: 1, '-=prone': null } } }]);
});

test('a Strike names the move of its 3D token', () => {
  assert.equal(strikeMotion({ range: 100, group: 'bow', traits: ['deadly-d10'] }), 'ranged');
  assert.equal(strikeMotion({ range: 30, group: 'dart', traits: ['thrown'] }), 'thrown');
  assert.equal(strikeMotion({ category: 'unarmed', traits: [] }), 'unarmed');
  assert.equal(strikeMotion({ category: 'martial', group: 'sword', traits: [], usage: { value: 'held-in-two-hands' } }), 'melee2h');
  assert.equal(strikeMotion({ category: 'martial', group: 'sword', traits: [] }), 'melee1h');
});
