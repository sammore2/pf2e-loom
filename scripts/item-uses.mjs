// PF2e — scripts/item-uses.mjs
// Limited uses of an item (its `frequency`): how many times it can be used before its period starts over.
import { num } from './utils.mjs';

/** Seconds of an ISO duration such as PT10M; null when `per` is not one. */
function durationSeconds(per) {
  const m = /^PT(?:(\d+)H)?(?:(\d+)M)?(?:(\d+)S)?$/.exec(String(per ?? ''));
  if (!m || !(m[1] || m[2] || m[3])) return null;
  return num(m[1]) * 3600 + num(m[2]) * 60 + num(m[3]);
}

/**
 * The stamp of the period a use belongs to; a new stamp means the period ended. Durations are tracked by 'time'
 * and need `now`, which is in seconds (restRecovery compares it with 24 * 60 * 60). Null when it cannot be tracked.
 */
export function usePeriod(per, { sd, now, turnKey } = {}) {
  if (per === 'day') return `day:${num(sd?.restCount)}`;
  if (per === 'round' || per === 'turn') return turnKey ? `turn:${turnKey}` : null;
  if (durationSeconds(per) !== null) return Number.isFinite(now) ? 'time' : null;
  return null;
}

/** The period's stamp, its maximum and the uses spent in it (zero once the period has ended). */
function currentState(frequency, saved, ctx) {
  const stamp = usePeriod(frequency?.per, ctx);
  const max = num(frequency?.max);
  if (!stamp || !(max > 0)) return null;
  const now = num(ctx.now);
  const seconds = durationSeconds(frequency.per);
  const lapsed = seconds !== null && now - num(saved?.at) >= seconds;
  const same = saved?.stamp === stamp && !lapsed;
  const used = same ? num(saved.used) : 0;
  return { stamp, max, used, at: used > 0 ? num(saved.at) : now };
}

/** Uses left this period, or null when the item has no frequency or its period cannot be tracked. */
export function usesLeft(frequency, saved, ctx = {}) {
  const state = currentState(frequency, saved, ctx);
  return state && { left: Math.max(0, state.max - state.used), max: state.max };
}

/** The state to save after a use. `at` is the time of the first use in the period. */
export function recordUse(frequency, saved, ctx = {}) {
  const state = currentState(frequency, saved, ctx);
  return state && { stamp: state.stamp, used: state.used + 1, at: state.at };
}

/** The Trigger of an action as its compendium text gives it, without tags or links, at most 160 characters. */
export function readTrigger(item) {
  const data = item?.system ?? item?.data ?? {};
  const desc = data.descriptionSource ?? data.description?.value ?? data.description;
  const found = /<strong>\s*Trigger\s*<\/strong>([\s\S]*?)<\/p>/i.exec(typeof desc === 'string' ? desc : '');
  if (!found) return '';
  return found[1].replace(/@UUID\[[^\]]*\]\{([^}]*)\}/g, '$1').replace(/<[^>]*>/g, '').replace(/\s+/g, ' ').trim().slice(0, 160);
}
