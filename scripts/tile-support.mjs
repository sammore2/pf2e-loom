// PF2E — scripts/tile-support.mjs
// What the Loom asks a ruleset for on tiles: tests, damage by the system's rules, and the checks that open a locked chest.
import { SAVE_KEYS, SKILL_ABILITIES } from './config.mjs';
import { applyToTarget, evaluateRollDegree } from './chat-card.mjs';
import { prepareActorRow } from './prepare-data.mjs';
import { rollPerception, rollSave, rollSkill } from './roll-engine.mjs';
import { loadHolder, num } from './utils.mjs';
import { localize } from './i18n.mjs';

const statLabel = (key) => localize(SKILL_ABILITIES[key] ? `pf2e.skills.${key}` : `pf2e.defenses.${key}`, key);

/** `LoomSystem.tileTests`: saves, Perception, skills and passive Perception, against a DC. */
export const tileTests = {
  difficulty: { get label() { return localize('pf2e.rolls.dc', 'DC'); }, default: 15 },
  list: () => [
    ...SAVE_KEYS.map((key) => ({ id: `save:${key}`, group: localize('pf2e.rollCategories.save', 'Saving Throw'), label: statLabel(key) })),
    { id: 'perception', label: statLabel('perception') },
    { id: 'passive:perception', group: localize('pf2e.tile.passive', 'Passive'), label: statLabel('perception'), passive: true },
    ...Object.keys(SKILL_ABILITIES).map((key) => ({ id: `skill:${key}`, group: localize('pf2e.rollCategories.skill', 'Skill'), label: statLabel(key) })),
  ],
  async roll({ testId, tokenId, difficulty, tag }) {
    const holder = (await loadHolder(tokenId))?.holder;
    if (!holder) return false;
    const [kind, key] = testId.split(':');
    if (kind === 'passive') {
      const total = 10 + num(prepareActorRow(holder).systemData?.perception?.total);
      return { passed: total >= difficulty, total };
    }
    const opts = { dc: difficulty, extraMeta: { tileTest: tag } };
    const rolled = kind === 'save' ? await rollSave(holder, key, opts) : kind === 'skill' ? await rollSkill(holder, key, opts) : await rollPerception(holder, opts);
    return Boolean(rolled);
  },
  // A natural 20 or 1 moves the degree, so the total alone does not tell
  passed: (roll, difficulty) => ['success', 'critSuccess'].includes(evaluateRollDegree({ ...roll, meta: { ...roll?.meta, dc: difficulty } }).degree),
};

/** Opens a locked chest: Thievery to pick it, Athletics to force it. */
async function rollLootCheck(actorId, checkId, tag) {
  const skill = { pick: 'thievery', force: 'athletics' }[checkId];
  const actor = skill ? await window.Loom.api.get(`/actors/${encodeURIComponent(actorId)}?populate=true`).catch(() => null) : null;
  if (!actor) return false;
  const options = [checkId === 'pick' ? 'action:pick-a-lock' : 'action:force-open'];
  return Boolean(await rollSkill(actor, skill, { options, extraMeta: { lootCheck: tag } }));
}

export function registerTileSupport() {
  window.Loom?.loot?.registerRoller?.(rollLootCheck);
  // A tile that changes Hit Points: resistances, temporary HP, dying and an eidolon's shared pool apply, like any other damage.
  window.Loom?.LoomHooks?.on?.('preTileAttribute', (change) => {
    if (!/^(attributes\.)?hp(\.value)?$/.test(String(change?.attribute)) || change.setTo !== null || !change.delta) return undefined;
    applyToTarget(change.castId, { amount: Math.abs(change.delta), isHeal: change.delta > 0 })
      .catch((err) => console.error('[pf2e] Could not apply the tile to the Hit Points:', err));
    return false;
  });
}
