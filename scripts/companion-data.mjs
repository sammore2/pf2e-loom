// PF2E — scripts/companion-data.mjs
// Base statistics of the Player Core animal companions and of the inventor's construct companion. The compendium
// packs have the feats that grant them but not these numbers. Texts are short mechanical summaries.

import { SKILL_ABILITIES } from './config.mjs';

const SCENT = 'low-light vision, scent (imprecise, 30 feet)';
const AGILE = ['agile'];
const FINESSE = ['finesse'];
const QUICK = ['agile', 'finesse'];
const START = 'Until the start of your next turn, ';

/** [name, die, damage type, traits] */
const jaws = (die = 'd8', traits = []) => ['Jaws', die, 'piercing', traits];

const animal = (abilities, hp, skill, senses, speed, attacks, support, maneuver, extra = {}) => {
  const [str, dex, con, int, wis, cha] = abilities;
  return { abilities: { str, dex, con, int, wis, cha }, hp, skill, senses, speed, attacks, support: START + support, maneuver, size: 'Small', ...extra };
};

export const COMPANIONS = {
  Ape: animal([3, 1, 2, -4, 2, 0], 8, 'intimidation', 'low-light vision', '25 feet, climb 25 feet', [['Fist', 'd8', 'bludgeoning', []]],
    'a creature in the ape\'s reach that you hit and damage becomes frightened 1.',
    ['Frightening Display', '1', 'The ape Demoralizes one creature, without needing a language. While frightened by this, the target is off-guard to the ape. [[/act demoralize]]']),
  'Arboreal Sapling': animal([3, 1, 2, -4, 2, 0], 8, 'stealth', 'low-light vision', '25 feet', [['Branch', 'd8', 'bludgeoning', []]],
    'when you hit and damage a creature in the sapling\'s reach, the first square it moves into afterwards is difficult terrain.',
    ['Throw Rock', '1', 'The sapling picks up a rock and makes a ranged rock Strike, range increment 30 feet. Damage @Damage[2d6[bludgeoning]], or 3d6 when specialized.']),
  Badger: animal([2, 2, 2, -4, 2, 0], 8, 'survival', SCENT, '25 feet, burrow 10 feet, climb 10 feet', [jaws(), ['Claw', 'd6', 'slashing', AGILE]],
    'a creature the badger threatens that you hit and damage can\'t Step until it leaves its position, unless it can Step through difficult terrain.',
    ['Badger Rage', '1', 'For 1 minute: +4 damage with jaws, +2 with claws, -1 AC, and no concentrate actions except Seek. Can\'t be used while fatigued or raging, nor for 1 minute after it ends.']),
  Bat: animal([2, 3, 2, -4, 1, 0], 6, 'stealth', 'echolocation 20 feet (precise hearing), low-light vision', '15 feet, fly 30 feet', [jaws('d6', FINESSE), ['Wing', 'd4', 'slashing', QUICK]],
    'creatures in the bat\'s reach that you damage with Strikes take a -1 circumstance penalty to attack rolls.',
    ['Wing Thrash', '2', 'The bat makes a wing Strike against each of up to three adjacent foes. The multiple attack penalty only increases after all of them.']),
  Bear: animal([3, 2, 2, -4, 1, 0], 8, 'intimidation', SCENT, '35 feet', [jaws(), ['Claw', 'd6', 'slashing', AGILE]],
    'each time you hit a creature in the bear\'s reach with a Strike, it takes @Damage[1d8[slashing]] damage from the bear, or 2d8 when nimble or savage.',
    ['Bear Hug', '1', 'After a successful claw Strike, the bear makes another claw Strike against the same target, which is also grabbed on a hit.']),
  Bird: animal([2, 3, 1, -4, 2, 0], 4, 'stealth', 'low-light vision', '10 feet, fly 60 feet', [jaws('d6', FINESSE), ['Talon', 'd4', 'slashing', QUICK]],
    'your Strikes that damage a creature the bird threatens also deal @Damage[1d4[persistent,bleed]] damage, or 2d4 when nimble or savage, and dazzle it until the bleeding stops.',
    ['Flyby Attack', '2', 'The bird Flies and makes a talon Strike at any point along the way.']),
  Boar: animal([3, 1, 2, -4, 2, 0], 8, 'survival', SCENT, '35 feet', [['Tusk', 'd8', 'piercing', []]],
    'your Strikes that damage a creature in the boar\'s reach also deal @Damage[1d6[persistent,bleed]] damage, or 2d6 when nimble or savage.',
    ['Boar Charge', '2', 'The boar Strides twice in a straight line, then makes a tusk Strike. It gains a +2 circumstance bonus to the attack if it moved at least 20 feet.']),
  Cat: animal([2, 3, 1, -4, 2, 0], 4, 'stealth', SCENT, '35 feet', [jaws('d6', FINESSE), ['Claw', 'd4', 'slashing', QUICK]],
    'your Strikes that damage a creature in the cat\'s reach make it off-guard until the end of your next turn.',
    ['Cat Pounce', '1', 'Flourish. The cat Strides, then Strikes. If it was undetected it stays so until after the attack.'],
    { special: 'Deals 1d4 extra precision damage against off-guard targets.' }),
  Crocodile: animal([3, 2, 2, -4, 1, 0], 6, 'stealth', 'low-light vision', '20 feet, swim 25 feet', [jaws(), ['Tail', 'd6', 'bludgeoning', FINESSE]],
    'when your Strike damages a creature in its reach, the crocodile can latch on and move along with it until the end of your next turn. A smaller target takes a -10-foot penalty to Speeds and can\'t Fly. It must let go to make a jaws Strike.',
    ['Death Roll', '1', 'Against a creature it has grabbed, the crocodile makes a jaws Strike with a +2 circumstance bonus. A hit knocks the creature prone; a miss releases it.'],
    { special: 'Can hold its breath for about 2 hours.' }),
  Dromaeosaur: animal([2, 3, 2, -4, 1, 0], 6, 'stealth', SCENT, '50 feet', [jaws('d8', FINESSE), ['Talon', 'd6', 'slashing', QUICK]],
    'the dromaeosaur counts as being in its space or any empty space within 10 feet of it when you check flanking, chosen again for each attack.',
    ['Darting Attack', '1', 'Flourish. The dromaeosaur Steps up to 10 feet and then Strikes, or Strikes and then Steps.']),
  Horse: animal([3, 2, 2, -4, 1, 0], 8, 'survival', SCENT, '40 feet', [['Hoof', 'd6', 'bludgeoning', AGILE]],
    'if you are mounted and moved at least 10 feet on the action before a melee Strike, that Strike gains a circumstance bonus to damage equal to twice its weapon damage dice. With a jousting weapon, raise that trait\'s bonus by 2 per die instead.',
    ['Gallop', '2', 'The horse Strides twice with a +10-foot circumstance bonus to Speed.'],
    { special: 'Mount.', size: 'Medium or Large' }),
  'Riding Drake': animal([2, 1, 2, -4, 1, 2], 8, 'intimidation', 'darkvision', '45 feet', [jaws(), ['Tail', 'd6', 'bludgeoning', []]],
    'each time you Strike while riding the drake and hit a creature in its reach, it takes @Damage[1d4[fire]] damage from the drake, or 2d4 when nimble or savage.',
    ['Fire Breath', '2', 'Once per hour, a 30-foot cone deals @Damage[(floor(@actor.level/2))d6[fire]] damage, @Check[reflex|basic].'],
    { special: 'Mount.', size: 'Large' }),
  Scorpion: animal([3, 3, 1, -4, 1, 0], 6, 'stealth', 'darkvision', '30 feet', [['Stinger', 'd6', 'piercing', []], ['Pincer', 'd6', 'slashing', AGILE]],
    'your Strikes that damage a creature in the scorpion\'s reach also deal @Damage[1d6[persistent,poison]] damage, or 2d6 when nimble or savage.',
    ['Grab and Sting', '2', 'The scorpion makes a pincer Strike. On a hit the target is grabbed until the end of your next turn and the scorpion makes a stinger Strike against it.'],
    { special: 'The stinger deals an additional 1d4 poison damage, or 2d4 when specialized.' }),
  Shark: animal([3, 2, 2, -4, 1, 0], 6, 'stealth', 'blood scent (1 mile, in water), scent (imprecise, 60 feet)', 'swim 40 feet', [jaws()],
    'each time you hit a creature in the shark\'s reach and deal slashing or piercing damage, it takes @Damage[1d8[slashing]] damage from the shark, or 2d8 when nimble or savage.',
    ['Shred', '1', 'After hitting with a jaws Strike, the shark deals @Damage[2d8[slashing]] damage to the same target, or 3d8 when specialized.'],
    { special: 'Aquatic.' }),
  Snake: animal([3, 3, 1, -4, 1, 0], 6, 'stealth', SCENT, '20 feet, climb 20 feet, swim 20 feet', [jaws('d8', FINESSE)],
    'creatures the snake threatens can\'t use reactions triggered by your actions unless their level is higher than yours.',
    ['Constrict', '1', 'Deals 12 bludgeoning damage, or 20 when specialized, to a smaller creature the snake has grabbed, with a basic Fortitude save against your class DC.']),
  Wolf: animal([2, 3, 2, -4, 1, 0], 6, 'survival', SCENT, '40 feet', [jaws('d8', FINESSE)],
    'your Strikes that damage a creature the wolf threatens give it a -5-foot status penalty to Speeds for 1 minute, or -10 on a critical success.',
    ['Takedown', '1', 'After a successful jaws Strike, the wolf knocks the target prone.']),
};

export const CONSTRUCT = {
  abilities: { str: 3, dex: 3, con: 2, int: -4, wis: 1, cha: 0 },
  hp: 10,
  senses: 'no smell or taste',
  speed: '25 feet',
  size: 'Small or Medium',
  attacks: [['Fist', 'd8', 'bludgeoning', []], ['Spike', 'd6', 'piercing', QUICK]],
  special: 'Immune to bleed, death effects, disease, doomed, drained, fatigued, healing, nonlethal attacks, paralyzed, poison, sickened, unconscious, vitality and void.',
};

const BEASTS = ['Mature Beastmaster Companion', 'Incredible Beastmaster Companion', 'Specialized Beastmaster Companion'];

/** Feats that grant a companion → the feats that make that one grow, in order. */
export const GRANTS = {
  'Animal Companion': ['Mature Animal Companion (Druid)', 'Incredible Companion (Druid)', 'Specialized Companion (Druid)'],
  'Animal Companion (Ranger)': ['Mature Animal Companion (Ranger)', 'Incredible Companion (Ranger)', 'Specialized Companion (Ranger)'],
  'Faithful Steed': ['Loyal Warhorse', 'Imposing Destrier', 'Auspicious Mount'],
  "Commander's Companion": ['Battle-Tested Companion', 'Battle-Hardened Companion', 'Peerless Mascot Companion'],
  'Cavalier Dedication': ['Impressive Mount', 'Incredible Mount', 'Specialized Mount'],
  'Animal Trainer Dedication': ['Mature Trained Companion', 'Splendid Companion', 'Specialized Companion (Animal Trainer)'],
  'Drake Rider Dedication': ['Mature Dragon Companion', 'Incredible Dragon Companion'],
  'Mammoth Lord Dedication': ['Mature Megafauna Companion', 'Incredible Megafauna Companion', 'Specialized Megafauna Companion'],
  'Beastmaster Dedication': BEASTS,
  'Additional Companion': BEASTS,
  'Demon-Hunting Companion': [],
  'Construct Innovation': ['Advanced Construct Companion', 'Incredible Construct Companion', 'Paragon Companion'],
  'Prototype Companion': ['Advanced Construct Companion', 'Incredible Construct Companion', 'Paragon Companion'],
};

export const isConstructGrant = (grant) => grant === 'Construct Innovation' || grant === 'Prototype Companion';

/** How far the owned feats take the companion (0 young … 3 specialized) and how many specializations they give. */
export function growthOf(grant, names) {
  // "All of your animal companions" grow with the Beastmaster feats
  const tracks = isConstructGrant(grant) ? [GRANTS[grant]] : [GRANTS[grant], BEASTS];
  const stage = Math.max(0, ...tracks.map((track) => track.findLastIndex((feat) => names.includes(feat)) + 1));
  return { stage, specializations: isConstructGrant(grant) ? 0 : Math.max(...tracks.map((track) => names.filter((n) => n === track[2]).length)) };
}

export const SPECIALIZATIONS = {
  Ambusher: { ability: 'dex', armor: 2, skills: { stealth: 2 }, note: 'In its natural environment it can Sneak even while observed.' },
  Bully: { ability: 'str', skills: { athletics: 2, intimidation: 2 }, cha: 3, note: '' },
  Daredevil: { ability: 'dex', armor: 2, skills: { acrobatics: 3 }, note: 'Deny advantage: not off-guard to hidden, undetected or flanking creatures of its master\'s level or lower.' },
  Racer: { ability: 'con', fortitude: 4, skills: {}, note: '+10-foot status bonus to one of its Speeds.' },
  Tracker: { ability: 'wis', skills: { survival: 2 }, note: 'Moves at full Speed while following tracks.' },
  Wrecker: { ability: 'str', skills: { athletics: 3 }, note: 'Its unarmed attacks ignore half an object\'s Hardness.' },
};

const DIE = /^d(4|6|8|10|12)$/;
const words = (v) => String(v ?? '').split(',').map((w) => w.trim().toLowerCase()).filter(Boolean);

/** A companion typed in from a book the packs do not have; null while a number, the name or the attack is missing. */
export function customCompanion(form) {
  const mods = ['str', 'dex', 'con', 'int', 'wis', 'cha'].map((key) => (String(form[key] ?? '').trim() === '' ? NaN : Number(form[key])));
  const hp = Number(form.hp);
  const attack = String(form.attack ?? '').trim();
  const die = String(form.die ?? '').trim().toLowerCase();
  if (!String(form.name ?? '').trim() || mods.some((m) => !Number.isInteger(m) || m < -5 || m > 7) || !(hp > 0) || !attack || !DIE.test(die)) return null;
  const maneuver = String(form.maneuver ?? '').trim();
  return {
    ...animal(mods, hp, words(form.skill).find((s) => Object.hasOwn(SKILL_ABILITIES, s)) || '', String(form.senses ?? '').trim(), String(form.speed ?? '').trim(),
      [[attack, die, words(form.damageType)[0] || 'bludgeoning', words(form.traits)]], '', maneuver ? ['Advanced Maneuver', '1', maneuver] : null),
    support: String(form.support ?? '').trim(),
    size: String(form.size ?? '').trim() || 'Small',
  };
}

const PATHS = { nimble: ['dex', 2], savage: ['str', 3], indomitable: ['con', 3] };

export const companionMaxHp = (base, con, level) => base.hp + (6 + con) * level;

/** Statistics of a companion at a stage of growth. Ranks are 0–4. */
export function companionStats(base, { stage = 0, path = '', specs = [] } = {}) {
  const construct = base === CONSTRUCT;
  const abilities = { ...base.abilities };
  const raise = (by, keys = ['str', 'dex', 'con', 'wis']) => { for (const key of keys) abilities[key] += by; };
  const skills = { acrobatics: 1, athletics: 1 };
  if (base.skill) skills[base.skill] = 1;
  let bonus = 0;
  if (stage >= 1) {
    raise(1);
    for (const key of ['intimidation', 'stealth', 'survival']) skills[key] = key === base.skill ? 2 : 1;
  }
  if (stage >= 2) {
    if (construct) {
      raise(2);
      skills.acrobatics = 2;
      skills.athletics = 2;
      bonus = 2;
    } else {
      const [best, damage] = PATHS[path] || PATHS.nimble;
      raise(1);
      raise(1, [best]);
      skills[path === 'nimble' ? 'acrobatics' : 'athletics'] = 2;
      bonus = damage;
    }
  }
  const ranks = { attack: 1, armor: 1, perception: stage >= 1 ? 2 : 1, saves: stage >= 1 ? 2 : 1 };
  if (stage >= 3) {
    ranks.attack = 2;
    ranks.perception = 3;
    ranks.saves = 3;
    bonus *= 2;
    if (construct) {
      raise(1);
      ranks.armor = 2;
      skills.acrobatics = 3;
      skills.athletics = 3;
    } else {
      raise(1, ['dex']);
      abilities.int += 2;
    }
  }
  let fortitude = ranks.saves;
  const before = { ...skills };
  for (const name of stage >= 3 ? specs : []) {
    const spec = SPECIALIZATIONS[name];
    if (!spec) continue;
    raise(1, [spec.ability]);
    abilities.cha += spec.cha || 0;
    ranks.armor = Math.max(ranks.armor, spec.armor || 0);
    fortitude = Math.max(fortitude, spec.fortitude || 0);
    // "Expert, or master if it was already expert"
    for (const [key, rank] of Object.entries(spec.skills)) skills[key] = Math.max(skills[key] || 0, rank, before[key] === 2 ? 3 : 0);
  }
  const dice = stage >= 3 ? 3 : stage >= 1 ? 2 : 1;
  return { abilities, skills, ranks, fortitude, damage: (die) => `${dice}${die}${bonus ? ` + ${bonus}` : ''}` };
}
