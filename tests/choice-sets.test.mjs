// PF2E — tests/choice-sets.test.mjs
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { applyChoices, choiceLabel, collectGrantedUuids, pendingChoices } from '../scripts/choice-sets.mjs';

describe('choice sets', () => {
  it('replaces a placeholder inside a Resistance type', () => {
    const data = { system: { rules: [{ key: 'Resistance', type: '{item|flags.system.rulesSelections.element}', value: 5 }] } };
    const out = applyChoices(data, { element: 'fire' });
    assert.equal(out.system.rules[0].type, 'fire');
    assert.equal(data.system.rules[0].type, '{item|flags.system.rulesSelections.element}');
  });

  it('turns an exact @item reference into the picked number', () => {
    const data = {
      system: {
        rules: [
          { key: 'FlatModifier', value: '@item.flags.system.rulesSelections.level' },
          { key: 'FlatModifier', value: '1 + @item.flags.pf2e.rulesSelections.level' },
        ],
      },
    };
    const out = applyChoices(data, { level: 3 });
    assert.equal(out.system.rules[0].value, 3);
    assert.equal(out.system.rules[1].value, '1 + 3');
  });

  it('turns a ChoiceSet with a rollOption into a RollOption and removes one without', () => {
    const data = {
      system: {
        rules: [
          { key: 'ChoiceSet', flag: 'element', rollOption: 'element', choices: ['fire', 'cold'] },
          { key: 'ChoiceSet', flag: 'other', choices: ['a', 'b'] },
        ],
      },
    };
    const out = applyChoices(data, { element: 'cold', other: 'b' });
    assert.deepEqual(out.system.rules, [{ key: 'RollOption', option: 'element:cold' }]);
  });

  it('lists only ChoiceSets with plain value choices, named after the item when flagless', () => {
    const item = {
      name: 'Energy Ward',
      system: {
        rules: [
          { key: 'ChoiceSet', choices: [{ label: 'PF2E.TraitFire', value: 'fire' }, { label: 'PF2E.TraitCold', value: 'cold' }] },
          { key: 'ChoiceSet', flag: 'configured', choices: 'config.someList' },
          { key: 'ChoiceSet', flag: 'predicated', choices: [{ label: 'a', predicate: ['x'] }] },
        ],
      },
    };
    const pending = pendingChoices(item);
    assert.equal(pending.length, 1);
    assert.equal(pending[0].index, 0);
    assert.equal(pending[0].flag, 'energyWard');
    assert.deepEqual(pending[0].choices, [{ label: 'PF2E.TraitFire', value: 'fire' }, { label: 'PF2E.TraitCold', value: 'cold' }]);
  });

  it('cleans untranslated choice labels and keeps the others', () => {
    assert.equal(choiceLabel({ label: 'PF2E.TraitFire' }), 'Fire');
    assert.equal(choiceLabel({ label: 'PF2E.DamageSlashing' }), 'Slashing');
    assert.equal(choiceLabel({ label: 'PF2E.SkillAcrobatics' }), 'Acrobatics');
    assert.equal(choiceLabel({ label: 'PF2E.SpellTradition' }), 'Spell Tradition');
    assert.equal(choiceLabel({ label: 'Custom label' }), 'Custom label');
    assert.equal(choiceLabel('plain'), 'plain');
  });

  it('collectGrantedUuids resolves picked choices, RollOption predicates, and deduplicates', () => {
    const raw = {
      rules: [
        { key: 'ChoiceSet', flag: 'instinct', rollOption: 'instinct', choices: [{ label: 'Dragon', value: 'dragon' }] },
        { key: 'GrantItem', uuid: '{item|flags.pf2e.rulesSelections.instinct}' },
        { key: 'GrantItem', uuid: 'Compendium.pf2e.actionspf2e.Item.rage' },
        { key: 'GrantItem', uuid: 'Compendium.pf2e.feats-srd.Item.dragonBreath', predicate: ['instinct:dragon'] },
        { key: 'GrantItem', uuid: 'Compendium.pf2e.feats-srd.Item.spiritRage', predicate: ['instinct:spirit'] },
        { key: 'GrantItem', uuid: 'Compendium.pf2e.actionspf2e.Item.rage' },
      ],
    };
    const data = applyChoices(raw, { instinct: 'dragon' }, 'Instinct');
    const uuids = collectGrantedUuids(data, { instinct: 'Compendium.pf2e.classfeatures.Item.dragonInstinct' }, [], raw);
    assert.deepEqual(uuids, [
      'Compendium.pf2e.classfeatures.Item.dragonInstinct',
      'Compendium.pf2e.actionspf2e.Item.rage',
      'Compendium.pf2e.feats-srd.Item.dragonBreath',
    ]);
  });
});
