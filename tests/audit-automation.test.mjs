import test from 'node:test';
import assert from 'node:assert/strict';
import { DatabaseSync } from 'node:sqlite';
import { prepareActorRow } from '../scripts/prepare-data.mjs';
import { buildDamage, buildStrike } from '../scripts/checks.mjs';
import { normalizeItemData } from '../scripts/utils.mjs';
import { applyIncomingDamage, mitigationFromActor } from '../scripts/damage.mjs';
import { tickTurnEndConditions } from '../scripts/conditions.mjs';

// Real compendium entries, dropped on a sheet the way the sheet does it
function entry(pack, name, extra = {}) {
  const db = new DatabaseSync(new URL(`../packs-orc/${pack}.sqlite`, import.meta.url), { readOnly: true });
  const row = db.prepare("SELECT id, name, type, data FROM entries WHERE name = ? AND type != 'action'").get(name);
  db.close();
  assert.ok(row, `${name} is in ${pack}`);
  return { id: row.id, name: row.name, type: row.type, data: { ...normalizeItemData(JSON.parse(row.data), row.type), ...extra } };
}

function character({ level = 1, str = 0, dex = 0, con = 0, int = 0, items = [], ...rest } = {}) {
  const abilities = Object.fromEntries(Object.entries({ str, dex, con, int, wis: 0, cha: 0 }).map(([k, value]) => [k, { value }]));
  return prepareActorRow({ id: 'a', name: 'A', type: 'character', systemData: { level, abilities, ...rest }, items });
}

test('a rogue sneak attacks an off-guard target with the dice of its level, with a finesse weapon only', () => {
  const items = [entry('classes', 'Rogue'), entry('class-features', 'Sneak Attack')];
  const rapier = entry('equipment', 'Rapier');
  const club = entry('equipment', 'Club');
  const roll = (weapon, opts) => buildDamage(character({ level: 5, items: [...items, weapon], ...opts }), weapon).formula;
  assert.match(roll(rapier, { rollOptions: { offGuard: true } }), /2d6/);
  assert.doesNotMatch(roll(rapier), /2d6/);
  assert.doesNotMatch(roll(club, { rollOptions: { offGuard: true } }), /2d6/);
});

test('a thief adds Dexterity to finesse melee damage', () => {
  const rapier = entry('equipment', 'Rapier');
  assert.equal(buildDamage(character({ dex: 4, items: [entry('classes', 'Rogue'), entry('class-features', 'Thief'), rapier] }), rapier).formula, '1d6 + 4');
});

test('runes of a weapon reach the attack, the dice and a separate roll per damage type', () => {
  const sword = entry('equipment', 'Longsword', { runes: { potency: 2, striking: 1, property: 'flaming, wounding' } });
  const actor = character({ level: 5, str: 4, items: [entry('classes', 'Fighter'), sword] });
  const plain = entry('equipment', 'Longsword');
  assert.equal(buildStrike(actor, sword).total - buildStrike(actor, plain).total, 2);
  const damage = buildDamage(actor, sword);
  assert.equal(damage.formula, '2d8 + 4');
  assert.deepEqual(damage.extra, [{ type: 'fire', formula: '1d6' }]);
  assert.deepEqual(damage.persistent, [{ formula: '1d6', type: 'bleed' }]);
});

test('deadly and fatal add their dice on a critical hit only', () => {
  const bow = entry('equipment', 'Longbow');
  const pick = entry('equipment', 'Pick');
  const actor = character({ items: [entry('classes', 'Fighter'), bow, pick] });
  assert.equal(buildDamage(actor, bow).formula, '1d8');
  assert.equal(buildDamage(actor, bow, { critical: true }).formula, '2 * (1d8) + 1d10');
  assert.equal(buildDamage(actor, pick, { critical: true }).formula, '2 * (1d10) + 1d10');
});

test('Weapon Specialization adds damage by proficiency rank', () => {
  const sword = entry('equipment', 'Longsword');
  assert.equal(buildDamage(character({ level: 7, items: [entry('classes', 'Fighter'), entry('class-features', 'Weapon Specialization'), sword] }), sword).formula, '1d8 + 2');
});

test('worn armor: its penalty lowers Strength and Dexterity skills only, and Strength removes it', () => {
  const plate = entry('equipment', 'Full Plate', { equipped: true });
  const bare = character().systemData;
  const weak = character({ items: [plate] }).systemData;
  assert.equal(weak.skills.stealth.total, bare.skills.stealth.total - 3);
  assert.equal(weak.skills.arcana.total, bare.skills.arcana.total);
  assert.equal(weak.derived.landSpeed, 15);
  const strong = character({ str: 4, items: [plate] }).systemData;
  assert.equal(strong.skills.stealth.total, bare.skills.stealth.total);
  assert.equal(strong.derived.landSpeed, 20);
});

test('armor runes raise AC and saves', () => {
  const armor = (runes) => character({ items: [entry('equipment', 'Leather Armor', { equipped: true, runes })] }).systemData;
  assert.equal(armor({ potency: 2 }).armor.value - armor({}).armor.value, 2);
  assert.equal(armor({ resilient: 1 }).saves.will.total - armor({}).saves.will.total, 1);
});

test('Toughness, Fleet and Untrained Improvisation change Hit Points, Speed and untrained skills', () => {
  const base = [entry('classes', 'Fighter'), entry('ancestries', 'Human')];
  const before = character({ level: 7, items: base, skills: { athletics: { rank: 'E' }, arcana: { rank: 'U' } } }).systemData;
  const after = character({ level: 7, items: [...base, entry('feats', 'Toughness'), entry('feats', 'Fleet'), entry('feats', 'Untrained Improvisation')], skills: { athletics: { rank: 'E' }, arcana: { rank: 'U' } } }).systemData;
  assert.equal(after.hp.max, before.hp.max + 7);
  assert.equal(after.derived.landSpeed, before.derived.landSpeed + 5);
  assert.equal(after.skills.arcana.total, before.skills.arcana.total + 7);
  assert.equal(after.skills.athletics.total, before.skills.athletics.total);
});

test('resistances of a compendium creature and of the sheet count, by type and by group', () => {
  const creature = prepareActorRow({ type: 'npc', systemData: { attributes: { hp: { value: 30, max: 30 }, immunities: [{ type: 'poison' }], resistances: [{ type: 'physical', value: 5 }], weaknesses: [{ type: 'fire', value: 3 }] }, traits: { resistances: ['cold 4'] } }, items: [] });
  const mitigation = mitigationFromActor(creature.systemData);
  const taken = (amount, damageType) => applyIncomingDamage(creature.systemData, { amount, damageType, mitigation }).report.effective;
  assert.deepEqual([taken(10, 'slashing'), taken(10, 'fire'), taken(10, 'cold'), taken(10, 'poison')], [5, 13, 6, 0]);
});

test('stunned loses the actions it took at the end of the turn', () => {
  assert.deepEqual(tickTurnEndConditions({ stunned: 1, frightened: 1 }), {});
  assert.deepEqual(tickTurnEndConditions({ stunned: 5 }), { stunned: 2 });
});

test('a raised shield and cover share one circumstance bonus to AC', () => {
  const items = [entry('equipment', 'Steel Shield', { equipped: true })];
  const ac = (rollOptions) => character({ items, rollOptions }).systemData.armor.value;
  assert.equal(ac({ 'self:shield:raised': true }) - ac({}), 2);
  assert.equal(ac({ 'self:shield:raised': true, cover: true }) - ac({}), 2);
});

test('level-up offers only feats and spells that fit the class, ancestry and level', async () => {
  const { isFeatForSlot, isSpellForLevel } = await import('../scripts/level-up-options.mjs');
  const { buildLevelUpIndex } = await import('../tools/build-level-up-index.mjs');
  const { readFileSync } = await import('node:fs');
  assert.deepEqual(JSON.parse(readFileSync(new URL('../scripts/level-up-index.json', import.meta.url), 'utf8')), buildLevelUpIndex(), 'run node tools/build-level-up-index.mjs');
  const fits = (name, slot, origin) => isFeatForSlot(entry('feats', name).id, slot, origin);
  assert.equal(fits('Sudden Charge', 'classFeat', { level: 2, classSlug: 'fighter' }), true);
  assert.equal(fits('Sudden Charge', 'classFeat', { level: 2, classSlug: 'wizard' }), false);
  assert.equal(fits('Toughness', 'generalFeat', { level: 3 }), true);
  assert.equal(fits('Toughness', 'skillFeat', { level: 3 }), false);
  const fireball = entry('spells', 'Fireball').id;
  assert.deepEqual([isSpellForLevel(fireball, 5, 'arcane'), isSpellForLevel(fireball, 4, 'arcane'), isSpellForLevel(fireball, 5, 'divine')], [true, false, false]);
});

test('every class gets its feats and skill increases at the levels of its data', async () => {
  const { getProgressionChoicesForLevel } = await import('../scripts/progression-tables.mjs');
  const db = new DatabaseSync(new URL('../packs-orc/classes.sqlite', import.meta.url), { readOnly: true });
  const rows = db.prepare('SELECT name, data FROM entries').all();
  db.close();
  for (const { name, data } of rows) {
    for (const [key, perk] of [['classFeatLevels', 'classFeat'], ['skillFeatLevels', 'skillFeat'], ['generalFeatLevels', 'generalFeat'], ['skillIncreaseLevels', 'skillIncrease']]) {
      const levels = Array.from({ length: 20 }, (_, i) => i + 1).filter((l) => getProgressionChoicesForLevel(l, name.toLowerCase())[perk]);
      assert.deepEqual(levels, JSON.parse(data)[key].value, `${name} ${perk}`);
    }
  }
});

test('damage to a compendium creature that was never saved starts from its real Hit Points', async () => {
  const { withPreparedHp } = await import('../scripts/prepare-data.mjs');
  const stored = { attributes: { hp: { value: 20, max: 20 } } };
  const prepared = prepareActorRow({ type: 'npc', systemData: stored, items: [] }).systemData;
  const { systemData } = applyIncomingDamage(withPreparedHp({ ...stored }, prepared), { amount: 7, isNpc: true });
  assert.deepEqual([systemData.hp.value, systemData.hp.max, systemData.dead], [13, 20, undefined]);
});
