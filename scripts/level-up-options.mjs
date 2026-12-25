// PF2E — scripts/level-up-options.mjs
// Pure: which feats and spells of the packs fit a level-up slot, read from scripts/level-up-index.json.
import index from './level-up-index.json' with { type: 'json' };

/** Whether a feat can fill a slot at this level. A feat the index does not know (another pack) is always offered. */
export function isFeatForSlot(id, slot, { level, classSlug, ancestrySlugs = [] }) {
  const [featLevel, category, traits] = index.feats[id] ?? [];
  if (category === undefined) return true;
  if (featLevel > level) return false;
  if (slot === 'classFeat') return category === 'class' && (traits.includes(classSlug) || traits.includes('archetype'));
  if (slot === 'skillFeat') return category === 'skill';
  if (slot === 'generalFeat') return category === 'general' || category === 'skill';
  return category === 'ancestry' && traits.some((t) => ancestrySlugs.includes(t));
}

/** Whether a spell is of the tradition and of a rank a full caster of this level reaches. */
export function isSpellForLevel(id, level, tradition) {
  const [rank, traditions] = index.spells[id] ?? [];
  return rank !== undefined && rank <= Math.ceil(level / 2) && (!tradition || traditions.includes(tradition));
}
