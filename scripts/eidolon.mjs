// PF2E — scripts/eidolon.mjs
// The summoner's eidolon: an `npc` actor built from its type's class feature and linked by id
// (`eidolonId` on the summoner, `summonerId` on the eidolon). The summoner owns the shared Hit Points and
// actions; level, skills, spell DC and HP are copied one way, summoner → eidolon.
import { getWornArmor } from './equipment.mjs';
import { getDefaultData } from './schema.mjs';
import { SKILL_ABILITIES } from './config.mjs';
import { itemsArray, mergeDefaults, num, readDescription } from './utils.mjs';
import { maxRank } from './progression.mjs';
import { prepareActorRow } from './prepare-data.mjs';
import { addCompendiumItem, fetchCompendiumItem } from './item-actions.mjs';
import { localize } from './i18n.mjs';

const TYPES = {
  'Angel Eidolon': 'hippAZGFRtFd26dd', 'Anger Phantom Eidolon': 'IwkAP2FBiU63aUgb', 'Beast Eidolon': 'xeD5nNnQAlaowGwR',
  'Construct Eidolon': 'rwPx9D4PjZhinmmH', 'Demon Eidolon': 'f2JzGk76CPjA2mcV', 'Devotion Phantom Eidolon': 'XEaO0VrYNaQepXow',
  'Dragon Eidolon': 'JttI3raKFGG4C8up', 'Elemental Eidolon': 'sZEQCWsq8MxAmEHp', 'Fey Eidolon': 'J2Oi9MxW2e2gjrKC',
  'Plant Eidolon': 'lfwdsx5uJTNw6rF3', 'Psychopomp Eidolon': 'v7DxQ3QRa1WyTLTd', 'Swarm Eidolon': 'RyHp6642poxvehjy',
  'Undead Eidolon': 'wDSb9LGZhTa0FZB5',
};

export const toast = (key, fallback, vars, type = 'info') => window.Loom?.showToast?.(localize(key, fallback, vars), type);
export const actorPath = (id) => `/actors/${encodeURIComponent(id)}`;

/** Using one of these brings the eidolon's sheet up. */
export const opensEidolon = (item) => /^(manifest eidolon|meld into eidolon|eidolon)$/i.test(item?.name || '') || !!TYPES[item?.name];

/** Reads builds, attacks, skills and abilities from the text of an eidolon type. */
export function parseEidolon(html) {
  const text = String(html || '').replace(/<\/?em>/g, '').replace(/[–−]/g, '-');
  const line = (label) => text.match(new RegExp(`<strong>${label}</strong>(.*?)</p>`, 's'))?.[1] || '';
  const builds = [...text.matchAll(/<strong>([^<]+)<\/strong>\s*(Str [^<]+)/g)].map(([, name, stats]) => {
    const abilities = {};
    for (const [, key, raw] of stats.matchAll(/(Str|Dex|Con|Int|Wis|Cha) ([+-]?\d+)/g)) {
      // Older types print scores, remastered ones print modifiers
      abilities[key.toLowerCase()] = { value: /^[+-]/.test(raw) ? Number(raw) : Math.floor((Number(raw) - 10) / 2) };
    }
    const strong = num(abilities.str) >= num(abilities.dex);
    const ac = stats.match(/\+(\d+) AC \(\+(\d+) Dex cap\)/);
    return {
      name: name.trim(), stats: stats.trim(), abilities,
      acBonus: ac ? Number(ac[1]) : (strong ? 2 : 1),
      dexCap: ac ? Number(ac[2]) : (strong ? 3 : 4),
    };
  });
  const attacks = [...line('Suggested Attacks').matchAll(/([a-z]+) \((\w+)\)/g)].map(([, name, damageType]) => ({ name: name[0].toUpperCase() + name.slice(1), damageType }));
  const skills = line('Skills').toLowerCase().split(',').map((s) => s.trim()).filter((s) => SKILL_ABILITIES[s]);
  const abilities = text.split('<h2>').slice(1).map((part) => {
    const [head, body = ''] = part.split('</h2>');
    return {
      name: head.split('<')[0].trim(),
      level: Number(head.match(/>(\d+)(?:st|nd|rd|th)</)?.[1]) || 1,
      body,
      links: [...new Set([...body.matchAll(/@UUID\[(Compendium\.pf2e\.actionspf2e\.Item\.\w+)\]/g)].map((m) => m[1]))],
    };
  });
  return { builds, attacks, skills, abilities };
}

const RUNE_KEYS = ['attack', 'striking', 'ac', 'resilient'];

/** Runes the summoner's equipped handwraps of mighty blows and worn armor give its eidolon. Striking is 0-3 (striking to major). */
export function summonerRunes(items = []) {
  const on = (i) => { const d = i?.system || i?.data || {}; return d.equipmentState ? d.equipmentState !== 'stowed' : Boolean(d.equipped); };
  const runesOf = (i) => (i?.system || i?.data || {}).runes || {};
  const wraps = runesOf(items.find((i) => on(i) && /handwraps of mighty blows/i.test(i?.name || '')));
  const armor = runesOf(getWornArmor(items));
  return { attack: num(wraps.potency), striking: num(wraps.striking), ac: num(armor.potency), resilient: num(armor.resilient) };
}

/** What the eidolon's sheet still has to copy from its prepared summoner; null when it is up to date. */
export function eidolonChanges(summonerSd, eidolonSd, runes = {}) {
  const change = {};
  if (num(eidolonSd.level) !== num(summonerSd.level)) change.level = num(summonerSd.level);
  const dc = num(summonerSd.spellcasting?.dc);
  if (num(eidolonSd.sharedDC) !== dc) change.sharedDC = dc;
  for (const key of ['value', 'max', 'temp']) {
    if (num(eidolonSd.hp?.[key]) !== num(summonerSd.hp?.[key])) change.hp = { ...change.hp, [key]: num(summonerSd.hp?.[key]) };
  }
  for (const key of Object.keys(SKILL_ABILITIES)) {
    const own = eidolonSd.skills?.[key]?.rank || 'U';
    const shared = summonerSd.skills?.[key];
    const rank = maxRank(own, shared?.effectiveRank || shared?.rank || 'U');
    if (rank !== own) change.skills = { ...change.skills, [key]: { rank } };
  }
  // shortcut: runes are copied when the summoner syncs or its eidolon is opened, so a rune change shows only then
  for (const key of RUNE_KEYS) {
    if (num(eidolonSd.runes?.[key]) !== num(runes[key])) change.runes = { ...change.runes, [key]: num(runes[key]) };
  }
  return Object.keys(change).length ? change : null;
}

let queue = Promise.resolve();

/** Copies the shared numbers to the eidolon. One at a time, so an older value never lands after a newer one. */
export function syncEidolon(summonerId) {
  queue = queue.then(async () => {
    const { api } = window.Loom;
    const summoner = await api.get(`${actorPath(summonerId)}?populate=true`);
    const eidolon = summoner?.systemData?.eidolonId && await api.get(actorPath(summoner.systemData.eidolonId));
    if (eidolon?.systemData?.summonerId !== summonerId) return;
    const items = itemsArray(summoner.items);
    const change = eidolonChanges(prepareActorRow({ ...summoner, items }).systemData, eidolon.systemData, summonerRunes(items));
    if (!change) return;
    await api.put(actorPath(eidolon.id), { systemData: change });
    // Unlinked tokens carry their own copy of the numbers, and their HP bar reads it
    const casts = await api.get(`/cast/by-actor/${encodeURIComponent(eidolon.id)}`);
    for (const cast of (Array.isArray(casts) ? casts : []).filter((c) => !c.isLinked)) {
      await api.put(`/cast/${encodeURIComponent(cast.id)}`, { systemData: change });
    }
    // Players without access to either sheet end up here too: whoever made the change syncs it.
  }).catch((err) => console.debug('[pf2e] Eidolon not synced:', err));
  return queue;
}

export function registerEidolonHooks() {
  window.Loom?.LoomHooks?.on('actor.updated', (doc) => {
    if (doc?.systemData?.eidolonId) void syncEidolon(doc.id);
  });
}

/** Dialog with a cancel button; returns the string of the chosen one, or null. */
export async function choose(title, content, buttons) {
  const { LoomDialog } = await import('/_loom/sdk/index.js');
  const choice = await LoomDialog.wait({
    window: { title },
    content,
    width: 420,
    buttons: [{ action: 'cancel', label: localize('pf2e.sheets.cancel', 'Cancel'), variant: 'ghost', callback: () => null }, ...buttons],
  });
  return typeof choice === 'string' && choice !== 'cancel' ? choice : null;
}

/** One of the names: a button each up to 12, a select for a longer list. */
export async function chooseFrom(title, names) {
  if (names.length <= 12) return choose(title, document.createElement('div'), names.map((name) => ({ action: name, label: name, variant: 'ghost', callback: () => name })));
  const select = document.createElement('select');
  select.className = 'tat-in';
  for (const name of names) select.add(new Option(name, name));
  return choose(title, select, [
    { action: 'pick', label: localize('pf2e.eidolon.pick', 'Choose'), variant: 'primary', callback: () => select.value },
  ]);
}

/** Loads a linked actor; null when there is none or it was deleted. Any other failure throws, so no duplicate is made. */
export async function loadLinked(id) {
  if (!id) return null;
  return window.Loom.api.get(actorPath(id)).catch((err) => {
    if (err?.status === 404 || /404|not found/i.test(err?.message || '')) return null;
    throw err;
  });
}

/** A GM may be creating the sheet for a player, who then has to control it too. */
export async function shareOwnership(owner, id) {
  if (window.Loom.user?.isGM && owner.ownership) await window.Loom.api.put(actorPath(id), { ownership: owner.ownership });
}

export async function openActorSheet(id) {
  const [{ windowManager }, { Pf2eNpcSheet }] = await Promise.all([import('/_loom/sdk/index.js'), import('./npc-sheet.mjs')]);
  windowManager.open(`actor-sheet-${id}`, Pf2eNpcSheet, { actorId: id });
}

async function chooseBuild(builds) {
  const list = document.createElement('div');
  for (const build of builds) {
    const p = document.createElement('p');
    p.textContent = `${build.name}: ${build.stats}`;
    list.append(p);
  }
  const name = await choose(localize('pf2e.eidolon.chooseBuild', 'Choose its attributes'), list, builds.map((b, i) => ({
    action: `build-${i}`, label: b.name, variant: 'primary', callback: () => b.name,
  })));
  return builds.find((b) => b.name === name) || null;
}

/** The two unarmed attacks every eidolon starts with: a primary one and an agile, finesse secondary one. */
function startingAttacks(attacks, build) {
  const [first = { name: 'Fist', damageType: 'bludgeoning' }, second = first] = attacks;
  const quick = num(build.abilities.dex) > num(build.abilities.str);
  const weapon = (attack, damage, traits) => ({
    name: attack.name,
    type: 'weapon',
    data: {
      ...getDefaultData('weapon'), damage, damageType: attack.damageType, category: 'unarmed', rank: 'T',
      traits: ['unarmed', ...traits], agile: traits.includes('agile'), finesse: traits.includes('finesse'),
    },
  });
  return [
    quick ? weapon(first, '1d6', ['deadly-d8', 'finesse']) : weapon(first, '1d8', ['shove']),
    weapon(second, '1d6', ['agile', 'finesse']),
  ];
}

/** Adds the abilities unlocked by the current level, each once, so one deleted by hand stays deleted. */
async function grantAbilities(eidolon, abilities, level) {
  const { api } = window.Loom;
  const granted = Array.isArray(eidolon.systemData?.eidolonAbilities) ? eidolon.systemData.eidolonAbilities : [];
  const due = abilities.filter((a) => a.level <= level && !granted.includes(a.name));
  if (!due.length) return;
  for (const ability of due) {
    // Texts also link common actions such as Shove; only the eidolon's own ones are granted
    const entries = (await Promise.all(ability.links.map(fetchCompendiumItem))).filter((e) => e?.data?.traits?.value?.includes('eidolon'));
    const items = entries.length
      ? entries.map((e) => ({ name: e.name, type: 'action', imgUrl: e.imgUrl || '', data: e.data }))
      : [{ name: ability.name, type: 'action', data: { ...getDefaultData('action'), actions: '', actionType: 'passive', description: ability.body } }];
    for (const item of items) await api.post(`${actorPath(eidolon.id)}/items`, item);
  }
  await api.put(actorPath(eidolon.id), { systemData: { eidolonAbilities: [...granted, ...due.map((a) => a.name)] } });
}

async function createEidolon(summoner) {
  const { api } = window.Loom;
  const owned = itemsArray(summoner.items).map((i) => i.name).find((name) => TYPES[name]);
  const type = owned || await chooseFrom(localize('pf2e.eidolon.chooseType', 'Choose your eidolon'), Object.keys(TYPES));
  if (!type) return null;
  const uuid = `Compendium.pf2e.classfeatures.Item.${TYPES[type]}`;
  const entry = await fetchCompendiumItem(uuid);
  const html = entry?.data?.description?.value ?? entry?.data?.description;
  const parsed = parseEidolon(html);
  if (!parsed.builds.length) {
    toast('pf2e.actions.effectMissing', 'Could not load this from the compendium.', {}, 'warning');
    return null;
  }
  const build = await chooseBuild(parsed.builds);
  if (!build) return null;
  const eidolon = await api.post('/actors', {
    name: `${type} (${summoner.name})`,
    type: 'npc',
    systemData: mergeDefaults({
      summonerId: summoner.id,
      eidolonType: type,
      level: num(summoner.systemData?.level) || 1,
      abilities: build.abilities,
      armor: { acBonus: build.acBonus, dexCap: build.dexCap },
      skills: Object.fromEntries(parsed.skills.map((key) => [key, { rank: 'T' }])),
      details: { biography: readDescription(html) },
    }, getDefaultData('npc')),
  });
  await api.put(actorPath(summoner.id), { systemData: { eidolonId: eidolon.id } });
  await shareOwnership(summoner, eidolon.id);
  for (const attack of startingAttacks(parsed.attacks, build)) await api.post(`${actorPath(eidolon.id)}/items`, attack);
  if (!owned) await addCompendiumItem(summoner.id, uuid);
  toast('pf2e.eidolon.created', '{name} created and linked to {summoner}.', { name: eidolon.name, summoner: summoner.name }, 'success');
  return { eidolon, parsed };
}

/** Opens the summoner's eidolon, creating and linking its sheet the first time. False when it did not come up. */
export async function openEidolon(actor) {
  const { api } = window.Loom;
  try {
    const summoner = await api.get(`${actorPath(actor.id)}?populate=true`);
    let eidolon = await loadLinked(summoner.systemData?.eidolonId);
    let parsed;
    if (eidolon) {
      const entry = await fetchCompendiumItem(`Compendium.pf2e.classfeatures.Item.${TYPES[eidolon.systemData?.eidolonType]}`);
      parsed = parseEidolon(entry?.data?.description?.value ?? entry?.data?.description);
    } else {
      const made = await createEidolon(summoner);
      if (!made) return false;
      ({ eidolon, parsed } = made);
    }
    await grantAbilities(eidolon, parsed.abilities, num(summoner.systemData?.level) || 1);
    await syncEidolon(summoner.id);
    await openActorSheet(eidolon.id);
    return true;
  } catch (err) {
    console.warn('[pf2e] Could not open the eidolon:', err);
    toast('pf2e.eidolon.failed', 'Could not create or open the sheet. Creating it needs permission to create actors: ask the GM.', {}, 'warning');
    return false;
  }
}
