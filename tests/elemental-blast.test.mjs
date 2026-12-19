// PF2E — tests/elemental-blast.test.mjs
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { BLASTS, blastFromId, blastItem, knownElements } from '../scripts/elemental-blast.mjs';
import { buildDamage, buildStrike } from '../scripts/checks.mjs';
import { fixturePcLevel5 } from './fixtures.mjs';

/** Level 5 kineticist, trained in the class DC, with the given Constitution and Strength modifiers. */
function kineticist({ con = 3, str = 0 } = {}) {
  const actor = fixturePcLevel5();
  actor.systemData.abilities.con = { value: con };
  actor.systemData.abilities.str = { value: str };
  actor.systemData.classDC = { keyAttr: 'con', rank: 'T', effectiveRank: 'T', value: 20 };
  return actor;
}

describe('blastItem', () => {
  it('level 5 fire is 2d6 fire at 60 ft, with its id and name', () => {
    const blast = blastItem(kineticist().systemData, 5, { element: 'fire', damageType: 'fire', melee: false, actions: 1 });
    assert.equal(blast.id, 'blast-fire-fire-ranged-1');
    assert.equal(blast.name, 'Elemental Blast (Fire)');
    assert.equal(blast.system.damage, '2d6');
    assert.equal(blast.system.damageType, 'fire');
    assert.equal(blast.system.range, '60');
  });

  it('one die at level 1, one more at levels 5, 9, 13 and 17', () => {
    const dice = (level) => blastItem({}, level, { element: 'earth', damageType: 'piercing', melee: true, actions: 1 }).system.damage;
    assert.deepEqual([1, 4, 5, 9, 13, 17, 20].map(dice), ['1d8', '1d8', '2d8', '3d8', '4d8', '5d8', '5d8']);
  });
});

describe('buildDamage of a blast', () => {
  it('the 1-action blast adds no Constitution', () => {
    const actor = kineticist({ con: 3 });
    const blast = blastItem(actor.systemData, 5, { element: 'fire', damageType: 'fire', melee: false, actions: 1 });
    assert.equal(buildDamage(actor, blast).formula, '2d6');
  });

  it('the 2-action blast adds Constitution as a status bonus', () => {
    const actor = kineticist({ con: 3 });
    const blast = blastItem(actor.systemData, 5, { element: 'fire', damageType: 'fire', melee: false, actions: 2 });
    assert.equal(buildDamage(actor, blast).formula, '2d6 + 3');
  });

  it('Strength is added to melee blasts only, once', () => {
    const actor = kineticist({ con: 3, str: 4 });
    const melee = blastItem(actor.systemData, 5, { element: 'earth', damageType: 'piercing', melee: true, actions: 1 });
    const ranged = blastItem(actor.systemData, 5, { element: 'earth', damageType: 'piercing', melee: false, actions: 1 });
    const meleeTwo = blastItem(actor.systemData, 5, { element: 'earth', damageType: 'piercing', melee: true, actions: 2 });
    assert.equal(buildDamage(actor, melee).formula, '2d8 + 4');
    assert.equal(buildDamage(actor, ranged).formula, '2d8');
    assert.equal(buildDamage(actor, meleeTwo).formula, '2d8 + 4 + 3');
  });
});

describe('buildStrike of a blast', () => {
  it('the attack total is Constitution + trained bonus + level', () => {
    const actor = kineticist({ con: 3 });
    const blast = blastItem(actor.systemData, 5, { element: 'fire', damageType: 'fire', melee: false, actions: 1 });
    assert.equal(buildStrike(actor, blast).total, 3 + 2 + 5);
  });
});

describe('blastFromId', () => {
  it('rebuilds the blast of its id', () => {
    const sd = kineticist().systemData;
    const blast = blastItem(sd, 5, { element: 'water', damageType: 'cold', melee: true, actions: 2 });
    assert.deepEqual(blastFromId(blast.id, sd, 5), blast);
  });

  it('returns null for other ids, unknown elements and damage types outside the element', () => {
    const sd = kineticist().systemData;
    assert.equal(blastFromId('strike-x', sd, 5), null);
    assert.equal(blastFromId('blast-lava-fire-ranged-1', sd, 5), null);
    assert.equal(blastFromId('blast-fire-cold-ranged-1', sd, 5), null);
    assert.equal(blastFromId('blast-constructor-fire-ranged-1', sd, 5), null);
  });
});

describe('knownElements', () => {
  it('all six elements when no gate is owned', () => {
    assert.deepEqual(knownElements([]), Object.keys(BLASTS));
    assert.equal(knownElements([{ name: 'Kinetic Gate' }]).length, 6);
  });

  it('the elements of the gates owned', () => {
    assert.deepEqual(knownElements([{ name: 'Fire Gate' }, { name: 'Air Gate' }, { name: 'Elemental Blast' }]), ['air', 'fire']);
  });
});
