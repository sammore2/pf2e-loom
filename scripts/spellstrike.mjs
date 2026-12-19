// PF2E — scripts/spellstrike.mjs
// Magus Spellstrike (2 actions): a spell that takes 1 or 2 actions and has a spell attack or a save, cast with no
// extra actions, then one melee Strike. The Strike stays spent until recharged (Recharge, Daily Preparation or a conflux spell).
import { itemsArray, readActionCost } from './utils.mjs';
import { spellRank, validateSpellCast } from './spellcasting.mjs';
import { strikeChoices } from './strike-actions.mjs';
import { collectRuleElements } from './rule-elements.mjs';
import { prepareActorRow } from './prepare-data.mjs';
import { castSpell } from './item-actions.mjs';
import { rollAttack } from './roll-engine.mjs';
import { spendActions } from './turn-actions.mjs';
import { choose } from './eidolon.mjs';
import { localize } from './i18n.mjs';

const toast = (key, fallback, vars, type = 'info') => window.Loom?.showToast?.(localize(key, fallback, vars), type);

/** The actor's spells that Spellstrike can cast now: 1 or 2 actions (a range counts by its minimum), a spell attack or a save. */
export function spellstrikeSpells(items, sd) {
  return (Array.isArray(items) ? items : []).filter((item) => {
    if (item?.type !== 'spell') return false;
    const sdata = item.system || item.data || {};
    const traits = Array.isArray(sdata.traits) ? sdata.traits : (sdata.traits?.value || []);
    if (!traits.includes('attack') && !sdata.defense?.save) return false;
    const cost = String(readActionCost(sdata)).match(/\d+/);
    if (!cost || Number(cost[0]) < 1 || Number(cost[0]) > 2) return false;
    if (traits.includes('cantrip')) return true;
    if (traits.includes('focus')) return validateSpellCast(sd, item, { isFocus: true, isCantrip: false }).canCast;
    if ((sd?.spellcasting?.type || 'prepared') === 'prepared') {
      // shortcut: a prepared spell needs an unspent slot holding it, checked here like castSpell does, not by its rank alone
      return Object.entries(sd?.preparedSlots || {}).some(([rank, slots]) => (Array.isArray(slots) ? slots : [])
        .some((s) => s?.spellId === item.id && !s.expended) && validateSpellCast(sd, item, { rank: Number(rank) }).canCast);
    }
    return validateSpellCast(sd, item, { rank: spellRank(sdata) }).canCast;
  });
}

/**
 * Spellstrike from the sheet: a spell (free of actions, its slot still spent) and one melee Strike.
 * Returns true when both happened and the Strike is now spent; 'recharged' when the flag was cleared instead; false otherwise.
 */
export async function spellstrike(actor) {
  const { api } = window.Loom;
  const fresh = await api.get(`/actors/${encodeURIComponent(actor.id)}?populate=true`).catch(() => null);
  if (!fresh) return false;
  const sd = fresh.systemData || {};
  if (sd.spellstrikeSpent) {
    const question = document.createElement('p');
    question.textContent = localize('pf2e.spellstrike.spent', 'Spellstrike is spent. Recharge it or use it anyway?');
    const picked = await choose(localize('pf2e.spellstrike.title', 'Spellstrike'), question, [
      { action: 'recharge', label: localize('pf2e.spellstrike.recharge', 'Recharge (◆)'), variant: 'primary', callback: () => 'recharge' },
      { action: 'anyway', label: localize('pf2e.spellstrike.useAnyway', 'Use anyway'), callback: () => 'anyway' },
    ]);
    if (picked === null) return false;
    if (picked === 'recharge') {
      await api.put(`/actors/${encodeURIComponent(actor.id)}`, { systemData: { spellstrikeSpent: false } });
      await spendActions(actor, '1');
      toast('pf2e.spellstrike.recharged', 'Spellstrike recharged.', {}, 'success');
      return 'recharged';
    }
  }

  const items = itemsArray(fresh.items);
  const spells = spellstrikeSpells(items, sd);
  if (!spells.length) {
    toast('pf2e.spellstrike.noSpells', 'No spell can be used with Spellstrike now.', {}, 'warning');
    return false;
  }
  const prepared = prepareActorRow({ ...fresh, items }).systemData;
  const weapons = strikeChoices(items, collectRuleElements(items, [], prepared).strikes, 'melee', localize('pf2e.sheets.unarmedStrike', 'Unarmed Strike'));

  const spellSelect = document.createElement('select');
  spellSelect.className = 'tat-in';
  spells.forEach((s, i) => spellSelect.add(new Option(s.name || '?', String(i))));
  const weaponSelect = document.createElement('select');
  weaponSelect.className = 'tat-in';
  weapons.forEach((w, i) => weaponSelect.add(new Option(w.name || '?', String(i))));
  const content = document.createElement('div');
  for (const [label, select] of [[localize('pf2e.spellstrike.spell', 'Spell'), spellSelect], [localize('pf2e.spellstrike.weapon', 'Weapon'), weaponSelect]]) {
    const text = document.createElement('p');
    text.textContent = label;
    content.append(text, select);
  }
  // The three buttons are the attacks of one action: the attack index sets the multiple attack penalty
  const attacks = ['firstAttack', 'secondAttack', 'thirdAttack'].map((key, n) => ({
    action: key,
    label: localize(`pf2e.actions.${key}`, ['1st attack', '2nd attack', '3rd attack'][n]),
    callback: () => `${spellSelect.value}:${weaponSelect.value}:${n}`,
  }));
  attacks[0].variant = 'primary';
  const picked = await choose(localize('pf2e.spellstrike.title', 'Spellstrike'), content, attacks);
  if (picked === null) return false;
  const [s, w, attack] = picked.split(':').map(Number);

  if (!(await castSpell(actor.id, spells[s].id, { free: true }))) return false;
  await rollAttack(fresh, weapons[w], attack, { free: true });
  await api.put(`/actors/${encodeURIComponent(actor.id)}`, { systemData: { spellstrikeSpent: true } });
  return true;
}
