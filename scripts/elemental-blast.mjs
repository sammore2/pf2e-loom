// PF2E — scripts/elemental-blast.mjs
// Kineticist's Elemental Blast (1 or 2 actions): an impulse attack with the element and damage type chosen on the sheet.
// The blast is a weapon-like object, so rollAttack and rollDamage read it as they read a Strike.
import { itemsArray } from './utils.mjs';
import { localize } from './i18n.mjs';
import { prepareActorRow } from './prepare-data.mjs';

/** Element → die, damage types and range (ft). The blast gets one more die at levels 5, 9, 13 and 17. */
export const BLASTS = {
  air: { die: 6, types: ['electricity', 'slashing'], range: 60 },
  earth: { die: 8, types: ['bludgeoning', 'piercing'], range: 30 },
  fire: { die: 6, types: ['fire'], range: 60 },
  metal: { die: 8, types: ['piercing', 'slashing'], range: 30 },
  water: { die: 8, types: ['bludgeoning', 'cold'], range: 30 },
  wood: { die: 8, types: ['bludgeoning', 'vitality'], range: 30 },
};

const cap = (s) => s.charAt(0).toUpperCase() + s.slice(1);
const blastDice = (level) => 1 + [5, 9, 13, 17].filter((l) => level >= l).length;

/** Elements of the gates the actor owns (`Fire Gate`…); all six when none is found, so the action always works. */
export function knownElements(items) {
  const names = new Set((Array.isArray(items) ? items : []).map((i) => i?.name));
  const found = Object.keys(BLASTS).filter((element) => names.has(`${cap(element)} Gate`));
  return found.length ? found : Object.keys(BLASTS);
}

/**
 * Weapon-like object of one blast. Attack: Constitution + the class DC rank. Damage: the element's die.
 * Melee adds Strength (added by buildDamage, never here); the 2-action version adds Constitution as a status bonus.
 */
export function blastItem(sd, level, { element, damageType, melee, actions }) {
  const blast = BLASTS[element];
  const two = Number(actions) === 2;
  return {
    id: `blast-${element}-${damageType}-${melee ? 'melee' : 'ranged'}-${two ? 2 : 1}`,
    name: `Elemental Blast (${cap(element)})`,
    type: 'weapon',
    system: {
      damage: `${blastDice(Number(level) || 1)}d${blast.die}`,
      damageType,
      isRanged: !melee,
      range: melee ? '' : String(blast.range),
      traits: ['impulse'],
      attackAttribute: 'con',
      rank: sd?.classDC?.effectiveRank || sd?.classDC?.rank || 'U',
      damageBonus: two ? Number(sd?.abilities?.con?.value) || 0 : 0,
    },
  };
}

/** The blast named by an id from blastItem, rebuilt for a sheet at a level; null for any other id. */
export function blastFromId(id, sd, level) {
  const match = /^blast-([a-z]+)-([a-z]+)-(melee|ranged)-([12])$/.exec(String(id ?? ''));
  if (!match) return null;
  const [, element, damageType, reach, actions] = match;
  if (!Object.hasOwn(BLASTS, element) || !BLASTS[element].types.includes(damageType)) return null;
  return blastItem(sd, level, { element, damageType, melee: reach === 'melee', actions: Number(actions) });
}

/** Elemental Blast from the sheet: the player picks the blast, rolls the attack, then pays the actions if it rolled. */
export async function elementalBlast(actor) {
  const { api } = window.Loom;
  const { rollAttack } = await import('./roll-engine.mjs');
  const { spendActions } = await import('./turn-actions.mjs');
  const { choose } = await import('./eidolon.mjs');
  const fresh = await api.get(`/actors/${encodeURIComponent(actor.id)}?populate=true`).catch(() => null);
  if (!fresh) return;
  // Prepared: the class DC rank that the class grants exists only there
  const sd = prepareActorRow({ ...fresh, items: itemsArray(fresh.items) }).systemData;
  const pairs = knownElements(itemsArray(fresh.items))
    .flatMap((element) => BLASTS[element].types.map((damageType) => ({ element, damageType })));

  const element = document.createElement('select');
  element.className = 'tat-in';
  pairs.forEach((p, i) => element.add(new Option(
    `${localize(`pf2e.blast.${p.element}`, cap(p.element))} · ${localize(`pf2e.damageTypes.${p.damageType}`, p.damageType)}`,
    String(i),
  )));
  const reach = document.createElement('select');
  reach.className = 'tat-in';
  reach.add(new Option(localize('pf2e.blast.melee', 'Melee'), 'melee'));
  reach.add(new Option(localize('pf2e.blast.ranged', 'Ranged'), 'ranged'));
  const actions = document.createElement('select');
  actions.className = 'tat-in';
  actions.add(new Option('◆', '1'));
  actions.add(new Option('◆◆', '2'));
  const content = document.createElement('div');
  for (const [label, select] of [
    [localize('pf2e.blast.element', 'Element'), element],
    [localize('pf2e.blast.reach', 'Reach'), reach],
    [localize('pf2e.blast.actions', 'Actions'), actions],
  ]) {
    const text = document.createElement('p');
    text.textContent = label;
    content.append(text, select);
  }
  // The three buttons are the attacks of one action: the attack index sets the multiple attack penalty
  const attacks = ['firstAttack', 'secondAttack', 'thirdAttack'].map((key, n) => ({
    action: key,
    label: localize(`pf2e.actions.${key}`, ['1st attack', '2nd attack', '3rd attack'][n]),
    callback: () => `${n}:${element.value}:${reach.value}:${actions.value}`,
  }));
  attacks[0].variant = 'primary';
  const picked = await choose(localize('pf2e.blast.title', 'Elemental Blast'), content, attacks);
  if (picked === null) return;
  const [attack, p, melee, cost] = picked.split(':');
  const { element: chosen, damageType } = pairs[Number(p)];
  const blast = blastItem(sd, sd.level, { element: chosen, damageType, melee: melee === 'melee', actions: Number(cost) });
  if (await rollAttack(fresh, blast, Number(attack), { free: true })) await spendActions(actor, cost);
}
