// PF2E — scripts/rule-elements.mjs
// Pure module for parsing and collecting Rule Elements from items without Loom SDK dependencies.
import { createModifier } from './modifiers.mjs';
import { evaluatePredicate } from './predicate.mjs';
import { evaluateValue } from './formula.mjs';
import { expandSelectors } from './selectors.mjs';
import { choiceLabel } from './utils.mjs';
import { RANK_ORDER } from './progression.mjs';
import { activeBattleForm, battleFormStrikes } from './battle-form.mjs';

export { evaluatePredicate };

/**
 * Extracts the raw rules array from an item document.
 * Checks `item.system.rules`, `item.data.rules`, and `item.rules`.
 *
 * @param {any} item
 * @returns {any[]} Array of rule element objects
 */
export function extractRules(item) {
  if (!item) return [];
  const sd = item.system ?? item.data;
  const rules = sd?.rules ?? item.rules;
  return Array.isArray(rules) ? rules : [];
}

function toTypeList(type) {
  const list = Array.isArray(type) ? type : typeof type === 'string' ? [type] : [];
  const out = [];
  for (const t of list) {
    let key = String(t || '').trim().toLowerCase();
    // Unresolved placeholders such as {item|flags.system...} cannot be resolved here.
    if (!key || key.startsWith('{')) continue;
    if (key === 'all-damage') key = 'all';
    out.push(key);
  }
  return out;
}

/**
 * Builds the evaluation context used by value formulas.
 *
 * @param {Record<string, any>} actorSd Actor systemData
 * @param {any} item
 * @returns {{ actor: any, item: any }}
 */
export function buildRuleContext(actorSd, item) {
  const sd = actorSd || {};
  const abilities = {};
  for (const [k, v] of Object.entries(sd.abilities || {})) {
    const mod = Number(v?.value);
    abilities[k] = { mod: Number.isFinite(mod) ? mod : 0, value: Number.isFinite(mod) ? mod : 0 };
  }
  const idata = item ? (item.system ?? item.data ?? {}) : {};
  const rawItemLevel = typeof idata.level === 'object' && idata.level !== null ? idata.level.value : idata.level;
  const level = Number(sd.level);
  return {
    actor: { level: Number.isFinite(level) ? level : 1, abilities },
    item: { level: Number.isFinite(Number(rawItemLevel)) ? Number(rawItemLevel) : 0 },
  };
}

/**
 * Collects and processes Rule Elements (FlatModifier, RollOption, Resistance, Weakness)
 * across an array of items, resolving predicates against collected roll options.
 *
 * @param {any[]} rawItems Array of items owned by the actor
 * @param {Set<string>|string[]} [initialRollOptions=[]] Initial options to seed evaluation
 * @param {Record<string, any>} [actorSd] Actor systemData, used for value formulas (@actor.level, ...)
 * @returns {{
 *   modifiers: import('./modifiers.mjs').Modifier[],
 *   resistances: Record<string, number>,
 *   weaknesses: Record<string, number>,
 *   rollOptions: string[]
 * }}
 */
export function collectRuleElements(rawItems = [], initialRollOptions = [], actorSd = null) {
  const items = Array.isArray(rawItems) ? rawItems : [];
  const optionsSet = new Set(
    initialRollOptions instanceof Set ? initialRollOptions : Array.isArray(initialRollOptions) ? initialRollOptions : []
  );

  // What numeric predicates compare against: {"gte":["self:level",5]}, {"gte":["skill:crafting:rank",2]}
  if (Number.isFinite(Number(actorSd?.level ?? NaN))) optionsSet.add(`self:level:${Number(actorSd.level)}`);
  for (const [slug, skill] of Object.entries(actorSd?.skills || {})) {
    const rank = RANK_ORDER[skill?.effectiveRank || skill?.rank];
    if (rank !== undefined) optionsSet.add(`skill:${slug}:rank:${rank}`);
  }

  const ruleEntries = [];
  for (const item of items) {
    if (!item) continue;
    // "Effect: Rage" / "Stance: X" / "Spell Effect: Y" answer predicates such as self:effect:rage
    if (item.type === 'effect') {
      const name = String(item.name || '').replace(/^(spell effect|effect|stance):\s*/i, '');
      optionsSet.add(`self:effect:${name.toLowerCase().replace(/['’]/g, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '')}`);
    }
    const rules = extractRules(item);
    for (let i = 0; i < rules.length; i++) {
      const rule = rules[i];
      if (rule && typeof rule === 'object' && rule.key) {
        ruleEntries.push({ item, rule, index: i });
      }
    }
  }

  // Phase 1: RollOption elements feed the option set used by predicates. Repeated so options can depend on each other.
  const isRollOption = (rule) => rule.key === 'RollOption' && typeof rule.option === 'string' && rule.option.trim() !== '';
  // A toggle with suboptions (e.g. an action cost) adds its option and `option:value` for the chosen suboption.
  const isSuboptionRule = (rule) => isRollOption(rule) && rule.toggleable && Array.isArray(rule.suboptions) && rule.suboptions.length > 0;
  const settle = () => {
    for (let pass = 0; pass < 5; pass++) {
      let added = false;
      for (const { rule } of ruleEntries) {
        if (!isRollOption(rule) || isSuboptionRule(rule)) continue;
        const option = rule.option.trim();
        if (rule.toggleable && !rule.alwaysActive && actorSd?.rollOptions?.[option] !== true) continue;
        if (!optionsSet.has(option) && evaluatePredicate(rule.predicate, optionsSet)) {
          optionsSet.add(option);
          added = true;
        }
      }
      if (!added) break;
    }
  };
  // Target marks (TokenMark) are player toggles. An active one joins the options before the plain options settle.
  const isMarkRule = (rule) => rule.key === 'TokenMark' && typeof rule.slug === 'string' && rule.slug.trim() !== '' && !rule.slug.includes('{');
  const markOption = (rule) => `target:mark:${rule.slug.trim()}`;
  for (const { rule } of ruleEntries) {
    if (isMarkRule(rule) && actorSd?.rollOptions?.[markOption(rule)] === true) optionsSet.add(markOption(rule));
  }
  settle();

  // Suboption toggles: mergeable rules for the same option join the first one. Values are decided once the plain options settled.
  const groups = new Map();
  for (const { item, rule } of ruleEntries) {
    if (!isSuboptionRule(rule)) continue;
    const option = rule.option.trim();
    if (option.includes('{')) continue;
    const group = groups.get(option);
    if (!group) groups.set(option, { item, rules: [rule] });
    else if (rule.mergeable && group.rules[0].mergeable) group.rules.push(rule);
  }
  const suboptionToggles = new Map();
  for (const [option, { item, rules }] of groups) {
    const live = rules.filter((rule) => evaluatePredicate(rule.predicate, optionsSet));
    const suboptions = [];
    for (const rule of live) {
      for (const s of rule.suboptions) {
        const value = typeof s?.value === 'string' || typeof s?.value === 'number' ? String(s.value) : '';
        if (!value || value.includes('{') || suboptions.some((o) => o.value === value)) continue;
        if (!evaluatePredicate(s.predicate, optionsSet)) continue;
        suboptions.push({ value, label: choiceLabel({ label: typeof s.label === 'string' && s.label ? s.label : value }), selected: false });
      }
    }
    if (suboptions.length === 0) continue;
    const alwaysActive = live.some((rule) => rule.alwaysActive === true);
    const active = alwaysActive || actorSd?.rollOptions?.[option] === true;
    const storedValue = actorSd?.rollSuboptions?.[option];
    const chosen = suboptions.find((s) => s.value === storedValue) ?? suboptions[0];
    chosen.selected = true;
    if (active) {
      optionsSet.add(option);
      optionsSet.add(`${option}:${chosen.value}`);
    }
    const first = rules[0];
    const label = typeof first.label === 'string' && first.label !== '' && !first.label.startsWith('PF2E.') ? first.label : item.name;
    suboptionToggles.set(option, { option, label: label || option, active, alwaysActive, suboptions });
  }
  settle();

  // Toggles: player-switchable options whose predicate passes (listed by the sheet, stored in rollOptions).
  const toggles = [];
  for (const { item, rule } of ruleEntries) {
    if (!isRollOption(rule)) continue;
    const option = rule.option.trim();
    if (toggles.some((t) => t.option === option)) continue;
    if (isSuboptionRule(rule)) {
      if (suboptionToggles.has(option)) toggles.push(suboptionToggles.get(option));
      continue;
    }
    if (!rule.toggleable || rule.alwaysActive || rule.suboptions) continue;
    if (option.includes('{')) continue;
    if (!evaluatePredicate(rule.predicate, optionsSet)) continue;
    const label = typeof rule.label === 'string' && rule.label !== '' && !rule.label.startsWith('PF2E.') ? rule.label : item.name;
    toggles.push({ option, label: label || option, active: actorSd?.rollOptions?.[option] === true, alwaysActive: false, suboptions: [] });
  }

  // Target marks: one toggle per distinct slug whose predicate passes (a mark listed by two items appears once).
  for (const { rule } of ruleEntries) {
    if (!isMarkRule(rule) || !evaluatePredicate(rule.predicate, optionsSet)) continue;
    const option = markOption(rule);
    if (toggles.some((t) => t.option === option)) continue;
    const label = rule.slug.trim().split('-').filter(Boolean).map((w) => w[0].toUpperCase() + w.slice(1)).join(' ');
    toggles.push({ option, label: label || option, active: actorSd?.rollOptions?.[option] === true, alwaysActive: false, suboptions: [] });
  }

  const modifiers = [];
  const resistances = {};
  const weaknesses = {};
  const immunities = new Set();
  const damageDice = [];
  const grants = [];
  const skillRanks = {};
  const baseSpeeds = {};
  const senses = [];
  const strikes = [];
  const mapRules = [];
  const rollTwice = [];
  const critSpecs = [];
  const notes = [];
  const martialProficiencies = [];
  const substituteRolls = [];
  const damageAlterations = [];
  const specialResources = [];
  const ephemeralEffects = [];
  const auras = [];
  let hpBonus = 0;
  let dexCap = null;

  // Phase 2: functional elements evaluated against the full option set.
  for (const entry of ruleEntries) {
    const { item, rule, index } = entry;
    if (!evaluatePredicate(rule.predicate, optionsSet)) continue;

    switch (rule.key) {
      case 'Strike': {
        const base = rule.damage?.base || {};
        const die = String(base.die || '');
        const count = Number.isFinite(Number(base.dice)) && Number(base.dice) > 0 ? Number(base.dice) : 1;
        const traits = Array.isArray(rule.traits) ? rule.traits : [];
        const placeholder = [die, base.damageType, rule.category, rule.group, rule.label, ...traits]
          .some((v) => typeof v === 'string' && v.includes('{item|'));
        if (!/^d\d+$/.test(die) || placeholder) break;

        const label = rule.label ? String(rule.label) : '';
        const name = label
          ? (label.startsWith('PF2E.') ? label.split('.').pop().replace(/([a-z])([A-Z])/g, '$1 $2') : label)
          : item.name;
        strikes.push({
          id: `strike-${item.id || 'item'}-${index}`,
          name,
          type: 'weapon',
          imgUrl: item.imgUrl || '',
          system: {
            category: rule.category || 'unarmed',
            damage: `${count}${die}`,
            damageType: base.damageType || 'bludgeoning',
            rank: actorSd?.attacksRank || actorSd?.martialRank || 'T',
            traits,
            agile: traits.includes('agile'),
            finesse: traits.includes('finesse'),
            actions: '1',
            group: rule.group || null,
            range: rule.range?.increment ?? rule.range?.max ?? null,
          },
        });
        break;
      }
      case 'FlatModifier': {
        const ctx = buildRuleContext(actorSd, item);
        const numVal = evaluateValue(rule.value, ctx);
        if (numVal === null) break;

        const rawSelectors = Array.isArray(rule.selector)
          ? rule.selector
          : typeof rule.selector === 'string' && rule.selector.trim() !== ''
            ? [rule.selector]
            : ['all'];
        const selectorArr = expandSelectors(rawSelectors);
        if (selectorArr.length === 0) break;

        const type = ['status', 'circumstance', 'item', 'untyped'].includes(rule.type) ? rule.type : 'untyped';
        const label = rule.label || item.name || 'Modifier';
        const slug = rule.slug || (rule.label ? String(rule.label).toLowerCase().replace(/\s+/g, '-') : undefined);
        const itemId = item.id || 'item';

        modifiers.push(
          createModifier({
            id: `${itemId}-rule-${index}`,
            sourceId: String(itemId),
            slug,
            label,
            type,
            value: numVal,
            selectors: selectorArr,
            // No predicate: it passed above, and whoever resolves the modifiers does not have every option (self:effect:rage)
          })
        );
        break;
      }

      case 'Resistance':
      case 'Weakness': {
        const ctx = buildRuleContext(actorSd, item);
        const numVal = evaluateValue(rule.value, ctx);
        if (numVal === null) break;
        const target = rule.key === 'Resistance' ? resistances : weaknesses;
        for (const typeStr of toTypeList(rule.type)) {
          target[typeStr] = Math.max(target[typeStr] || 0, numVal);
        }
        break;
      }

      case 'DamageDice': {
        const rawSelectors = Array.isArray(rule.selector)
          ? rule.selector
          : typeof rule.selector === 'string' && rule.selector.trim() !== ''
            ? [rule.selector]
            : ['damage'];
        const selectorArr = expandSelectors(rawSelectors);
        const diceNumber = Number(rule.diceNumber) || 1;
        const dieSize = String(rule.dieSize || 'd6').trim();
        const damageType = String(rule.damageType || '').trim();
        const category = String(rule.category || '').trim();
        const critical = rule.critical !== undefined ? rule.critical : null;
        const label = rule.label || item.name || 'Extra Damage';

        damageDice.push({
          selectors: selectorArr,
          diceNumber,
          dieSize,
          damageType,
          category,
          critical,
          label,
          predicate: rule.predicate,
        });
        break;
      }

      case 'GrantItem': {
        if (rule.uuid || rule.id) {
          grants.push({
            uuid: rule.uuid || rule.id,
            source: item.name || 'GrantItem',
            predicate: rule.predicate,
          });
        }
        break;
      }

      case 'ActiveEffectLike': {
        const ctx = buildRuleContext(actorSd, item);
        const path = typeof rule.path === 'string' ? rule.path : '';
        const m = path.match(/^system\.skills\.([a-z]+)\.rank$/);
        if (m && rule.mode === 'upgrade') {
          const numVal = evaluateValue(rule.value, ctx);
          if (numVal !== null && Number.isInteger(numVal) && numVal >= 0 && numVal <= 4) {
            skillRanks[m[1]] = Math.max(skillRanks[m[1]] ?? 0, numVal);
          }
          break;
        }
        if ((path === 'system.attributes.hp.max' || path === 'system.attributes.hp.flat') && rule.mode === 'add') {
          const numVal = evaluateValue(rule.value, ctx);
          if (numVal !== null && Number.isFinite(numVal)) hpBonus += numVal;
        }
        break;
      }

      case 'BaseSpeed': {
        const selector = String(rule.selector || '').trim();
        if (!['land', 'fly', 'swim', 'climb', 'burrow'].includes(selector)) break;
        // Same land Speed that character-sheet.mjs shows (sd.speed, else movement.land, default 25)
        const numVal = rule.value === '@actor.system.movement.speeds.land.value'
          ? Number(actorSd?.speed ?? actorSd?.movement?.land) || 25
          : evaluateValue(rule.value, buildRuleContext(actorSd, item));
        if (numVal === null) break;
        baseSpeeds[selector] = Math.max(baseSpeeds[selector] ?? 0, numVal);
        break;
      }

      case 'Sense': {
        const type = String(rule.selector || '').trim().toLowerCase();
        if (!type) break;
        const entry = { type, acuity: rule.acuity || '', range: Number(rule.range) || 0 };
        const idx = senses.findIndex((s) => s.type === type);
        if (idx < 0) senses.push(entry);
        else if (entry.range > senses[idx].range) senses[idx] = entry;
        break;
      }

      case 'MultipleAttackPenalty': {
        // Value of the second attack; checks.mjs doubles it for later attacks
        const numVal = evaluateValue(rule.value, buildRuleContext(actorSd, item));
        const selectorArr = expandSelectors(rule.selector ?? 'attack');
        if (numVal === null || selectorArr.length === 0) break;
        mapRules.push({ value: numVal, selectors: selectorArr, source: item.name || 'MultipleAttackPenalty' });
        break;
      }

      case 'RollTwice': {
        // Selectors stay as Foundry names (e.g. `will`, `all`): they are matched against rollSelectors()
        const selectors = [rule.selector].flat().filter((s) => typeof s === 'string' && s.trim() !== '').map((s) => s.trim().toLowerCase());
        if (!['higher', 'lower'].includes(rule.keep) || selectors.length === 0) break;
        rollTwice.push({ keep: rule.keep, selectors, source: item.name || 'RollTwice' });
        break;
      }

      case 'CriticalSpecialization': {
        // The predicate picks the weapons; the text shown is the one of the weapon's own group
        if (!rule.alternate) critSpecs.push({ source: item.name || 'CriticalSpecialization' });
        break;
      }

      case 'Immunity': {
        for (const typeStr of toTypeList(rule.type)) immunities.add(typeStr);
        break;
      }

      case 'DexterityModifierCap': {
        const cap = evaluateValue(rule.value, buildRuleContext(actorSd, item));
        if (cap !== null && Number.isFinite(cap)) {
          dexCap = dexCap === null ? cap : Math.min(dexCap, cap);
        }
        break;
      }

      case 'Note': {
        const selectors = [rule.selector].flat().filter((s) => typeof s === 'string' && s.trim() !== '').map((s) => s.trim().toLowerCase());
        const rawText = String(rule.text || rule.title || '').replace(/@UUID\[[^\]]+\]\{([^}]+)\}/g, '$1').replace(/<[^>]+>/g, '').trim();
        if (!selectors.length || !rawText) break;
        const outcome = Array.isArray(rule.outcome) ? rule.outcome.map((o) => String(o).trim()) : null;
        notes.push({ selectors, text: rawText, outcome, source: item.name || 'Note' });
        break;
      }

      case 'MartialProficiency': {
        const val = evaluateValue(rule.value, buildRuleContext(actorSd, item));
        const rank = ['U', 'T', 'E', 'M', 'L'][val ?? -1] || (typeof rule.rank === 'string' ? rule.rank.toUpperCase() : null);
        if (!rank || !Array.isArray(rule.definition) || !rule.definition.length) break;
        martialProficiencies.push({ rank, definition: rule.definition, source: item.name || 'MartialProficiency' });
        break;
      }

      case 'SubstituteRoll': {
        const selectors = [rule.selector].flat().filter((s) => typeof s === 'string' && s.trim() !== '').map((s) => s.trim().toLowerCase());
        const val = evaluateValue(rule.value, buildRuleContext(actorSd, item));
        if (!selectors.length || val === null || !Number.isFinite(val)) break;
        substituteRolls.push({ selectors, value: val, label: rule.label || item.name || 'SubstituteRoll' });
        break;
      }

      case 'DamageAlteration': {
        const rawSelectors = Array.isArray(rule.selectors) ? rule.selectors : [rule.selector ?? 'damage'];
        const selectors = expandSelectors(rawSelectors.filter((s) => typeof s === 'string' && s.trim() !== ''));
        if (!selectors.length || !rule.property) break;
        damageAlterations.push({
          selectors,
          property: String(rule.property).trim(),
          mode: String(rule.mode || 'override').trim(),
          value: rule.value,
          source: item.name || 'DamageAlteration',
        });
        break;
      }

      case 'SpecialResource': {
        const slug = String(rule.slug || item.name || '').trim();
        const max = evaluateValue(rule.max ?? rule.value, buildRuleContext(actorSd, item));
        if (!slug) break;
        specialResources.push({ slug, label: rule.label || item.name || slug, max: max ?? 0 });
        break;
      }

      case 'EphemeralEffect': {
        const selectors = expandSelectors([rule.selectors ?? rule.selector ?? 'all'].flat().filter((s) => typeof s === 'string' && s.trim() !== ''));
        if (rule.uuid) ephemeralEffects.push({ selectors, uuid: rule.uuid, source: item.name || 'EphemeralEffect' });
        break;
      }

      case 'Aura': {
        const radius = evaluateValue(rule.radius, buildRuleContext(actorSd, item)) ?? 0;
        auras.push({
          slug: rule.slug || item.name || 'aura',
          label: item.name || 'Aura',
          radius,
          effects: Array.isArray(rule.effects) ? rule.effects.map((e) => e?.uuid).filter(Boolean) : [],
        });
        break;
      }

      default:
        // Other rule element keys (ItemAlteration, ChoiceSet, ...) are handled elsewhere or ignored.
        break;
    }
  }

  // A battle form (animal form...) adds its Strikes; its overrides are read by prepareActor and the sheet
  const battleForm = activeBattleForm(items, optionsSet, actorSd);
  if (battleForm) strikes.push(...battleFormStrikes(battleForm, actorSd));

  // Phase 3: AdjustModifier changes modifiers collected in phase 2 (same slug, intersecting selectors). It never creates one.
  const ADJUST_MODES = {
    add: (v, n) => v + n,
    multiply: (v, n) => Math.trunc(v * n),
    override: (v, n) => n,
    upgrade: (v, n) => Math.max(v, n),
    downgrade: (v, n) => Math.min(v, n),
  };
  const priorityOf = (rule) => {
    const p = rule.priority === undefined || rule.priority === null || rule.priority === '' ? NaN : Number(rule.priority);
    return Number.isFinite(p) ? p : 90;
  };
  const adjusts = ruleEntries
    .filter(({ rule }) => rule.key === 'AdjustModifier' && typeof rule.slug === 'string' && rule.slug.trim() !== '')
    .filter(({ rule }) => evaluatePredicate(rule.predicate, optionsSet))
    .sort((a, b) => priorityOf(a.rule) - priorityOf(b.rule));
  for (const { item, rule } of adjusts) {
    const mode = rule.mode ?? 'add';
    const apply = Object.hasOwn(ADJUST_MODES, mode) ? ADJUST_MODES[mode] : null;
    const value = evaluateValue(rule.value, buildRuleContext(actorSd, item));
    if (!apply || value === null) continue;
    const slug = rule.slug.trim().toLowerCase();
    const given = [rule.selector, rule.selectors].flat().filter((s) => typeof s === 'string' && s.trim() !== '');
    const selectorSet = new Set(expandSelectors(given));
    for (const m of modifiers) {
      if (String(m.slug || '').toLowerCase() !== slug || !m.selectors.some((s) => selectorSet.has(s))) continue;
      m.value = apply(m.value, value);
    }
  }

  return {
    modifiers,
    resistances,
    weaknesses,
    immunities: Array.from(immunities),
    dexCap,
    damageDice,
    grants,
    skillRanks,
    baseSpeeds,
    senses,
    strikes,
    toggles,
    mapRules,
    rollTwice,
    critSpecs,
    notes,
    martialProficiencies,
    substituteRolls,
    damageAlterations,
    specialResources,
    ephemeralEffects,
    auras,
    hpBonus,
    battleForm,
    rollOptions: Array.from(optionsSet),
  };
}

/**
 * d20 expression of a roll. RollTwice rules and the dialog's Fortune/Misfortune both keep one die;
 * a higher and a lower keep at once cancel out.
 *
 * @param {string} rollType normal, fortune or misfortune (the dialog choice)
 * @param {{ keep: string }[]} rollTwice RollTwice rules that apply to the roll
 * @returns {'1d20'|'2d20kh1'|'2d20kl1'}
 */
export function rollDiceExpr(rollType, rollTwice = []) {
  const high = rollType === 'fortune' || rollTwice.some((r) => r.keep === 'higher');
  const low = rollType === 'misfortune' || rollTwice.some((r) => r.keep === 'lower');
  if (high === low) return '1d20';
  return high ? '2d20kh1' : '2d20kl1';
}
