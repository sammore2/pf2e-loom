// PF2E — scripts/alchemy.mjs
// The alchemist's versatile vials and Quick Alchemy. The pure rules come first (node tests load them); the sheet
// part below talks to the server, and loads the eidolon dialog only when it is used.
import { itemsArray, num } from './utils.mjs';
import { localize } from './i18n.mjs';
// Name → level of the alchemical consumables in packs-orc/equipment: the server's entry list has neither level nor traits,
// and reading them one by one takes over 1600 requests. tests/alchemy.test.mjs fails when it no longer matches the pack.
import alchemyItems from './alchemy-items.json' with { type: 'json' };

/** An actor with these items is an alchemist. */
export function hasVials(items) {
  return itemsArray(items).some((i) => i?.name === 'Versatile Vials' || i?.name === 'Quick Alchemy');
}

/** Vials are 2 + Intelligence modifier at most (and at least 1); a count never stored means all of them. */
export function vialState(sd) {
  const max = Math.max(1, 2 + num(sd?.abilities?.int?.value));
  const value = sd?.versatileVials == null ? max : num(sd.versatileVials);
  return { value: Math.min(max, Math.max(0, value)), max };
}

const traitsOf = (entry) => (Array.isArray(entry?.traits) ? entry.traits : []);

/** Consumables of the level or lower with the alchemical trait; with formula names, only those (a name's ` (Greater)` part does not count). */
export function alchemyChoices(entries, level, formulaNames = []) {
  const known = new Set(formulaNames);
  return (entries || [])
    .filter((e) => e?.type === 'consumable' && traitsOf(e).includes('alchemical') && num(e.level) <= level)
    .filter((e) => !known.size || known.has(e.name) || known.has(String(e.name).replace(/\s*\([^()]*\)$/, '')))
    .sort((a, b) => num(b.level) - num(a.level) || String(a.name).localeCompare(String(b.name)));
}

// ---- Sheet part ----

const toast = (key, fallback, vars, type = 'info') => window.Loom?.showToast?.(localize(key, fallback, vars), type);
const actorPath = (id) => `/actors/${encodeURIComponent(id)}`;

let alchemyEntries = null;

/** Alchemical consumables of the equipment pack. */
async function loadAlchemyEntries() {
  const { api } = window.Loom;
  const sources = await api.get('/compendium/sources');
  const source = (Array.isArray(sources) ? sources : []).find((s) => s.ownerName === 'pf2e'
    && String(s.sourceId).toLowerCase().split(/[/:]/).at(-1).replace(/\.sqlite$/, '') === 'equipment');
  if (!source) return [];
  const pack = `/compendium/sources/${encodeURIComponent(source.sourceId)}/entries`;
  return ((await api.get(pack))?.entries ?? [])
    .filter((r) => r.type === 'consumable' && Object.hasOwn(alchemyItems, r.name))
    .map((r) => ({ name: r.name, type: r.type, level: alchemyItems[r.name], traits: ['alchemical'], sourceId: source.sourceId, entryId: r.id }));
}

function cachedAlchemyEntries() {
  alchemyEntries ||= loadAlchemyEntries().catch((err) => {
    console.warn('[pf2e] Could not load the alchemical items:', err);
    alchemyEntries = null;
    return [];
  });
  return alchemyEntries;
}

/** Quick Alchemy: spends a vial on one alchemical consumable, put on the sheet as infused. False when nothing was made. */
export async function quickAlchemy(actor, item) {
  const { api } = window.Loom;
  const fresh = await api.get(`${actorPath(actor.id)}?populate=true`).catch(() => null);
  if (!fresh) {
    toast('pf2e.alchemy.failed', 'Could not create the alchemical item. No vial was spent.', {}, 'warning');
    return false;
  }
  const sd = fresh.systemData || {};
  const { value } = vialState(sd);
  if (value <= 0) {
    toast('pf2e.alchemy.noVials', 'No versatile vials left.', {}, 'warning');
    return false;
  }
  const formulaNames = itemsArray(fresh.items).filter((i) => i?.type === 'formula').map((i) => String(i.name).replace(/^Formula:\s*/, ''));
  const choices = alchemyChoices(await cachedAlchemyEntries(), num(sd.level) || 1, formulaNames);

  const search = document.createElement('input');
  search.type = 'text';
  search.className = 'tat-in';
  search.setAttribute('aria-label', localize('pf2e.alchemy.search', 'Search'));
  search.placeholder = localize('pf2e.alchemy.search', 'Search');
  const select = document.createElement('select');
  select.className = 'tat-in';
  select.size = 8;
  select.setAttribute('aria-label', localize('pf2e.alchemy.choose', 'Choose an alchemical item'));
  const fill = () => {
    const query = search.value.trim().toLowerCase();
    select.replaceChildren(...choices
      .map((c, i) => [c, i])
      .filter(([c]) => c.name.toLowerCase().includes(query))
      .map(([c, i]) => new Option(`${c.name} (level ${c.level})`, String(i))));
  };
  search.oninput = fill;
  fill();
  const box = document.createElement('div');
  box.append(search, select);

  const { choose } = await import('./eidolon.mjs');
  const picked = await choose(localize('pf2e.alchemy.choose', 'Choose an alchemical item'), box, [
    { action: 'pick', label: localize('pf2e.eidolon.pick', 'Choose'), variant: 'primary', callback: () => select.value },
  ]);
  const chosen = picked ? choices[Number(picked)] : null;
  if (!chosen) return false;

  const full = await api.get(`/compendium/sources/${encodeURIComponent(chosen.sourceId)}/entries/${encodeURIComponent(chosen.entryId)}`).catch(() => null);
  if (!full?.name) {
    toast('pf2e.alchemy.failed', 'Could not create the alchemical item. No vial was spent.', {}, 'warning');
    return false;
  }
  const data = full.data || {};
  const traits = Array.isArray(data.traits) ? [...data.traits, 'infused'] : { ...data.traits, value: [...(data.traits?.value || []), 'infused'] };
  try {
    await api.post(`${actorPath(actor.id)}/items`, { name: full.name, type: full.type, imgUrl: full.imgUrl || '', data: { ...data, traits, quantity: 1, temporary: 'quick-alchemy' } });
  } catch (err) {
    console.warn('[pf2e] Could not create the alchemical item:', err);
    toast('pf2e.alchemy.failed', 'Could not create the alchemical item. No vial was spent.', {}, 'warning');
    return false;
  }
  const left = value - 1;
  try {
    await api.put(actorPath(actor.id), { systemData: { versatileVials: left } });
  } catch (err) {
    console.warn('[pf2e] Could not spend the vial:', err);
    toast('pf2e.alchemy.vialNotSpent', '{name} was created, but the vial could not be removed. Remove it by hand.', { name: full.name }, 'warning');
    return true;
  }
  toast('pf2e.alchemy.created', '{name} created. Vials left: {left}.', { name: full.name, left }, 'success');
  return true;
}
