// PF2E — scripts/turn-actions.mjs
// Actions spent on the current turn. The state lives on the actor as `turnState` and is stamped with the turn it
// belongs to, so a new turn starts fresh without anything having to reset it.
import { loadHolder, num } from './utils.mjs';
import { resolveTurnActions } from './conditions.mjs';
import { localize } from './i18n.mjs';

/** Identifies a combatant's latest started turn; null when the combat is not running or it takes no part. */
export function turnOf(combat, castId) {
  const list = Array.isArray(combat?.combatants) ? combat.combatants : [];
  const index = list.findIndex((c) => String(c?.id) === String(castId));
  const current = Number(combat?.currentTurn);
  const round = Number(combat?.round);
  if (index < 0 || combat.isActive === false || !Number.isInteger(current) || current < 0 || !(round >= 1)) return null;
  return { key: `${combat.id}:${castId}:${current >= index ? round : round - 1}`, isCurrent: current === index };
}

/** The spent actions of a turn; a state left by another turn counts as nothing spent. */
export function turnState(systemData, key = '') {
  const saved = systemData?.turnState;
  return saved && saved.key === key ? { key, spent: num(saved.spent), reactionSpent: !!saved.reactionSpent } : { key, spent: 0, reactionSpent: false };
}

/** Reads a cost such as "2", "1 to 3", "reaction" or "free"; null when it is not paid with actions. */
export function parseCost(cost) {
  const str = String(cost ?? '').trim().toLowerCase();
  if (str === 'reaction' || str === 'r') return { reaction: true };
  if (/^[1-3]a?$/.test(str)) return { min: Number(str[0]), max: Number(str[0]) };
  const range = str.match(/^([1-3])\s*(to|or)\s*([1-3])$/);
  return range ? { min: Number(range[1]), max: Number(range[3]) } : null;
}

/** An eidolon has no actions of its own: it spends its summoner's. */
const payerId = (doc) => doc?.systemData?.summonerId || doc?.id;

const castActors = new Map();

async function actorOfCast(castId) {
  if (!castActors.has(castId)) {
    const cast = await window.Loom.api.get(`/cast/${encodeURIComponent(castId)}`).catch(() => null);
    if (!cast) return null;
    castActors.set(castId, cast.actorId || null);
  }
  return castActors.get(castId);
}

/** The turn of an actor (or of an unlinked token) in the running combat, or null. */
export async function findTurn(docId) {
  const combat = window.Loom?.combat;
  if (!docId || !combat?.combatants?.length) return null;
  let turn = null;
  for (const c of combat.combatants) {
    if (String(c.id) !== String(docId) && await actorOfCast(c.id) !== docId) continue;
    const found = turnOf(combat, c.id);
    // Several tokens can share one sheet: the one acting now wins.
    if (found?.isCurrent) return found;
    turn = turn || found;
  }
  return turn;
}

/** Spent actions and budget to show on a sheet. Outside combat the markers are only moved by hand. */
export async function readTurn(doc) {
  const turn = await findTurn(doc?.id);
  return {
    ...turnState(doc?.systemData, turn?.key || ''),
    budget: resolveTurnActions(doc?.systemData?.conditions || {}, 3),
  };
}

/**
 * Settles how many actions something takes before it is used, asking when the cost varies.
 * Returns the fixed cost, or null when the user gives up.
 */
export async function chooseCost(doc, cost) {
  const parsed = parseCost(cost);
  if (!parsed || parsed.reaction || parsed.min === parsed.max || !(await findTurn(payerId(doc)))?.isCurrent) return cost;
  const { LoomDialog } = await import('/_loom/sdk/index.js');
  const counts = /or/i.test(cost) ? [parsed.min, parsed.max] : [1, 2, 3].filter((n) => n >= parsed.min && n <= parsed.max);
  const content = document.createElement('p');
  content.textContent = localize('pf2e.combat.chooseActions', 'How many actions do you spend?');
  const choice = await LoomDialog.wait({
    window: { title: localize('pf2e.sheets.actions', 'Actions') },
    content,
    width: 340,
    buttons: counts.map((n) => ({ action: `spend-${n}`, label: '◆'.repeat(n), variant: 'primary', callback: () => String(n) })),
  });
  return typeof choice === 'string' && /^[1-3]$/.test(choice) ? choice : null;
}

/** Marks a cost as spent on the actor's turn. Never blocks the use: going over the budget only warns. */
export async function spendActions(doc, cost) {
  const parsed = parseCost(cost);
  if (!parsed || typeof window === 'undefined') return;
  const turn = await findTurn(payerId(doc));
  // Off-turn only reactions are paid; a Strike made by a reaction costs no action of its own.
  if (!turn || (!parsed.reaction && !turn.isCurrent)) return;
  try {
    const loaded = await loadHolder(payerId(doc));
    if (!loaded) return;
    const sd = loaded.holder.systemData || {};
    const state = turnState(sd, turn.key);
    const budget = resolveTurnActions(sd.conditions || {}, 3);
    const over = parsed.reaction ? state.reactionSpent || !budget.reaction : state.spent + parsed.min > budget.actions;
    if (parsed.reaction) state.reactionSpent = true;
    else state.spent = Math.min(budget.actions, state.spent + parsed.min);
    await window.Loom.api.put(loaded.path, { systemData: { turnState: state } });
    if (over) {
      window.Loom.showToast?.(localize('pf2e.combat.overBudget', '{name} has no actions left for this.', { name: loaded.holder.name || '' }), 'warning');
    }
  } catch (err) {
    console.warn('[pf2e] Could not mark the spent actions:', err);
  }
}
