// PF2E — tests/rule-sheet-values.test.mjs
// Rule Elements that change sheet values: skill upgrades (ActiveEffectLike), BaseSpeed and Sense.
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { prepareActor } from '../scripts/prepare-data.mjs';
import { fixturePcLevel1, createItem, clone } from './fixtures.mjs';

function featWith(rules) {
  return createItem('feat', { name: 'Test Feat', system: { rules } });
}

function pcWithNature(rank) {
  const pc = clone(fixturePcLevel1());
  pc.systemData.skills = { ...pc.systemData.skills, nature: { ...(pc.systemData.skills?.nature || {}), rank } };
  return pc;
}

describe('rule element sheet values', () => {
  it('ActiveEffectLike skill upgrade makes an untrained skill trained', () => {
    const pc = pcWithNature('U');
    const feat = featWith([{ key: 'ActiveEffectLike', mode: 'upgrade', path: 'system.skills.nature.rank', value: 1 }]);
    const prepared = prepareActor(pc.systemData, [...pc.items, feat]);
    assert.equal(prepared.skills.nature.effectiveRank, 'T');
    assert.equal(prepared.skills.nature.rank, 'U');
  });

  it('ActiveEffectLike skill upgrade never lowers an expert skill', () => {
    const pc = pcWithNature('E');
    const feat = featWith([{ key: 'ActiveEffectLike', mode: 'upgrade', path: 'system.skills.nature.rank', value: 1 }]);
    const prepared = prepareActor(pc.systemData, [...pc.items, feat]);
    assert.equal(prepared.skills.nature.effectiveRank, 'E');
  });

  it('BaseSpeed and Sense reach sd.derived', () => {
    const pc = clone(fixturePcLevel1());
    const feat = featWith([
      { key: 'BaseSpeed', selector: 'climb', value: 15 },
      { key: 'Sense', selector: 'scent', acuity: 'imprecise', range: 30 },
    ]);
    const prepared = prepareActor(pc.systemData, [...pc.items, feat]);
    assert.equal(prepared.derived.baseSpeeds.climb, 15);
    assert.deepEqual(prepared.derived.senses, [{ type: 'scent', acuity: 'imprecise', range: 30 }]);
  });

  it('an unmet predicate applies nothing', () => {
    const pc = pcWithNature('U');
    const feat = featWith([
      { key: 'ActiveEffectLike', mode: 'upgrade', path: 'system.skills.nature.rank', value: 2, predicate: ['self:never-true'] },
      { key: 'BaseSpeed', selector: 'climb', value: 15, predicate: ['self:never-true'] },
      { key: 'Sense', selector: 'scent', range: 30, predicate: ['self:never-true'] },
    ]);
    const prepared = prepareActor(pc.systemData, [...pc.items, feat]);
    assert.equal(prepared.skills.nature.effectiveRank ?? prepared.skills.nature.rank, 'U');
    assert.equal(prepared.derived.baseSpeeds.climb, undefined);
    assert.deepEqual(prepared.derived.senses, []);
  });
});
