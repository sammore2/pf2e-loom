// PF2E — tests/marks-map-twice.test.mjs
// TokenMark (player target marks), MultipleAttackPenalty (Flurry) and RollTwice rule elements.
import test from 'node:test';
import assert from 'node:assert/strict';
import { buildStrike } from '../scripts/checks.mjs';
import { collectRuleElements, rollDiceExpr } from '../scripts/rule-elements.mjs';
import { extractNaturalD20 } from '../scripts/chat-card.mjs';
import { fixturePcLevel5, createItem } from './fixtures.mjs';

const MARK = 'target:mark:hunted-prey';

// Ranger's Flurry: the two rules of the compendium entry (the Masterful Hunter one needs a numeric comparison, not supported).
const flurry = {
  id: 'flurry', name: 'Flurry', type: 'feat',
  system: {
    rules: [
      { key: 'MultipleAttackPenalty', selector: 'attack', value: -2, predicate: ['item:trait:agile', MARK] },
      { key: 'MultipleAttackPenalty', selector: 'attack', value: -3, predicate: [MARK, { not: 'item:trait:agile' }] },
    ],
  },
};

const hunterEdge = (id) => ({
  id, name: `Hunter's Edge ${id}`, type: 'feat',
  system: { rules: [{ key: 'TokenMark', slug: 'hunted-prey' }] },
});

const rapier = (agile) => createItem('weapon', {
  id: agile ? 'rapier-agile' : 'club',
  name: agile ? 'Rapier' : 'Club',
  data: {
    damage: '1d6', damageType: 'piercing', group: 'sword', range: '', rank: 'T',
    attackAttribute: 'str', attackBonus: 0, equipmentState: 'held',
    agile, finesse: false, traits: agile ? ['agile'] : [],
  },
});

const rangerWith = (marked) => {
  const pc = fixturePcLevel5();
  pc.items = [flurry, hunterEdge('a')];
  pc.systemData.rollOptions = marked ? { [MARK]: true } : {};
  return pc;
};

test('Flurry gives -3/-6 with the mark on and -5/-10 with it off (agile -2/-4 and -4/-8)', () => {
  const on = rangerWith(true);
  const off = rangerWith(false);
  const map = (actor, item, idx) => buildStrike(actor, item, { attackIndex: idx }).map;

  assert.equal(map(on, rapier(false), 1), -3);
  assert.equal(map(on, rapier(false), 2), -6);
  assert.equal(map(on, rapier(true), 1), -2);
  assert.equal(map(on, rapier(true), 2), -4);

  assert.equal(map(off, rapier(false), 1), -5);
  assert.equal(map(off, rapier(false), 2), -10);
  assert.equal(map(off, rapier(true), 1), -4);
  assert.equal(map(off, rapier(true), 2), -8);

  assert.equal(map(on, rapier(false), 0), 0);
});

test('MultipleAttackPenalty rules are collected with their values and source', () => {
  // Without a weapon option only the non-agile rule passes; with item:trait:agile only the agile one does
  const plain = collectRuleElements([flurry, hunterEdge('a')], [MARK], { rollOptions: { [MARK]: true } });
  assert.deepEqual(plain.mapRules, [{ value: -3, selectors: ['attack'], source: 'Flurry' }]);
  const agile = collectRuleElements([flurry, hunterEdge('a')], [MARK, 'item:trait:agile'], { rollOptions: { [MARK]: true } });
  assert.deepEqual(agile.mapRules.map((r) => r.value), [-2]);
});

test('the mark toggle is listed once for two items with the same slug', () => {
  const off = collectRuleElements([hunterEdge('a'), hunterEdge('b')], [], { rollOptions: {} });
  assert.deepEqual(off.toggles, [{ option: MARK, label: 'Hunted Prey', active: false, alwaysActive: false, suboptions: [] }]);

  const on = collectRuleElements([hunterEdge('a'), hunterEdge('b')], [], { rollOptions: { [MARK]: true } });
  assert.equal(on.toggles.length, 1);
  assert.equal(on.toggles[0].active, true);
});

test('a TokenMark slug with a placeholder is not listed as a toggle', () => {
  const placeholder = { id: 'p', name: 'Signature', type: 'effect', system: { rules: [{ key: 'TokenMark', slug: '{item|flags.slug}' }] } };
  assert.deepEqual(collectRuleElements([placeholder], [], {}).toggles, []);
});

test('RollTwice higher and lower cancel out; a single keep sets 2d20kh1 or 2d20kl1', () => {
  assert.equal(rollDiceExpr('normal', [{ keep: 'higher' }, { keep: 'lower' }]), '1d20');
  assert.equal(rollDiceExpr('normal', [{ keep: 'higher' }]), '2d20kh1');
  assert.equal(rollDiceExpr('normal', [{ keep: 'lower' }]), '2d20kl1');
  assert.equal(rollDiceExpr('normal', []), '1d20');
  // The dialog's Fortune/Misfortune counts like a RollTwice keep
  assert.equal(rollDiceExpr('fortune', [{ keep: 'higher' }]), '2d20kh1');
  assert.equal(rollDiceExpr('fortune', [{ keep: 'lower' }]), '1d20');
});

test('RollTwice rules are collected with their selectors and source', () => {
  const bold = { id: 'b', name: 'Bold Will', type: 'feat', system: { rules: [{ key: 'RollTwice', selector: 'will', keep: 'higher', predicate: [] }] } };
  assert.deepEqual(collectRuleElements([bold], [], {}).rollTwice, [{ keep: 'higher', selectors: ['will'], source: 'Bold Will' }]);
});

test('the kept die is read from a two-die result, for fortune and misfortune', () => {
  const roll = (rolls, dropped) => ({ total: rolls[0], terms: [{ kind: 'dice', faces: 20, count: 2, rolls, dropped, subtotal: 0 }] });
  assert.equal(extractNaturalD20(roll([15, 7], [false, true])), 15);
  assert.equal(extractNaturalD20(roll([15, 7], [true, false])), 7);
});

test('numeric predicates compare the level, a skill rank and the weapon rank', () => {
  const rules = (predicate) => [{ id: 'x', name: 'X', type: 'feat', system: { rules: [{ key: 'FlatModifier', selector: 'will', value: 1, predicate }] } }];
  const applies = (predicate, sd) => collectRuleElements(rules(predicate), [], sd).modifiers.length === 1;
  const sd = { level: 5, skills: { crafting: { rank: 'E' } } };
  assert.ok(applies([{ gte: ['self:level', 5] }], sd));
  assert.ok(!applies([{ gte: ['self:level', 6] }], sd));
  assert.ok(applies([{ lt: ['self:level', 10] }, { gte: ['skill:crafting:rank', 2] }], sd));
  assert.ok(!applies([{ gte: ['target:level', 1] }], sd), 'an unknown value never passes');
});
