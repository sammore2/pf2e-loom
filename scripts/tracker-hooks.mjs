/*
 * PF2e combat tracker badges: shows each combatant's action budget on its tracker row.
 *
 * The core tracker asks synchronously through the 'combatantLabel' hook, so the labels are
 * computed ahead of time (on combat start and every turn change) and read back from a cache.
 * When the cache is refreshed, 'combatantLabelsChanged' tells the tracker to redraw.
 */
import { resolveTurnActions } from './conditions.mjs';
import { turnOf, turnState } from './turn-actions.mjs';
import { localize } from './i18n.mjs';

const BASE_ACTIONS = 3;
const labels = new Map();
let generation = 0;

function actionLabel(count) {
  const word = localize(count === 1 ? 'pf2e.combat.actionOne' : 'pf2e.combat.actionMany');
  return `${count} ${word}`;
}

/** Actions a combatant still has on its turn. */
async function actionsLeft(combat, combatant) {
  const api = window.Loom.api;
  const cast = await api.get(`/cast/${encodeURIComponent(combatant.id)}`);
  const linked = cast?.isLinked && cast.actorId;
  const holder = linked ? await api.get(`/actors/${encodeURIComponent(cast.actorId)}`) : cast;
  const { actions } = resolveTurnActions(holder?.systemData?.conditions || {}, BASE_ACTIONS);
  return Math.max(0, actions - turnState(holder?.systemData, turnOf(combat, combatant.id)?.key).spent);
}

async function refreshLabels(combat) {
  const current = ++generation;
  const combatants = Array.isArray(combat?.combatants) ? combat.combatants : [];
  const next = new Map();
  await Promise.all(combatants.map(async (combatant) => {
    try {
      next.set(combatant.id, actionLabel(await actionsLeft(combat, combatant)));
    } catch {
      // A combatant without a readable cast simply gets no badge.
    }
  }));
  // A newer refresh started while this one was fetching: its result wins.
  if (current !== generation) return;
  labels.clear();
  for (const [id, text] of next) labels.set(id, text);
  window.Loom.LoomHooks.callAll('combatantLabelsChanged');
}

export function registerTrackerHooks() {
  const hooks = window.Loom?.LoomHooks;
  if (!hooks) return;

  hooks.on('combatantLabel', (ctx) => {
    const text = labels.get(ctx?.combatant?.id);
    if (text) ctx.label = text;
  });
  hooks.on('combatStart', (combat) => { void refreshLabels(combat); });
  hooks.on('combatTurn', (combat) => { void refreshLabels(combat); });
  // Spending an action writes `turnState`; other edits of the same document do not refresh the badges.
  const seen = new Map();
  const onSpent = (doc) => {
    const state = JSON.stringify(doc?.systemData?.turnState);
    if (!state || seen.get(doc.id) === state || !window.Loom?.combat?.combatants?.length) return;
    seen.set(doc.id, state);
    void refreshLabels(window.Loom.combat);
  };
  hooks.on('actor.updated', onSpent);
  // Tokens announce their changes through the socket, not as a hook
  window.Loom.socket?.on?.('cast.updated', onSpent);
  hooks.on('combatEnd', () => {
    generation++;
    labels.clear();
  });
}
