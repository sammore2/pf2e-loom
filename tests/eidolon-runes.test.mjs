import test from 'node:test';
import assert from 'node:assert/strict';
import { eidolonChanges, summonerRunes } from '../scripts/eidolon.mjs';
import { prepareActorRow } from '../scripts/prepare-data.mjs';
import { buildDamage, buildStrike } from '../scripts/checks.mjs';

const worn = (name, type, runes) => ({ name, type, system: { equipped: true, runes } });
const claw = { name: 'Claw', type: 'weapon', data: { damage: '1d8', category: 'unarmed', rank: 'T', attackBonus: 0 } };
const RUNES = { attack: 2, striking: 1, ac: 1, resilient: 2 };

function eidolon(runes) {
  return prepareActorRow({ id: 'E', type: 'npc', items: [], systemData: {
    summonerId: 'S', level: 7, abilities: { str: { value: 4 }, dex: { value: 2 }, con: { value: 3 } },
    armor: { acBonus: 2, dexCap: 3 }, saves: { fortitude: { rank: 'E' } }, ...(runes ? { runes } : {}),
  } }).systemData;
}

test('summonerRunes reads the equipped handwraps of mighty blows and the worn armor only', () => {
  const items = [
    worn('Handwraps of Mighty Blows', 'equipment', { potency: 2, striking: 1 }),
    { name: 'Handwraps of Mighty Blows', type: 'equipment', system: { equipped: false, runes: { potency: 3, striking: 3 } } },
    worn('Chain Shirt', 'armor', { potency: 1, resilient: 2 }),
  ];
  assert.deepEqual(summonerRunes(items), { attack: 2, striking: 1, ac: 1, resilient: 2 });
  assert.deepEqual(summonerRunes([]), { attack: 0, striking: 0, ac: 0, resilient: 0 });
});

test('an eidolon uses its copied runes on AC, saves, Strike attack and striking dice, each once', () => {
  const plain = eidolon(null);
  const runed = eidolon(RUNES);
  assert.equal(runed.armor.value - plain.armor.value, 1);
  assert.equal(runed.saves.fortitude.total - plain.saves.fortitude.total, 2);
  assert.equal(buildStrike(runed, claw).total - buildStrike(plain, claw).total, 2);
  assert.ok(buildDamage(runed, claw).formula.startsWith('2d8'));
  assert.ok(buildDamage(plain, claw).formula.startsWith('1d8'));
});

test('eidolonChanges copies the summoner runes only when they differ', () => {
  const change = eidolonChanges({ level: 7 }, { level: 7 }, RUNES);
  assert.deepEqual(change, { runes: RUNES });
  assert.equal(eidolonChanges({ level: 7 }, { level: 7, runes: RUNES }, RUNES), null);
});
