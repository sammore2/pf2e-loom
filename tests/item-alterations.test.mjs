// PF2E — tests/item-alterations.test.mjs
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { alterTraits } from '../scripts/item-alterations.mjs';
import { buildStrike } from '../scripts/checks.mjs';
import {
  fixturePcLevel5,
  fixtureWeaponLongsword,
  fixtureWeaponRapier,
  createItem,
} from './fixtures.mjs';

const feat = (rules) => ({ id: 'feat-src', name: 'Feat', type: 'feat', system: { rules } });
const actorWith = (...items) => ({ ...fixturePcLevel5(), items });
const unarmed = () => createItem('weapon', {
  id: 'fist',
  name: 'Fist',
  data: { category: 'unarmed', damage: '1d4', damageType: 'bludgeoning', traits: [] },
});

describe('alterTraits — ItemAlteration and AdjustStrike trait rules', () => {
  it('a predicate by category adds reach only to unarmed attacks', () => {
    const rule = { key: 'ItemAlteration', itemType: 'weapon', mode: 'add', property: 'traits', value: 'reach', predicate: ['item:category:unarmed'] };
    const actor = actorWith(feat([rule]));
    assert.ok(buildStrike(actor, unarmed()).traits.includes('reach'));
    assert.ok(!buildStrike(actor, fixtureWeaponLongsword()).traits.includes('reach'));
  });

  it('an added agile changes the multiple attack penalty at attackIndex 1 from -5 to -4', () => {
    const rule = { key: 'ItemAlteration', itemType: 'weapon', mode: 'add', property: 'traits', value: 'agile' };
    const sword = fixtureWeaponLongsword();
    assert.equal(buildStrike(fixturePcLevel5(), sword, { attackIndex: 1 }).map, -5);
    assert.equal(buildStrike(actorWith(feat([rule])), sword, { attackIndex: 1 }).map, -4);
  });

  it('remove drops the trait and clears its flag', () => {
    const rule = { key: 'ItemAlteration', itemType: 'weapon', mode: 'remove', property: 'traits', value: 'finesse' };
    const rapier = fixtureWeaponRapier();
    assert.ok(!buildStrike(actorWith(feat([rule])), rapier).traits.includes('finesse'));
    assert.deepEqual(alterTraits(rapier, ['finesse', 'disarm'], [feat([rule])], []), ['disarm']);
  });

  it('leaves the original item and its arrays unchanged', () => {
    const rule = { key: 'ItemAlteration', itemType: 'weapon', mode: 'add', property: 'traits', value: 'reach' };
    const sword = fixtureWeaponLongsword();
    const before = JSON.stringify(sword);
    const traits = ['versatile-p'];
    assert.deepEqual(alterTraits(sword, traits, [feat([rule])], []), ['versatile-p', 'reach']);
    assert.deepEqual(traits, ['versatile-p']);
    buildStrike(actorWith(feat([rule])), sword);
    assert.equal(JSON.stringify(sword), before);
  });

  it('skips a value with a placeholder', () => {
    const rules = [
      { key: 'ItemAlteration', itemType: 'weapon', mode: 'add', property: 'traits', value: '{item|flags.x}' },
      { key: 'ItemAlteration', itemType: 'weapon', mode: 'add', property: 'traits', value: '@actor.level' },
    ];
    const club = { id: 'club', type: 'weapon', name: 'Club' };
    assert.deepEqual(alterTraits(club, ['club'], [feat(rules)], []), ['club']);
  });

  it('AdjustStrike adds traits only when its definition and predicate match', () => {
    const rule = { key: 'AdjustStrike', mode: 'add', property: 'traits', value: 'holy', definition: ['item:melee'], predicate: ['hellbreaker-strike'] };
    const sword = { id: 'sword', type: 'weapon', name: 'Sword' };
    const items = [feat([rule])];
    assert.deepEqual(alterTraits(sword, [], items, ['item:melee', 'hellbreaker-strike']), ['holy']);
    assert.deepEqual(alterTraits(sword, [], items, ['item:melee']), []);
  });
});
