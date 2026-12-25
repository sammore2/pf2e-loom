import test from 'node:test';
import assert from 'node:assert/strict';
import { COMPANIONS, CONSTRUCT, companionMaxHp, companionStats, growthOf } from '../scripts/companion-data.mjs';
import { prepareActorRow } from '../scripts/prepare-data.mjs';
import { buildDamage, buildStrike } from '../scripts/checks.mjs';

test('owned feats decide how far each companion has grown', () => {
  assert.deepEqual(growthOf('Animal Companion', ['Animal Companion']), { stage: 0, specializations: 0 });
  assert.deepEqual(growthOf('Animal Companion', ['Mature Animal Companion (Druid)', 'Incredible Companion (Druid)']), { stage: 2, specializations: 0 });
  assert.deepEqual(growthOf('Animal Companion', ['Mature Beastmaster Companion']), { stage: 1, specializations: 0 });
  assert.deepEqual(growthOf('Faithful Steed', ['Auspicious Mount']), { stage: 3, specializations: 1 });
  assert.deepEqual(growthOf('Prototype Companion', ['Mature Beastmaster Companion']), { stage: 0, specializations: 0 });
});

test('companions grow as the rules say', () => {
  const young = companionStats(COMPANIONS.Wolf);
  assert.equal(young.damage('d8'), '1d8');
  assert.equal(companionMaxHp(COMPANIONS.Wolf, young.abilities.con, 1), 14);

  const tracker = companionStats(COMPANIONS.Wolf, { stage: 3, path: 'savage', specs: ['Tracker'] });
  assert.deepEqual(tracker.abilities, { str: 5, dex: 6, con: 4, int: -2, wis: 4, cha: 0 });
  assert.equal(tracker.damage('d8'), '3d8 + 6');
  assert.equal(tracker.skills.survival, 3);
  assert.equal(tracker.skills.athletics, 2);

  const paragon = companionStats(CONSTRUCT, { stage: 3 });
  assert.deepEqual(paragon.abilities, { str: 7, dex: 7, con: 6, int: -4, wis: 5, cha: 0 });
  assert.equal(paragon.damage('d8'), '3d8 + 4');
});

test('a companion adds its own attributes and level to its Strikes', () => {
  const wolf = prepareActorRow({ id: 'W', type: 'npc', items: [], systemData: { masterId: 'M', level: 4, abilities: { str: { value: 3 }, dex: { value: 4 } } } });
  const jaws = { name: 'Jaws', type: 'weapon', data: { damage: '2d8', category: 'unarmed', rank: 'T', finesse: true, attackBonus: 0 } };
  assert.equal(buildStrike(wolf, jaws).total, 4 + 4 + 2);
  assert.equal(buildDamage(wolf, jaws).formula, '2d8 + 3');
});

test('a companion typed in from another book grows like the others; a missing number is refused', async () => {
  const { customCompanion, companionMaxHp, companionStats } = await import('../scripts/companion-data.mjs');
  const form = { name: 'Raptor', str: '2', dex: '3', con: '1', int: '-4', wis: '2', cha: '0', hp: '6', skill: 'Stealth', speed: '40 feet', attack: 'Claw', die: 'd6', damageType: 'slashing', traits: 'Agile, finesse' };
  const base = customCompanion(form);
  assert.deepEqual(base.attacks, [['Claw', 'd6', 'slashing', ['agile', 'finesse']]]);
  assert.equal(companionMaxHp(base, 1, 2), 20);
  assert.equal(companionStats(base, { stage: 1 }).abilities.dex, 4);
  assert.equal(companionStats(base, { stage: 1 }).skills.stealth, 2);
  assert.equal(customCompanion({ ...form, wis: '' }), null);
  assert.equal(customCompanion({ ...form, die: 'd7' }), null);
  assert.equal(customCompanion({ ...form, skill: 'constructor' }).skill, '');
});
