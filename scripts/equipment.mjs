// PF2E — scripts/equipment.mjs
// Equipment resolution: equipped armor, shield, weapons, and equipment state.

import { reinforcedShield } from './runes.mjs';

export const EQUIPMENT_STATES = ['carried', 'worn', 'held', 'stowed'];

function num(v) {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

export function itemsArray(items) {
  if (Array.isArray(items)) return items;
  if (Array.isArray(items?.contents)) return items.contents;
  return [];
}

/** Whether the sheet shows an item as equipped. Compendium items store `equipped` as an object. */
export function isEquipped(item, state = 'worn') {
  const data = item?.system ?? item?.data ?? {};
  return data.equipmentState ? data.equipmentState === state : Boolean(data.equipped || data.worn);
}

/** Fundamental and property runes of a weapon or armor. Property runes come as a list, an indexed object or typed text. */
export function itemRunes(item) {
  const runes = (item?.system ?? item?.data ?? {}).runes || {};
  const property = typeof runes.property === 'string' ? runes.property.split(',') : Object.values(runes.property || {});
  return {
    potency: num(runes.potency), striking: num(runes.striking), resilient: num(runes.resilient),
    property: property.map((p) => String(p).trim().toLowerCase().replace(/[^a-z]/g, '')).filter(Boolean),
  };
}

/** Hit Points of a shield. Items hold them as a number or as { value, max }; the broken threshold is half the maximum. */
export function shieldHp(item) {
  const data = item?.system ?? item?.data ?? {};
  const value = num(data.hp?.value ?? data.hp);
  const base = num(data.hpMax) || num(data.hp?.max) || value;
  const { hpMax: max, hardness } = reinforcedShield(num(data.runes?.reinforcing), num(data.hardness), base);
  // An undamaged shield starts at the Hit Points its rune gives
  if (value === base) return { value: max, max, hardness, brokenThreshold: num(data.brokenThreshold) || Math.floor(max / 2) };
  return { value, max, hardness, brokenThreshold: num(data.brokenThreshold) || Math.floor(max / 2) };
}

/** Gets the active worn armor item from actor items. */
export function getWornArmor(items = []) {
  const list = itemsArray(items);
  return list.find((i) => i?.type === 'armor' && isEquipped(i)) || null;
}

/**
 * Gets the active held shield item from actor items.
 */
export function getHeldShield(items = []) {
  const list = itemsArray(items);
  return list.find((i) => i?.type === 'shield' && isEquipped(i, 'held')) || null;
}

/**
 * Extracts armor statistics for calculations.
 */
export function resolveArmorStats(armorItem, defaultArmor = {}) {
  if (!armorItem) {
    return {
      acBonus: 0,
      dexCap: null,
      checkPenalty: 0,
      speedPenalty: 0,
      strength: null,
      category: 'unarmored',
      name: 'Unarmored',
      itemId: null,
    };
  }

  const data = armorItem.system ?? armorItem.data ?? {};
  return {
    acBonus: num(data.acBonus),
    dexCap: data.dexCap !== undefined && data.dexCap !== null && data.dexCap !== '' ? num(data.dexCap) : null,
    // Compendium penalties are negative, typed ones may be positive
    checkPenalty: Math.abs(num(data.checkPenalty)),
    speedPenalty: Math.abs(num(data.speedPenalty)),
    strength: data.strength === undefined || data.strength === null || data.strength === '' ? null : num(data.strength),
    category: data.category || 'unarmored',
    name: armorItem.name || 'Armor',
    itemId: armorItem.id,
  };
}
