// PF2E — scripts/reload.mjs
// Loaded rounds of a reloading weapon. The count lives on the actor as `weaponLoads[itemId]` and defaults to full.

/** Reload cost and capacity of a weapon with how many rounds are loaded now; null when the weapon does not reload. */
export function reloadState(item, sd = {}) {
  const sys = item?.system ?? item?.data ?? {};
  const cost = String(sys.reload?.value ?? '').trim();
  const capacity = Math.trunc(Number(sys.ammo?.capacity));
  if (!cost || !(capacity > 0)) return null;
  const saved = Number(sd?.weaponLoads?.[item.id]);
  const loaded = Number.isFinite(saved) ? Math.min(capacity, Math.max(0, Math.trunc(saved))) : capacity;
  return { cost, capacity, loaded };
}
