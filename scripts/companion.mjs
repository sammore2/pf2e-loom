// PF2E — scripts/companion.mjs
// Animal and construct companions: `npc` actors linked by id. The master keeps `companionLinks` (granting feat →
// actor id) and the companion keeps `masterId`. A companion has its own Hit Points and follows its master's level.
import { getDefaultData } from './schema.mjs';
import { RANK_KEYS, SAVE_KEYS } from './config.mjs';
import { itemsArray, mergeDefaults, num } from './utils.mjs';
import { COMPANIONS, CONSTRUCT, GRANTS, SPECIALIZATIONS, companionMaxHp, companionStats, growthOf, isConstructGrant } from './companion-data.mjs';
import { actorPath, choose, chooseFrom, loadLinked, openActorSheet, openEidolon, opensEidolon, shareOwnership, toast } from './eidolon.mjs';
import { localize } from './i18n.mjs';
import { grantsFamiliar, openFamiliar } from './familiar.mjs';

const isCommand = (item) => /^command (an animal|a construct)$/i.test(item?.name || '');
const baseOf = (kind) => (kind === 'Construct' ? CONSTRUCT : COMPANIONS[kind]);
const listOf = (value) => (Array.isArray(value) ? value : []);

/** Whether an item has a linked creature whose sheet can be opened from it. */
export const linksSheet = (item) => opensEidolon(item) || grantsFamiliar(item) || Object.hasOwn(GRANTS, item?.name ?? '');

export const opensCompanion = (item) => isCommand(item) || Object.hasOwn(GRANTS, item?.name ?? '');

export const openLinkedSheet = (actor, item) => (opensEidolon(item) ? openEidolon(actor)
  : grantsFamiliar(item) ? openFamiliar(actor) : openCompanion(actor, item));

const button = (name, label = name) => ({ action: `pick-${name}`, label, variant: 'primary', callback: () => name });

function text(content) {
  const p = document.createElement('p');
  p.textContent = content;
  return p;
}

/** systemData for a stage of growth, on top of which the sheet can still be edited by hand until it grows again. */
function growthData(base, growth, level) {
  const stats = companionStats(base, growth);
  return {
    abilities: Object.fromEntries(Object.entries(stats.abilities).map(([key, value]) => [key, { value }])),
    skills: Object.fromEntries(Object.entries(stats.skills).map(([key, rank]) => [key, { rank: RANK_KEYS[rank] }])),
    saves: Object.fromEntries(SAVE_KEYS.map((key) => [key, { rank: RANK_KEYS[key === 'fortitude' ? stats.fortitude : stats.ranks.saves] }])),
    perception: { rank: RANK_KEYS[stats.ranks.perception] },
    armor: { rank: RANK_KEYS[stats.ranks.armor] },
    // Its own abilities, like the drake's breath, use a DC from its Constitution
    classDC: { keyAttr: 'con', rank: RANK_KEYS[growth.stage >= 3 ? 2 : 1] },
    ...levelData(base, stats.abilities.con, level),
  };
}

const levelData = (base, con, level) => ({ level, hp: { max: companionMaxHp(base, con, level) } });

/** Keeps the damage already taken when the maximum changes. */
function withCurrentHp(change, hp) {
  const max = change.hp.max;
  return { ...change, hp: { max, value: Math.max(0, Math.min(max, num(hp?.value) + max - num(hp?.max))) } };
}

const attackData = (stats, [, die, damageType, traits]) => ({
  damage: stats.damage(die), damageType, category: 'unarmed', rank: RANK_KEYS[stats.ranks.attack],
  traits: ['unarmed', ...traits], agile: traits.includes('agile'), finesse: traits.includes('finesse'),
});

const actionItem = (name, actions, description) => ({ name, type: 'action', data: { ...getDefaultData('action'), actions, description } });

async function createCompanion(master, grant) {
  const { api } = window.Loom;
  let kind = 'Construct';
  if (!isConstructGrant(grant)) {
    kind = await chooseFrom(localize('pf2e.companion.chooseKind', 'Choose the companion of {feat}', { feat: grant }), Object.keys(COMPANIONS));
    if (!kind) return null;
  }
  const base = baseOf(kind);
  const level = num(master.systemData?.level) || 1;
  const young = growthData(base, { stage: 0 }, level);
  const companion = await api.post('/actors', {
    name: `${kind} (${master.name})`,
    type: 'npc',
    systemData: mergeDefaults({
      ...young,
      hp: { ...young.hp, value: young.hp.max },
      masterId: master.id,
      companion: { kind, stage: 0, path: '', specs: [] },
      traits: [kind === 'Construct' ? 'construct' : 'animal', 'minion'],
      details: { biography: [`Size: ${base.size}`, `Speed: ${base.speed}`, `Senses: ${base.senses}`, base.special].filter(Boolean).join('\n') },
    }, getDefaultData('npc')),
  });
  await api.put(actorPath(master.id), { systemData: { companionLinks: { [grant]: companion.id } } });
  await shareOwnership(master, companion.id);
  const stats = companionStats(base);
  for (const attack of base.attacks) {
    await api.post(`${actorPath(companion.id)}/items`, { name: attack[0], type: 'weapon', data: { ...getDefaultData('weapon'), ...attackData(stats, attack) } });
  }
  if (base.support) await api.post(`${actorPath(companion.id)}/items`, actionItem('Support', '1', base.support));
  toast('pf2e.eidolon.created', '{name} created and linked to {summoner}.', { name: companion.name, summoner: master.name }, 'success');
  return companion;
}

/** Asks for the choices a new stage needs. Giving up on one leaves the companion at the stage before it. */
async function chooseGrowth(grant, names, saved) {
  const { stage, specializations } = growthOf(grant, names);
  if (isConstructGrant(grant)) return { stage, path: '', specs: [] };
  const growth = { stage, path: saved.path || '', specs: [...listOf(saved.specs)] };
  if (stage >= 2 && !growth.path) {
    const paths = grant === 'Mammoth Lord Dedication' ? ['indomitable', 'savage'] : ['nimble', 'savage'];
    growth.path = await choose(localize('pf2e.companion.grows', 'Your companion has grown'), text(localize('pf2e.companion.choosePath', 'Which kind of companion does it become?')),
      paths.map((path) => button(path, localize(`pf2e.companion.${path}`, path)))) || '';
    if (!growth.path) return { ...growth, stage: 1 };
  }
  while (stage >= 3 && growth.specs.length < specializations) {
    const spec = await chooseFrom(localize('pf2e.companion.chooseSpec', 'Choose a specialization'), Object.keys(SPECIALIZATIONS).filter((s) => !growth.specs.includes(s)));
    if (!spec) break;
    growth.specs.push(spec);
  }
  return growth.stage >= 3 && !growth.specs.length ? { ...growth, stage: 2 } : growth;
}

async function growCompanion(companion, grant, names, level) {
  const { api } = window.Loom;
  const saved = companion.systemData?.companion || {};
  const base = baseOf(saved.kind);
  if (!base) return;
  const growth = await chooseGrowth(grant, names, saved);
  const before = { stage: num(saved.stage), path: saved.path || '', specs: listOf(saved.specs) };
  if (JSON.stringify(growth) === JSON.stringify(before)) return;
  const stats = companionStats(base, growth);
  await api.put(actorPath(companion.id), { systemData: { ...withCurrentHp(growthData(base, growth, level), companion.systemData.hp), companion: growth } });
  const items = itemsArray((await api.get(`${actorPath(companion.id)}?populate=true`)).items);
  for (const attack of base.attacks) {
    const owned = items.find((i) => i.type === 'weapon' && i.name === attack[0]);
    if (!owned) continue;
    const { damage, rank } = attackData(stats, attack);
    await api.put(`${actorPath(companion.id)}/items/${encodeURIComponent(owned.id)}`, { data: { ...(owned.data ?? owned.system), damage, rank } });
  }
  const gained = [];
  if (growth.stage >= 2 && before.stage < 2 && base.maneuver) gained.push(actionItem(...base.maneuver));
  for (const spec of growth.specs.filter((s) => !before.specs.includes(s) && SPECIALIZATIONS[s].note)) {
    const item = actionItem(spec, '', SPECIALIZATIONS[spec].note);
    item.data.actionType = 'passive';
    gained.push(item);
  }
  for (const item of gained) await api.post(`${actorPath(companion.id)}/items`, item);
}

/**
 * Opens the companion of a granting feat, creating it the first time and growing it when new feats allow.
 * From Command an Animal it picks among the companions owned, and does nothing for someone without any.
 */
export async function openCompanion(actor, item) {
  const { api } = window.Loom;
  try {
    const master = await api.get(`${actorPath(actor.id)}?populate=true`);
    const names = itemsArray(master.items).map((i) => i.name);
    const construct = /construct/i.test(item.name);
    // shortcut: one companion per feat name, so a second Additional Companion shares the first one's sheet; key by item id if needed
    const grants = Object.hasOwn(GRANTS, item.name) ? [item.name]
      : [...new Set(names.filter((name) => Object.hasOwn(GRANTS, name) && isConstructGrant(name) === construct))];
    const grant = grants.length > 1
      ? await choose(localize('pf2e.companion.which', 'Which companion?'), text(''), grants.map((name) => button(name)))
      : grants[0];
    if (!grant) return false;
    let companion = await loadLinked(master.systemData?.companionLinks?.[grant]);
    if (!companion) companion = await createCompanion(master, grant);
    if (!companion) return false;
    await syncCompanions(master);
    companion = await api.get(actorPath(companion.id));
    await growCompanion(companion, grant, names, num(master.systemData?.level) || 1);
    await openActorSheet(companion.id);
    return true;
  } catch (err) {
    console.warn('[pf2e] Could not open the companion:', err);
    toast('pf2e.eidolon.failed', 'Could not create or open the sheet. Creating it needs permission to create actors: ask the GM.', {}, 'warning');
    return false;
  }
}

/** Brings the companions to their master's level. */
async function syncCompanions(master) {
  const { api } = window.Loom;
  const level = num(master.systemData?.level) || 1;
  for (const id of Object.values(master.systemData?.companionLinks || {})) {
    try {
      const companion = await api.get(actorPath(id));
      const sd = companion?.systemData;
      const base = baseOf(sd?.companion?.kind);
      if (!base || sd.masterId !== master.id || num(sd.level) === level) continue;
      await api.put(actorPath(id), { systemData: withCurrentHp(levelData(base, num(sd.abilities?.con), level), sd.hp) });
    } catch (err) {
      // Deleted, or this user may not edit it: whoever may does the same on their side
      console.debug('[pf2e] Companion not synced:', err);
    }
  }
}

export function registerCompanionHooks() {
  const levels = new Map();
  window.Loom?.LoomHooks?.on('actor.updated', (doc) => {
    const level = doc?.systemData?.level;
    if (!doc?.systemData?.companionLinks || levels.get(doc.id) === level) return;
    levels.set(doc.id, level);
    void syncCompanions(doc);
  });
}
