// PF2E — scripts/class-actions.mjs
// Class abilities whose result goes on the sheet: the check they make and the effect each outcome gives.
import { num } from './utils.mjs';
import { DC_BY_LEVEL } from './downtime.mjs';

const PANACHE_EFFECT = 'Compendium.pf2e.feat-effects.Item.uBJsxCzNhje8m8jj';

/** Check and effect options of a class ability for a prepared actor's systemData; null for any other item. */
export function classActionOptions(item, sd) {
  const level = num(sd?.level);
  if (item?.name === 'Overdrive') {
    const int = num(sd?.abilities?.int?.value);
    const bonus = level >= 15 ? 3 : level >= 7 ? 2 : level >= 3 ? 1 : 0;
    return {
      check: { skill: 'crafting', dc: DC_BY_LEVEL[Math.min(20, Math.max(0, level))] },
      options: [
        { key: 'critSuccess', value: int + bonus },
        { key: 'success', value: Math.floor(int / 2) + bonus },
        { key: 'failure', value: 1, damageType: 'fire' },
      ],
    };
  }
  if (item?.name === 'Exploit Vulnerability') {
    const val = 2 + Math.floor(level / 2);
    return {
      check: null,
      options: [
        { key: 'personalAntithesis', value: val },
        { key: 'mortalWeakness', value: val },
      ],
    };
  }
  if (item?.name === 'Panache') {
    return { check: null, options: [{ key: 'panache', uuid: PANACHE_EFFECT }] };
  }
  if (item?.name === 'Arcane Cascade') {
    const bonus = level >= 15 ? 3 : level >= 7 ? 2 : 1;
    return { check: null, options: [{ key: 'arcaneCascade', value: bonus, type: 'status' }] };
  }
  if (item?.name === 'Unleash Psyche') {
    const maxRank = Math.max(1, Math.ceil(level / 2));
    return {
      check: null,
      options: [{
        key: 'unleashPsyche',
        value: maxRank * 2,
        type: 'status',
        selector: 'spell-damage',
      }],
    };
  }
  if (item?.name === 'Devise a Strategem') {
    const int = num(sd?.abilities?.int?.value);
    return {
      check: null,
      options: [{
        key: 'strategem',
        value: int,
        selector: 'strike-attack-roll',
      }],
    };
  }
  if (item?.name === 'Taunt') {
    return {
      check: null,
      options: [{
        key: 'taunt',
        value: -1,
        type: 'circumstance',
        selector: 'attack-roll',
      }],
    };
  }
  if (item?.name === 'Channel Elements') {
    return { check: null, options: [{ key: 'kineticAura', value: 0 }] };
  }
  if (item?.name === 'Shift Immanence') {
    const bonus = level >= 15 ? 4 : level >= 9 ? 3 : 2;
    return { check: null, options: [{ key: 'immanence', value: bonus, type: 'status' }] };
  }
  if (item?.name === 'Tactics' || item?.name === "Commander's Banner") {
    return { check: null, options: [{ key: 'tactics', value: 1, type: 'status', selector: 'attack-roll' }] };
  }
  if (item?.name === 'Cursebound' || item?.name === "Oracle's Curse") {
    return {
      check: null,
      options: [1, 2, 3, 4].map((n) => ({ key: `cursebound${n}`, value: -n, type: 'status', selector: 'all-checks' })),
    };
  }
  return null;
}

/** Effect item put on the sheet for an option without a compendium uuid. */
export function classEffectItem(name, option) {
  const slug = name.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '');
  return {
    name: 'Effect: ' + name,
    type: 'effect',
    data: {
      description: '',
      rules: option.rules || [{
        key: 'FlatModifier',
        selector: option.selector || 'strike-damage',
        slug,
        value: option.value,
        ...(option.type ? { type: option.type } : {}),
        ...(option.damageType ? { damageType: option.damageType } : {}),
      }],
    },
  };
}
