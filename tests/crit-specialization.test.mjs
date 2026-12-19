// PF2E — tests/crit-specialization.test.mjs
// Unit tests for CriticalSpecialization: the rule collects per weapon group, the roll card shows it on a critical hit only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { collectRuleElements } from '../scripts/rule-elements.mjs';
import { renderPf2eRollCard } from '../scripts/chat-card.mjs';

const swordMastery = { id: 'f1', name: 'Sword Mastery', type: 'feat', system: { rules: [{ key: 'CriticalSpecialization', group: 'sword', predicate: ['item:group:sword'] }] } };
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

test('CriticalSpecialization', async (t) => {
  await t.test('collects the group when the weapon options match the predicate', () => {
    assert.deepEqual(collectRuleElements([swordMastery], ['item:type:weapon', 'item:group:sword'], {}).critSpecs, [{ group: 'sword' }]);
    assert.deepEqual(collectRuleElements([swordMastery], ['item:group:bow'], {}).critSpecs, []);
  });

  await t.test('a rule without a group has no text', () => {
    const bare = { id: 'f2', name: 'Bare', type: 'feat', system: { rules: [{ key: 'CriticalSpecialization', predicate: [] }] } };
    assert.deepEqual(collectRuleElements([bare], [], {}).critSpecs, []);
  });

  await t.test('the roll card shows it, escaped, only on a critical success', () => {
    const roll = (total, natural) => ({
      formula: '1d20 + 10',
      total,
      terms: [
        { kind: 'dice', faces: 20, count: 1, rolls: [natural], dropped: [false], subtotal: natural },
        { kind: 'modifier', value: 10 },
      ],
      meta: { system: 'pf2e', label: 'Longsword', rollType: 'attack', critSpec: '<b>Crit</b>', pf2e: { dc: 15 } },
    });
    assert.ok(renderPf2eRollCard(roll(30, 20), esc).includes('&lt;b&gt;Crit&lt;/b&gt;'));
    assert.ok(!renderPf2eRollCard(roll(20, 10), esc).includes('&lt;b&gt;'));
  });
});
