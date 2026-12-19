// PF2E — tests/battle-form.test.mjs
// BattleForm rule element (animal form): overrides on the prepared sheet, form Strikes, brackets, stored data untouched.
import test from 'node:test';
import assert from 'node:assert/strict';
import { activeBattleForm } from '../scripts/battle-form.mjs';
import { buildStrike, buildDamage } from '../scripts/checks.mjs';
import { collectRuleElements } from '../scripts/rule-elements.mjs';
import { prepareActor } from '../scripts/prepare-data.mjs';
import { fixturePcLevel5, createItem } from './fixtures.mjs';

// Shaped like the Animal Form (Ape) effect of packs-orc: base overrides plus brackets by the effect's level.
const apeForm = (level = 3) => ({
  id: 'ape-form', name: 'Effect: Animal Form (Ape)', type: 'effect',
  system: {
    level: { value: level },
    rules: [{
      key: 'BattleForm',
      overrides: {
        armorClass: { modifier: '16 + @actor.level' },
        senses: { scent: { acuity: 'imprecise', range: 30 } },
        size: 'lg',
        speeds: { land: 25, climb: 20 },
        resistances: [{ type: 'physical', value: 5 }],
        weaknesses: [{ type: ['area-damage', 'splash-damage'], value: 5 }],
      },
      brackets: [
        { start: 2, value: { skills: { athletics: { modifier: 9 } }, strikes: { fist: { damage: { modifier: 1 }, modifier: 9 } }, tempHP: 5 } },
        { start: 3, value: { armorClass: { modifier: '17 + @actor.level' }, skills: { athletics: { modifier: 14 } }, strikes: { fist: { damage: { dice: 2, die: 'd6', modifier: 5 }, modifier: 14, category: 'unarmed', traits: ['unarmed'] } }, tempHP: 10 } },
      ],
    }],
  },
});

const withForm = (level = 3) => {
  const pc = fixturePcLevel5();
  pc.items = [apeForm(level)];
  return pc;
};

test('Battle form — AC, size, speeds and senses replace the sheet values only while it is on', () => {
  const pc = fixturePcLevel5();
  const plain = prepareActor(pc.systemData, []);
  const on = prepareActor(pc.systemData, withForm().items);

  assert.equal(on.armor.value, 17 + pc.systemData.level);
  assert.notEqual(plain.armor.value, on.armor.value);
  assert.equal(on.traits.size, 'lg');
  assert.equal(on.speed, 25);
  assert.equal(on.movement.climb, 20);
  assert.ok(on.derived.senses.some((s) => s.type === 'scent' && s.range === 30 && s.acuity === 'imprecise'));
  assert.equal(on.derived.resistances.physical, 5);
  assert.equal(on.derived.weaknesses['splash-damage'], 5);
  assert.equal(plain.derived.senses.some((s) => s.type === 'scent'), false);
});

test('Battle form — a skill changes only when the form gives a higher total', () => {
  const pc = fixturePcLevel5();
  const plain = prepareActor(pc.systemData, []).skills.athletics.total;
  // The form's Athletics is +14 at level 3 and +9 at level 2: the higher of the two wins
  assert.equal(prepareActor(pc.systemData, withForm(3).items).skills.athletics.total, Math.max(plain, 14));
  assert.equal(prepareActor(pc.systemData, withForm(2).items).skills.athletics.total, Math.max(plain, 9));
});

test('Battle form — brackets follow the effect level', () => {
  const pc = fixturePcLevel5();
  const at = (level) => activeBattleForm([apeForm(level)], [], pc.systemData);
  assert.equal(at(1).tempHP, undefined);
  assert.equal(at(2).tempHP, 5);
  assert.equal(at(2).strikes.fist.modifier, 9);
  assert.equal(at(3).tempHP, 10);
  assert.equal(at(3).strikes.fist.modifier, 14);
  assert.equal(at(3).armorClass.modifier, pc.systemData.level + 17);
});

test('Battle form — predicates that fail give no form', () => {
  const effect = apeForm(3);
  effect.system.rules[0].predicate = ['self:effect:nothing'];
  assert.equal(activeBattleForm([effect], [], null), null);
  assert.notEqual(activeBattleForm([effect], ['self:effect:nothing'], null), null);
});

test('Battle form — values never become NaN', () => {
  const effect = apeForm(3);
  effect.system.rules[0].overrides.armorClass = { modifier: '@item.missing + 2' };
  const form = activeBattleForm([effect], [], null);
  assert.ok(form.armorClass.modifier === undefined || Number.isFinite(form.armorClass.modifier));
});

test('Battle form — form Strikes: attack is the modifier, damage is dice plus modifier, no Strength', () => {
  const pc = withForm(3);
  const { strikes } = collectRuleElements(pc.items, [], pc.systemData);
  const fist = strikes.find((s) => s.id === 'strike-form-fist');
  assert.ok(fist);
  assert.equal(fist.type, 'weapon');

  assert.equal(buildStrike(pc, fist).total, 14);
  assert.equal(buildStrike(pc, fist, { attackIndex: 1 }).total, 9);
  assert.equal(buildDamage(pc, fist).formula, '2d6 + 5');
});

test('Battle form — without the effect there are no form Strikes', () => {
  const pc = fixturePcLevel5();
  assert.equal(collectRuleElements(pc.items, [], pc.systemData).strikes.some((s) => s.id.startsWith('strike-form-')), false);
  assert.equal(collectRuleElements(pc.items, [], pc.systemData).battleForm, null);
});

test('Battle form — stored actor and items are not changed', () => {
  const pc = withForm(3);
  pc.items.push(createItem('weapon', { name: 'Club' }));
  const before = JSON.stringify({ sd: pc.systemData, items: pc.items });
  prepareActor(pc.systemData, pc.items);
  collectRuleElements(pc.items, [], pc.systemData);
  assert.equal(JSON.stringify({ sd: pc.systemData, items: pc.items }), before);
});
