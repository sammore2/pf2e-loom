// PF2E — scripts/character-builder.mjs
// Pure character creation and level-up logic for Pathfinder 2e Remaster.
import { ATTRIBUTE_KEYS, SKILL_ABILITIES } from './config.mjs';
import { maxHP } from './rules.mjs';
import { CLASS_HP, getProgressionChoicesForLevel } from './progression-tables.mjs';

function num(v) {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

const NEXT_RANK = {
  U: 'T',
  T: 'E',
  E: 'M',
  M: 'L',
  L: 'L',
};

const LORE_CHOICES = {
  Guard: ['Legal Lore', 'Warfare Lore'],
  Noble: ['Genealogy Lore', 'Heraldry Lore'],
};
const BACKGROUNDS_WITHOUT_LORE = new Set(['Amnesiac', 'Feral Child', 'Haunted', 'Royalty']);

export function getBackgroundBenefits(item) {
  const data = item?.system ?? item?.data ?? {};
  const name = item?.name;
  const skills = (data.trainedSkills?.value ?? []).filter((skill) => Object.hasOwn(SKILL_ABILITIES, skill));
  const rules = data.rules ?? [];
  const skillRule = rules.find((rule) => rule.key === 'ChoiceSet' && rule.flag === 'skill');
  const skillChoices = (skillRule?.choices ?? []).map(({ value }) => value)
    .filter((skill) => Object.hasOwn(SKILL_ABILITIES, skill));
  if (name === 'Raised by Belief' || name === 'Haunted') {
    skillChoices.push(...Object.keys(SKILL_ABILITIES).filter((skill) => !skills.includes(skill)));
  }
  const lore = LORE_CHOICES[name] ?? (data.trainedSkills?.lore ?? []).flatMap((entry) => entry.split(' or '));
  return {
    boosts: Object.values(data.boosts ?? {}).map(({ value }) => value.filter((key) => ATTRIBUTE_KEYS.includes(key)))
      .filter((choices) => choices.length > 0),
    skills,
    skillChoices,
    lore,
    needsCustomLore: Boolean(name && !lore.length && !BACKGROUNDS_WITHOUT_LORE.has(name)),
    grants: [...Object.values(data.items ?? {}), ...rules.filter((rule) => rule.key === 'GrantItem')],
  };
}

export function resolveBackgroundChoices(item, selections = {}) {
  const benefits = getBackgroundBenefits(item);
  const boosts = selections.boosts ?? [];
  const skill = selections.skill;
  const lore = benefits.lore.length === 1 ? benefits.lore[0] : selections.lore?.trim();
  if (boosts.length !== benefits.boosts.length || new Set(boosts).size !== boosts.length
    || benefits.boosts.some((allowed, index) => !allowed.includes(boosts[index]))
    || (benefits.skillChoices.length && !benefits.skillChoices.includes(skill))
    || (benefits.lore.length > 1 && !benefits.lore.includes(lore))
    || (benefits.needsCustomLore && !lore)) {
    return null;
  }

  return {
    boosts,
    skills: benefits.skillChoices.length ? [...benefits.skills, skill] : benefits.skills,
    lore,
    grants: benefits.grants
      .filter((grant) => !grant.predicate?.length || grant.predicate.includes(`martial-disciple:${skill}`))
      .map((grant) => ({
        uuid: grant.uuid,
        skill: grant.preselectChoices?.assurance === '{item|flags.system.rulesSelections.skill}'
          ? skill : grant.preselectChoices?.assurance ?? (item?.name === 'Raised by Belief' ? skill : undefined),
      })),
  };
}

export function getAncestryAttributes(item, alternate = false) {
  const data = item?.system ?? item?.data ?? {};
  const boosts = alternate ? [ATTRIBUTE_KEYS, ATTRIBUTE_KEYS] : Object.values(data.boosts ?? {})
    .map(({ value }) => value.filter((key) => ATTRIBUTE_KEYS.includes(key))).filter((options) => options.length);
  const flaws = alternate ? [] : Object.values(data.flaws ?? {}).flatMap(({ value }) => value)
    .filter((key) => ATTRIBUTE_KEYS.includes(key));
  return { boosts, flaws };
}

export function getLevelOneChoices({
  ancestryItem, classItem, background, alternateAncestry, ancestryBoosts = [], classKey,
  classSkill, freeBoosts = [], trainedSkills = [],
}) {
  const ancestry = getAncestryAttributes(ancestryItem, alternateAncestry);
  const ancestrySelections = ancestry.boosts.map((options, index) => options.length === 1
    ? options[0] : ancestryBoosts[index]);
  const classData = classItem?.system ?? classItem?.data ?? {};
  const listedKeys = classData.keyAbility?.value ?? [];
  const classKeys = classItem?.name === 'Psychic' && !listedKeys.length ? ['int', 'cha'] : listedKeys;
  const keyAttribute = classKeys.length === 1 ? classKeys[0] : classKey;
  const fighterSkills = classItem?.name === 'Fighter' ? ['acrobatics', 'athletics'] : [];
  const attributes = Object.fromEntries(ATTRIBUTE_KEYS.map((key) => [key,
    Number(ancestrySelections.includes(key)) - Number(ancestry.flaws.includes(key))
      + Number(background?.boosts?.includes(key) ?? false)
      + Number(keyAttribute === key) + Number(freeBoosts.includes(key)),
  ]));
  const ancestryValid = Boolean(ancestryItem && ancestry.boosts.length)
    && ancestry.boosts.every((options, index) => options.includes(ancestrySelections[index]))
    && new Set(ancestrySelections).size === ancestrySelections.length;
  const classValid = Boolean(classItem) && classKeys.includes(keyAttribute)
    && (!fighterSkills.length || fighterSkills.includes(classSkill));
  const freeBoostsValid = freeBoosts.length === 4 && new Set(freeBoosts).size === 4
    && freeBoosts.every((key) => ATTRIBUTE_KEYS.includes(key))
    && Object.values(attributes).every((value) => value >= -1 && value <= 4);
  const backgroundSkills = new Set(background?.skills ?? []);
  const classSkills = (classData.trainedSkills?.value ?? []).filter((skill) => Object.hasOwn(SKILL_ABILITIES, skill));
  if (fighterSkills.includes(classSkill)) classSkills.push(classSkill);
  const grantedSkills = new Set([...backgroundSkills, ...classSkills]);
  const overlappingSkills = new Set(classSkills.filter((skill) => backgroundSkills.has(skill))).size;
  const maxSkillChoices = Math.min(Object.keys(SKILL_ABILITIES).length - grantedSkills.size,
    Math.max(0, num(classData.trainedSkills?.additional) + attributes.int) + overlappingSkills);
  const skillsValid = trainedSkills.length === maxSkillChoices && new Set(trainedSkills).size === trainedSkills.length
    && trainedSkills.every((skill) => Object.hasOwn(SKILL_ABILITIES, skill) && !grantedSkills.has(skill));
  return {
    ancestryValid, ancestrySelections, classValid, classKeys, keyAttribute, fighterSkills, freeBoostsValid,
    attributes, grantedSkills, maxSkillChoices, skillsValid,
  };
}

/**
 * Builds the initial character systemData and item list from builder choices.
 *
 * @param {Record<string, any>} actorSd
 * @param {{
 *   ancestryItem?: Record<string, any>,
 *   heritageItem?: Record<string, any>,
 *   backgroundItem?: Record<string, any>,
 *   classItem?: Record<string, any>,
 *   featItems?: Array<Record<string, any>>, // the ancestry feat and, for most martial classes, the class feat
 *   attributeBoosts?: Record<string, number>, // e.g. { str: 2, dex: 1, con: 1, int: 0, wis: 0, cha: 0 }
 *   trainedSkills?: string[],
 *   loreName?: string,
 *   backgroundChoices?: Record<string, any>,
 *   backgroundGrants?: Array<Record<string, any>>,
 * }} choices
 * @returns {{
 *   systemData: Record<string, any>,
 *   itemsToCreate: Array<{ name: string, type: string, imgUrl?: string, data: Record<string, any> }>,
 * }}
 */
export function buildInitialCharacter(actorSd, choices = {}) {
  const sd = JSON.parse(JSON.stringify(actorSd || {}));
  const background = choices.backgroundChoices;
  const levelOne = choices.levelOne;
  const backgroundBoosts = new Set(background?.boosts ?? []);

  // 1. Attributes (Remaster: Direct Attribute Modifiers)
  sd.abilities = sd.abilities || {};
  const boosts = choices.attributeBoosts || {};
  for (const k of ATTRIBUTE_KEYS) {
    const boostCount = levelOne?.attributes[k] ?? (num(boosts[k]) + (backgroundBoosts.has(k) ? 1 : 0));
    sd.abilities[k] = { value: boostCount };
  }

  // 2. Class Key Attribute
  const cdata = choices.classItem?.system ?? choices.classItem?.data ?? {};
  const keyAttrList = cdata.keyAbility?.value || [];
  const chosenKeyAttr = levelOne?.keyAttribute ?? (keyAttrList[0] || 'str').toLowerCase();
  sd.classDC = sd.classDC || { rank: 'T', value: 10 };
  sd.classDC.keyAttr = chosenKeyAttr;
  sd.classDC.rank = 'T';

  // 3. Trained Skills
  sd.skills = sd.skills || {};
  const trainedList = new Set([...(choices.trainedSkills ?? []), ...(levelOne?.grantedSkills ?? background?.skills ?? [])]);
  for (const skillKey of trainedList) {
    if (sd.skills[skillKey]) {
      if (!sd.skills[skillKey].rank || sd.skills[skillKey].rank === 'U') sd.skills[skillKey].rank = 'T';
    } else {
      sd.skills[skillKey] = { rank: 'T', item: 0, penalty: 0, extra: 0, total: 0 };
    }
  }

  // Background lore
  const loreTrim = (background?.lore ?? choices.loreName ?? '').trim();
  if (loreTrim) {
    sd.lore = Array.isArray(sd.lore) ? sd.lore : [];
    if (!sd.lore.some((l) => l.name?.toLowerCase() === loreTrim.toLowerCase())) {
      sd.lore.push({ name: loreTrim, rank: 'T', extra: 0 });
    }
  }

  // 4. Hit Points
  const adata = choices.ancestryItem?.system ?? choices.ancestryItem?.data ?? {};
  const ancestryHp = num(adata.hp) || 8;
  const classSlug = String(cdata.slug || choices.classItem?.name || '').trim().toLowerCase();
  const classHp = num(cdata.hp) || CLASS_HP[classSlug] || 8;
  const conMod = num(sd.abilities.con?.value);
  const hpTotal = maxHP({ ancestryHp, classHp, conMod, level: 1 });
  sd.hp = {
    value: hpTotal,
    max: hpTotal,
    temp: 0,
    extra: 0,
  };
  sd.level = 1;
  sd.xp = { value: 0 };

  // What the ancestry gives besides Hit Points; its Speed is read from the item
  sd.traits = sd.traits || {};
  if (adata.size) sd.traits.size = adata.size;
  if (adata.vision && adata.vision !== 'normal') sd.traits.senses = [...new Set([...[sd.traits.senses ?? []].flat(), adata.vision])];
  sd.details = sd.details || {};
  const languages = adata.languages?.value ?? [];
  if (languages.length && !sd.details.languages?.length) sd.details.languages = [...languages];
  // A new character starts with 15 gp
  if (!Object.values(sd.currency ?? {}).some((n) => num(n) > 0)) sd.currency = { pp: 0, gp: 15, sp: 0, cp: 0 };

  // 5. Items to create
  const itemsToCreate = [];
  if (choices.ancestryItem) {
    itemsToCreate.push({
      name: choices.ancestryItem.name,
      type: 'ancestry',
      imgUrl: choices.ancestryItem.imgUrl || choices.ancestryItem.img || '',
      data: choices.ancestryItem.system || choices.ancestryItem.data || {},
    });
  }
  if (choices.heritageItem) {
    itemsToCreate.push({
      name: choices.heritageItem.name,
      type: 'heritage',
      imgUrl: choices.heritageItem.imgUrl || choices.heritageItem.img || '',
      data: choices.heritageItem.system || choices.heritageItem.data || {},
    });
  }
  if (choices.backgroundItem) {
    itemsToCreate.push({
      name: choices.backgroundItem.name,
      type: 'background',
      imgUrl: choices.backgroundItem.imgUrl || choices.backgroundItem.img || '',
      data: choices.backgroundItem.system || choices.backgroundItem.data || {},
    });
    itemsToCreate.push(...(choices.backgroundGrants ?? []));
  }
  if (choices.classItem) {
    itemsToCreate.push({
      name: choices.classItem.name,
      type: 'class',
      imgUrl: choices.classItem.imgUrl || choices.classItem.img || '',
      data: choices.classItem.system || choices.classItem.data || {},
    });
  }
  for (const feat of choices.featItems ?? []) {
    if (!feat || itemsToCreate.some((item) => item.type === 'feat' && item.name === feat.name)) continue;
    itemsToCreate.push({ name: feat.name, type: 'feat', imgUrl: feat.imgUrl || feat.img || '', data: feat.system || feat.data || {} });
  }

  return { systemData: sd, itemsToCreate };
}

/**
 * Levels up a character to the next level, updating level, XP, HP, and applying chosen perks.
 *
 * @param {Record<string, any>} actorSd
 * @param {{
 *   classItem?: Record<string, any>,
 *   ancestryItem?: Record<string, any>,
 *   boosts?: string[], // attributes to boost (e.g. ['str', 'dex', 'con', 'wis'] at lvl 5)
 *   skillIncrease?: string, // skill key to advance to next rank (e.g. 'athletics')
 *   featItem?: Record<string, any>, // new feat chosen for this level
 * }} [opts]
 * @returns {{
 *   systemData: Record<string, any>,
 *   newLevel: number,
 *   itemsToCreate: Array<{ name: string, type: string, imgUrl?: string, data: Record<string, any> }>,
 * }}
 */
export function levelUpCharacter(actorSd, opts = {}) {
  const sd = JSON.parse(JSON.stringify(actorSd || {}));
  const currentLevel = num(sd.level) || 1;
  const nextLevel = Math.min(20, currentLevel + 1);

  // 1. Advance level and reset 1000 XP
  sd.level = nextLevel;
  sd.xp = sd.xp || { value: 0 };
  sd.xp.value = Math.max(0, num(sd.xp.value) - 1000);

  // 2. Apply Attribute Boosts
  sd.abilities = sd.abilities || {};
  if (Array.isArray(opts.boosts)) {
    for (const attr of opts.boosts) {
      if (ATTRIBUTE_KEYS.includes(attr)) {
        const ability = sd.abilities[attr] = sd.abilities[attr] || { value: 0 };
        // From +4 on a boost counts half: two of them raise the modifier by 1
        if (num(ability.value) >= 4 && !ability.partial) ability.partial = true;
        else {
          ability.value = num(ability.value) + 1;
          ability.partial = false;
        }
      }
    }
  }

  // 3. Apply Skill Increase
  if (opts.skillIncrease) {
    sd.skills = sd.skills || {};
    const curRank = sd.skills[opts.skillIncrease]?.rank || 'U';
    const nextRank = NEXT_RANK[curRank] || 'T';
    sd.skills[opts.skillIncrease] = {
      ...(sd.skills[opts.skillIncrease] || {}),
      rank: nextRank,
    };
  }

  // 4. Recalculate Hit Points
  const cdata = opts.classItem?.system ?? opts.classItem?.data ?? {};
  const adata = opts.ancestryItem?.system ?? opts.ancestryItem?.data ?? {};
  const classSlug = String(cdata.slug || opts.classItem?.name || '').trim().toLowerCase();
  const classHp = num(cdata.hp) || CLASS_HP[classSlug] || 8;
  const ancestryHp = num(adata.hp) || 8;
  const conMod = num(sd.abilities.con?.value);
  // Compared by the same formula: the stored maximum may count feats, or never have been calculated
  const total = (con, level) => maxHP({ ancestryHp, classHp, conMod: con, level, extra: num(sd.hp?.extra) });
  const newMax = total(conMod, nextLevel);
  const hpGain = Math.max(1, newMax - total(num(actorSd?.abilities?.con?.value), currentLevel));

  sd.hp = {
    ...(sd.hp || {}),
    max: newMax,
    // Someone at full Hit Points stays at full
    value: num(sd.hp?.value) === num(sd.hp?.max) ? newMax : Math.min(newMax, num(sd.hp?.value) + hpGain),
  };

  // 5. Items to create
  const itemsToCreate = [];
  const feats = Array.isArray(opts.featItems) ? opts.featItems : (opts.featItem ? [opts.featItem] : []);
  for (const featItem of feats) {
    if (!featItem) continue;
    itemsToCreate.push({
      name: featItem.name,
      type: 'feat',
      imgUrl: featItem.imgUrl || featItem.img || '',
      data: featItem.system || featItem.data || {},
    });
  }
  for (const spellItem of (Array.isArray(opts.spellItems) ? opts.spellItems : [])) {
    if (!spellItem) continue;
    itemsToCreate.push({
      name: spellItem.name,
      type: 'spell',
      imgUrl: spellItem.imgUrl || spellItem.img || '',
      data: spellItem.system || spellItem.data || {},
    });
  }

  return {
    systemData: sd,
    newLevel: nextLevel,
    itemsToCreate,
  };
}
