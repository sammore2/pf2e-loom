// PF2E — scripts/item-actions.mjs
// Makes actions, feats and spells usable: reads the checks, damage and effects written in their compendium
// text and turns them into buttons on the chat card.
import { SAVE_KEYS, SKILL_ABILITIES } from './config.mjs';
import { currentTargetIds, getItemType, itemsArray, loadHolder, num, readActionCost, readDescription, readValue } from './utils.mjs';
import { evaluateValue } from './formula.mjs';
import { buildRuleContext, collectRuleElements, extractRules } from './rule-elements.mjs';
import { activeBattleForm } from './battle-form.mjs';
import { readStrikes, strikeChoices } from './strike-actions.mjs';
import { applyChoices, choiceLabel, collectGrantedUuids, pendingChoices } from './choice-sets.mjs';
import { prepareActorRow } from './prepare-data.mjs';
import { consumeSpellResource, heightenSpell, spellRank, validateSpellCast } from './spellcasting.mjs';
import { chooseCost, findTurn, spendActions } from './turn-actions.mjs';
import { recordUse, usesLeft } from './item-uses.mjs';
import { rollAttack, rollCheck, rollPerception, rollSkill, spellDamageParts } from './roll-engine.mjs';
import { renderSpellSaveBar, sendChatCard } from './chat-card.mjs';
import { choose, openEidolon, opensEidolon } from './eidolon.mjs';
import { spellstrike } from './spellstrike.mjs';
import { elementalBlast } from './elemental-blast.mjs';
import { openCompanion, opensCompanion } from './companion.mjs';
import { classActionOptions, classEffectItem } from './class-actions.mjs';
import { localize } from './i18n.mjs';
import { kebab } from './checks.mjs';
import { alterTraits, derivedRollOptions } from './item-alterations.mjs';
import { quickAlchemy } from './alchemy.mjs';

// [[/act slug]] → skill and the defense of the target that sets the DC
const ACT_CHECKS = {
  grapple: ['athletics', 'fortitude'], shove: ['athletics', 'fortitude'], reposition: ['athletics', 'fortitude'],
  trip: ['athletics', 'reflex'], disarm: ['athletics', 'reflex'],
  climb: ['athletics'], 'force-open': ['athletics'], 'high-jump': ['athletics'], 'long-jump': ['athletics'], swim: ['athletics'], escape: ['athletics'],
  balance: ['acrobatics'], squeeze: ['acrobatics'], 'maneuver-in-flight': ['acrobatics'], 'grab-an-edge': ['acrobatics'],
  'tumble-through': ['acrobatics', 'reflex'],
  feint: ['deception', 'perception'], lie: ['deception', 'perception'], impersonate: ['deception', 'perception'], 'create-a-diversion': ['deception', 'perception'],
  demoralize: ['intimidation', 'will'], coerce: ['intimidation', 'will'],
  'make-an-impression': ['diplomacy', 'will'], request: ['diplomacy', 'will'], 'gather-information': ['diplomacy'],
  hide: ['stealth', 'perception'], sneak: ['stealth', 'perception'], 'conceal-an-object': ['stealth', 'perception'], 'avoid-notice': ['stealth'],
  steal: ['thievery', 'perception'], 'palm-an-object': ['thievery', 'perception'], 'pick-a-lock': ['thievery'], 'disable-device': ['thievery'],
  'administer-first-aid': ['medicine'], 'treat-poison': ['medicine'], 'treat-disease': ['medicine'], 'treat-wounds': ['medicine'],
  perform: ['performance'], track: ['survival'], subsist: ['survival'], 'sense-direction': ['survival'],
  seek: ['perception'], 'sense-motive': ['perception'],
  'decipher-writing': ['society'], 'create-forgery': ['society'], 'identify-magic': ['arcana'], craft: ['crafting'], repair: ['crafting'],
  'command-an-animal': ['nature', 'will'],
};

const PACK_FILES = { actionspf2e: 'actions', 'equipment-srd': 'equipment', ancestryfeatures: 'ancestry-features', 'spells-srd': 'spells', 'feats-srd': 'feats', classfeatures: 'class-features' };

export function actionGlyph(cost, fallback = '◆') {
  const str = String(cost ?? '').trim().toLowerCase();
  if (str === 'reaction' || str === 'r') return '↺';
  if (str === 'free' || str === 'f') return '◇';
  if (/^[1-3]a?$/.test(str)) return '◆'.repeat(Number(str[0]));
  const range = str.match(/^([1-3])\s*(to|or)\s*([1-3])$/);
  if (range) return `${'◆'.repeat(Number(range[1]))}${range[2] === 'to' ? '-' : '/'}${'◆'.repeat(Number(range[3]))}`;
  return str || fallback;
}

/** Compendium text with its @ tags. Items dropped on a sheet keep it in `descriptionSource`. */
function sourceText(item) {
  const data = item?.system ?? item?.data ?? {};
  const desc = data.descriptionSource ?? data.description?.value ?? data.description;
  return typeof desc === 'string' ? desc : '';
}

function splitTop(text, separators) {
  const parts = [];
  let depth = 0;
  let cur = '';
  for (const ch of text) {
    if ('([{'.includes(ch)) depth++;
    else if (')]}'.includes(ch)) depth--;
    if (depth === 0 && separators.includes(ch)) {
      parts.push(cur);
      cur = '';
    } else cur += ch;
  }
  parts.push(cur);
  return parts.map((p) => p.trim());
}

/** Resolves `(floor(@actor.level/2))d6 + @actor.level` to `3d6 + 6`; null when a value is unknown. */
export function resolveDiceFormula(source, ctx) {
  let text = String(source ?? '').trim();
  // Dice counts written as expressions
  for (let at = text.search(/\)d\d/); at >= 0; at = text.search(/\)d\d/)) {
    let start = at;
    for (let depth = 0; start >= 0; start--) {
      if (text[start] === ')') depth++;
      else if (text[start] === '(' && --depth === 0) break;
    }
    const count = start < 0 ? null : evaluateValue(text.slice(start, at + 1), ctx);
    if (count === null || count < 1) return null;
    text = `${text.slice(0, start)}${Math.floor(count)}${text.slice(at + 1)}`;
  }
  if (!/\dd\d/.test(text)) {
    const value = evaluateValue(text, ctx);
    return value === null || value <= 0 ? null : String(Math.floor(value));
  }
  const terms = [];
  let flat = 0;
  for (const raw of splitTop(text, '+')) {
    if (/^\d+d\d+$/.test(raw)) terms.push(raw);
    else if (/\dd\d/.test(raw)) {
      const inner = raw.startsWith('(') && raw.endsWith(')') ? resolveDiceFormula(raw.slice(1, -1), ctx) : null;
      const minus = inner === null ? raw.match(/^(\d+d\d+)\s*-\s*(.+)$/) : null;
      if (inner !== null) terms.push(inner);
      else if (minus && evaluateValue(minus[2], ctx) !== null) {
        terms.push(minus[1]);
        flat -= evaluateValue(minus[2], ctx);
      } else return null;
    } else {
      // `ceil(level/2) - 1` is one term here: only `+` splits
      const value = evaluateValue(raw, ctx);
      if (value === null) return null;
      flat += value;
    }
  }
  const total = Math.floor(flat);
  return `${terms.join(' + ')}${total ? ` ${total > 0 ? '+' : '-'} ${Math.abs(total)}` : ''}`;
}

/**
 * Reads the mechanics of an item for a prepared actor row.
 * @returns {{ checks: object[], damages: object[], effects: object[], grants: object[], selfEffect: object|null }}
 */
export function readItemMechanics(actor, item) {
  const text = sourceText(item);
  const data = item?.system ?? item?.data ?? {};
  const sd = actor?.systemData ?? {};
  const ctx = buildRuleContext(sd, item);
  const classDC = num(sd.classDC?.value);
  const spellRanked = (sd.spellcasting?.effectiveRank || sd.spellcasting?.rank || 'U') !== 'U';
  const spellDC = spellRanked ? num(sd.spellcasting?.dc) : 0;
  const ownDC = (against) => {
    if (['spell', 'arcane', 'divine', 'occult', 'primal'].includes(against)) return spellDC || classDC;
    return !against || against === 'class-spell' ? Math.max(classDC, spellDC) : classDC;
  };

  const unique = (list, key) => [...new Map(list.filter(Boolean).map((entry) => [key(entry), entry])).values()];

  const checks = [...text.matchAll(/@Check\[([^\]]*)\]/g)].map(([, body]) => {
    const params = Object.fromEntries(body.split('|').map((part, i) => {
      const at = part.indexOf(':');
      return at < 0 ? [i === 0 ? 'type' : part.trim(), i === 0 ? part.trim() : true] : [part.slice(0, at).trim(), part.slice(at + 1).trim()];
    }));
    const type = String(params.type || '').toLowerCase();
    const dc = params.dc ? evaluateValue(params.dc, ctx) : null;
    if (SAVE_KEYS.includes(type)) return { kind: 'save', stat: type, basic: params.basic === true || params.basic === 'true', dc: dc ?? ownDC(params.against) };
    if (type === 'flat') return dc === null ? null : { kind: 'flat', dc };
    const defense = params.defense || params.against || '';
    if (SKILL_ABILITIES[type] || type === 'perception') return { kind: 'skill', skill: type, defense, dc };
    return defense === 'ac' ? { kind: 'attack', modifier: ownDC('class-spell') - 10, defense } : null;
  });
  for (const [, slug, opts] of text.matchAll(/\[\[\/act ([\w-]+)([^\]]*)\]\]/g)) {
    const [defaultSkill, defense = ''] = ACT_CHECKS[slug] || [];
    const skill = opts.match(/(?:skill|statistic)=([\w-]+)/)?.[1] || defaultSkill;
    if (SKILL_ABILITIES[skill] || skill === 'perception') checks.push({ kind: 'skill', skill, defense, dc: null });
  }

  const damages = [];
  for (const [, body] of text.matchAll(/@Damage\[((?:[^[\]]|\[[^\]]*\])*)\]/g)) {
    for (const part of splitTop(splitTop(body, '|')[0], ',')) {
      const [, raw, tags = ''] = part.match(/^(.*?)(?:\[([^\]]*)\])?$/s);
      const formula = resolveDiceFormula(raw, ctx);
      const types = tags.split(',').map((t) => t.trim()).filter(Boolean);
      if (formula) damages.push({ formula, type: types.find((t) => !['persistent', 'precision', 'splash'].includes(t)) || 'untyped', persistent: types.includes('persistent') });
    }
  }

  const links = [...text.matchAll(/@UUID\[(Compendium\.pf2e\.([\w-]+)\.Item\.[^\]]+)\](?:\{([^}]*)\})?/g)]
    .map(([, uuid, pack, label]) => ({ uuid, pack, name: label || '' }));
  const selfEffect = data.selfEffect?.uuid ? { uuid: data.selfEffect.uuid, name: data.selfEffect.name || '' } : null;
  const isPassive = item?.type === 'feat' && !readActionCost(data);

  return {
    checks: unique(checks, (c) => JSON.stringify(c)),
    damages: unique(damages, (d) => JSON.stringify(d)),
    effects: unique([selfEffect, ...links.filter((l) => l.pack.endsWith('-effects'))], (l) => l.uuid),
    // A class feature such as the eidolon's abilities hands out actions and spells by link only
    grants: isPassive ? unique(links.filter((l) => ['actionspf2e', 'spells-srd'].includes(l.pack)), (l) => l.uuid) : [],
    selfEffect,
  };
}

const esc = (v) => String(v ?? '').replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

function button(dataset, label) {
  const attrs = Object.entries(dataset).filter(([, v]) => v !== null && v !== undefined && v !== '')
    .map(([k, v]) => ` data-${k}="${esc(v)}"`).join('');
  return `<button type="button" class="pf2e-dmg-apply-btn pf2e-item-act-btn"${attrs}>${esc(label)}</button>`;
}

const skillLabel = (key) => (key === 'perception' ? localize('pf2e.defenses.perception', key) : localize(`pf2e.skills.${key}`, key));

/** Buttons for everything an item can roll or apply. `effectsOnly` is for spells, whose cast card already rolls the rest. */
export function renderItemButtons(actor, item, { effectsOnly = false } = {}) {
  const { checks, damages, effects, grants } = readItemMechanics(actor, item);
  const base = { 'actor-id': actor?.id, name: item?.name };
  const castKey = newCastKey();
  const buttons = [];
  let saves = '';
  if (!effectsOnly) {
    // Abilities that tell their user to make Strikes get one button per Strike, before the rest
    const strikes = ['action', 'feat'].includes(getItemType(item)) && item?.name !== 'Spellstrike' && item?.name !== 'Elemental Blast' ? readStrikes(sourceText(item)) : null;
    for (let i = 0; strikes && i < strikes.count; i++) {
      buttons.push(button({ ...base, act: 'strike', kind: strikes.kind }, `⚔️ ${localize('pf2e.actions.strikeButton', 'Strike')}${strikes.count > 1 ? ` ${i + 1}` : ''}`));
    }
    for (const c of checks) {
      if (c.kind === 'save') {
        saves += renderSpellSaveBar({
          actorId: actor?.id, itemId: item?.id, castRank: 0, dc: c.dc, traits: itemTraits(item), stat: c.stat, basic: c.basic, hasDamage: false, targets: currentTargetIds().join(','), castKey,
        });
      } else if (c.kind === 'flat') {
        buttons.push(button({ ...base, act: 'flat', dc: c.dc }, `🎲 ${localize('pf2e.rolls.flatCheck', 'Flat Check')} (${localize('pf2e.rolls.dc', 'DC')} ${c.dc})`));
      } else if (c.kind === 'attack') {
        buttons.push(button({ ...base, act: 'attack', modifier: c.modifier, defense: c.defense }, `🎯 ${localize('pf2e.rollCategories.attack', 'Attack')}`));
      } else {
        const vs = c.dc !== null ? ` (${localize('pf2e.rolls.dc', 'DC')} ${c.dc})` : (c.defense ? ` vs ${localize(`pf2e.defenses.${c.defense}`, c.defense)}` : '');
        buttons.push(button({ ...base, act: 'skill', skill: c.skill, defense: c.defense, dc: c.dc }, `🎲 ${skillLabel(c.skill)}${vs}`));
      }
    }
    // Only the first damage follows the basic save; texts that list more are alternatives or riders.
    const basicSave = checks.some((c) => c.kind === 'save' && c.basic);
    damages.forEach((d, i) => {
      const key = basicSave && i === 0 && !d.persistent && d.type !== 'healing' ? castKey : '';
      const type = localize(`pf2e.damageTypes.${d.type}`, d.type);
      const persistent = d.persistent ? `${localize('pf2e.combatTools.persistentTitle', 'Persistent')} ` : '';
      buttons.push(button({ ...base, act: 'damage', formula: d.formula, type: d.type, 'cast-key': key }, `${d.type === 'healing' ? '💚' : '💥'} ${d.formula} ${persistent}${type}`));
    });
    for (const g of grants) {
      buttons.push(button({ ...base, act: 'grant', uuid: g.uuid }, `➕ ${localize('pf2e.actions.addToSheet', 'Add to sheet')}: ${g.name || '?'}`));
    }
    const classAction = classActionOptions(item, actor?.systemData);
    if (classAction) {
      const { check, options } = classAction;
      if (check && !checks.some((c) => c.kind === 'skill' && c.skill === check.skill)) {
        buttons.push(button({ ...base, act: 'skill', skill: check.skill, dc: check.dc }, `🎲 ${skillLabel(check.skill)} (${localize('pf2e.rolls.dc', 'DC')} ${check.dc})`));
      }
      for (const o of options) {
        const label = `✨ ${localize(`pf2e.classActions.${o.key}`, o.key)}${o.value !== undefined ? ` +${o.value}` : ''}`;
        buttons.push(o.uuid
          ? button({ ...base, act: 'effect', uuid: o.uuid }, label)
          : button({ ...base, act: 'class-effect', option: o.key }, label));
      }
    }
  }
  for (const e of effects) {
    const name = (e.name || item?.name || '').replace(/^(spell effect|effect):\s*/i, '');
    buttons.push(button({ ...base, act: 'effect', uuid: e.uuid }, `✨ ${localize('pf2e.actions.applyEffect', 'Apply')}: ${name}`));
  }
  return saves + (buttons.length ? `<div class="pf2e-damage-application-bar">${buttons.join('')}</div>` : '');
}

let sourcesPromise = null;

/** Loads a compendium entry from its Foundry-style uuid; null when the pack or the entry is missing. */
export async function fetchCompendiumItem(uuid) {
  const { api } = window.Loom;
  const [, , pack, , entryId] = String(uuid).split('.');
  sourcesPromise = sourcesPromise || api.get('/compendium/sources').catch(() => { sourcesPromise = null; return []; });
  const file = PACK_FILES[pack] || pack;
  const list = await sourcesPromise;
  for (const source of (Array.isArray(list) ? list : []).filter((s) => s.ownerName === 'pf2e')) {
    if (String(source.sourceId).toLowerCase().split(/[/:]/).at(-1).replace(/\.sqlite$/, '') !== file) continue;
    const entry = await api.get(`/compendium/sources/${encodeURIComponent(source.sourceId)}/entries/${encodeURIComponent(entryId)}`).catch(() => null);
    if (entry?.name) return entry;
  }
  return null;
}

const toast = (key, fallback, vars, type = 'info') => window.Loom?.showToast?.(localize(key, fallback, vars), type);

/** Stances replace each other: once the new one is on the sheet, the other `Stance: ` effects go. */
async function dropOtherStances(actorId, uuid) {
  const { api } = window.Loom;
  const [entry, actor] = await Promise.all([
    fetchCompendiumItem(uuid),
    api.get(`/actors/${encodeURIComponent(actorId)}?populate=true`).catch(() => null),
  ]);
  for (const i of itemsArray(actor?.items)) {
    if (i.type !== 'effect' || !String(i.name).startsWith('Stance: ') || i.name === entry?.name) continue;
    await api.delete(`/items/${i.id}`).catch((err) => console.warn('[pf2e] Could not remove the other stance:', err));
  }
}

/** Resolves ChoiceSet rules on an item about to be added to an actor, and collects any Compendium GrantItem UUIDs. */
export async function resolveItemChoices(actor, entry) {
  const prepared = prepareActorRow({ ...actor, items: itemsArray(actor?.items) });
  const sd = prepared.systemData;
  const picks = {};
  const uuids = {};
  const pending = pendingChoices(entry, { items: itemsArray(actor?.items), sd });
  if (pending.length) {
    const { chooseFrom } = await import('./eidolon.mjs');
    for (const { flag, choices } of pending) {
      const labels = choices.map((c) => localize(`pf2e.skills.${c.value}`, choiceLabel(c)));
      // Equal labels (two owned weapons of one name) get " (2)", " (3)" so the picked name maps back to its choice
      const seen = new Map();
      const names = labels.map((l) => {
        const n = (seen.get(l) || 0) + 1;
        seen.set(l, n);
        return n > 1 ? `${l} (${n})` : l;
      });
      const chosen = await chooseFrom(localize('pf2e.actions.chooseOption', 'Choose an option for {name}', { name: entry.name }), names);
      if (!names.includes(chosen)) return { cancelled: true, data: entry.data || {}, grantUuids: [], sd };
      const picked = choices[names.indexOf(chosen)];
      picks[flag] = picked.value;
      uuids[flag] = picked.uuid;
    }
  }
  const rawData = entry.data || entry.system || {};
  const data = applyChoices(rawData, picks, entry.name);
  const grantUuids = collectGrantedUuids(data, uuids, sd.derived?.rollOptions || [], rawData);
  return { cancelled: false, data, grantUuids, sd };
}

/** Adds each granted Compendium UUID to an actor, stopping at depth 3 to prevent cycles. */
export async function applyCompendiumGrants(actorId, grantUuids, depth = 0) {
  if (depth >= 3 || !Array.isArray(grantUuids) || !grantUuids.length) return;
  for (const uuid of grantUuids) {
    // Conditions come from the item while it is there (see prepareActor)
    if (uuid.includes('.conditionitems.')) continue;
    await addCompendiumItem(actorId, uuid, depth + 1);
  }
}

/** Adds a compendium entry to an actor's sheet once, with the temporary Hit Points it grants. */
export async function addCompendiumItem(actorId, uuid, depth = 0) {
  const { api } = window.Loom;
  const [entry, actor] = await Promise.all([
    fetchCompendiumItem(uuid),
    api.get(`/actors/${encodeURIComponent(actorId)}?populate=true`).catch(() => null),
  ]);
  if (!entry || !actor) {
    toast('pf2e.actions.effectMissing', 'Could not load this from the compendium.', {}, 'warning');
    return false;
  }
  if (itemsArray(actor.items).some((i) => i.type === entry.type && i.name === entry.name)) {
    if (depth === 0) toast('pf2e.actions.alreadyOnSheet', '{name} is already on the sheet.', { name: entry.name });
    return true;
  }
  const { cancelled, data, grantUuids, sd } = await resolveItemChoices(actor, entry);
  if (cancelled) return false;
  const resolved = { ...entry, data };
  let added = false;
  try {
    await api.post(`/actors/${encodeURIComponent(actor.id)}/items`, { name: entry.name, type: entry.type, imgUrl: entry.imgUrl || '', data });
    added = true;
    const ctx = buildRuleContext(sd, resolved);
    const formTemp = activeBattleForm([resolved], sd.derived?.rollOptions, sd)?.tempHP ?? 0;
    const temp = Math.max(0, formTemp, ...extractRules(resolved).filter((r) => r?.key === 'TempHP').map((r) => evaluateValue(r.value, ctx) ?? 0));
    // Temporary HP does not stack: the higher amount stays.
    if (temp > num(sd.hp?.temp)) await api.put(`/actors/${encodeURIComponent(actor.id)}`, { systemData: { hp: { temp } } });
    toast('pf2e.actions.addedToSheet', '{name} added to {actor}.', { name: entry.name, actor: actor.name }, 'success');
    await applyCompendiumGrants(actor.id, grantUuids, depth);
  } catch (err) {
    console.warn('[pf2e] Could not add the item to the actor:', err);
    toast('pf2e.actions.addFailed', 'No permission to change {actor}.', { actor: actor.name }, 'warning');
  }
  return added;
}

/** Puts an effect on an unlinked token, which has no items of its own: it is kept in the token's data. */
async function addTokenEffect({ holder, path }, uuid) {
  const entry = await fetchCompendiumItem(uuid);
  if (!entry) return toast('pf2e.actions.effectMissing', 'Could not load this from the compendium.', {}, 'warning');
  const { cancelled, data } = await resolveItemChoices(holder, entry);
  if (cancelled) return undefined;
  const kept = (holder.systemData?.tokenEffects || []).filter((e) => e.name !== entry.name);
  const effect = { id: newCastKey(), name: entry.name, type: entry.type, imgUrl: entry.imgUrl || '', data };
  try {
    await window.Loom.api.put(path, { systemData: { tokenEffects: [...kept, effect] } });
    return toast('pf2e.actions.addedToSheet', '{name} added to {actor}.', { name: entry.name, actor: holder.name }, 'success');
  } catch (err) {
    console.warn('[pf2e] Could not add the effect to the token:', err);
    return toast('pf2e.actions.addFailed', 'No permission to change {actor}.', { actor: holder.name }, 'warning');
  }
}

const itemTraits = (item) => [(item?.system ?? item?.data)?.traits].flat().flatMap((t) => t?.value ?? t ?? []);

const newCastKey = () => `${Date.now()}-${Math.random().toString(36).slice(2)}`;

/**
 * Posts an item with its buttons. `apply` means it is being used, not just shown: its actions are spent and the
 * effect it gives its user goes on the sheet.
 */
export async function useItemAction(actor, item, { apply = false } = {}) {
  const itemType = getItemType(item);
  const isPassive = readValue((item.system || item.data)?.actionType) === 'passive';
  const cost = readActionCost(item.system || item.data || {}) || (itemType === 'action' && !isPassive ? '1' : '');
  // A use that is out (or past the limit) is asked about before anything is paid or posted; untrackable uses ask nothing.
  const frequency = (item.system || item.data || {}).frequency;
  const usesCtx = apply && frequency ? { sd: actor.systemData || {}, now: window.Loom?.time?.now, turnKey: (await findTurn(actor.id))?.key } : null;
  const uses = usesCtx ? usesLeft(frequency, actor.systemData?.itemUses?.[item.id], usesCtx) : null;
  if (uses?.left <= 0) {
    const question = document.createElement('p');
    question.textContent = localize('pf2e.actions.noUsesLeft', '{name} has no uses left. Use it anyway?', { name: item.name });
    if (!(await choose(item.name, question, [
      { action: 'use', label: localize('pf2e.actions.useAnyway', 'Use anyway'), variant: 'primary', callback: () => 'use' },
    ]))) return;
  }
  if (apply && ['action', 'feat'].includes(itemType) && item.name === 'Elemental Blast') return elementalBlast(actor);
  const paid = apply ? await chooseCost(actor, cost) : cost;
  if (paid === null) return;
  if (apply && !actor.systemData?.summonerId && opensEidolon(item) && !(await openEidolon(actor))) return;
  if (apply && item.name === 'Quick Alchemy' && !(await quickAlchemy(actor, item))) return;
  if (apply && item.name === 'Spellstrike' && (await spellstrike(actor)) !== true) return;
  const row = prepareActorRow({ ...actor, items: itemsArray(actor?.items) });
  const data = item.system || item.data || {};
  const traits = Array.isArray(data.traits) ? data.traits : (data.traits?.value || []);
  const lead = ['trigger', 'requirements'].filter((key) => typeof data[key] === 'string' && data[key])
    .map((key) => `**${localize(`pf2e.actions.${key}`, key)}:** ${data[key]}\n`).join('');
  await sendChatCard(actor, {
    name: item.name,
    glyph: actionGlyph(paid, ''),
    traits,
    type: localize(`pf2e.itemTypes.${itemType}`, 'Action'),
    desc: `${lead}${lead ? '\n' : ''}${readDescription(data.description)}`,
    // Spells roll from their cast card, which knows the rank they were cast at
    extraHtml: ['weapon', 'melee'].includes(itemType)
      ? renderSpellSaveBar({ actorId: actor.id, itemId: item.id, kind: 'weapon', hasAttack: true, hasDamage: true, targets: '' })
      : renderItemButtons(row, item, { effectsOnly: itemType === 'spell' }),
  });
  if (!apply) return;
  await spendActions(actor, paid);
  if (item.name === 'Recharge Spellstrike') await window.Loom.api.put(`/actors/${encodeURIComponent(actor.id)}`, { systemData: { spellstrikeSpent: false } });
  if (uses) {
    // Only a failure to record is logged: the actions are already spent.
    const saved = recordUse(frequency, actor.systemData?.itemUses?.[item.id], usesCtx);
    await window.Loom.api.put(`/actors/${encodeURIComponent(actor.id)}`, { systemData: { itemUses: { [item.id]: saved } } })
      .catch((err) => console.warn('[pf2e] Could not record the use:', err));
  }
  window.Loom?.itemUsed?.(actor.id, item.id);
  if (opensCompanion(item)) await openCompanion(actor, item);
  if (data.selfEffect?.uuid) {
    const added = await addCompendiumItem(actor.id, data.selfEffect.uuid);
    // The old stance goes only once the new one is on the sheet, so a failure never leaves the character with none.
    if (added && traits.includes('stance')) await dropOtherStances(actor.id, data.selfEffect.uuid);
  }
}

/**
 * Casts a spell: pays its slot or Focus Point and its actions, then posts the card that rolls the rest.
 * `slot` is the prepared slot that was clicked; without it a prepared caster uses the first one holding the spell.
 * `free` is the Spellstrike cast: no actions are asked for or spent. Returns true only when the spell was cast.
 */
export async function castSpell(actorId, itemId, { castRank: wantedRank = 0, slot = null, free = false } = {}) {
  const { api } = window.Loom;
  const actor = await api.get(`/actors/${encodeURIComponent(actorId)}?populate=true`).catch(() => null);
  const item = itemsArray(actor?.items).find((i) => String(i.id) === String(itemId));
  if (!item) return false;
  const row = prepareActorRow({ ...actor, systemData: JSON.parse(JSON.stringify(actor.systemData || {})), items: itemsArray(actor.items) });
  const sd = row.systemData;
  const sdata = item.system || item.data || {};
  const baseTraits = Array.isArray(sdata.traits) ? sdata.traits : (sdata.traits?.value || []);
  const isCantrip = baseTraits.includes('cantrip');
  const isFocus = baseTraits.includes('focus');
  const spellOptions = ['item:type:spell', `item:slug:${kebab(item.name)}`, ...baseTraits.flatMap((t) => [`item:trait:${t}`, `item:${t}`]), ...derivedRollOptions(sd)];
  const traits = alterTraits(item, baseTraits, itemsArray(actor.items), spellOptions);
  const baseRank = spellRank(sdata);
  const warn = (msg) => window.Loom?.showToast?.(msg, 'warning');

  let castRank = Math.max(baseRank, num(wantedRank) || num(sdata.castRank));
  let used = null;
  const entryId = sdata.entryId;
  const extraEntry = entryId && Array.isArray(sd.extraSpellcasting)
    ? sd.extraSpellcasting.find((e) => e?.id === entryId)
    : null;
  const entryType = extraEntry?.type || sd.spellcasting?.type;
  if (sdata.uses || (sdata.atWill && !isCantrip)) { /* cast at the rank the stat block gives */ }
  else if (isCantrip || isFocus) castRank = Math.max(baseRank, num(extraEntry?.autoRank) || Math.ceil(num(sd.level) / 2));
  else if (entryType === 'prepared' && !extraEntry) {
    const ranks = slot ? [num(slot.rank)] : Object.keys(sd.preparedSlots || {}).map(Number).sort((a, b) => a - b);
    for (const rank of ranks) {
      const index = slot ? num(slot.index) : (sd.preparedSlots[rank] || []).findIndex((s) => s?.spellId === item.id && !s.expended);
      const found = sd.preparedSlots?.[rank]?.[index];
      if (found?.spellId === item.id && !found.expended) {
        used = { rank, index };
        break;
      }
    }
    if (!used) {
      warn(localize(slot ? 'pf2e.spellcasting.slotAlreadyExpended' : 'pf2e.spellcasting.prepareFirst', 'Prepare {name} in a free slot first.', { name: item.name }));
      return false;
    }
    castRank = used.rank;
  }

  const opts = { rank: castRank, isFocus, isCantrip, entryId };
  const validation = validateSpellCast(sd, item, opts);
  if (!validation.canCast) {
    warn(validation.reason === 'no-uses'
      ? localize('pf2e.spellcasting.noUses', 'Cannot cast {name}: no uses left today.', { name: item.name })
      : validation.reason === 'insufficient-focus'
      ? localize('pf2e.spellcasting.insufficientFocus', 'Cannot cast {name}: Not enough Focus Points.', { name: item.name })
      : localize('pf2e.spellcasting.slotDepleted', 'Cannot cast {name}: No Rank {rank} spell slots remaining.', { name: item.name, rank: castRank }));
    return false;
  }
  const cost = free ? '' : await chooseCost(actor, readActionCost(sdata) || '2');
  if (cost === null) return false;

  const { systemData: paid, resourceType } = consumeSpellResource(sd, item, opts);
  let note = isCantrip
    ? localize('pf2e.spellcasting.cantripCast', 'Cast Cantrip {name}.', { name: item.name })
    : localize('pf2e.spellcasting.castSuccess', 'Cast {name} (Rank {rank}).', { name: item.name, rank: castRank });
  if (resourceType !== 'none') {
    const change = resourceType === 'focus'
      ? { focus: paid.focus }
      : resourceType === 'uses' ? { spellUses: paid.spellUses }
      : extraEntry ? { extraSpellcasting: paid.extraSpellcasting } : { spellSlots: paid.spellSlots };
    if (used) {
      const list = paid.preparedSlots[used.rank];
      list[used.index].expended = true;
      change.preparedSlots = { [used.rank]: list };
    }
    await api.put(`/actors/${encodeURIComponent(actor.id)}`, { systemData: change });
    const paidPool = extraEntry ? paid.extraSpellcasting?.find((e) => e?.id === entryId)?.slots : paid.spellSlots;
    note = resourceType === 'uses'
      ? localize('pf2e.spellcasting.usesCast', 'Cast {name} ({remaining} of {max} left today).', { name: item.name, remaining: num(sdata.uses) - num(paid.spellUses[item.id]), max: num(sdata.uses) })
      : resourceType === 'focus'
      ? localize('pf2e.spellcasting.focusCast', 'Cast Focus Spell {name} (1 Focus Point spent, {remaining} remaining).', { name: item.name, remaining: num(paid.focus?.value) })
      : localize('pf2e.spellcasting.slotCast', 'Cast {name} using Rank {rank} slot ({remaining} slots remaining).', { name: item.name, rank: castRank, remaining: num(paidPool?.[castRank]?.value) });
  }
  if (!free) await spendActions(actor, cost);

  const heightened = heightenSpell(sdata, castRank);
  const save = heightened.defense?.save;
  const stat = save ? String(save.statistic || 'fortitude').toLowerCase() : '';
  const activeEntry = extraEntry || sd.spellcasting;
  const dc = num(activeEntry?.dc) || 10 + num(activeEntry?.attack);
  const damage = spellDamageParts(heightened);
  const healing = spellDamageParts(heightened, true);
  const typeLabel = (type) => localize(`pf2e.damageTypes.${type}`, type);
  let details = '';
  if (stat) {
    details += `\n\n🛡 **${localize('pf2e.spellcasting.dc', 'Spell DC')}:** ${dc} vs ${localize(`pf2e.defenses.${stat}`, stat)}${save.basic ? ` (${localize('pf2e.checks.basic', 'Basic')})` : ''}`;
    if (save.basic) {
      details += ['critSuccess', 'success', 'failure', 'critFailure'].map((degree) => `\n• **${localize(`pf2e.degrees.${degree}`, degree)}:** ${localize(`pf2e.spellcasting.degree${degree[0].toUpperCase()}${degree.slice(1)}`, '')}`).join('');
    }
  }
  if (damage.length) details += `\n\n💥 **${localize('pf2e.combatTools.damage', 'Damage')}:** ${damage.map((d) => `${d.formula} ${typeLabel(d.type || 'untyped')}`).join(' + ')}`;
  if (healing.length) details += `\n\n💚 **${localize('pf2e.chat.rollHealing', 'Healing')}:** ${healing.map((d) => d.formula).join(' + ')}`;

  const hasAttack = traits.includes('attack');
  const bar = hasAttack || stat || damage.length || healing.length
    ? renderSpellSaveBar({
      actorId: actor.id, itemId: item.id, castRank, dc, traits: [...traits, 'magical'], stat, basic: !!save?.basic, hasAttack,
      hasDamage: damage.length > 0, hasHealing: healing.length > 0, targets: currentTargetIds().join(','), castKey: newCastKey(),
    })
    : '';
  await sendChatCard(actor, {
    name: item.name,
    glyph: actionGlyph(cost),
    traits,
    type: `${localize('pf2e.itemTypes.spell', 'Spell')} (${localize('pf2e.sheets.rank', 'Rank')} ${castRank})`,
    desc: `${note}${details}\n\n${readDescription(sdata.description)}`,
    extraHtml: bar + renderItemButtons(row, item, { effectsOnly: true }),
  });

  // A conflux spell that takes actions recharges a spent Spellstrike
  if (!free && traits.includes('conflux') && actor.systemData?.spellstrikeSpent && /^\d/.test(String(cost))) {
    await api.put(`/actors/${encodeURIComponent(actor.id)}`, { systemData: { spellstrikeSpent: false } });
    toast('pf2e.spellstrike.recharged', 'Spellstrike recharged.', {}, 'success');
  }
  if (Array.isArray(sdata.effects) && sdata.effects.length) {
    const { applySpellOrItemEffects } = await import('./effects.mjs');
    void applySpellOrItemEffects(actor, item);
  }
  const range = Number(String(readValue(sdata.range)).match(/[\d.]+/)?.[0]);
  window.Loom.itemUsed?.(actor.id, item.id, {
    ...(range > 0 ? { range } : {}),
    // The attack roll moves the 3D token by itself; other spells are shown here
    motion: hasAttack || free ? 'none' : stat ? 'spell' : 'cast',
  });
  return true;
}

/** Click on one of the buttons made by renderItemButtons. */
export async function runItemButton(btn) {
  const { actorId, act, name, skill, defense, dc, formula, type, castKey, uuid, modifier, option: optionKey, kind } = btn.dataset;
  if (act === 'effect' || act === 'grant') {
    const targets = act === 'effect' ? currentTargetIds() : [];
    if (!targets.length) return addCompendiumItem(actorId, uuid);
    for (const tid of targets) {
      const loaded = await loadHolder(tid);
      if (loaded?.path.startsWith('/actors/')) await addCompendiumItem(loaded.holder.id, uuid);
      else if (loaded) await addTokenEffect(loaded, uuid);
    }
    return undefined;
  }
  if (act === 'class-effect') {
    const { api } = window.Loom;
    const actor = await api.get(`/actors/${encodeURIComponent(actorId)}?populate=true`).catch(() => null);
    // Read again from the stored sheet: the button's dataset is not trusted for the value
    const baseOption = actor ? classActionOptions({ name }, prepareActorRow(actor).systemData)?.options.find((o) => o.key === optionKey) : null;
    if (!actor || !baseOption) return toast('pf2e.actions.effectMissing', 'Could not load this from the compendium.', {}, 'warning');
    const option = { ...baseOption };
    if (optionKey === 'mortalWeakness') {
      const tid = currentTargetIds()[0];
      const loaded = tid ? await loadHolder(tid).catch(() => null) : null;
      const targetWeaknesses = loaded ? Object.values(prepareActorRow(loaded.holder).systemData?.derived?.weaknesses || {}).map(Number).filter(Number.isFinite) : [];
      if (targetWeaknesses.length) option.value = Math.max(...targetWeaknesses);
    }
    const entry = classEffectItem(`${name} (${localize(`pf2e.classActions.${optionKey}`, optionKey)})`, option);
    try {
      for (const old of itemsArray(actor.items).filter((i) => i.type === entry.type && i.name.startsWith(`Effect: ${name} (`))) await api.delete(`/items/${old.id}`);
      await api.post(`/actors/${encodeURIComponent(actor.id)}/items`, { name: entry.name, type: entry.type, imgUrl: '', data: entry.data });
      return toast('pf2e.actions.addedToSheet', '{name} added to {actor}.', { name: entry.name, actor: actor.name });
    } catch {
      return toast('pf2e.actions.addFailed', 'No permission to change {actor}.', { actor: actor.name }, 'warning');
    }
  }
  if (act === 'damage') {
    window.Loom?.dispatchRoll?.({
      formula,
      actorId,
      mode: 'public',
      meta: { label: name, system: 'pf2e', rollType: castKey ? 'spellDamage' : 'damage', damageType: type, ...(castKey ? { castKey, ts: Date.now() } : {}) },
    });
    return undefined;
  }
  if (act === 'strike') {
    const actor = await window.Loom.api.get(`/actors/${encodeURIComponent(actorId)}?populate=true`).catch(() => null);
    if (!actor) return undefined;
    const items = itemsArray(actor.items);
    const choices = strikeChoices(items, collectRuleElements(items, [], prepareActorRow(actor).systemData).strikes, kind, localize('pf2e.sheets.unarmedStrike', 'Unarmed Strike'));
    const select = document.createElement('select');
    select.className = 'tat-in';
    choices.forEach((c, i) => select.add(new Option(c.name || '?', String(i))));
    // The three buttons are the Strikes of one action: the attack index sets the multiple attack penalty
    const attacks = ['firstAttack', 'secondAttack', 'thirdAttack'].map((key, n) => ({
      action: key,
      label: localize(`pf2e.actions.${key}`, ['1st attack', '2nd attack', '3rd attack'][n]),
      callback: () => `${select.value}:${n}`,
    }));
    attacks[0].variant = 'primary';
    const picked = await choose(localize('pf2e.actions.chooseWeapon', 'Strike with which weapon?'), select, attacks);
    if (picked === null) return undefined;
    const [index, attack] = picked.split(':').map(Number);
    return rollAttack(actor, choices[index], attack, { free: true });
  }
  const actor = await window.Loom.api.get(`/actors/${encodeURIComponent(actorId)}?populate=true`).catch(() => null);
  if (!actor) return undefined;
  if (act === 'flat') return rollCheck(actor, { label: `${name} (${localize('pf2e.rolls.flatCheck', 'Flat Check')})`, dc: num(dc) });
  let rollDc = dc ? num(dc) : null;
  const tid = currentTargetIds()[0];
  if (rollDc === null && defense && tid) {
    const holder = (await loadHolder(tid).catch(() => null))?.holder;
    const sd = holder ? prepareActorRow(holder)?.systemData : null;
    if (defense === 'ac') rollDc = num(sd?.armor?.value ?? sd?.ac) || null;
    else if (sd && (sd.saves?.[defense] || sd[defense])) rollDc = 10 + num((sd.saves?.[defense] ?? sd[defense]).total);
  }
  if (act === 'attack') return rollCheck(actor, { label: name, modifier: num(modifier), dc: rollDc });
  // Bonuses for one action ("+2 to Trip") ask for it by name
  const options = [`action:${kebab(name)}`, `self:action:slug:${kebab(name)}`, `check:statistic:${skill}`];
  if (skill === 'perception') return rollPerception(actor, { label: name, dc: rollDc, options });
  return rollSkill(actor, skill, { label: `${name} (${skillLabel(skill)})`, dc: rollDc, options });
}
