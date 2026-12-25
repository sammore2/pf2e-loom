// PF2E — scripts/familiar.mjs
// A familiar: a `familiar` actor linked by id. The master keeps `familiarId` and the familiar keeps `masterId`.
// The familiar follows its master's level, saves, AC and skills, and keeps its own Hit Points.
import { getDefaultData } from './schema.mjs';
import { mergeDefaults, num } from './utils.mjs';
import { prepareActorRow } from './prepare-data.mjs';
import { actorPath, loadLinked, shareOwnership, toast } from './eidolon.mjs';

/** Features that GIVE a familiar, by lower-cased name (read from packs-orc feats and class-features). Upgrades such as Enhanced or Improved Familiar are left out. */
const FAMILIAR_GRANTS = new Set([
  'familiar', 'familiar (witch)', 'alchemical familiar', 'draconic familiar', 'elemental familiar (kineticist)',
  'emissary familiar', 'familiar master dedication', 'hyena familiar', 'leshy familiar', 'mask familiar',
  'rat familiar', 'spirit familiar (animist)',
]);

export const grantsFamiliar = (item) => item?.type === 'feat' && FAMILIAR_GRANTS.has(String(item.name ?? '').toLowerCase());

/** The familiar's statistics from its master's system data. Pure: used by the sheet's sync button and by the links. */
export function familiarStats(msd = {}) {
  const level = num(msd.level) || 1;
  // Level plus the master's spellcasting attribute, Charisma for one who casts no spells
  const casts = (msd.spellcasting?.effectiveRank || msd.spellcasting?.rank || 'U') !== 'U';
  const skill = level + num(msd.abilities?.[casts ? msd.spellcasting.attribute : 'cha']?.value);
  return {
    level,
    hp: { max: level * 5 },
    ac: { value: num(msd.armor?.value) || 15 },
    perception: { total: skill },
    saves: {
      fortitude: { total: num(msd.saves?.fortitude?.total) || (level + num(msd.abilities?.con?.value)) },
      reflex: { total: num(msd.saves?.reflex?.total) || (level + num(msd.abilities?.dex?.value)) },
      will: { total: num(msd.saves?.will?.total) || (level + num(msd.abilities?.wis?.value)) },
    },
    skills: { acrobatics: { total: skill }, stealth: { total: skill } },
  };
}

/** The same from a master loaded with its items: armor, saves and AC are computed, not stored. */
export const statsFromMaster = (master) => familiarStats(prepareActorRow(master).systemData);

/** Whether every value in `next` already holds in `current`. */
const holds = (next, current) => Object.entries(next).every(([key, value]) => (value && typeof value === 'object'
  ? holds(value, current?.[key]) : value === current?.[key]));

async function openFamiliarSheet(id) {
  const [{ windowManager }, { Pf2eFamiliarSheet }] = await Promise.all([import('/_loom/sdk/index.js'), import('./familiar-sheet.mjs')]);
  windowManager.open(`actor-sheet-${id}`, Pf2eFamiliarSheet, { actorId: id });
}

/** Opens the familiar of a granting feat, creating it the first time. */
export async function openFamiliar(actor) {
  const { api } = window.Loom;
  try {
    const master = await api.get(`${actorPath(actor.id)}?populate=true`);
    let familiar = await loadLinked(master.systemData?.familiarId);
    if (!familiar) {
      const stats = statsFromMaster(master);
      familiar = await api.post('/actors', {
        name: `Familiar (${master.name})`,
        type: 'familiar',
        systemData: mergeDefaults({
          masterId: master.id,
          master: master.name,
          ...stats,
          hp: { ...stats.hp, value: stats.hp.max },
        }, getDefaultData('familiar')),
      });
      await api.put(actorPath(master.id), { systemData: { familiarId: familiar.id } });
      await shareOwnership(master, familiar.id);
      master.systemData = { ...master.systemData, familiarId: familiar.id };
    }
    await syncFamiliar(master);
    await openFamiliarSheet(familiar.id);
    return true;
  } catch (err) {
    console.warn('[pf2e] Could not open the familiar:', err);
    toast('pf2e.eidolon.failed', 'Could not create or open the sheet. Creating it needs permission to create actors: ask the GM.', {}, 'warning');
    return false;
  }
}

/** Brings the linked familiar to its master's statistics. Writes only what changed; keeps the damage already taken. */
export async function syncFamiliar(master) {
  const { api } = window.Loom;
  const id = master?.systemData?.familiarId;
  if (!id) return;
  try {
    const familiar = await api.get(actorPath(id));
    const sd = familiar?.systemData;
    if (!sd || sd.masterId !== master.id) return;
    const stats = statsFromMaster(await api.get(`${actorPath(master.id)}?populate=true`));
    const next = { master: master.name, ...stats };
    const max = stats.hp.max;
    if (max !== num(sd.hp?.max)) next.hp = { max, value: Math.max(0, Math.min(max, num(sd.hp?.value) + max - num(sd.hp?.max))) };
    if (holds(next, sd)) return;
    await api.put(actorPath(id), { systemData: next });
  } catch (err) {
    // Deleted, or this user may not edit it: whoever may does the same on their side
    console.debug('[pf2e] Familiar not synced:', err);
  }
}

export function registerFamiliarHooks() {
  const seen = new Map();
  window.Loom?.LoomHooks?.on('actor.updated', (doc) => {
    const sd = doc?.systemData;
    if (!sd?.familiarId) return;
    const key = JSON.stringify([sd.level, sd.abilities, sd.armor, sd.saves, sd.perception]);
    if (seen.get(doc.id) === key) return;
    seen.set(doc.id, key);
    void syncFamiliar(doc);
  });
}
