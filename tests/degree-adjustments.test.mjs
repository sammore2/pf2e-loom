// PF2E — tests/degree-adjustments.test.mjs
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { collectDegreeAdjustments, rollSelectors, applyDegreeAdjustments } from '../scripts/degree-adjustments.mjs';
import { evaluateRollDegree } from '../scripts/chat-card.mjs';

function item(name, rule) {
  return { name, system: { rules: [{ key: 'AdjustDegreeOfSuccess', ...rule }] } };
}

describe('AdjustDegreeOfSuccess', () => {
  it('turns a Reflex success into a critical success', () => {
    const items = [item('Bold Reflex', { selector: 'reflex', adjustment: { success: 'one-degree-better' } })];
    const adj = collectDegreeAdjustments(items, rollSelectors({ save: 'reflex' }, 'save'), []);
    assert.deepEqual(applyDegreeAdjustments('success', adj), { degree: 'critSuccess', source: 'Bold Reflex' });
  });

  it('does not apply to a Will save', () => {
    const items = [item('Bold Reflex', { selector: 'reflex', adjustment: { success: 'one-degree-better' } })];
    const adj = collectDegreeAdjustments(items, rollSelectors({ save: 'will' }, 'save'), []);
    assert.deepEqual(adj, []);
    assert.deepEqual(applyDegreeAdjustments('success', adj), { degree: 'success', source: null });
  });

  it('does not stack two improvements', () => {
    const items = [
      item('A', { selector: 'reflex', adjustment: { all: 'one-degree-better' } }),
      item('B', { selector: ['reflex', 'saving-throw'], adjustment: { all: 'one-degree-better' } }),
    ];
    const adj = collectDegreeAdjustments(items, rollSelectors({ save: 'reflex' }, 'save'), []);
    assert.deepEqual(applyDegreeAdjustments('failure', adj), { degree: 'success', source: 'A' });
  });

  it('an improvement and a worsening cancel out', () => {
    const items = [
      item('Luck', { selector: 'reflex', adjustment: { all: 'one-degree-better' } }),
      item('Curse', { selector: 'reflex', adjustment: { all: 'one-degree-worse' } }),
    ];
    const adj = collectDegreeAdjustments(items, rollSelectors({ save: 'reflex' }, 'save'), []);
    assert.deepEqual(applyDegreeAdjustments('success', adj), { degree: 'success', source: null });
  });

  it('gives nothing when the predicate is not met', () => {
    const items = [item('Fire Ward', { selector: 'reflex', predicate: ['fire'], adjustment: { success: 'one-degree-better' } })];
    const selectors = rollSelectors({ save: 'reflex' }, 'save');
    assert.deepEqual(collectDegreeAdjustments(items, selectors, []), []);
    assert.equal(collectDegreeAdjustments(items, selectors, ['fire']).length, 1);
  });

  it('evaluateRollDegree applies meta.degreeAdjustments', () => {
    const roll = {
      total: 22,
      terms: [{ kind: 'dice', faces: 20, rolls: [10], dropped: [false], subtotal: 10 }],
      meta: { dc: 20, degreeAdjustments: [{ adjustment: { success: 'one-degree-better' }, source: 'Bold Reflex' }] },
    };
    const res = evaluateRollDegree(roll);
    assert.equal(res.degree, 'critSuccess');
    assert.equal(res.adjustedBy, 'Bold Reflex');
    assert.equal(res.dc, 20);
  });
});
