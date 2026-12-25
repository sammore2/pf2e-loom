import { SKILL_ABILITIES, SAVE_KEYS } from './config.mjs';
import { multipleAttackPenalty } from './rules.mjs';
import { buildStrike, buildDamage, isWeaponRanged, itemData, strikeOptions } from './checks.mjs';
import { reloadState } from './reload.mjs';
import { prepareActorRow } from './prepare-data.mjs';
import { localize } from './i18n.mjs';
import { heightenSpell, spellRank } from './spellcasting.mjs';
import { currentTargetIds, getActorType, loadHolder } from './utils.mjs';
import { spendActions } from './turn-actions.mjs';
import { collectDegreeAdjustments, rollSelectors } from './degree-adjustments.mjs';
import { collectRuleElements, rollDiceExpr } from './rule-elements.mjs';

function num(v) {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

function actorData(actor) {
  return actor?.systemData ?? actor?.data ?? {};
}

// Marks a damage roll so the GM client can apply its total to the targets once the dice are known.
function autoApplyMeta(targetIds) {
  if (!targetIds.length) return {};
  return { targetIds, autoApply: true, rollKey: `${Date.now()}-${Math.random().toString(36).slice(2)}`, ts: Date.now() };
}

function getPreparedActor(actor) {
  if (!actor) return null;
  const cloneDoc = JSON.parse(JSON.stringify(actor));
  return prepareActorRow(cloneDoc);
}

async function baseRoll({ label, modifier = 0, actor = null, dc = null, rollType = '', parts = null, extraMeta = {} }) {
  let initialDC = dc;
  if (rollType === 'attack' || rollType === 'spellAttack') {
    // Kept on the card so the damage roll reaches the same tokens; with no target nothing is set and the roll goes out as usual.
    const targetIds = currentTargetIds();
    if (targetIds.length) extraMeta.targetIds = targetIds;
    if (initialDC === null && targetIds.length) {
      try {
        const target = await loadHolder(targetIds[0]);
        const sd = getPreparedActor(target?.holder)?.systemData;
        const targetAC = num(sd?.armor?.value ?? sd?.ac);
        if (targetAC > 0) {
          initialDC = targetAC;
          extraMeta.targetName = target.holder.name;
        }
      } catch {
        // Non-blocking fallback
      }
    }
  }

  const { showRollDialog } = await import('./roll-dialog.mjs');
  const dialogParts = parts || [{ label: 'Modifier', value: num(modifier) }];
  const choice = await showRollDialog({ title: label, parts: dialogParts, dc: initialDC });
  if (!choice) return null;

  const totalBonus = num(modifier) + num(choice.situational);
  // RollTwice, Note, and SubstituteRoll rules that answer this roll's selectors
  const items = Array.isArray(actor?.items) ? actor.items : [];
  const wanted = new Set(rollSelectors(extraMeta, rollType));
  const collected = items.length && rollType !== 'initiative'
    ? collectRuleElements(items, actorData(actor).derived?.rollOptions || [], actorData(actor))
    : null;
  const matchesSelector = (r) => r.selectors.some((s) => s === 'all' || wanted.has(s));
  const rollTwice = collected ? collected.rollTwice.filter(matchesSelector) : [];
  const matchedNotes = collected ? collected.notes.filter(matchesSelector) : [];
  const sub = collected ? collected.substituteRolls.find(matchesSelector) : null;
  const diceExpr = sub ? String(sub.value) : rollDiceExpr(choice.rollType, rollTwice);

  const formula = totalBonus !== 0 ? `${diceExpr} + ${totalBonus}` : diceExpr;

  const finalDC = choice.dc !== null ? choice.dc : dc;
  const meta = {
    label,
    system: 'pf2e',
    dc: finalDC,
    fortune: choice.rollType,
    rollMode: choice.rollMode || 'public',
    ...extraMeta,
  };
  if (finalDC !== null && finalDC !== undefined) meta.dc = finalDC;
  if (choice.situational) meta.situational = choice.situational;
  if (rollTwice.length) meta.rollTwice = rollTwice.map(({ keep, source }) => ({ keep, source }));
  if (sub) meta.substituted = sub.label;
  if (matchedNotes.length) meta.notes = matchedNotes.map(({ text, outcome, source }) => ({ text, outcome, source }));

  // Degree adjustments travel with the roll; the chat card applies them. Initiative has no degree.
  if (items.length && rollType !== 'initiative') {
    const options = actorData(actor).derived?.rollOptions || [];
    const adjustments = collectDegreeAdjustments(items, rollSelectors(meta, rollType), options);
    if (adjustments.length) meta.degreeAdjustments = adjustments;
  }

  if (window.Loom?.dispatchRoll) {
    window.Loom.dispatchRoll({
      formula,
      actorId: actor?.id,
      mode: choice.rollMode || 'public',
      meta,
    });
  }
  return { formula, meta };
}

/** Generic check: flat modifier, optional DC. */
export async function rollCheck(actor, { label = null, modifier = 0, dc = null, extraMeta = {} } = {}) {
  const prepActor = getPreparedActor(actor);
  const defaultLabel = label || localize('pf2e.rolls.check', 'Check');
  return baseRoll({ label: defaultLabel, modifier, actor: prepActor, dc, rollType: 'check', extraMeta });
}

/** Skill check by key; `lore:<name>` addresses a free lore entry. */
export async function rollSkill(actor, key, { label: customLabel = null, dc = null, extraMeta = {} } = {}) {
  const prepActor = getPreparedActor(actor);
  const sd = actorData(prepActor);
  let modifier = 0;
  let label = String(key);
  let breakdown = '';

  if (String(key).startsWith('lore:')) {
    const name = String(key).slice(5);
    const entry = (sd.lore || []).find((e) => String(e?.name || '').toLowerCase() === name.toLowerCase());
    modifier = num(entry?.total);
    const loreLabel = localize('pf2e.skills.lore', 'Lore');
    label = entry?.name ? `${loreLabel} (${entry.name})` : `${loreLabel} (${name})`;
    breakdown = entry?.breakdown || '';
  } else if (SKILL_ABILITIES[key]) {
    modifier = num(sd.skills?.[key]?.total);
    label = localize(`pf2e.skills.${key}`, key);
    breakdown = sd.skills?.[key]?.breakdown || '';
  } else {
    return null;
  }
  return baseRoll({
    label: customLabel || label,
    modifier,
    actor: prepActor,
    dc,
    rollType: 'skill',
    extraMeta: { skill: key, breakdown, ...extraMeta },
  });
}

/** Save: fortitude, reflex or will. */
export async function rollSave(actor, key, { dc = null, label = null, extraMeta = {} } = {}) {
  if (!SAVE_KEYS.includes(key)) return null;
  const prepActor = getPreparedActor(actor);
  const sd = actorData(prepActor);
  const entry = sd.saves?.[key];
  const saveLabel = label || localize(`pf2e.defenses.${key}`, key);
  return baseRoll({
    label: saveLabel,
    modifier: num(entry?.total),
    actor: prepActor,
    dc,
    rollType: 'save',
    extraMeta: { save: key, breakdown: entry?.breakdown, ...extraMeta },
  });
}

export async function rollPerception(actor, { label = null, dc = null } = {}) {
  const prepActor = getPreparedActor(actor);
  const sd = actorData(prepActor);
  return baseRoll({
    label: label || localize('pf2e.defenses.perception', 'Perception'),
    modifier: num(sd.perception?.total),
    actor: prepActor,
    dc,
    rollType: 'perception',
    extraMeta: { breakdown: sd.perception?.breakdown },
  });
}

export async function rollInitiative(actor) {
  const prepActor = getPreparedActor(actor);
  const sd = actorData(prepActor);
  return baseRoll({
    label: localize('pf2e.sheets.initiative', 'Initiative'),
    modifier: num(sd.derived?.initiative),
    actor: prepActor,
    rollType: 'initiative',
  });
}

function parseRangeFt(item) {
  const raw = item?.system?.range?.value ?? item?.system?.range ?? item?.data?.range?.value ?? item?.data?.range;
  const val = typeof raw === 'number' ? raw : typeof raw === 'string' ? Number(raw.match(/[\d.]+/)?.[0]) : NaN;
  return Number.isFinite(val) && val > 0 ? val : undefined;
}

/** Weapon attack: uses the single buildStrike pipeline. */
export async function rollAttack(actor, item, attackIndex = 0, { free = false } = {}) {
  if (!actor || !item) return null;
  const reload = reloadState(item, actorData(actor));
  if (reload && reload.loaded < 1) {
    window.Loom?.showToast?.(localize('pf2e.reload.empty', 'No round loaded: reload first.'), 'warning');
    return null;
  }
  const prepActor = getPreparedActor(actor);
  const strike = buildStrike(prepActor, item, { attackIndex });
  const range = parseRangeFt(item);
  // Critical specialization of the weapon's group, matched on the weapon's own strike options
  const weapon = itemData(item);
  const weaponOptions = [...(actorData(prepActor).derived?.rollOptions || []), ...strikeOptions(item, weapon, isWeaponRanged(weapon))];
  const critSpec = collectRuleElements(Array.isArray(prepActor.items) ? prepActor.items : [], weaponOptions, actorData(prepActor)).critSpecs[0];
  const critText = critSpec && weapon.group ? localize(`pf2e.critSpec.${String(weapon.group).toLowerCase()}`, '') : '';

  const parts = [
    { label: 'Base', value: strike.base },
    ...(strike.applied || []).map((m) => ({ label: m.label, value: m.value })),
  ];

  const rolled = await baseRoll({
    label: strike.label,
    modifier: strike.total,
    actor: prepActor,
    rollType: 'attack',
    parts,
    extraMeta: {
      rollType: 'attack',
      attackerId: actor.id,
      attackIndex: num(attackIndex),
      map: strike.map,
      itemId: item.id,
      ...(range ? { range } : {}),
      traits: strike.traits,
      breakdown: strike.breakdown,
      ...(critText ? { critSpec: critText } : {}),
    },
  });
  // An ability that makes its Strikes has already paid for them
  if (rolled && !free) await spendActions(actor, '1');
  // A roll fires one loaded round; NPC weapons stay loaded
  if (rolled && reload && getActorType(actor) !== 'npc') {
    await window.Loom.api.put(`/actors/${encodeURIComponent(actor.id)}`, { systemData: { weaponLoads: { [item.id]: reload.loaded - 1 } } })
      .catch((err) => console.warn('[pf2e] Could not spend the loaded round:', err));
  }
  return rolled;
}

/** Weapon damage: uses the single buildDamage pipeline. */
export async function rollDamage(actor, item, { critical = false, targetIds = currentTargetIds() } = {}) {
  if (!actor || !item) return null;
  const prepActor = getPreparedActor(actor);
  const dmg = buildDamage(prepActor, item, { critical });
  if (!dmg) {
    window.Loom?.showToast?.(`No damage formula configured for ${item.name || 'this weapon'}.`, 'info');
    return null;
  }
  if (window.Loom?.dispatchRoll) {
    window.Loom.dispatchRoll({
      formula: dmg.formula,
      actorId: actor?.id,
      mode: 'public',
      meta: {
        label: dmg.label,
        system: 'pf2e',
        rollType: 'damage',
        damageType: dmg.damageType || '',
        critical: !!critical,
        itemId: item.id,
        breakdown: dmg.breakdown,
        ...autoApplyMeta(targetIds),
      },
    });
  }
  return { formula: dmg.formula };
}

/** Spell attack from the actor's casting total, with MAP support. */
export async function rollSpellAttack(actor, { attackIndex = 0, item = null, castRank = null } = {}) {
  const prepActor = getPreparedActor(actor);
  const sd = actorData(prepActor);
  const map = multipleAttackPenalty(attackIndex, false);
  const total = num(sd.spellcasting?.attack) + map;
  const range = parseRangeFt(item);
  return baseRoll({
    label: item?.name || 'Spell Attack',
    modifier: total,
    actor: prepActor,
    rollType: 'spellAttack',
    extraMeta: { rollType: 'spellAttack', attackerId: actor?.id, itemId: item?.id, ...(range ? { range } : {}), castRank, attackIndex: num(attackIndex), map },
  });
}

/** Splits a spell's damage entries: `Heal` both heals and harms, others do one of the two. */
export function spellDamageParts(spellData, heal = false) {
  return Object.values(spellData?.damage || {}).filter((d) => d?.formula
    && (heal ? d.kinds?.includes('healing') || d.type === 'healing' : d.type !== 'healing' && (!d.kinds?.length || d.kinds.includes('damage'))));
}

/**
 * Rolls heightened damage for a spell item, or its healing when `heal` is set.
 */
export async function rollSpellDamage(actor, spellItem, { castRank = null, critical = false, targetIds = currentTargetIds(), castKey = null, heal = false } = {}) {
  const prepActor = getPreparedActor(actor);
  const sd = actorData(prepActor);
  const sys = spellItem?.system || spellItem?.data || {};
  const heightened = heightenSpell(sys, castRank || spellRank(sys));

  const dmgParts = [];
  for (const d of spellDamageParts(heightened, heal)) {
    let f = String(d.formula).trim();
    if (d.applyMod) {
      const attr = sd.spellcasting?.attribute || sd.spellcasting?.keyAbility || 'int';
      const mod = num(sd.spellcasting?.mod || sd.abilities?.[attr]?.value);
      if (mod !== 0) f = `${f} ${mod >= 0 ? '+' : '-'} ${Math.abs(mod)}`;
    }
    dmgParts.push({ formula: f, type: heal ? 'healing' : d.type || 'untyped' });
  }

  if (dmgParts.length === 0) return null;

  const fullFormula = critical
    ? `2 * (${dmgParts.map((p) => p.formula).join(' + ')})`
    : dmgParts.map((p) => p.formula).join(' + ');

  const label = `${heal ? localize('pf2e.chat.rollHealing', 'Healing') : localize('pf2e.combatTools.damage', 'Damage')}: ${spellItem.name || 'Spell'}${critical ? ' (Critical)' : ''}`;

  if (window.Loom?.dispatchRoll) {
    const partsToDispatch = !heal && dmgParts.length > 1
      ? dmgParts
      : [{ formula: dmgParts.map((p) => p.formula).join(' + '), type: dmgParts[0].type }];
    for (const part of partsToDispatch) {
      const formula = critical ? `2 * (${part.formula})` : part.formula;
      window.Loom.dispatchRoll({
        formula,
        actorId: actor?.id,
        mode: 'public',
        meta: {
          label: partsToDispatch.length > 1 ? `${label} (${part.type})` : label,
          system: 'pf2e',
          rollType: 'spellDamage',
          critical: !!critical,
          itemId: spellItem.id,
          castRank: heightened.castRank,
          damageTypes: [part.type],
          damageType: part.type,
          // A save spell hurts each target by its own save result (see trackSpellSaves), so it is never applied in full here.
          ...(heightened.defense?.save && !heal ? { castKey, ts: Date.now() } : autoApplyMeta(targetIds)),
        },
      });
    }
  }
  return { formula: fullFormula, parts: dmgParts };
}

/**
 * Target roll for saving throw against a spell DC.
 */
export async function rollSpellSave(actor, { dc, statistic = 'fortitude', basic = false, extra = {} } = {}) {
  const statKey = String(statistic).toLowerCase();
  const label = `${localize(`pf2e.defenses.${statKey}`, statKey)} ${localize('pf2e.rolls.save', 'Save')}`;
  return rollSave(actor, statKey, {
    dc: num(dc),
    label,
    extraMeta: { isSpellSave: true, basic: !!basic, targetDc: num(dc), ...extra },
  });
}

