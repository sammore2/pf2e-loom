// PF2E — scripts/spellcasting.mjs
// Pure spellcasting resource management, daily preparation, refocus, and hero point expenditure.
// Compliant with Pathfinder 2e Remaster rules.

import { num } from './utils.mjs';
import { vialState } from './alchemy.mjs';

/** Rank of a spell; compendium spells only carry it as `level.value`. */
export function spellRank(sdata) {
  return num(sdata?.rank ?? sdata?.level) || 1;
}

/**
 * Validates whether an actor can cast a given spell.
 *
 * @param {Record<string, any>} actorSd
 * @param {Record<string, any>} spellItem
 * @param {{ rank?: number, isFocus?: boolean, isCantrip?: boolean }} [opts]
 * @returns {{ canCast: boolean, reason?: string, resourceType: 'none' | 'focus' | 'slot' | 'uses' }}
 */
export function validateSpellCast(actorSd, spellItem, opts = {}) {
  const sdata = spellItem?.system ?? spellItem?.data ?? {};
  const isCantrip = opts.isCantrip ?? (sdata.traits || []).includes('cantrip') ?? (sdata.rank === 0);
  const isFocus = opts.isFocus ?? (sdata.traits || []).includes('focus');

  // A creature's innate and prepared spells count their own uses
  if (sdata.uses) {
    return num(actorSd?.spellUses?.[spellItem.id]) < num(sdata.uses)
      ? { canCast: true, resourceType: 'uses' }
      : { canCast: false, reason: 'no-uses', resourceType: 'uses' };
  }
  if (isCantrip || sdata.atWill) {
    return { canCast: true, resourceType: 'none' };
  }

  if (isFocus) {
    const focusVal = num(actorSd?.focus?.value);
    if (focusVal < 1) {
      return { canCast: false, reason: 'insufficient-focus', resourceType: 'focus' };
    }
    return { canCast: true, resourceType: 'focus' };
  }

  const castRank = opts.rank ?? spellRank(sdata);
  const entryId = opts.entryId ?? sdata.entryId;
  const extraEntry = entryId && Array.isArray(actorSd?.extraSpellcasting)
    ? actorSd.extraSpellcasting.find((e) => e?.id === entryId)
    : null;
  const slots = (extraEntry ? extraEntry.slots : actorSd?.spellSlots)?.[castRank];
  const available = num(slots?.value);

  if (available < 1) {
    return { canCast: false, reason: 'slot-depleted', resourceType: 'slot' };
  }

  return { canCast: true, resourceType: 'slot' };
}

/**
 * Consumes spellcasting resource (slot or focus).
 * Does not mutate input actorSd; returns updated clone.
 *
 * @param {Record<string, any>} inputSd
 * @param {Record<string, any>} spellItem
 * @param {{ rank?: number, isFocus?: boolean, isCantrip?: boolean }} [opts]
 * @returns {{ systemData: Record<string, any>, consumed: boolean, resourceType: string }}
 */
export function consumeSpellResource(inputSd, spellItem, opts = {}) {
  const validation = validateSpellCast(inputSd, spellItem, opts);
  if (!validation.canCast) {
    return { systemData: inputSd, consumed: false, resourceType: validation.resourceType };
  }

  const sd = JSON.parse(JSON.stringify(inputSd || {}));

  if (validation.resourceType === 'uses') {
    sd.spellUses = { ...sd.spellUses, [spellItem.id]: num(sd.spellUses?.[spellItem.id]) + 1 };
    return { systemData: sd, consumed: true, resourceType: 'uses' };
  }

  if (validation.resourceType === 'focus') {
    sd.focus = sd.focus || { value: 1, max: 1 };
    sd.focus.value = Math.max(0, num(sd.focus.value) - 1);
    return { systemData: sd, consumed: true, resourceType: 'focus' };
  }

  if (validation.resourceType === 'slot') {
    const sdata = spellItem?.system ?? spellItem?.data ?? {};
    const castRank = opts.rank ?? spellRank(sdata);
    const entryId = opts.entryId ?? sdata.entryId;
    const extraEntry = entryId && Array.isArray(sd.extraSpellcasting)
      ? sd.extraSpellcasting.find((e) => e?.id === entryId)
      : null;
    const pool = extraEntry ? (extraEntry.slots = extraEntry.slots || {}) : (sd.spellSlots = sd.spellSlots || {});
    if (pool[castRank]) {
      pool[castRank].value = Math.max(0, num(pool[castRank].value) - 1);
    }
    return { systemData: sd, consumed: true, resourceType: 'slot' };
  }

  return { systemData: sd, consumed: false, resourceType: 'none' };
}

/**
 * Refocus activity: restores Focus Points up to the actor's max.
 */
export function refocusActor(inputSd, amount = 1) {
  const sd = JSON.parse(JSON.stringify(inputSd || {}));
  sd.focus = sd.focus || { value: 0, max: 0 };
  const current = num(sd.focus.value);
  const max = num(sd.focus.max);
  const target = Math.min(max, current + Math.max(1, num(amount)));
  const restored = target - current;
  sd.focus.value = target;
  return { systemData: sd, restored };
}

/** A normal rest recovers HP and affects only the corresponding conditions. */
export function restRecovery(sd, { sleepingInArmor = false, worldTime } = {}) {
  const conditions = sd.conditions ?? {};
  const conditionValue = (key) => num(conditions[key]?.value ?? conditions[key]);
  if (conditionValue('dying') > 0 || sd.dead || conditions.dead) return { blocked: 'dying' };
  if (Number.isFinite(worldTime) && Number.isFinite(sd.restedAt)
      && worldTime - sd.restedAt < 24 * 60 * 60) {
    return { blocked: 'tooSoon' };
  }

  const current = num(sd.hp?.value);
  const level = Math.max(1, num(sd.level));
  const normalHealing = Math.max(1, num(sd.abilities?.con?.value ?? sd.abilities?.con)) * level;
  const remainingDrained = Math.max(0, conditionValue('drained') - 1);
  const hpMaxAfterRest = Number.isFinite(sd.derived?.hpMaxWithoutDrained)
    ? Math.max(1, sd.derived.hpMaxWithoutDrained - remainingDrained * level)
    : num(sd.hp?.max);
  const healed = Math.max(0, Math.min(hpMaxAfterRest - current, normalHealing));
  const conditionPatch = {};
  for (const key of ['doomed', 'drained']) {
    const value = conditionValue(key);
    if (value > 1) conditionPatch[key] = value - 1;
    else if (value === 1) conditionPatch[`-=${key}`] = null;
  }
  if (sleepingInArmor) conditionPatch.fatigued = true;
  else if (conditions.fatigued) conditionPatch['-=fatigued'] = null;
  if (current + healed >= hpMaxAfterRest && conditionValue('wounded') > 0) {
    conditionPatch['-=wounded'] = null;
  }

  const systemData = { hp: { value: current + healed } };
  if (Object.keys(conditionPatch).length) systemData.conditions = conditionPatch;
  if (Number.isFinite(worldTime)) systemData.restedAt = worldTime;
  systemData.restCount = num(sd.restCount) + 1;
  return { systemData, healed };
}

/** Daily Preparation replenishes spell slots, prepared uses and Focus Points. */
export function dailyPreparation(inputSd) {
  const sd = JSON.parse(JSON.stringify(inputSd || {}));

  // Restore spell slots
  const restoreSlots = (pool) => {
    if (!pool) return;
    for (const rank of Object.keys(pool)) {
      if (pool[rank]) pool[rank].value = num(pool[rank].max);
    }
  };
  restoreSlots(sd.spellSlots);
  if (Array.isArray(sd.extraSpellcasting)) {
    for (const entry of sd.extraSpellcasting) restoreSlots(entry?.slots);
  }

  // Restore prepared spell slots
  if (sd.preparedSlots && typeof sd.preparedSlots === 'object') {
    for (const rank of Object.keys(sd.preparedSlots)) {
      if (Array.isArray(sd.preparedSlots[rank])) {
        for (const slot of sd.preparedSlots[rank]) {
          if (slot && typeof slot === 'object') {
            slot.expended = false;
          }
        }
      }
    }
  }

  // Restore the uses of a creature's spells (zero, not removed: the server merges)
  for (const id of Object.keys(sd.spellUses || {})) sd.spellUses[id] = 0;

  // Restore Focus
  if (sd.focus) {
    sd.focus.value = num(sd.focus.max);
  }

  // Versatile vials refill to their maximum, which depends on Intelligence
  if (sd.versatileVials !== undefined) sd.versatileVials = vialState(sd).max;
  // Spellstrike recharges each day
  if (sd.spellstrikeSpent !== undefined) sd.spellstrikeSpent = false;

  return { systemData: sd };
}

/**
 * Spend 1 Hero Point for a reroll.
 */
export function spendHeroPoint(inputSd) {
  const sd = JSON.parse(JSON.stringify(inputSd || {}));
  sd.heroPoints = sd.heroPoints || { value: 0, max: 3 };
  const current = num(sd.heroPoints.value);
  if (current < 1) {
    return { systemData: inputSd, success: false, reason: 'no-hero-points' };
  }
  sd.heroPoints.value = current - 1;
  return { systemData: sd, success: true };
}

/**
 * Heroic Recovery: spend all remaining Hero Points (min 1) to stabilize from Dying.
 */
export function heroicRecovery(inputSd) {
  const sd = JSON.parse(JSON.stringify(inputSd || {}));
  sd.heroPoints = sd.heroPoints || { value: 0, max: 3 };
  sd.conditions = sd.conditions || {};
  const current = num(sd.heroPoints.value);

  if (current < 1 || !sd.conditions.dying) {
    return { systemData: inputSd, success: false };
  }

  sd.heroPoints.value = 0;
  delete sd.conditions.dying;
  sd.hp = sd.hp || { value: 0 };
  sd.hp.value = 0; // Remains at 0 HP, but stable and no longer dying
  sd.conditions.unconscious = true;

  return { systemData: sd, success: true };
}

function scaleDiceFormula(expr, mult) {
  if (!expr || mult <= 1) return expr || '';
  return String(expr).replace(/(\d+)d(\d+)/g, (match, count, faces) => {
    return `${num(count) * mult}d${faces}`;
  });
}

function combineFormulas(baseFormula, extraFormula) {
  if (!baseFormula) return extraFormula || '';
  if (!extraFormula) return baseFormula;
  return `${baseFormula} + ${extraFormula}`;
}

/**
 * Heightens a spell's data to the given castRank, resolving interval and fixed heightening.
 * Pure function: does not mutate input; returns heightened clone.
 *
 * @param {Record<string, any>} spellData
 * @param {number} castRank
 * @returns {Record<string, any>}
 */
export function heightenSpell(spellData, castRank = 1) {
  if (!spellData) return {};
  const heightened = JSON.parse(JSON.stringify(spellData));
  const baseRank = spellRank(spellData);
  const targetRank = Math.max(baseRank, num(castRank) || baseRank);

  heightened.castRank = targetRank;
  if (targetRank <= baseRank || !spellData.heightening) {
    return heightened;
  }

  const h = spellData.heightening;

  // 1. Interval heightening (e.g. +1d8 per 1 or 2 ranks)
  if (h.type === 'interval') {
    const interval = Math.max(1, num(h.interval) || 1);
    const steps = Math.floor((targetRank - baseRank) / interval);
    if (steps > 0 && h.damage) {
      heightened.damage = heightened.damage || {};
      for (const [key, extraFormula] of Object.entries(h.damage)) {
        const scaledExtra = scaleDiceFormula(extraFormula, steps);
        if (heightened.damage[key]) {
          heightened.damage[key].formula = combineFormulas(heightened.damage[key].formula, scaledExtra);
        } else {
          heightened.damage[key] = {
            formula: scaledExtra,
            type: 'untyped',
            applyMod: false,
          };
        }
      }
    }
  }

  // 2. Fixed heightening (e.g. levels: { '5': { damage: ... }, '9': { damage: ... } })
  if (h.type === 'fixed' && h.levels) {
    const availableLevels = Object.keys(h.levels)
      .map(Number)
      .filter((lvl) => Number.isFinite(lvl) && lvl <= targetRank)
      .sort((a, b) => b - a);

    if (availableLevels.length > 0) {
      const bestLevel = availableLevels[0];
      const overrides = h.levels[bestLevel];
      if (overrides) {
        if (overrides.damage) {
          heightened.damage = JSON.parse(JSON.stringify(overrides.damage));
        }
        if (overrides.range) heightened.range = overrides.range;
        if (overrides.target) heightened.target = overrides.target;
        if (overrides.area) heightened.area = overrides.area;
      }
    }
  }

  return heightened;
}
