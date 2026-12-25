import test from 'node:test';
import assert from 'node:assert/strict';
import { auraReach, feetBetween, rangePenalty } from '../scripts/battlefield.mjs';
import { armorRuneEffects, reinforcedShield, weaponRune } from '../scripts/runes.mjs';
import { buildDamage } from '../scripts/checks.mjs';
import { prepareActorRow } from '../scripts/prepare-data.mjs';
import { evaluateRollDegree } from '../scripts/chat-card.mjs';

const at = (x, y, scale = 1) => ({ x: x * 50, y: y * 50, scale });

test('distance counts every second diagonal twice and stops at the edge of a large token', () => {
  assert.equal(feetBetween(at(0, 0), at(1, 0), 50), 5);
  assert.equal(feetBetween(at(0, 0), at(2, 2), 50), 15);
  assert.equal(feetBetween(at(0, 0), at(6, 0), 50), 30);
  // A 3x3 token centered 2 squares away is adjacent
  assert.equal(feetBetween(at(0, 0), at(2, 0, 3), 50), 5);
});

test('each range increment past the first costs 2, and the seventh is out of reach', () => {
  assert.deepEqual([rangePenalty(30, 30).penalty, rangePenalty(35, 30).penalty, rangePenalty(180, 30).penalty], [0, -2, -10]);
  assert.equal(rangePenalty(185, 30).outOfRange, true);
  assert.equal(rangePenalty(null, 30).penalty, 0);
});

test('an aura reaches allies inside its radius, and foes only when it says so', () => {
  const list = ['a', 'near', 'far', 'foe'].map((id) => ({ id }));
  const feet = (a, b) => ({ near: 10, far: 40, foe: 5 })[b.id] ?? 0;
  const holders = (affects, includesSelf) => new Map([
    ['a', { side: 'party', auras: [{ radius: 15, effects: [{ uuid: 'u', affects, includesSelf }] }] }],
    ['near', { side: 'party', auras: [] }], ['far', { side: 'party', auras: [] }], ['foe', { side: 'foes', auras: [] }],
  ]);
  assert.deepEqual([...auraReach(list, holders('allies'), feet).keys()], ['a', 'near']);
  assert.deepEqual([...auraReach(list, holders('allies', false), feet).keys()], ['near']);
  assert.deepEqual([...auraReach(list, holders('enemies'), feet).keys()], ['foe']);
});

test('weapon runes: greater ones in either spelling, bane by trait, unknown ones ignored', () => {
  assert.equal(weaponRune('flaminggreater').ignores, 'fire');
  assert.deepEqual(weaponRune('greaterfrost').dice, [['1d6', 'cold']]);
  assert.deepEqual(weaponRune('banedragon').dice, [['1d6', '', 'target:trait:dragon']]);
  assert.equal(weaponRune('returning'), null);
  assert.equal(weaponRune('constructor'), null);
});

test('armor and shield runes', () => {
  assert.deepEqual(armorRuneEffects(['fireresistant', 'greatercoldresistant', 'shadowgreater']), { resistances: { fire: 5, cold: 10 }, skills: { stealth: 2 } });
  assert.deepEqual(reinforcedShield(1, 5, 20), { hardness: 8, hpMax: 64 });
  assert.deepEqual(reinforcedShield(0, 5, 20), { hardness: 5, hpMax: 20 });
});

const fighter = (weapon, extra = {}) => prepareActorRow({ type: 'character', systemData: { level: 1, abilities: { str: { value: 3 } }, ...extra }, items: [weapon] });
const weapon = (data) => ({ id: 'w', name: 'W', type: 'weapon', system: { category: 'martial', damage: '1d8', damageType: 'slashing', ...data } });

test('two hands, versatile and thrown change the damage of a weapon', () => {
  const sword = weapon({ traits: ['two-hand-d12', 'versatile-p', 'thrown-20'] });
  const roll = (mode) => buildDamage(fighter(sword, { weaponModes: { w: mode } }), sword);
  assert.equal(roll({}).formula, '1d8 + 3');
  assert.equal(roll({ twoHands: true }).formula, '1d12 + 3');
  assert.equal(roll({ versatile: 'piercing' }).damageType, 'piercing');
  assert.equal(roll({ versatile: 'fire' }).damageType, 'slashing');
  const thrown = roll({ thrown: true });
  assert.deepEqual([thrown.isRanged, thrown.formula], [true, '1d8 + 3']);
});

test('forceful grows with the attacks of the turn, backstabber needs an off-guard target', () => {
  const scimitar = weapon({ traits: ['forceful'], runes: { striking: 1 } });
  assert.deepEqual([0, 1, 2].map((attackIndex) => buildDamage(fighter(scimitar), scimitar, { attackIndex }).formula), ['2d8 + 3', '2d8 + 3 + 2', '2d8 + 3 + 4']);
  const kukri = weapon({ traits: ['backstabber'] });
  assert.equal(buildDamage(fighter(kukri), kukri).formula, '1d8 + 3');
  assert.equal(buildDamage(fighter(kukri, { contextOptions: ['target:condition:off-guard'] }), kukri).formula, '1d8 + 3 + 1');
});

test('a rune against one kind of creature needs that target, and flaming burns on a critical hit', () => {
  const sword = weapon({ runes: { property: ['holy', 'flaming'] } });
  const holy = (options) => buildDamage(fighter(sword, { contextOptions: options }), sword).extra.find((e) => e.type === 'spirit').formula;
  assert.deepEqual([holy([]), holy(['target:trait:unholy'])], ['1d4', '1d4 + 1d4']);
  assert.deepEqual(buildDamage(fighter(sword), sword, { critical: true }).persistent, [{ formula: '1d10', type: 'fire' }]);
});

test('a keen weapon turns a successful 19 into a critical hit', () => {
  const roll = (total) => evaluateRollDegree({ total, terms: [{ kind: 'dice', count: 1, faces: 20, rolls: [19] }], meta: { dc: 20, keen: true } }).degree;
  assert.deepEqual([roll(22), roll(19)], ['critSuccess', 'failure']);
});

test('a condition given by an effect counts while the effect is there', () => {
  const effect = { id: 'e', name: 'Effect: X', type: 'effect', system: { rules: [{ key: 'GrantItem', uuid: 'Compendium.pf2e.conditionitems.Item.AJh5ex99aV6VTggg' }] } };
  const ac = (items) => prepareActorRow({ type: 'character', systemData: { level: 1, abilities: {} }, items }).systemData.armor.value;
  assert.equal(ac([effect]) - ac([]), -2);
});
