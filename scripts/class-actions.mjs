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
