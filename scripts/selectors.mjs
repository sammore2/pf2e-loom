// PF2E — scripts/selectors.mjs
// Maps rule-element selectors found in compendium data to the internal selectors
// consumed by the modifier pipeline. Pure module.
import { SKILL_ABILITIES } from './config.mjs';

const SKILL_KEYS = Object.keys(SKILL_ABILITIES);

const SELECTOR_MAP = {
  all: ['all-checks'],
  'saving-throw': ['saves'],
  'skill-check': [...SKILL_KEYS, 'lore'],
  'attack-roll': ['attack'],
  'melee-attack-roll': ['melee-attack'],
  'ranged-attack-roll': ['ranged-attack'],
  'spell-attack-roll': ['spell-attack'],
  'lore-skill-check': ['lore'],
  damage: ['damage'],
  'land-speed': ['speed'],
  'all-speeds': ['speed'],
  speed: ['speed'],
  initiative: ['initiative'],
};

/**
 * Expands a compendium selector into the internal selectors that represent it.
 * Unmapped selectors are returned unchanged (lowercased).
 *
 * @param {string} selector
 * @returns {string[]}
 */
export function expandSelector(selector) {
  const key = String(selector ?? '').trim().toLowerCase();
  if (!key) return [];
  if (SELECTOR_MAP[key]) return [...SELECTOR_MAP[key]];
  const attribute = key.match(/^(str|dex|con|int|wis|cha)-(based|skill-check)$/);
  if (attribute?.[2] === 'based') return [`${attribute[1]}-checks`];
  if (attribute) return SKILL_KEYS.filter((k) => SKILL_ABILITIES[k] === attribute[1]);
  return [key];
}

/**
 * Expands a selector or list of selectors, removing duplicates.
 *
 * @param {string|string[]} selectors
 * @returns {string[]}
 */
export function expandSelectors(selectors) {
  const list = Array.isArray(selectors) ? selectors : [selectors];
  const out = new Set();
  for (const s of list) for (const e of expandSelector(s)) out.add(e);
  return [...out];
}
