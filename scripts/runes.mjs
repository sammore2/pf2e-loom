// PF2E — scripts/runes.mjs
// Pure: what property runes add to a Strike or to armor. Names are lowercase letters only, "greater" in front.
const vs = (trait) => `target:trait:${trait}`;

// dice: [formula, type, option the roll needs]; an empty type is the weapon's own. persistent: the same. critPersistent: critical hits only.
// ignores: the greater rune goes through that resistance. note: key of the text shown on a critical hit.
const BASE = {
  flaming: { dice: [['1d6', 'fire']], critPersistent: ['1d10', 'fire'] },
  frost: { dice: [['1d6', 'cold']], note: 'frost' },
  shock: { dice: [['1d6', 'electricity']], note: 'shock' },
  thundering: { dice: [['1d6', 'sonic']], note: 'thundering' },
  corrosive: { dice: [['1d6', 'acid']], note: 'corrosive' },
  decaying: { dice: [['1d4', 'void']], critPersistent: ['2d4', 'void'] },
  brilliant: { dice: [['1d4', 'fire'], ['1d4', 'spirit', vs('fiend')], ['1d4', 'vitality', vs('undead')]], note: 'brilliant' },
  astral: { dice: [['1d6', 'spirit']] },
  impactful: { dice: [['1d6', 'force']], note: 'impactful' },
  holy: { dice: [['1d4', 'spirit'], ['1d4', 'spirit', vs('unholy')]] },
  unholy: { dice: [['1d4', 'spirit'], ['1d4', 'spirit', vs('holy')]] },
  wounding: { persistent: [['1d6', 'bleed']] },
  ashen: { persistent: [['1d4', 'fire']] },
  vitalizing: { persistent: [['1d6', 'vitality', vs('undead')]], note: 'vitalizing', noteFor: vs('undead') },
  demolishing: { persistent: [['1d6', 'force', vs('construct')]] },
  giantkilling: { dice: [['1d6', 'mental', vs('giant')]], note: 'giantkilling', noteFor: vs('giant') },
  fearsome: { note: 'fearsome' },
  crushing: { note: 'crushing' },
  keen: { keen: true },
  shockwave: { splashDice: 'bludgeoning' },
};
const GREATER = {
  flaming: { critPersistent: ['2d10', 'fire'], ignores: 'fire' },
  frost: { ignores: 'cold' }, shock: { ignores: 'electricity' }, thundering: { ignores: 'sonic' }, corrosive: { ignores: 'acid' },
  decaying: { critPersistent: ['4d4', 'void'] },
  ashen: { persistent: [['1d8', 'fire']] },
  vitalizing: { persistent: [['2d6', 'vitality', vs('undead')]] },
  giantkilling: { dice: [['2d6', 'mental', vs('giant')]], ignores: 'mental' },
};
// Before the Remaster the vitalizing rune was called disrupting
const ALIASES = { disrupting: 'vitalizing', greaterdisrupting: 'greatervitalizing' };

/** The effect of one weapon rune, null for one that has nothing to roll. `bane dragon` names the creature trait it hurts. */
export function weaponRune(raw) {
  const name = (Object.hasOwn(ALIASES, raw) && ALIASES[raw]) || (raw.endsWith('greater') ? `greater${raw.slice(0, -7)}` : raw);
  const bane = name.match(/^bane([a-z]+)$/);
  if (bane) return { name, dice: [['1d6', '', vs(bane[1])]] };
  const greater = name.startsWith('greater');
  const base = greater ? name.slice(7) : name;
  if (!Object.hasOwn(BASE, base)) return null;
  const rune = { name, ...BASE[base], ...(greater ? GREATER[base] : {}) };
  return rune.note ? { ...rune, note: greater ? `${rune.note}Greater` : rune.note } : rune;
}

const NUMERALS = { greater: 2, major: 3 };

/** Resistances and item bonuses to skills of the property runes of worn armor. `slick` counts for Escape and Squeeze only. */
export function armorRuneEffects(names) {
  const resistances = {};
  const skills = {};
  for (const raw of names) {
    const [, before, middle, after] = raw.match(/^(greater|major)?(.*?)(greater|major)?$/);
    const step = NUMERALS[before || after] || 1;
    const energy = middle.match(/^(?:energyresistant)?(acid|cold|electricity|fire)(?:resistant)?$/)?.[1];
    if (energy) resistances[energy] = Math.max(resistances[energy] || 0, step > 1 ? 10 : 5);
    if (middle === 'shadow') skills.stealth = step;
    if (middle === 'slick') skills.slick = step;
  }
  return { resistances, skills };
}

/** Hardness and Hit Points of a shield with a reinforcing rune (minor 1 … supreme 6), up to the rune's maximum. */
const REINFORCING = [null, [3, 44, 8, 64], [3, 52, 10, 80], [3, 64, 13, 104], [5, 80, 15, 120], [5, 84, 17, 136], [7, 108, 20, 160]];
export function reinforcedShield(level, hardness, hpMax) {
  const rune = REINFORCING[level];
  if (!rune) return { hardness, hpMax };
  const [addHardness, addHp, maxHardness, maxHp] = rune;
  return { hardness: Math.max(hardness, Math.min(maxHardness, hardness + addHardness)), hpMax: Math.max(hpMax, Math.min(maxHp, hpMax + addHp)) };
}
