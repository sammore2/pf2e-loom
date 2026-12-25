// PF2e — scripts/creature-items.mjs
// Compendium creatures, hazards and vehicles carry their attacks, abilities, spells and gear in
// `systemData.embeddedItems` (tools/build-creature-items.mjs). Loom creates an actor without items, so once the actor
// exists they become real items of it and the list goes away.
import { num } from './utils.mjs';

const STRIKES = ['weapon', 'melee'];

/** The items of a creature whose list was not turned into real items: a compendium preview, or an actor just made. */
export function embeddedItems(sd) {
  return (Array.isArray(sd?.embeddedItems) ? sd.embeddedItems : []).map((item, i) => ({ id: `embedded-${i}`, ...item }));
}

const working = new Set();

export async function unpackCreature(actor) {
  const items = actor?.systemData?.embeddedItems;
  if (!Array.isArray(items) || !items.length || working.has(actor.id)) return false;
  working.add(actor.id);
  const { api } = window.Loom;
  const path = `/actors/${encodeURIComponent(actor.id)}`;
  const drop = { systemData: { '-=embeddedItems': null } };
  try {
    // One at a time: the sheet lists them in the order they were made
    for (const { name, type, data } of items) await api.post(`${path}/items`, { name, type, imgUrl: '', data });
    await api.put(path, drop);
    // A token placed meanwhile copied the list
    const casts = await api.get(`/cast/by-actor/${encodeURIComponent(actor.id)}`);
    for (const cast of (Array.isArray(casts) ? casts : []).filter((c) => c.systemData?.embeddedItems)) await api.put(`/cast/${encodeURIComponent(cast.id)}`, drop);
    return true;
  } catch (err) {
    console.error('[pf2e] Could not add the items of the creature:', err);
    return false;
  } finally {
    working.delete(actor.id);
  }
}

export function registerCreatureHooks() {
  window.Loom?.LoomHooks?.on('actor.created', (actor) => {
    // Every client hears of the new actor; the one who made it, its only owner, does the work
    const owners = typeof actor?.ownership === 'string' ? JSON.parse(actor.ownership || '{}') : actor?.ownership;
    if (num(owners?.[window.Loom.user?.id]) >= 3) void unpackCreature(actor);
  });
}

/** Attacks for the sheet: a stat block's own (`melee`) when it has them, since its weapons are then only gear. */
export function strikeItems(items) {
  const own = items.filter((i) => i.type === 'melee');
  return own.length ? own : items.filter((i) => STRIKES.includes(i.type));
}
