import test from 'node:test';
import assert from 'node:assert/strict';
import { parseCost, spendActions, turnOf, turnState } from '../scripts/turn-actions.mjs';
import { castSpell, readItemMechanics, resolveDiceFormula, useItemAction } from '../scripts/item-actions.mjs';

const combat = { id: 'C', round: 2, currentTurn: 1, isActive: true, combatants: [{ id: 'orc' }, { id: 'hero' }, { id: 'late' }] };

/** A one-actor server: PUT merges object keys like the real one. */
function world(actor, running = null) {
  const posts = [];
  const merge = (into, from) => {
    for (const [k, v] of Object.entries(from)) {
      if (v && typeof v === 'object' && !Array.isArray(v) && into[k] && typeof into[k] === 'object') merge(into[k], v);
      else into[k] = v;
    }
  };
  globalThis.window = { Loom: {
    combat: running,
    showToast: (text) => posts.push({ toast: text }),
    chat: { post: async (p) => { posts.push(p); return p; } },
    api: {
      get: async (path) => {
        if (path === '/cast/hero') return { id: 'hero', isLinked: true, actorId: actor.id };
        if (path.startsWith(`/actors/${actor.id}`)) return JSON.parse(JSON.stringify(actor));
        throw new Error('404');
      },
      put: async (path, body) => merge(actor.systemData, JSON.parse(JSON.stringify(body.systemData))),
    },
  } };
  return posts;
}

const spell = (id, data) => ({ id, name: id, type: 'spell', data: { level: { value: 1 }, time: { value: '2' }, traits: { value: [] }, ...data } });

test.afterEach(() => { delete globalThis.window; });

test('a turn is identified by how often the combatant has started one', () => {
  assert.equal(turnOf(combat, 'hero').isCurrent, true);
  assert.equal(turnOf(combat, 'hero').key, 'C:hero:2');
  assert.equal(turnOf(combat, 'late').key, 'C:late:1');
  assert.equal(turnOf({ ...combat, isActive: false }, 'hero'), null);
  assert.equal(turnOf(combat, 'nobody'), null);
  assert.equal(turnState({ turnState: { key: 'C:hero:1', spent: 3, reactionSpent: true } }, 'C:hero:2').spent, 0);
  assert.deepEqual(parseCost('1 to 3'), { min: 1, max: 3 });
  assert.equal(parseCost('10 minutes'), null);
  assert.equal(parseCost('free'), null);
});

test('actions are spent on the own turn, reactions at any time', async () => {
  const actor = { id: 'A', type: 'character', name: 'Hero', systemData: { level: 1 } };
  const posts = world(actor, combat);
  await spendActions(actor, '2');
  await spendActions(actor, 'reaction');
  assert.deepEqual(actor.systemData.turnState, { key: 'C:hero:2', spent: 2, reactionSpent: true });
  await spendActions(actor, '2');
  assert.equal(actor.systemData.turnState.spent, 3);
  assert.equal(posts.length, 1, 'going over the budget warns');

  window.Loom.combat = { ...combat, round: 3, currentTurn: 0 };
  await spendActions(actor, '1');
  assert.equal(actor.systemData.turnState.spent, 3, 'off-turn Strikes are not charged');
});

test('casting pays the prepared slot and the actions, and the card rolls the rest', async () => {
  const actor = {
    id: 'A', type: 'character', name: 'Hero',
    systemData: {
      level: 1, spellcasting: { type: 'prepared', attribute: 'int' }, spellSlots: { 1: { value: 2, max: 2 } },
      preparedSlots: { 1: [{ spellId: 'bolt', expended: false }, { spellId: 'bolt', expended: false }] },
    },
    items: [
      spell('bolt', { traits: { value: ['attack'] }, damage: { 0: { formula: '2d6', type: 'fire', kinds: ['damage'] } } }),
      spell('mend', { traits: { value: ['cantrip'] }, damage: { 0: { formula: '1d8', type: 'untyped', kinds: ['healing'] } } }),
      spell('loose', {}),
    ],
  };
  const posts = world(actor, combat);
  await castSpell('A', 'bolt');
  assert.equal(actor.systemData.spellSlots[1].value, 1);
  assert.deepEqual(actor.systemData.preparedSlots[1].map((s) => s.expended), [true, false]);
  assert.equal(actor.systemData.turnState.spent, 2);
  assert.match(posts[0].content, /data-roll="attack"/);
  assert.match(posts[0].content, /data-crit="false"/);
  assert.doesNotMatch(posts[0].content, /pf2e-roll-save-btn/);

  window.Loom.combat = null;
  await castSpell('A', 'mend');
  assert.match(posts[1].content, /data-roll="heal"/);
  assert.doesNotMatch(posts[1].content, /data-crit="false"/, 'a healing spell offers no damage');

  await castSpell('A', 'loose');
  assert.ok(posts[2].toast, 'an unprepared spell is refused');
  assert.equal(actor.systemData.spellSlots[1].value, 1);
});

test('compendium text becomes buttons', async () => {
  const actor = { id: 'A', type: 'character', name: 'Hero', systemData: { level: 6, classDC: { value: 22 } }, items: [] };
  const action = { id: 'x', name: 'Breath', type: 'action', data: { actionType: { value: 'action' }, actions: { value: 2 }, description: { value:
    '@Damage[(floor(@actor.level/2))d6[fire]] @Check[reflex|basic|against:class] [[/act demoralize]] @UUID[Compendium.pf2e.spell-effects.Item.abc]{Effect: Hot}' } } };
  const found = readItemMechanics(actor, action);
  assert.deepEqual(found.damages, [{ formula: '3d6', type: 'fire', persistent: false }]);
  assert.deepEqual(found.checks.map((c) => c.kind), ['save', 'skill']);
  assert.equal(found.effects.length, 1);
  assert.equal(resolveDiceFormula('1d6 + @actor.level', { actor: { level: 6 } }) === null, false);

  const posts = world(actor);
  await useItemAction(actor, action, { apply: true });
  for (const act of ['skill', 'damage', 'effect']) assert.match(posts[0].content, new RegExp(`data-act="${act}"`));
  await useItemAction(actor, { id: 'w', name: 'Axe', type: 'weapon', data: {} });
  assert.match(posts[1].content, /data-kind="weapon"[\s\S]*data-roll="attack"[\s\S]*data-crit="false"/);
});
