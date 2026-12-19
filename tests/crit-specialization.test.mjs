// PF2E — tests/crit-specialization.test.mjs
// Unit tests for CriticalSpecialization: the rule applies to the weapons its predicate allows, the roll card shows it on a critical hit only.
import test from 'node:test';
import assert from 'node:assert/strict';
import { collectRuleElements } from '../scripts/rule-elements.mjs';
import { renderPf2eRollCard } from '../scripts/chat-card.mjs';

const swordMastery = { id: 'f1', name: 'Sword Mastery', type: 'feat', system: { rules: [{ key: 'CriticalSpecialization', predicate: ['item:group:sword'] }] } };
const esc = (s) => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

test('CriticalSpecialization', async (t) => {
  await t.test('collects the rule when the weapon options match the predicate', () => {
    assert.deepEqual(collectRuleElements([swordMastery], ['item:type:weapon', 'item:group:sword'], {}).critSpecs, [{ source: 'Sword Mastery' }]);
    assert.deepEqual(collectRuleElements([swordMastery], ['item:group:bow'], {}).critSpecs, []);
  });

  await t.test('every weapon group of the compendium has a text in both languages', async () => {
    const { readFileSync } = await import('node:fs');
    const { DatabaseSync } = await import('node:sqlite');
    const groups = new DatabaseSync('packs-orc/equipment.sqlite', { readOnly: true }).prepare("select data from entries where type = 'weapon'").all().map((r) => JSON.parse(r.data).group).filter(Boolean);
    for (const lang of ['en', 'pt-BR']) {
      const texts = JSON.stringify(JSON.parse(readFileSync(new URL(`../lang/${lang}.json`, import.meta.url))));
      for (const g of new Set(groups)) assert.match(texts, new RegExp(`"critSpec":\\{[^}]*"${g}":`), `${lang} ${g}`);
    }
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
