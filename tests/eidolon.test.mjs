import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { eidolonChanges, parseEidolon } from '../scripts/eidolon.mjs';
import { prepareActorRow } from '../scripts/prepare-data.mjs';
import { buildDamage, buildStrike } from '../scripts/checks.mjs';

test('every eidolon type of the compendium yields builds, an attack, skills and abilities', () => {
  const db = new DatabaseSync(new URL('../packs-orc/class-features.sqlite', import.meta.url).pathname.replace(/^\/(\w:)/, '$1'), { readOnly: true });
  const rows = db.prepare("select name, data from entries where name like '% Eidolon'").all();
  assert.equal(rows.length, 13);
  for (const { name, data } of rows) {
    const e = parseEidolon(JSON.parse(data).description.value);
    assert.equal(e.builds.length, 2, name);
    for (const b of e.builds) {
      assert.equal(Object.keys(b.abilities).length, 6, name);
      assert.equal(Math.max(b.abilities.str.value, b.abilities.dex.value), 4, name);
    }
    assert.ok(e.attacks.length && e.skills.length === 2, name);
    assert.deepEqual(e.abilities.map((a) => a.level), [1, 7, 17], name);
  }
});

test('an eidolon is computed from its level and copies only what differs from its summoner', () => {
  const eidolon = prepareActorRow({ id: 'E', type: 'npc', items: [], systemData: {
    summonerId: 'S', sharedDC: 24, level: 7, abilities: { str: { value: 4 }, dex: { value: 2 }, con: { value: 3 } }, armor: { acBonus: 2, dexCap: 3 },
  } });
  const claw = { name: 'Claw', type: 'weapon', data: { damage: '1d8', category: 'unarmed', rank: 'T', attackBonus: 0 } };
  assert.equal(eidolon.systemData.armor.value, 10 + 2 + 2 + 9);
  assert.equal(eidolon.systemData.spellcasting.dc, 24);
  assert.equal(buildStrike(eidolon, claw).total, 4 + 7 + 4);
  assert.equal(buildDamage(eidolon, claw).formula, '1d8 + 6');

  const summoner = { level: 7, hp: { value: 30, max: 60, temp: 0 }, spellcasting: { dc: 24 }, skills: { arcana: { rank: 'E' } } };
  const change = eidolonChanges(summoner, { level: 7, sharedDC: 24, hp: { value: 50, max: 60, temp: 0 }, skills: { arcana: { rank: 'T' }, stealth: { rank: 'E' } } });
  assert.deepEqual(change, { hp: { value: 30 }, skills: { arcana: { rank: 'E' } } });
  assert.equal(eidolonChanges(summoner, { ...summoner, sharedDC: 24 }), null);
});
