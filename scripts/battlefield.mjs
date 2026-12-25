// PF2E — scripts/battlefield.mjs
// Where tokens stand: distances in feet, range penalties and the effects of auras. Reads the open scene, writes nothing.
import { itemsArray } from './utils.mjs';

const canvas = () => globalThis.window?.Loom?.canvas?.active ?? null;

/** Ids of the tokens the user has selected on the scene. */
export const selectedTokenIds = () => [...(canvas()?.getSelectedTokenIds?.() ?? [])];

const tokens = () => [...(canvas()?.getTokenData?.()?.values?.() ?? [])];

/** Feet between two tokens, edge to edge: each second diagonal counts double. `square` is the size of a square in pixels. */
export function feetBetween(a, b, square, feetPerSquare = 5) {
  // `scale` is the side of the token in squares; only what lies between the two edges counts
  const reach = (Math.max(1, Math.round(Number(a.scale) || 1)) + Math.max(1, Math.round(Number(b.scale) || 1))) / 2 - 1;
  const gap = (from, to) => Math.max(0, Math.round(Math.abs(Number(from) - Number(to)) / square - reach));
  const [long, short] = [gap(a.x, b.x), gap(a.y, b.y)].sort((m, n) => n - m);
  return (long + Math.floor(short / 2)) * feetPerSquare;
}

function between(a, b) {
  const cm = canvas();
  if (!cm || !a || !b || (a.levelId || '') !== (b.levelId || '')) return null;
  return feetBetween(a, b, cm.getGridSize?.() || 50, Number(cm.gridDistance) || 5);
}

/** Feet from an actor's token to a target token; null when either is not on the scene. */
export function distanceTo(actorId, targetId) {
  const list = tokens();
  const target = list.find((t) => t.id === targetId);
  const selected = selectedTokenIds();
  const mine = list.filter((t) => t.id === actorId || t.actorId === actorId);
  return between(mine.find((t) => selected.includes(t.id)) || mine[0], target);
}

/** Range increment a distance falls in and its penalty: -2 for each one past the first; past the sixth it cannot be hit. */
export function rangePenalty(distance, increment) {
  if (!(distance > 0) || !(increment > 0)) return { step: 1, penalty: 0 };
  const step = Math.ceil(distance / increment);
  return { step, penalty: 2 * (1 - Math.min(step, 6)) || 0, outOfRange: step > 6 };
}

// ── auras ──
// What each token gets from the auras around it, worked out when tokens or sheets change and read while a sheet is prepared.
const auraEffects = new Map();
const actors = new Map();
const entries = new Map();
let run = 0;
let timer = null;

/** Effects of the auras a token or a linked actor stands in. */
export const aurasOn = (id) => auraEffects.get(id) || [];

const sideOf = (sd, type) => (type === 'character' || sd?.summonerId || sd?.masterId ? 'party' : 'foes');

/** Which effect uuids each token gets. Pure: `holders` maps a token id to `{ auras, side }`, `feet` measures two tokens. */
export function auraReach(list, holders, feet) {
  const out = new Map();
  for (const source of list) {
    for (const aura of holders.get(source.id)?.auras ?? []) {
      for (const token of list) {
        const ally = holders.get(token.id)?.side === holders.get(source.id).side;
        for (const effect of aura.effects) {
          if (token.id === source.id ? effect.affects === 'enemies' || effect.includesSelf === false : effect.affects === 'allies' ? !ally : effect.affects === 'enemies' && ally) continue;
          if (token.id !== source.id && !(feet(source, token) <= aura.radius)) continue;
          out.set(token.id, new Set([...(out.get(token.id) ?? []), effect.uuid]));
        }
      }
    }
  }
  return out;
}

async function refreshAuras() {
  const mine = ++run;
  const list = tokens();
  const { api } = globalThis.window.Loom;
  const [{ prepareActorRow }, { fetchCompendiumItem }] = await Promise.all([import('./prepare-data.mjs'), import('./item-actions.mjs')]);
  const holders = new Map();
  await Promise.all(list.filter((t) => t.actorId).map(async (token) => {
    if (!actors.has(token.actorId)) actors.set(token.actorId, api.get(`/actors/${encodeURIComponent(token.actorId)}?populate=true`).catch(() => null));
    const actor = await actors.get(token.actorId);
    if (!actor) return;
    const row = token.isLinked ? actor : { ...actor, id: token.id, systemData: token.systemData || {} };
    const sd = prepareActorRow({ ...row, items: itemsArray(actor.items), withoutAuras: true }).systemData;
    const down = !sd || sd.dead || (Number(sd.hp?.max) > 0 && Number(sd.hp?.value) <= 0);
    holders.set(token.id, { side: sideOf(sd, actor.type), auras: down ? [] : (sd.derived?.auras ?? []).filter((a) => a.effects.length && a.radius > 0) });
  }));
  const reached = auraReach(list, holders, between);
  const uuids = new Set([...reached.values()].flatMap((set) => [...set]));
  await Promise.all([...uuids].filter((u) => !entries.has(u)).map(async (u) => { entries.set(u, await fetchCompendiumItem(u).catch(() => null)); }));
  if (mine !== run) return; // a newer pass started meanwhile
  const before = JSON.stringify([...auraEffects.keys()].map((k) => [k, auraEffects.get(k).map((e) => e.id)]));
  auraEffects.clear();
  for (const token of list) {
    const effects = [...(reached.get(token.id) ?? [])].filter((u) => entries.get(u))
      .map((u) => ({ id: `aura-${u}`, name: entries.get(u).name, type: 'effect', imgUrl: entries.get(u).imgUrl || '', data: entries.get(u).data || {}, fromAura: true }));
    if (!effects.length) continue;
    auraEffects.set(token.id, effects);
    if (token.isLinked && token.actorId) auraEffects.set(token.actorId, effects);
  }
  if (before !== JSON.stringify([...auraEffects.keys()].map((k) => [k, auraEffects.get(k).map((e) => e.id)]))) globalThis.window.Loom.LoomHooks?.callAll?.('pf2eAurasChanged');
}

/** Follows tokens and sheets, and works the auras out again shortly after the last change. */
export function registerAuras() {
  const loom = globalThis.window?.Loom;
  if (!loom?.LoomHooks) return;
  const later = () => {
    clearTimeout(timer);
    timer = setTimeout(() => { if (canvas()) refreshAuras().catch((err) => console.warn('[pf2e] Auras could not be worked out:', err)); }, 400);
  };
  const forget = (actorId) => {
    if (actorId) actors.delete(actorId);
    later();
  };
  for (const event of ['cast.updated', 'cast.created', 'cast.deleted', 'token.moved', 'token.move']) loom.socket?.on?.(event, later);
  loom.LoomHooks.on('actor.updated', (doc) => forget(doc?.id));
  for (const event of ['item.created', 'item.updated', 'item.deleted']) loom.LoomHooks.on(event, (doc) => forget(doc?.actorId));
  loom.LoomHooks.on('stage.updated', later);
  loom.LoomHooks.on('ready', later);
  later();
}
