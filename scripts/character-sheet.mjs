// PF2E — scripts/character-sheet.mjs
// "Painel tático": o que importa neste turno (ações, PV, defesas) fica no
// topo; o resto em abas. Forma (ciclo de vida, save com debounce, drop,
// delegação via onAction) segue o molde da ficha de referência do motor;
// layout, classes e template são próprios.
import { xpProgress } from './rules.mjs';
import { LoomHandlebarsMixin, LoomActorSheet, api, windowManager, LoomDialog } from '/_loom/sdk/index.js';
import { ATTRIBUTE_KEYS, SKILL_ABILITIES, SAVE_KEYS, CONDITIONS, RANK_KEYS, ITEM_TYPE_ICON } from './config.mjs';
import { fmtMod, setPathValue, resolveActorPortrait, getItemType, getActorType, readValue, readDescription, readActionCost, normalizeItemData, currentTargetIds, promptLoomInput, withRemovedConditions } from './utils.mjs';
import { toggleNativeCondition, syncEquippedEffect, removeItemEffects, applyItemEffect } from './effects.mjs';
import { getDefaultData } from './schema.mjs';
import { getHeldShield, getWornArmor, resolveArmorStats, shieldHp } from './equipment.mjs';
import { prepareActorRow, withPreparedHp } from './prepare-data.mjs';
import { proficiencyBonus, multipleAttackPenalty } from './rules.mjs';
import { buildDamage, buildStrike, itemData, weaponModes } from './checks.mjs';
import {
  rollCheck,
  rollSkill,
  rollSave,
  rollPerception,
  rollInitiative,
  rollAttack,
  rollDamage,
  rollSpellAttack,
  rollSpellDamage,
  rollSpellSave,
  spellDamageParts,
} from './roll-engine.mjs';
import { actionGlyph, applyCompendiumGrants, castSpell, resolveItemChoices, useItemAction } from './item-actions.mjs';
import { linksSheet, openLinkedSheet } from './companion.mjs';
import { findTurn, readTurn, spendActions, turnState } from './turn-actions.mjs';
import { reloadState } from './reload.mjs';
import { readTrigger, usesLeft } from './item-uses.mjs';
import { resolveItemIcon, standardActionIcon } from './item-icons.mjs';
import { syncSpellPools } from './progression.mjs';
import { Pf2eItemSheet } from './item-sheet.mjs';
import { Pf2eCompendiumBrowser } from './compendium-browser.mjs';
import { sendChatCard } from './chat-card.mjs';
import { hasVials, vialState } from './alchemy.mjs';
import { localize } from './i18n.mjs';
import { collectRuleElements } from './rule-elements.mjs';
import {
  applyIncomingDamage,
  applyHealingToActor,
  parseDamageInput,
  mitigationFromActor,
  resolveRecoveryCheck,
  rollRecoveryFlatCheck,
  consumeItemData,
  extractConsumableHealing,
} from './damage.mjs';
import { parsePersistentInput } from './persistent-damage.mjs';
import {
  refocusActor,
  restRecovery,
  dailyPreparation,
  spendHeroPoint,
  heroicRecovery,
  heightenSpell,
  spellRank,
} from './spellcasting.mjs';
import { Pf2eCharacterBuilderDialog } from './character-builder-dialog.mjs';
import { Pf2eLevelUpDialog } from './level-up-dialog.mjs';
import { levelUpCharacter } from './character-builder.mjs';
import { getProgressionChoicesForLevel } from './progression-tables.mjs';
import { calculateEarnIncome, calculateCraftingProgress, DC_BY_LEVEL } from './downtime.mjs';

export { sendChatCard, promptLoomInput };

function num(v) {
  if (v && typeof v === 'object') v = v.value;
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

// The engine exposes actor.items as a collection-like object, not an array.
export function itemsArray(items) {
  if (Array.isArray(items)) return items;
  if (Array.isArray(items?.contents)) return items.contents;
  return [];
}

function rankOptions(selected) {
  return RANK_KEYS.map((r) => ({ value: r, selected: r === selected }));
}

function attrOptions(selected, allowAuto = false) {
  const base = allowAuto ? [{ value: '', label: '—', selected: !selected }] : [];
  return base.concat(ATTRIBUTE_KEYS.map((k) => ({
    value: k,
    label: k.toUpperCase(),
    selected: k === selected,
  })));
}

function rankPips(rank) {
  const r = String(rank || 'U').toUpperCase();
  const count = r === 'L' ? 4 : r === 'M' ? 3 : r === 'E' ? 2 : r === 'T' ? 1 : 0;
  return [1, 2, 3, 4].map((n) => ({ n, filled: n <= count }));
}

export async function showRecallKnowledgeDialog(actor) {
  if (typeof LoomDialog === 'undefined' || !LoomDialog.wait) {
    return rollSkill(actor, 'arcana');
  }
  const sd = actor?.systemData || actor?.data || {};
  const prep = prepareActorRow(JSON.parse(JSON.stringify(actor)));
  const prepSd = prep?.systemData || sd;
  const skills = prepSd.skills || {};

  const knowledgeSkills = [
    { key: 'arcana', name: localize('pf2e.skills.arcana', 'Arcanismo'), total: num(skills.arcana?.total) },
    { key: 'crafting', name: localize('pf2e.skills.crafting', 'Manufatura'), total: num(skills.crafting?.total) },
    { key: 'nature', name: localize('pf2e.skills.nature', 'Natureza'), total: num(skills.nature?.total) },
    { key: 'occultism', name: localize('pf2e.skills.occultism', 'Ocultismo'), total: num(skills.occultism?.total) },
    { key: 'religion', name: localize('pf2e.skills.religion', 'Religião'), total: num(skills.religion?.total) },
    { key: 'society', name: localize('pf2e.skills.society', 'Sociedade'), total: num(skills.society?.total) },
  ];

  for (const lore of (prepSd.lore || [])) {
    if (lore?.name) {
      knowledgeSkills.push({
        key: `lore:${lore.name}`,
        name: `${localize('pf2e.skills.lore', 'Saber')}: ${lore.name}`,
        total: num(lore.total),
      });
    }
  }

  const container = document.createElement('div');
  container.className = 'pf2e-knowledge-dialog';
  container.style.cssText = 'padding: 14px 16px; display: flex; flex-direction: column; gap: 10px;';

  const optionsHtml = knowledgeSkills.map((k) => `
    <option value="${k.key}">${k.name} (${k.total >= 0 ? '+' : ''}${k.total})</option>
  `).join('');

  container.innerHTML = `
    <div style="font-family: var(--tat-sans, sans-serif); font-size: 0.88rem; color: #f5eedc; line-height: 1.4;">
      ${localize('pf2e.rolls.selectKnowledgeSkill', 'Selecione a perícia de conhecimento para Recordar Conhecimento:')}
    </div>
    <select class="pf2e-knowledge-select" style="width: 100%; padding: 8px 10px; background: #231b1b; border: 1.5px solid #d8b46a; border-radius: 4px; color: #ffd778; font-size: 0.95rem; font-weight: 700;">
      ${optionsHtml}
    </select>
  `;

  const sel = container.querySelector('.pf2e-knowledge-select');

  const choice = await LoomDialog.wait({
    window: { title: localize('pf2e.rolls.recallKnowledge', 'Recordar Conhecimento') },
    content: container,
    width: 380,
    buttons: [
      {
        action: 'cancel',
        label: localize('pf2e.sheets.cancel', 'Cancelar'),
        variant: 'ghost',
        callback: () => null,
      },
      {
        action: 'roll',
        label: localize('pf2e.rolls.roll', 'Rolar'),
        variant: 'primary',
        callback: () => sel?.value || 'arcana',
      },
    ],
  });

  if (choice) {
    const found = knowledgeSkills.find((k) => k.key === choice);
    return rollSkill(actor, choice, {
      label: `${localize('pf2e.rolls.recallKnowledge', 'Recordar Conhecimento')} (${found?.name || choice})`,
    });
  }
  return null;
}

export class Pf2eCharacterSheet extends LoomHandlebarsMixin(LoomActorSheet) {
  static DEFAULT_OPTIONS = { position: { width: 920, height: 780 } };

  _activeTab = 'overview';
  // Ações gastas no turno, lidas de turn-actions.mjs.
  _turnState = { key: '', spent: 0, reactionSpent: false };
  _formSaveTimer;
  _pendingFields = new Map();
  _focusedField = null;

  constructor(props) {
    super({
      ...props,
      id: props.id || `actor-sheet-${props.actorId}`,
      documentId: props.actorId,
      title: (props.title && props.title !== 'undefined') ? props.title : 'PF2E',
      showFooter: false,
      resizable: true,
      allowOverflow: true,
      classes: ['pf2e-sheet', 'pf2e-character-sheet', 'pf2e-ui'],
    });
  }

  static PARTS = { main: { template: '/marketplace/rulesets/pf2e/templates/character-sheet.hbs' } };

  get title() {
    const n = this.document?.name;
    return (n && n !== 'undefined') ? n : 'PF2E';
  }

  get documentName() { return 'actor'; }
  get apiRoute() { return this._apiRouteOverride ?? '/actors'; }
  get dataKey() { return 'systemData'; }

  _actionMode = 'encounter';

  async mount() {
    await super.mount();
    const onTurn = () => void this._refreshTurn();
    for (const hook of ['combatStart', 'combatTurn', 'combatEnd']) window.Loom?.LoomHooks?.on?.(hook, onTurn);
    this._applyActiveTab();
    this._applyActionMode();
    this._attachListeners();
  }

  _postRender() {
    if (typeof super._postRender === 'function') super._postRender();
    this._applyActiveTab();
    this._applyActionMode();
    this._attachListeners();
    this._restoreFocus();
  }

  async _refreshTurn() {
    if (!this.document || !this.element?.isConnected) return;
    this._turnState = await readTurn(this.document);
    this._applyTurnPips();
  }

  _applyTurnPips() {
    const { spent, reactionSpent, budget } = this._turnState;
    this.element?.querySelectorAll('[data-action="action-pip"]').forEach((pip) => {
      const idx = num(pip.dataset.idx);
      // O quarto marcador só existe com Acelerado; com Lento os últimos somem.
      pip.hidden = idx >= (budget?.actions ?? 3);
      pip.classList.toggle('spent', idx < spent);
    });
    this.element?.querySelector('[data-action="reaction-pip"]')?.classList.toggle('spent', reactionSpent);
  }

  async _saveTurn(change) {
    const { budget, ...state } = { ...await readTurn(this.document), ...change };
    this._turnState = { ...state, budget };
    this._applyTurnPips();
    await api.put(`${this.apiRoute}/${this.document.id}`, { systemData: { turnState: state } });
    await this._reloadDocument();
  }

  _applyActiveTab() {
    const root = this.element;
    if (!root) return;
    const tab = this._activeTab || 'overview';
    root.querySelectorAll('.pf2e-tab-btn').forEach((btn) => {
      btn.classList.toggle('active', btn.dataset.tab === tab);
    });
    root.querySelectorAll('[data-tab-content]').forEach((panel) => {
      panel.style.display = panel.dataset.tabContent === tab ? '' : 'none';
    });
    const titleEl = root.querySelector('.tat-active-tab-title');
    if (titleEl) {
      const activeBtn = root.querySelector(`.pf2e-tab-btn[data-tab="${tab}"]`);
      if (activeBtn?.title) {
        titleEl.textContent = activeBtn.title;
      }
    }
    void this._refreshTurn();
  }

  _applyActionMode() {
    const root = this.element;
    if (!root) return;
    const mode = this._actionMode || 'encounter';
    root.querySelectorAll('.pf2e-action-mode-btn').forEach((btn) => {
      btn.classList.toggle('is-active', btn.dataset.mode === mode);
    });
    root.querySelectorAll('[data-action-mode-content]').forEach((panel) => {
      panel.style.display = panel.dataset.actionModeContent === mode ? '' : 'none';
    });
  }

  _hasListeners = false;
  _hasDragListener = false;
  _attachListeners() {
    this._attachDropListener();
    if (this.element) {
      for (const row of this.element.querySelectorAll('.pf2e-strike-card[data-id], .pf2e-action-item-card[data-id], .tat-actionrow[data-id], .pf2e-feat-card[data-id]')) {
        if (row.dataset.id && row.dataset.id !== '__unarmed__' && !row.dataset.id.startsWith('strike-')) row.setAttribute('draggable', 'true');
      }
      if (!this._hasDragListener) {
        this._hasDragListener = true;
        this.element.addEventListener('dragstart', (e) => {
          const row = e.target instanceof HTMLElement
            ? e.target.closest('.pf2e-strike-card[data-id], .pf2e-action-item-card[data-id], .tat-actionrow[data-id], .pf2e-feat-card[data-id]')
            : null;
          if (!row || !this.document) return;
          const item = this._findItem(row.dataset.id);
          if (!item || !e.dataTransfer) return;
          e.dataTransfer.setData('text/plain', JSON.stringify({
            type: 'Item',
            actorId: this.document.id,
            itemId: item.id,
            name: item.name || '',
            imgUrl: item.imgUrl || item.img || '',
          }));
        });
      }
    }
    if (!this.element || this._hasListeners) return;
    this._hasListeners = true;
    // Um único listener delegado de change: selects com data-action vão pra
    // ação; o resto é campo de formulário (save com debounce).
    this.element.addEventListener('change', (e) => {
      const select = e.target?.closest?.('select[data-action]');
      if (select?.dataset?.action) {
        void this._onSelectAction(select.dataset.action, select.value, select);
        return;
      }
      const entryField = e.target?.closest?.('[data-entry-field]');
      if (entryField) {
        void this._setSpellEntryField(entryField);
        return;
      }
      const suboption = e.target?.closest?.('select[data-suboption]');
      if (suboption) {
        void this._updateSystemData((sd) => {
          sd.rollSuboptions = { ...sd.rollSuboptions, [suboption.dataset.suboption]: suboption.value };
          return sd;
        });
        return;
      }
      this._onChangeForm(e);
    });

    const searchInput = this.element.querySelector('.tat-action-search');
    if (searchInput) {
      searchInput.addEventListener('input', (e) => {
        const q = (e.target.value || '').toLowerCase().trim();
        const items = this.element.querySelectorAll('.pf2e-action-item-card, .pf2e-attack-row, .pf2e-activity-row');
        for (const item of items) {
          if (!q) {
            item.style.display = '';
            continue;
          }
          const text = (item.textContent || '').toLowerCase();
          item.style.display = text.includes(q) ? '' : 'none';
        }
      });
    }
  }

  _hasDropListener = false;
  _isDropping = false;

  _attachDropListener() {
    if (!this.element || this._hasDropListener) return;
    this._hasDropListener = true;
    this.element.addEventListener('dragover', (e) => {
      e.preventDefault();
      if (e.dataTransfer) e.dataTransfer.dropEffect = 'copy';
    });
    this.element.addEventListener('drop', (e) => void this._onDropItem(e));
  }

  _onDrop(event) {
    if (event?._pf2eHandled) return;
    super._onDrop?.(event);
  }

  async _onDropItem(event, explicitData) {
    if (event) {
      if (event._pf2eHandled) return;
      event._pf2eHandled = true;
      if (typeof event.stopImmediatePropagation === 'function') {
        event.stopImmediatePropagation();
      }
      if (typeof event.stopPropagation === 'function') {
        event.stopPropagation();
      }
      if (typeof event.preventDefault === 'function') {
        event.preventDefault();
      }
    }
    if (this._isDropping) return;
    this._isDropping = true;

    try {
      if (!this.document) return;
      let data = explicitData;
      if (!data && event?.dataTransfer) {
        try {
          const raw = event.dataTransfer.getData('application/json') || event.dataTransfer.getData('text/plain');
          if (raw) data = JSON.parse(raw);
        } catch { /* payload inválido: ignora */ }
      }
      if (!data) return;
      const itemId = data.id || data.itemId;
      if (!itemId && !data.data) return;

      let source = data.data;
      if (!source && itemId) source = await api.get(`/items/${itemId}`);
      if (!source) return;

      const itemType = source.type || 'equipment';

      // Deduplicação defensiva: para tipos com identidade única como spell, feat, action, class, ancestry, heritage, background
      const existingItems = this.document.items || [];
      const isUniqueType = ['spell', 'feat', 'action', 'class', 'ancestry', 'heritage', 'background'].includes(itemType);
      if (isUniqueType) {
        const alreadyExists = existingItems.some((it) => {
          if (it.type !== itemType) return false;
          if (it.name && source.name && it.name.trim().toLowerCase() === source.name.trim().toLowerCase()) return true;
          return false;
        });
        if (alreadyExists) {
          if (typeof window?.Loom?.toast === 'function') {
            window.Loom.toast({ message: `"${source.name}" já está na ficha.`, type: 'info' });
          }
          return;
        }
      }

      const baseData = getDefaultData(itemType) || {};
      const rawData = source.system || source.data || {};
      const normalizedRaw = normalizeItemData(rawData, itemType);
      const mergedData = { ...baseData, ...normalizedRaw };
      if (rawData.rules) mergedData.rules = rawData.rules;
      if (rawData.duration) mergedData.duration = rawData.duration;
      const { cancelled, data: resolvedData, grantUuids } = await resolveItemChoices(this.document, {
        name: source.name,
        type: itemType,
        data: mergedData,
      });
      if (cancelled) return;
      await api.post(`/actors/${this.document.id}/items`, {
        name: source.name,
        type: itemType,
        imgUrl: source.imgUrl || source.img || '',
        data: resolvedData,
      });
      await applyCompendiumGrants(this.document.id, grantUuids, 0);
      await this._reloadDocument();
    } catch (err) {
      console.error('Failed to drop item:', err);
    } finally {
      setTimeout(() => {
        this._isDropping = false;
      }, 350);
    }
  }

  _saveFocus() {
    const a = document.activeElement;
    this._focusedField = a && a.name ? a.name : null;
  }

  _restoreFocus() {
    if (!this._focusedField || !this.element) return;
    const name = this._focusedField;
    this._focusedField = null;
    const el = this.element.querySelector(`[name="${name.replace(/"/g, '')}"]`);
    if (!el || typeof el.focus !== 'function') return;
    el.focus();
    try {
      const end = (el.value ?? '').length;
      if (typeof el.setSelectionRange === 'function') el.setSelectionRange(end, end);
    } catch { /* inputs não-texto: só foco */ }
  }

  _onChangeForm(event) {
    const target = event.target;
    if (!target || !target.name) return;
    if (target.name !== 'name' && !target.name.startsWith('sd:')) return;
    this._saveFocus();
    let value;
    if (target.type === 'checkbox') value = target.checked;
    else if (target.type === 'number') value = target.value === '' && target.hasAttribute('data-allow-null') ? null : Number(target.value);
    else if (target.name.startsWith('sd:abilities.') && target.name.endsWith('.value')) {
      const raw = String(target.value).replace(/\+/g, '').trim();
      const parsed = parseInt(raw, 10);
      value = Number.isFinite(parsed) ? parsed : 0;
    }
    else value = target.value;
    this._pendingFields.set(target.name, value);
    clearTimeout(this._formSaveTimer);
    this._formSaveTimer = setTimeout(() => void this._flushPendingFields(), 300);
  }

  async _flushPendingFields() {
    if (!this.document || this._pendingFields.size === 0) return;
    const pending = this._pendingFields;
    this._pendingFields = new Map();
    const changedSystemData = {};
    let name;
    for (const [key, value] of pending) {
      if (key === 'name') {
        name = value;
      } else {
        const path = key.slice(3);
        const pool = path.startsWith('spellSlots.') ? 'spellSlots' : (path.startsWith('focus.') ? 'focus' : '');
        // Os espaços da classe só existem calculados até a primeira gravação
        if (pool && !changedSystemData[pool]) {
          const synced = syncSpellPools(JSON.parse(JSON.stringify(this.document.systemData || {})), itemsArray(this.document.items));
          changedSystemData[pool] = synced[pool] || {};
        }
        setPathValue(changedSystemData, path, value);
        if (this.document.systemData) {
          setPathValue(this.document.systemData, path, value);
        }
      }
    }
    const submitData = {};
    if (Object.keys(changedSystemData).length > 0) {
      submitData.systemData = changedSystemData;
    }
    if (name !== undefined) submitData.name = name;
    if (Object.keys(submitData).length > 0) {
      await api.put(`${this.apiRoute}/${this.document.id}`, submitData);
    }
    await this._reloadDocument();
  }

  // Documento preparado num clone: totais derivados só pra exibição.
  _prepared() {
    if (!this.document) return null;
    const row = JSON.parse(JSON.stringify({ ...this.document, items: itemsArray(this.document.items) }));
    row.items = JSON.parse(JSON.stringify(itemsArray(this.document.items)));
    return prepareActorRow(row);
  }

  _attackAttr(sd, idata) {
    const override = String(idata.attackAttribute || '').toLowerCase();
    if (ATTRIBUTE_KEYS.includes(override)) return override;
    if (String(idata.range || '').trim() !== '') return 'dex';
    if (idata.finesse) return num(sd.abilities?.dex?.value) > num(sd.abilities?.str?.value) ? 'dex' : 'str';
    return 'str';
  }

  _strikeItem(id) {
    return (this._strikeItems || []).find((s) => s.id === id) || null;
  }

  _weaponRow(preparedDoc, item) {
    const idata = itemData(item);
    const strike0 = buildStrike(preparedDoc, item, { attackIndex: 0 });
    const strike1 = buildStrike(preparedDoc, item, { attackIndex: 1 });
    const strike2 = buildStrike(preparedDoc, item, { attackIndex: 2 });
    const traits = [...strike0.traits];
    const itemType = getItemType(item);
    return {
      id: item.id,
      name: item.name,
      icon: ITEM_TYPE_ICON[itemType] || 'fa-solid fa-hammer',
      imgUrl: resolveItemIcon(item),
      actions: actionGlyph(readActionCost(idata) || '1'),
      atk: [fmtMod(strike0.total), fmtMod(strike1.total), fmtMod(strike2.total)],
      mapLabels: [`◆ ${fmtMod(strike0.total)}`, `◆ ${fmtMod(strike1.total)}`, `◆ ${fmtMod(strike2.total)}`],
      // What a hit rolls: runes, Strength and bonuses included
      damage: [buildDamage(preparedDoc, item)].filter(Boolean).map((d) => [d.formula, ...d.extra.map((e) => `${e.formula} ${localize(`pf2e.damageTypes.${e.type}`, e.type)}`)].join(' + '))[0] || String(idata.damage || ''),
      traits,
      agile: strike0.traits.includes('agile'),
      reload: reloadState(item, preparedDoc.systemData),
      modes: this._weaponModeButtons(item, idata),
    };
  }

  /** Buttons for the ways a weapon can be used: two hands, another damage type, thrown. */
  _weaponModeButtons(item, idata) {
    const can = weaponModes(idata);
    const mode = this.document?.systemData?.weaponModes?.[item.id] || {};
    return [
      ...(can.twoHands || can.fatalAim ? [{ mode: 'twoHands', value: 'true', label: `${localize('pf2e.combat.twoHands', '2 hands')} ${can.twoHands}`, active: !!mode.twoHands }] : []),
      ...can.versatile.map((type) => ({ mode: 'versatile', value: type, label: localize(`pf2e.damageTypes.${type}`, type), active: mode.versatile === type })),
      ...(can.thrown ? [{ mode: 'thrown', value: 'true', label: `${localize('pf2e.combat.thrown', 'Thrown')} ${can.thrown} ft`, active: !!mode.thrown }] : []),
    ].map((b) => ({ ...b, id: item.id }));
  }

  async _prepareContext() {
    const context = await super._prepareContext();
    const row = this._prepared();
    const sd = row?.systemData || {};
    const level = num(sd.level) || 1;
    const items = itemsArray(row?.items ?? this.document?.items);

    const keyAttr = sd.keyAttribute ? String(sd.keyAttribute).toLowerCase() : '';
    const abilities = ATTRIBUTE_KEYS.map((k) => {
      const v = num(sd.abilities?.[k]?.value);
      return {
        key: k,
        labelKey: `pf2e.attributes.${k}`,
        mod: v,
        modFmt: fmtMod(v),
        isPositive: v >= 0,
        isKeyAttr: !!(keyAttr && k.toLowerCase() === keyAttr),
      };
    });

    const valued = new Set(CONDITIONS.filter((c) => c.valued).map((c) => c.id));
    const conditionsActive = CONDITIONS
      .filter((c) => {
        const v = sd.conditions?.[c.id];
        return v === true || num(v) !== 0;
      })
      .map((c) => ({ id: c.id, labelKey: `pf2e.conditions.${c.id}`, value: num(sd.conditions?.[c.id]) || 0, valued: !!valued.has(c.id) }));
    const conditionOptions = CONDITIONS
      .filter((c) => !(sd.conditions?.[c.id] === true || num(sd.conditions?.[c.id]) !== 0))
      .map((c) => ({ value: c.id, labelKey: `pf2e.conditions.${c.id}` }));

    const hpMax = num(sd.hp?.max) || 1;
    const hpPct = Math.max(0, Math.min(100, Math.round((num(sd.hp?.value) / hpMax) * 100)));
    const dots = (value, max) => {
      const out = [];
      for (let n = 1; n <= Math.max(0, max); n++) out.push({ n, filled: n <= value });
      return out;
    };

    const RANK_LABELS = {
      U: 'Destreinado (+0)',
      T: 'Treinado (+2 + Nvl)',
      E: 'Especialista (+4 + Nvl)',
      M: 'Mestre (+6 + Nvl)',
      L: 'Lendário (+8 + Nvl)',
    };

    const skills = Object.keys(SKILL_ABILITIES).map((k) => {
      const rank = sd.skills?.[k]?.effectiveRank || sd.skills?.[k]?.rank || 'U';
      return {
        key: k,
        labelKey: `pf2e.skills.${k}`,
        total: fmtMod(num(sd.skills?.[k]?.total)),
        rank,
        rankLabel: RANK_LABELS[rank] || rank,
        pips: rankPips(rank),
        rankOptions: rankOptions(rank),
      };
    });
    const lore = (sd.lore || []).map((e) => {
      const rank = e?.rank || 'U';
      return {
        name: e?.name || '',
        total: fmtMod(num(e?.total)),
        rank,
        rankLabel: RANK_LABELS[rank] || rank,
        pips: rankPips(rank),
      };
    });

    const weapons = items.filter((i) => i.type === 'weapon')
      .map((i) => this._weaponRow(row, i));

    // Guarantee baseline Unarmed Strike in PF2e Remaster
    const hasUnarmed = weapons.some((w) => {
      const n = (w.name || '').toLowerCase();
      return n.includes('desarmado') || n.includes('unarmed') || n === 'fist';
    });
    if (!hasUnarmed) {
      const unarmedSynthetic = {
        id: '__unarmed__',
        name: localize('pf2e.sheets.unarmedStrike', 'Ataque Desarmado'),
        type: 'weapon',
        system: {
          category: 'unarmed',
          damage: '1d4',
          damageType: 'bludgeoning',
          rank: sd.attacksRank || sd.martialRank || 'T',
          traits: ['agile', 'finesse', 'unarmed'],
          agile: true,
          finesse: true,
          actions: '1',
        },
      };
      weapons.unshift(this._weaponRow(row, unarmedSynthetic));
    }
    // Rule-element Strikes (claws, jaws...) go right after the unarmed row, or at the end if a real unarmed weapon exists.
    // While a battle form is on, the weapon list shows only the form's Strikes
    const ruleEls = collectRuleElements(items, [], sd);
    const strikes = (ruleEls.battleForm ? ruleEls.strikes.filter((s) => s.id.startsWith('strike-form-')) : ruleEls.strikes) || [];
    if (ruleEls.battleForm) weapons.length = 0;
    this._strikeItems = strikes;
    weapons.splice(hasUnarmed ? weapons.length : 1, 0, ...strikes.map((s) => this._weaponRow(row, s)));

    const turnKey = (await findTurn(this.document?.id))?.key;
    const actionItems = items.filter((i) => {
      if (i.type === 'action') return true;
      if (i.type === 'feat') {
        const isys = i.system || i.data || {};
        const cost = readActionCost(isys);
        return Boolean(cost && cost !== 'passive');
      }
      return false;
    }).map((i) => {
      const isys = i.system || i.data || {};
      const checkType = isys.checkType || 'none';
      const skill = isys.skill || 'athletics';
      const formula = isys.formula || '';
      const dc = isys.dc || '';
      const damage = isys.damage || '';
      const damageType = isys.damageType || '';
      const trigger = isys.trigger || readTrigger(i);
      const requirements = isys.requirements || '';
      const hasRoll = checkType !== 'none' || Boolean(formula);
      const hasDamage = Boolean(damage);
      const uses = usesLeft(isys.frequency, sd.itemUses?.[i.id], { sd, now: window.Loom?.time?.now, turnKey });
      return {
        id: i.id,
        name: i.name,
        imgUrl: resolveItemIcon(i),
        actions: actionGlyph(readActionCost(isys) || '1'),
        traits: Array.isArray(isys.traits) ? isys.traits : (isys.traits?.value || []),
        desc: readDescription(isys.description),
        actionCategory: isys.actionCategory || 'encounter',
        checkType,
        skill,
        formula,
        dc,
        damage,
        damageType,
        trigger,
        requirements,
        hasRoll,
        hasDamage,
        usesLabel: i.name === 'Spellstrike' ? (sd.spellstrikeSpent ? '0/1' : '1/1') : (uses ? `${uses.left}/${uses.max}` : ''),
      };
    });

    // Categorized Action Economy for the Actions Tab (◆ 1A, ◆◆ 2A, ↺ Reação, ◇ Livre)
    const singleActions = actionItems.filter((i) => {
      const c = String(i.actions || '').trim();
      return c === '◆' || c === '1';
    });
    const reactions = actionItems.filter((i) => {
      const c = String(i.actions || '').toLowerCase().trim();
      return c === '↺' || c === 'r' || c === 'reaction';
    });
    const freeActions = actionItems.filter((i) => {
      const c = String(i.actions || '').toLowerCase().trim();
      return c === '◇' || c === 'f' || c === 'free';
    });
    // Tudo que não é 1 ação, reação ou livre, incluindo custos como "1 to 3" e "10 minutes"
    const activities = actionItems.filter((i) => ![singleActions, reactions, freeActions].some((list) => list.includes(i)));

    const standardTacticalActions = [
      { id: 'stride', name: localize('pf2e.actions.stride', 'Stride'), glyph: '◆', actions: '◆', type: 'movement', desc: localize('pf2e.actions.strideDesc', 'Move up to your Speed.') },
      { id: 'step', name: localize('pf2e.actions.step', 'Step'), glyph: '◆', actions: '◆', type: 'movement', desc: localize('pf2e.actions.stepDesc', 'Move 5 feet without triggering reactions.') },
      { id: 'strike', name: localize('pf2e.actions.strike', 'Strike'), glyph: '◆', actions: '◆', type: 'attack', desc: localize('pf2e.actions.strikeDesc', 'Attack with a weapon or unarmed.') },
      { id: 'raise-shield', name: localize('pf2e.actions.raiseShield', 'Raise a Shield'), glyph: '◆', actions: '◆', type: 'defensive', desc: localize('pf2e.actions.raiseShieldDesc', 'Gain circumstance bonus from your shield until your next turn.') },
      { id: 'take-cover', name: localize('pf2e.actions.takeCover', 'Take Cover'), glyph: '◆', actions: '◆', type: 'defensive', desc: localize('pf2e.actions.takeCoverDesc', 'Gain cover (+2 or +4 to AC/Reflex).') },
      { id: 'escape', name: localize('pf2e.actions.escape', 'Escape'), glyph: '◆', actions: '◆', type: 'attack', desc: localize('pf2e.actions.escapeDesc', 'Attempt to escape from being grabbed, immobilized, or restrained.') },
      { id: 'interact', name: localize('pf2e.actions.interact', 'Interact'), glyph: '◆', actions: '◆', type: 'manipulate', desc: localize('pf2e.actions.interactDesc', 'Draw, stow, or manipulate an object or environment.') },
    ];
    const standardReactions = [
      { id: 'reactive-strike', name: localize('pf2e.actions.reactiveStrike', 'Reactive Strike'), glyph: '↺', actions: '↺', trigger: 'Move or manipulate action', desc: localize('pf2e.actions.reactiveStrikeDesc', 'Make a melee Strike against an enemy that used a manipulate or move action.') },
      { id: 'shield-block', name: localize('pf2e.sheets.shield', 'Shield Block'), glyph: '↺', actions: '↺', trigger: 'Physical damage with shield raised', desc: localize('pf2e.sheets.hardness', 'Hardness') },
    ];
    const standardFreeActions = [
      { id: 'delay', name: localize('pf2e.actions.delay', 'Delay'), glyph: '◇', actions: '◇', trigger: 'Start of turn', desc: localize('pf2e.actions.delayDesc', 'Delay your turn in initiative order.') },
      { id: 'drop-item', name: 'Drop', glyph: '◇', actions: '◇', desc: 'Drop an item in hand to the ground.' },
    ];
    const normActiveExp = (sd.explorationActivity || 'none').replace(/_/g, '-');
    const explorationActivities = [
      { id: 'investigate', name: localize('pf2e.exploration.investigate', 'Investigate (Recall Knowledge)'), glyph: '◆◆', desc: localize('pf2e.exploration.investigate', 'Investigate'), skill: 'arcana', hasRoll: true },
      { id: 'search', name: localize('pf2e.exploration.search', 'Search (Seek Hazards)'), glyph: '◆◆', desc: localize('pf2e.exploration.search', 'Search'), skill: 'perception', hasRoll: true },
      { id: 'scout', name: localize('pf2e.exploration.scout', 'Scout (+1 Party Initiative)'), glyph: '◆◆', desc: localize('pf2e.exploration.scout', 'Scout'), hasRoll: false },
      { id: 'avoid-notice', name: localize('pf2e.exploration.avoidNotice', 'Avoid Notice (Stealth)'), glyph: '◆◆', desc: localize('pf2e.exploration.avoidNotice', 'Avoid Notice'), skill: 'stealth', hasRoll: true },
      { id: 'defend', name: localize('pf2e.exploration.defend', 'Defend (Shield Raised)'), glyph: '◆◆', desc: localize('pf2e.exploration.defend', 'Defend'), hasRoll: false },
      { id: 'repeat-spell', name: localize('pf2e.exploration.repeatSpell', 'Repeat a Spell'), glyph: '◆◆', desc: localize('pf2e.exploration.repeatSpell', 'Repeat a Spell'), hasRoll: false },
      { id: 'hustle', name: localize('pf2e.exploration.hustle', 'Hustle (Double Speed)'), glyph: '◆◆', desc: localize('pf2e.exploration.hustle', 'Hustle'), hasRoll: false },
    ].map((act) => ({
      ...act,
      imgUrl: standardActionIcon(act.id),
      isActive: normActiveExp === act.id.replace(/_/g, '-'),
    }));
    const downtimeActivities = [
      { id: 'craft', name: localize('pf2e.skills.crafting', 'Ofício'), glyph: '◆', desc: localize('pf2e.downtime.craftDesc', 'Produz itens a partir de fórmulas usando Manufatura.') },
      { id: 'earn-income', name: localize('pf2e.actions.earnIncome', 'Obter Renda'), glyph: '◆', desc: localize('pf2e.actions.earnIncomeDesc', 'Trabalha na cidade usando Manufatura, Saber ou Atuação.') },
      { id: 'treat-disease', name: localize('pf2e.downtime.treatDisease', 'Tratar Doença'), glyph: '◆', desc: localize('pf2e.downtime.treatDiseaseDesc', 'Trata um paciente infectado por doença usando Medicina (CD da Doença).') },
      { id: 'retrain', name: localize('pf2e.downtime.retrain', 'Retreinar'), glyph: '◆', desc: localize('pf2e.downtime.retrainDesc', 'Dedica tempo de inatividade para trocar um talento, perícia ou magia.') },
      { id: 'subsist', name: localize('pf2e.downtime.subsist', 'Subsistir'), glyph: '◆', desc: localize('pf2e.downtime.subsistDesc', 'Providencia abrigo e comida básica usando Sobrevivência ou Sociedade.') },
    ].map((act) => ({ ...act, imgUrl: standardActionIcon(act.id) }));
    this._standardActions = [...explorationActivities, ...downtimeActivities];
    const activeExploration = normActiveExp;
    const explorationOptions = [
      { value: 'none', label: localize('pf2e.exploration.none', '— None —'), selected: normActiveExp === 'none' },
      { value: 'avoid-notice', label: localize('pf2e.exploration.avoidNotice', 'Avoid Notice (Stealth)'), selected: normActiveExp === 'avoid-notice' },
      { value: 'defend', label: localize('pf2e.exploration.defend', 'Defend (Shield Raised)'), selected: normActiveExp === 'defend' },
      { value: 'scout', label: localize('pf2e.exploration.scout', 'Scout (+1 Party Initiative)'), selected: normActiveExp === 'scout' },
      { value: 'search', label: localize('pf2e.exploration.search', 'Search (Seek Hazards)'), selected: normActiveExp === 'search' },
      { value: 'investigate', label: localize('pf2e.exploration.investigate', 'Investigate (Recall Knowledge)'), selected: normActiveExp === 'investigate' },
      { value: 'repeat-spell', label: localize('pf2e.exploration.repeatSpell', 'Repeat a Spell'), selected: normActiveExp === 'repeat-spell' },
      { value: 'hustle', label: localize('pf2e.exploration.hustle', 'Hustle (Double Speed)'), selected: normActiveExp === 'hustle' },
    ];

    const standardActions = [
      ...standardTacticalActions,
      ...standardReactions,
      ...standardFreeActions,
    ];

    // Crafting tab mechanics
    const craftingRank = sd.skills?.crafting?.effectiveRank || sd.skills?.crafting?.rank || 'U';
    const craftingRankLabel = RANK_LABELS[craftingRank] || 'Destreinado';
    const intMod = num(sd.abilities?.int?.value);
    const craftingMod = num(sd.skills?.crafting?.total);
    const craftingDC = 14 + level + Math.floor(level / 3);
    const formulas = items.filter((i) => i.type === 'formula' || (i.system?.isFormula || i.data?.isFormula))
      .map((i) => ({
        id: i.id,
        name: i.name,
        level: num(i.system?.level || i.data?.level) || 0,
        price: (i.system || i.data || {}).price || '',
      }));
    const infusedReagents = num(sd.crafting?.infusedReagents ?? Math.max(0, intMod + level));

    const nonCantripSpells = items.filter((i) => {
      if (i.type !== 'spell') return false;
      const ssys = i.system || i.data || {};
      const traits = Array.isArray(ssys.traits) ? ssys.traits : (ssys.traits?.value || []);
      return !traits.includes('cantrip') && !traits.includes('focus') && num(ssys.rank ?? ssys.level) > 0;
    });

    const spellsByRank = [];
    for (let r = 0; r <= 10; r++) {
      const list = items.filter((i) => {
        if (i.type !== 'spell') return false;
        const ssys = i.system || i.data || {};
        const traits = Array.isArray(ssys.traits) ? ssys.traits : (ssys.traits?.value || []);
        const effRank = traits.includes('cantrip') ? 0 : num(ssys.rank ?? ssys.level);
        return effRank === r;
      })
        .map((i) => {
          const ssys = i.system || i.data || {};
          const traits = Array.isArray(ssys.traits) ? ssys.traits : (ssys.traits?.value || []);
          const isFocus = traits.includes('focus');
          // Truques e magias de foco sobem sozinhos para metade do nível
          const castRank = r === 0 || isFocus ? Math.max(spellRank(ssys), Math.ceil(level / 2)) : r;
          const heightened = heightenSpell(ssys, castRank);
          const dmgList = spellDamageParts(heightened).map((d) => (d.type ? `${d.formula} ${localize(`pf2e.damageTypes.${d.type}`, d.type)}` : d.formula));
          // Espontâneo escolhe em que grau gastar o espaço
          const extra = (Array.isArray(sd.extraSpellcasting) ? sd.extraSpellcasting : []).find((e) => e?.id && e.id === ssys.entryId);
          const pool = (extra ? extra.slots : sd.spellSlots) || {};
          const castRanks = (extra || sd.spellcasting)?.type !== 'spontaneous' || r === 0 || isFocus ? []
            : Object.keys(pool).map(Number).filter((n) => n >= r && num(pool[n]?.max) > 0);
          const damageFormula = dmgList.join(' + ');
          return {
            id: i.id,
            name: i.name,
            imgUrl: resolveItemIcon(i),
            actions: actionGlyph(readActionCost(ssys) || '2'),
            castRank,
            castRanks: castRanks.length > 1 ? castRanks : null,
            isAttack: traits.includes('attack'),
            hasDamage: dmgList.length > 0,
            damageFormula,
            hasSave: !!ssys.defense?.save,
            entryId: ssys.entryId || '',
            entryOptions: (Array.isArray(sd.extraSpellcasting) ? sd.extraSpellcasting : []).map((e) => ({
              id: e.id,
              label: e.label || e.id,
              selected: e.id === ssys.entryId,
            })),
          };
        });

      const maxSlots = num(sd.spellSlots?.[r]?.max);
      const storedSlots = sd.preparedSlots?.[r] || [];
      const preparedSlots = [];
      const availableForRank = nonCantripSpells
        .filter((i) => num((i.system || i.data || {}).rank ?? (i.system || i.data || {}).level) <= r)
        .map((i) => ({ id: i.id, name: i.name, baseRank: num((i.system || i.data || {}).rank ?? (i.system || i.data || {}).level) }));

      if (r > 0 && maxSlots > 0) {
        for (let idx = 0; idx < maxSlots; idx++) {
          const s = storedSlots[idx] || {};
          const spell = s.spellId ? items.find((it) => it.id === s.spellId) : null;
          preparedSlots.push({
            index: idx,
            slotNumber: idx + 1,
            spellId: s.spellId || '',
            spellName: spell?.name || s.spellName || '',
            imgUrl: spell ? resolveItemIcon(spell) : '',
            expended: !!s.expended,
            hasSpell: !!(s.spellId && (spell || s.spellName)),
            availableSpells: availableForRank.map((sp) => ({ ...sp, isSelected: sp.id === s.spellId })),
          });
        }
      }

      if (r === 0 || list.length > 0 || maxSlots > 0) {
        spellsByRank.push({
          rank: r,
          isCantrip: r === 0,
          slots: r === 0 ? null : { value: num(sd.spellSlots?.[r]?.value), max: maxSlots },
          hasSlots: r > 0 && maxSlots > 0,
          preparedSlots,
          hasPreparedSlots: preparedSlots.length > 0,
          items: list,
        });
      }
    }

    // Authentic PF2e feat categories
    const allFeatItems = items.filter((i) => i.type === 'feat');
    const featCategories = [
      { key: 'ancestry', label: 'Talentos de Ancestralidade', items: allFeatItems.filter((i) => { const cat = i.system?.category || i.data?.category; return cat === 'ancestry' || !cat; }) },
      { key: 'class', label: 'Talentos de Classe', items: allFeatItems.filter((i) => (i.system?.category || i.data?.category) === 'class') },
      { key: 'general', label: 'Talentos Gerais', items: allFeatItems.filter((i) => (i.system?.category || i.data?.category) === 'general') },
      { key: 'skill', label: 'Talentos de Perícia', items: allFeatItems.filter((i) => (i.system?.category || i.data?.category) === 'skill') },
      { key: 'features', label: 'Recursos & Características de Classe', items: items.filter((i) => i.type === 'class' || i.type === 'background' || (i.type === 'feat' && (i.system?.category || i.data?.category) === 'classfeature')) },
    ].map((g) => ({
      ...g,
      items: g.items.map((i) => {
        const isys = i.system || i.data || {};
        const traits = Array.isArray(isys.traits) ? isys.traits : (isys.traits?.value || []);
        const rawCost = readActionCost(isys);
        const actionType = String(isys.actionType?.value ?? isys.actionType ?? '').toLowerCase();
        const isActive = Boolean(rawCost && actionType !== 'passive');
        return {
          id: i.id,
          name: i.name,
          actions: isActive ? actionGlyph(rawCost) : '',
          linksSheet: linksSheet(i),
          traits,
          level: isys.level !== undefined ? num(isys.level) : null,
          category: isys.category || g.key,
          desc: readDescription(isys.description),
          hasImg: Boolean(resolveItemIcon(i)),
          imgUrl: resolveItemIcon(i),
        };
      }),
    }));

    // Legacy fallback for featGroups compatibility
    const featGroups = featCategories;

    // Identity dossier items
    const ancestryItem = items.find((i) => i.type === 'ancestry');
    const heritageItem = items.find((i) => i.type === 'heritage');
    const backgroundItem = items.find((i) => i.type === 'background');
    const classItem = items.find((i) => i.type === 'class');
    const identityDossier = {
      ancestry: ancestryItem ? { id: ancestryItem.id, name: ancestryItem.name } : null,
      heritage: heritageItem ? { id: heritageItem.id, name: heritageItem.name } : null,
      background: backgroundItem ? { id: backgroundItem.id, name: backgroundItem.name } : null,
      class: classItem ? { id: classItem.id, name: classItem.name } : null,
      deity: sd.details?.deity || '—',
      size: (sd.traits?.size || 'med').toUpperCase(),
      sanctification: sd.details?.sanctification || null,
      isHoly: sd.details?.sanctification === 'holy',
      isUnholy: sd.details?.sanctification === 'unholy',
    };

    // Compendium types without a section of their own
    const INVENTORY_GROUP = { ammo: 'consumable', backpack: 'equipment', kit: 'equipment', treasure: 'equipment' };
    const invTypes = ['weapon', 'armor', 'shield', 'equipment', 'consumable'];
    const inventory = invTypes.map((t) => ({
      type: t,
      labelKey: `pf2e.itemTypes.${t}`,
      items: items.filter((i) => i.type === t || INVENTORY_GROUP[i.type] === t).map((i) => {
        const isys = i.system || i.data || {};
        const usesObj = isys.uses || isys.charges || null;
        const hasUses = Boolean(usesObj && (usesObj.max || usesObj.value !== undefined));
        const usesText = hasUses ? `${num(usesObj.value ?? 0)}/${num(usesObj.max ?? usesObj.value ?? 0)}` : '';
        const isConsumable = t === 'consumable' || hasUses;
        return {
          id: i.id,
          name: i.name,
          imgUrl: resolveItemIcon(i) || (t === 'weapon' ? 'fa-solid fa-sword' : (t === 'armor' ? 'fa-solid fa-shield-halved' : (t === 'shield' ? 'fa-solid fa-shield' : (t === 'consumable' ? 'fa-solid fa-flask' : 'fa-solid fa-sack-dollar')))),
          hasImg: Boolean(resolveItemIcon(i)),
          quantity: num(isys.quantity ?? 1),
          bulk: isys.bulk !== undefined && isys.bulk !== '' ? String(isys.bulk) : '—',
          price: isys.price ? String(isys.price) : '',
          level: isys.level !== undefined ? num(isys.level) : null,
          equipped: Boolean(isys.equipped || isys.worn),
          hasUses,
          usesText,
          isConsumable,
        };
      }),
    }));

    // Detect equipped shield
    const equippedShield = getHeldShield(items);
    const shieldPoints = equippedShield ? shieldHp(equippedShield) : null;
    const shieldInfo = equippedShield ? {
      id: equippedShield.id,
      name: equippedShield.name,
      hardness: num(equippedShield.system?.hardness ?? equippedShield.data?.hardness),
      hp: shieldPoints,
      brokenThreshold: shieldPoints.brokenThreshold,
      isBroken: shieldPoints.value <= shieldPoints.brokenThreshold,
    } : null;

    const defenseRanks = [
      { labelKey: 'pf2e.defenses.ac', path: 'armor.rank', rank: sd.armor?.rank || 'U', rankOptions: rankOptions(sd.armor?.rank || 'U'), pips: rankPips(sd.armor?.rank || 'U') },
      ...SAVE_KEYS.map((k) => {
        const r = sd.saves?.[k]?.rank || 'U';
        return {
          labelKey: `pf2e.defenses.${k}`,
          path: `saves.${k}.rank`,
          rank: r,
          rankOptions: rankOptions(r),
          pips: rankPips(r),
        };
      }),
      { labelKey: 'pf2e.defenses.perception', path: 'perception.rank', rank: sd.perception?.rank || 'U', rankOptions: rankOptions(sd.perception?.rank || 'U'), pips: rankPips(sd.perception?.rank || 'U') },
      { labelKey: 'pf2e.defenses.classDC', path: 'classDC.rank', rank: sd.classDC?.rank || 'U', rankOptions: rankOptions(sd.classDC?.rank || 'U'), pips: rankPips(sd.classDC?.rank || 'U') },
    ];

    // Defense tiles carry their own proficiency seal with 4-pip track
    const tileValue = { ac: String(num(sd.armor?.value)), fortitude: fmtMod(num(sd.saves?.fortitude?.total)),
      reflex: fmtMod(num(sd.saves?.reflex?.total)), will: fmtMod(num(sd.saves?.will?.total)),
      perception: fmtMod(num(sd.perception?.total)), classDC: String(num(sd.classDC?.value)) };
    const tileRoll = { fortitude: 'roll-save', reflex: 'roll-save', will: 'roll-save', perception: 'roll-perception' };
    const tileKeys = ['ac', 'fortitude', 'reflex', 'will', 'perception', 'classDC'];
    const defTiles = defenseRanks.map((d, i) => ({
      ...d,
      key: tileKeys[i],
      shortKey: `pf2e.sheets.short.${tileKeys[i]}`,
      value: tileValue[tileKeys[i]],
      roll: tileRoll[tileKeys[i]] || '',
      big: tileKeys[i] === 'ac',
      rankLabel: RANK_LABELS[d.rank] || d.rank,
      shortRankLabel: ({ U: 'Destr.', T: 'Trein.', E: 'Espec.', M: 'Mestre', L: 'Lend.' })[d.rank] || d.rank,
      rankLetter: d.rank,
    }));
    const firstName = (type) => items.find((i) => i.type === type)?.name || '';

    // Vital counters (Dying, Wounded, Doomed)
    const dyingVal = num(sd.conditions?.dying);
    const woundedVal = num(sd.conditions?.wounded);
    const doomedVal = num(sd.conditions?.doomed);
    const dyingDots = [1, 2, 3, 4].map((n) => ({ n, filled: n <= dyingVal }));
    const woundedDots = [1, 2, 3].map((n) => ({ n, filled: n <= woundedVal }));
    const doomedDots = [1, 2, 3].map((n) => ({ n, filled: n <= doomedVal }));

    const vitals = {
      dying: dyingVal,
      wounded: woundedVal,
      doomed: doomedVal,
    };

    const acTile = defTiles.find((d) => d.key === 'ac') || defTiles[0];
    const saveTiles = defTiles.filter((d) => ['fortitude', 'reflex', 'will'].includes(d.key));
    const perceptionTile = defTiles.find((d) => d.key === 'perception');

    // Initiative skills selector & total
    const currentInitSkill = sd.initiative?.skill || 'perception';
    const initiativeSkills = [
      { key: 'perception', label: localize('pf2e.defenses.perception', 'Perception'), selected: currentInitSkill === 'perception' },
      { key: 'stealth', label: localize('pf2e.skills.stealth', 'Stealth'), selected: currentInitSkill === 'stealth' },
      { key: 'survival', label: localize('pf2e.skills.survival', 'Survival'), selected: currentInitSkill === 'survival' },
      { key: 'deception', label: localize('pf2e.skills.deception', 'Deception'), selected: currentInitSkill === 'deception' },
      { key: 'athletics', label: localize('pf2e.skills.athletics', 'Athletics'), selected: currentInitSkill === 'athletics' },
      { key: 'intimidation', label: localize('pf2e.skills.intimidation', 'Intimidation'), selected: currentInitSkill === 'intimidation' },
      { key: 'acrobatics', label: localize('pf2e.skills.acrobatics', 'Acrobatics'), selected: currentInitSkill === 'acrobatics' },
    ];
    const initiativeTotal = fmtMod(num(sd.derived?.initiative));

    // Senses
    const rawSenses = sd.traits?.senses || sd.senses || [];
    const senses = Array.isArray(rawSenses) ? [...rawSenses] : [String(rawSenses)];
    // Derived senses from rule elements (e.g. Sense: scent), skipped when the stored list already has that type
    for (const d of sd.derived?.senses || []) {
      const type = String(d.type || '').toLowerCase();
      const plain = (s) => String(s).toLowerCase().replace(/-/g, ' ');
      const known = [plain(type), { darkvision: 'visão no escuro', 'low-light-vision': 'visão na penumbra' }[type]].filter(Boolean);
      if (!type || senses.some((s) => known.some((k) => plain(s).startsWith(k)))) continue;
      const range = Number(d.range) > 0 ? ` ${Number(d.range)} ft` : '';
      senses.push(`${type.charAt(0).toUpperCase()}${type.slice(1).replace(/-/g, ' ')}${d.acuity ? ` (${d.acuity})` : ''}${range}`);
    }
    if (senses.length === 0) senses.push('Visão Básica');

    // Defense Mitigations
    const immunities = Array.isArray(sd.traits?.immunities) ? sd.traits.immunities : (sd.traits?.immunities ? [sd.traits.immunities] : []);
    const weaknesses = Array.isArray(sd.traits?.weaknesses) ? sd.traits.weaknesses : (sd.traits?.weaknesses ? [sd.traits.weaknesses] : []);
    const resistances = Array.isArray(sd.traits?.resistances) ? sd.traits.resistances : (sd.traits?.resistances ? [sd.traits.resistances] : []);

    // Languages & Speeds
    const rawLanguages = sd.details?.languages || ['Comum'];
    const languages = Array.isArray(rawLanguages) ? rawLanguages : String(rawLanguages).split(',').map((s) => s.trim()).filter(Boolean);
    // Speeds: the higher of the stored value and the rule-element (BaseSpeed) value
    const derivedSpeeds = sd.derived?.baseSpeeds || {};
    const landFt = num(sd.derived?.landSpeed) || 25;
    const landMeters = (Math.round((landFt / 5) * 1.5 * 10) / 10);
    const speeds = {
      land: landMeters,
      landFt,
      fly: Math.max(num(sd.movement?.fly) || 0, Number(derivedSpeeds.fly) || 0),
      swim: Math.max(num(sd.movement?.swim) || 0, Number(derivedSpeeds.swim) || 0),
      climb: Math.max(num(sd.movement?.climb) || 0, Number(derivedSpeeds.climb) || 0),
      burrow: Math.max(num(sd.movement?.burrow) || 0, Number(derivedSpeeds.burrow) || 0),
    };

    return {
      ...context,
      defTiles,
      vials: hasVials(items) ? vialState(sd) : null,
      acTile,
      saveTiles,
      perceptionTile,
      initiativeSkills,
      initiativeTotal,
      senses,
      immunities,
      weaknesses,
      resistances,
      languages,
      speeds,
      coins: ['pp', 'gp', 'sp', 'cp'].map((id) => ({ id, labelKey: `pf2e.coins.${id}`, value: num(sd.currency?.[id]) })),
      currentActionMode: this._actionMode || 'encounter',
      bulk: sd.derived?.bulk || { totalBulk: 0, rawLight: 0, encumberedLimit: 5, maxLimit: 10, isEncumbered: false, isOverMax: false },
      shield: shieldInfo,
      vitals,
      dyingDots,
      woundedDots,
      doomedDots,
      rollOptions: {
        offGuard: Boolean(sd.rollOptions?.offGuard),
        cover: Boolean(sd.rollOptions?.cover),
        flanking: Boolean(sd.rollOptions?.flanking),
        shieldRaised: Boolean(sd.rollOptions?.['self:shield:raised']),
      },
      toggles: sd.derived?.toggles || [],
      xp: xpProgress(sd.xp?.value),
      activeTab: this._activeTab || 'overview',
      currentTabLabel: localize(`pf2e.sheets.tabsLong.${this._activeTab || 'overview'}`),
      details: {
        gender: sd.details?.gender || '',
        age: sd.details?.age || '',
        ethnicity: sd.details?.ethnicity || '',
        nationality: sd.details?.nationality || '',
        deity: sd.details?.deity || '',
      },
      traitsList: (() => {
        const list = [];
        const size = (typeof sd.traits?.size === 'object' ? sd.traits?.size?.value : sd.traits?.size);
        if (size) list.push(String(size).toUpperCase());
        const ancestry = firstName('ancestry');
        if (ancestry) list.push(String(ancestry).toUpperCase());
        if (Array.isArray(sd.traits?.value)) {
          for (const t of sd.traits.value) {
            if (t && !list.some((x) => x.toLowerCase() === String(t).toLowerCase())) {
              list.push(String(t).toUpperCase());
            }
          }
        }
        return list;
      })(),
      ancestryName: firstName('ancestry'),
      heritageName: firstName('heritage'),
      className: firstName('class'),
      name: (this.document?.name && this.document.name !== 'undefined') ? this.document.name : '',
      avatarUrl: resolveActorPortrait(this.document, row),
      level,
      abilities,
      conditionsActive,
      conditionOptions,
      hp: { value: num(sd.hp?.value), max: num(sd.hp?.max), temp: num(sd.hp?.temp), pct: hpPct, low: hpPct < 25, pips: Array.from({ length: 20 }, (_, i) => hpPct >= (i + 1) * 5) },
      heroDots: dots(num(sd.heroPoints?.value), num(sd.heroPoints?.max)),
      heroMax: num(sd.heroPoints?.max),
      focusDots: dots(num(sd.focus?.value), num(sd.focus?.max)),
      focusMax: num(sd.focus?.max),
      ac: num(sd.armor?.value),
      armorRankOptions: rankOptions(sd.armor?.rank || 'U'),
      fort: fmtMod(num(sd.saves?.fortitude?.total)),
      ref: fmtMod(num(sd.saves?.reflex?.total)),
      will: fmtMod(num(sd.saves?.will?.total)),
      perc: fmtMod(num(sd.perception?.total)),
      classDC: num(sd.classDC?.value),
      saveRankOptions: Object.fromEntries(SAVE_KEYS.map((k) => [k, rankOptions(sd.saves?.[k]?.rank || 'U')])),
      perceptionRankOptions: rankOptions(sd.perception?.rank || 'U'),
      classDCRankOptions: rankOptions(sd.classDC?.rank || 'U'),
      classDCAttrOptions: attrOptions(sd.classDC?.keyAttr || 'str'),
      spellAttrOptions: attrOptions(sd.spellcasting?.attribute || 'int'),
      spellRankOptions: rankOptions(sd.spellcasting?.rank || 'U'),
      spellAttack: fmtMod(num(sd.spellcasting?.attack)),
      spellDC: num(sd.spellcasting?.dc),
      skills,
      lore,
      weapons,
      actionItems,
      singleActions,
      activities,
      reactions,
      freeActions,
      standardActions,
      standardTacticalActions,
      standardReactions,
      standardFreeActions,
      explorationActivities,
      explorationOptions,
      downtimeActivities,
      crafting: {
        rank: craftingRank,
        rankLabel: craftingRankLabel,
        mod: fmtMod(craftingMod),
        dc: craftingDC,
        formulas,
        infusedReagents,
      },
      featCategories,
      identity: identityDossier,
      spellsByRank,
      spellcastingType: sd.spellcasting?.type || 'prepared',
      spellcastingTypes: [
        { value: 'prepared', label: localize('pf2e.spellcasting.prepared', 'Preparado'), selected: (sd.spellcasting?.type || 'prepared') === 'prepared' },
        { value: 'spontaneous', label: localize('pf2e.spellcasting.spontaneous', 'Espontâneo'), selected: sd.spellcasting?.type === 'spontaneous' },
        { value: 'innate', label: localize('pf2e.spellcasting.innate', 'Inato'), selected: sd.spellcasting?.type === 'innate' },
        { value: 'focus', label: localize('pf2e.spellcasting.focus', 'Foco'), selected: sd.spellcasting?.type === 'focus' },
      ],
      spellcastingTradition: sd.spellcasting?.tradition || 'arcane',
      spellcastingTraditions: [
        { value: 'arcane', label: localize('pf2e.spellcasting.arcane', 'Arcana'), selected: (sd.spellcasting?.tradition || 'arcane') === 'arcane' },
        { value: 'divine', label: localize('pf2e.spellcasting.divine', 'Divina'), selected: sd.spellcasting?.tradition === 'divine' },
        { value: 'occult', label: localize('pf2e.spellcasting.occult', 'Oculta'), selected: sd.spellcasting?.tradition === 'occult' },
        { value: 'primal', label: localize('pf2e.spellcasting.primal', 'Primitiva'), selected: sd.spellcasting?.tradition === 'primal' },
      ],
      isPreparedCaster: (sd.spellcasting?.type || 'prepared') === 'prepared',
      hasExtraSpellcasting: Array.isArray(sd.extraSpellcasting) && sd.extraSpellcasting.length > 0,
      extraSpellcasting: (Array.isArray(sd.extraSpellcasting) ? sd.extraSpellcasting : []).map((e) => ({
        ...e,
        attackFmt: fmtMod(num(e.attack)),
        dc: num(e.dc) || 10,
        fields: [
          ['tradition', ['arcane', 'divine', 'occult', 'primal'], 'pf2e.spellcasting', 'arcane'],
          ['type', ['spontaneous', 'prepared', 'innate', 'focus'], 'pf2e.spellcasting', 'spontaneous'],
          ['attribute', ['int', 'wis', 'cha', 'con'], 'pf2e.attributes', 'int'],
          ['rank', ['T', 'E', 'M', 'L'], 'pf2e.ranks', 'T'],
        ].map(([field, options, prefix, fallback]) => ({
          field, options: options.map((value) => ({ value, label: localize(`${prefix}.${value}`, value), selected: (e[field] || fallback) === value })),
        })),
        slotsList: [1, 2, 3, 4, 5, 6, 7, 8, 9, 10]
          .filter((r) => r <= Math.ceil(level / 2) || num(e.slots?.[r]?.max) > 0)
          .map((r) => ({ rank: r, value: num(e.slots?.[r]?.value), max: num(e.slots?.[r]?.max) })),
      })),
      featGroups,
      inventory,
      defenseRanks,
      biography: sd.details?.biography || '',
      ruleModifiers: (() => {
        const collected = collectRuleElements(items, [], sd);
        return (collected.modifiers || []).map((m) => ({
          ...m,
          fmtValue: `${m.value > 0 ? '+' : ''}${m.value}`,
        }));
      })(),
      derivedResistancesList: (() => {
        const collected = collectRuleElements(items, [], sd);
        return Object.entries(collected.resistances || {}).map(([type, value]) => ({ type, value }));
      })(),
      persistentList: Array.isArray(sd.conditions?.persistentDamage) ? sd.conditions.persistentDamage : [],
      isDying: num(sd.conditions?.dying) > 0,
      derivedWeaknessesList: (() => {
        const collected = collectRuleElements(items, [], sd);
        return Object.entries(collected.weaknesses || {}).map(([type, value]) => ({ type, value }));
      })(),
      effectItems: items.filter((i) => i.type === 'effect').map((i) => {
        const idata = i.system || i.data || {};
        const dur = idata.duration;
        let durationStr = '';
        if (typeof dur === 'object' && dur !== null) {
          durationStr = `${dur.value ?? ''} ${dur.unit ?? ''}`.trim();
        } else if (dur) {
          durationStr = String(dur);
        }
        return {
          id: i.id,
          name: i.name,
          duration: durationStr,
          description: readDescription(idata.description),
          traits: Array.isArray(idata.traits) ? idata.traits : (idata.traits?.value || []),
        };
      }),
    };
  }

  /** One field of a secondary spellcasting entry: `label`, `tradition`..., or `max` with the rank of its slots. */
  async _setSpellEntryField({ dataset, value }) {
    await this._updateSystemData((sd) => {
      const entry = (Array.isArray(sd.extraSpellcasting) ? sd.extraSpellcasting : []).find((e) => e?.id === dataset.entryId);
      if (!entry) return false;
      if (dataset.entryField === 'max') {
        const old = entry.slots?.[dataset.rank] || { value: 0, max: 0 };
        const max = Math.max(0, Math.floor(num(value)));
        entry.slots = { ...entry.slots, [dataset.rank]: { max, value: Math.max(0, Math.min(max, num(old.value) + max - num(old.max))) } };
      } else if (['label', 'tradition', 'type', 'attribute', 'rank'].includes(dataset.entryField)) entry[dataset.entryField] = value;
      return sd;
    });
  }

  async _onSelectAction(action, value, target) {
    if (!this.document) return;
    if (action === 'cond-add') {
      if (!value) return;
      const sd = this.document.systemData || {};
      const conditions = { ...(sd.conditions || {}) };
      const isValued = CONDITIONS.some((c) => c.id === value && c.valued);
      conditions[value] = isValued ? 1 : true;
      try {
        await toggleNativeCondition({
          targetActorId: this.document.id,
          conditionId: value,
          on: true,
        });
      } catch {
        // 403 for non-GM player is expected and must not disrupt sheet updates
      }
      await api.put(`${this.apiRoute}/${this.document.id}`, { systemData: { conditions } });
      target.value = '';
      await this._reloadDocument();
      return;
    }
    if (action === 'prepare-slot') {
      const rank = num(target?.dataset?.rank);
      const index = num(target?.dataset?.index);
      const spellId = value || '';
      const spellItem = this._findItem(spellId);
      await this._updateSystemData((sd) => {
        sd.preparedSlots = sd.preparedSlots || {};
        sd.preparedSlots[rank] = sd.preparedSlots[rank] || [];
        sd.preparedSlots[rank][index] = {
          spellId,
          spellName: spellItem?.name || '',
          expended: false,
        };
        return sd;
      });
      return;
    }
    if (action === 'set-spell-entry') {
      const spellId = target?.dataset?.id;
      if (!spellId) return;
      await api.put(`/items/${encodeURIComponent(spellId)}`, { data: { entryId: value || '' } });
      await this._reloadDocument();
      return;
    }
    if (action === 'set-spellcasting-type') {
      await this._updateSystemData((sd) => {
        sd.spellcasting = sd.spellcasting || {};
        sd.spellcasting.type = value;
        return sd;
      });
      return;
    }
    if (action === 'set-spellcasting-tradition') {
      await this._updateSystemData((sd) => {
        sd.spellcasting = sd.spellcasting || {};
        sd.spellcasting.tradition = value;
        return sd;
      });
      return;
    }
  }

  /**
   * Read-modify-write on systemData. PUT replaces systemData as a whole, so the
   * document is reloaded right before the change is applied. `mutate` receives a
   * clone and returns the next systemData (or false to cancel).
   */
  async _updateSystemData(mutate) {
    await this._reloadDocument();
    const before = JSON.parse(JSON.stringify(this.document?.systemData?.conditions || {}));
    const current = syncSpellPools(JSON.parse(JSON.stringify(this.document?.systemData || {})), itemsArray(this.document?.items));
    const next = mutate(current);
    if (next === false) return false;
    const body = next || current;
    await api.put(`${this.apiRoute}/${this.document.id}`, { systemData: { ...body, conditions: withRemovedConditions(before, body.conditions) } });
    await this._reloadDocument();
    return true;
  }

  async _setCondition(id, value) {
    const sd = this.document?.systemData || {};
    const conditions = { ...(sd.conditions || {}) };
    const isRemoving = value === null || value === undefined || value === 0 || value === false;
    if (isRemoving) delete conditions[id];
    else conditions[id] = value;

    try {
      await toggleNativeCondition({
        targetActorId: this.document.id,
        conditionId: id,
        on: !isRemoving,
      });
    } catch {
      // 403 for non-GM player is expected and must not disrupt sheet updates
    }

    await api.put(`${this.apiRoute}/${this.document.id}`, { systemData: { conditions: withRemovedConditions(sd.conditions, conditions) } });
    await this._reloadDocument();
  }


  _findItem(id) {
    return itemsArray(this.document?.items).find((i) => i.id === id) || null;
  }

  async _createItem(type, extraData = {}) {
    if (!type) return;
    const defaultData = getDefaultData(type);
    const data = { ...defaultData, ...extraData };
    const defaultNames = {
      action: extraData.actions === 'reaction'
        ? localize('pf2e.actions.newReaction', 'New Reaction')
        : (extraData.actions === 'free' ? localize('pf2e.actions.newFreeAction', 'New Free Action') : localize('pf2e.actions.newAction', 'New Action')),
      weapon: localize('pf2e.itemTypes.weapon', 'Weapon'),
      armor: localize('pf2e.itemTypes.armor', 'Armor'),
      shield: localize('pf2e.itemTypes.shield', 'Shield'),
      spell: localize('pf2e.itemTypes.spell', 'Spell'),
      feat: localize('pf2e.itemTypes.feat', 'Feat'),
      equipment: localize('pf2e.itemTypes.equipment', 'Equipment'),
      consumable: localize('pf2e.itemTypes.consumable', 'Consumable'),
      formula: localize('pf2e.itemTypes.formula', 'Formula'),
      ancestry: localize('pf2e.itemTypes.ancestry', 'Ancestry'),
      heritage: localize('pf2e.itemTypes.heritage', 'Heritage'),
      background: localize('pf2e.itemTypes.background', 'Background'),
      class: localize('pf2e.itemTypes.class', 'Class'),
    };
    const created = await api.post(`/actors/${this.document.id}/items`, {
      name: defaultNames[type] || localize('pf2e.itemTypes.equipment', 'Item'),
      type,
      data,
    });
    await this._reloadDocument();
    if (created?.id) {
      windowManager.open(`item-sheet-${created.id}`, Pf2eItemSheet, { itemId: created.id });
    }
  }

  async onAction(action, id, target) {
    if (action === 'open-compendium') {
      Pf2eCompendiumBrowser.open();
      return;
    }
    if (action === 'tab') {
      const tab = target?.dataset?.tab || target?.closest?.('[data-tab]')?.dataset?.tab;
      if (!tab) return;
      this._activeTab = tab;
      this._applyActiveTab();
      return;
    }
    if (action === 'action-mode') {
      const mode = target?.dataset?.mode || target?.closest?.('[data-mode]')?.dataset?.mode;
      if (!mode) return;
      this._actionMode = mode;
      this._applyActionMode();
      return;
    }
    if (action === 'item-create') {
      const type = target?.dataset?.type;
      const cost = target?.dataset?.cost;
      const category = target?.dataset?.category;
      const isFormula = target?.dataset?.isFormula === 'true' || type === 'formula';
      const extra = {};
      if (cost) extra.actions = cost;
      if (category) extra.category = category;
      if (isFormula) extra.isFormula = true;
      void this._createItem(type, extra);
      return;
    }
    if (action === 'action-use' || action === 'action-chat' || action === 'item-chat') {
      const itemId = id || target?.dataset?.id || target?.closest?.('[data-id]')?.dataset?.id;
      const item = itemId === '__unarmed__' ? {
        id: '__unarmed__',
        name: localize('pf2e.sheets.unarmedStrike', 'Ataque Desarmado'),
        type: 'weapon',
        system: {
          category: 'unarmed',
          damage: '1d4',
          damageType: 'bludgeoning',
          actions: '1',
          traits: ['agile', 'finesse', 'unarmed'],
          description: '',
        },
      } : (itemId ? (this._strikeItem(itemId) || this._findItem(itemId)) : null);
      if (!item) return;
      await useItemAction(this.document, item, { apply: action === 'action-use' });
      if (action === 'action-use') await this._reloadDocument();

      const { effects } = item.system || item.data || {};
      if (Array.isArray(effects) && effects.length > 0) {
        const { applySpellOrItemEffects } = await import('./effects.mjs');
        void applySpellOrItemEffects(this.document, item);
      }
      return;
    }
    if (action === 'linked-sheet') {
      const item = this._findItem(id || target?.dataset?.id);
      if (item && await openLinkedSheet(this.document, item)) await this._reloadDocument();
      return;
    }
    if (action === 'standard-action-chat') {
      const actionKey = target?.dataset?.actionKey || target?.closest?.('[data-action-key]')?.dataset?.actionKey || id;
      const found = (this._standardActions || []).find((a) => a.id === actionKey);
      if (found) {
        void sendChatCard(this.document, {
          name: found.name || found.id,
          glyph: found.glyph || '◆',
          traits: found.type ? [found.type] : [],
          desc: readDescription(found.desc),
          type: localize('pf2e.itemTypes.action', 'Action'),
        });
      }
      return;
    }
    if (action === 'action-roll') {
      const itemId = id || target?.dataset?.id || target?.closest?.('[data-id]')?.dataset?.id;
      const item = this._findItem(itemId);
      if (!item) return;
      const isys = item.system || item.data || {};
      void spendActions(this.document, readActionCost(isys) || '1');
      const checkType = isys.checkType || 'none';
      const skillKey = isys.skill || 'athletics';
      const formula = isys.formula;
      const dc = isys.dc ? num(isys.dc) : null;
      const glyph = actionGlyph(readActionCost(isys) || '1');
      const traits = Array.isArray(isys.traits) ? isys.traits : (isys.traits?.value || []);

      if (checkType === 'skill' && skillKey) {
        void rollSkill(this.document, skillKey, {
          label: `${item.name} (${localize(`pf2e.skills.${skillKey}`, skillKey)})`,
          dc,
        });
      } else if (checkType === 'attack') {
        const sd = this.document?.systemData || {};
        const attackBonus = num(sd.attacksRank ? proficiencyBonus(sd.attacksRank, num(sd.level)) + num(sd.abilities?.str?.value) : 0);
        void rollCheck(this.document, {
          label: `${item.name} (${localize('pf2e.rolls.strike', 'Attack')})`,
          modifier: attackBonus,
          dc,
          extraMeta: { actionId: item.id, checkType: 'attack' },
        });
      } else if (checkType === 'flat') {
        const flatDc = dc || 11;
        const rollObj = await window.Loom?.roll?.({
          formula: '1d20',
          meta: { system: 'pf2e', label: `${item.name} (${localize('pf2e.rolls.flatCheck', 'Flat Check')})` },
        });
        const nat = num(rollObj?.total || 10);
        const success = nat >= flatDc;
        void sendChatCard(this.document, {
          name: item.name,
          glyph,
          type: localize('pf2e.rolls.flatCheck', 'Flat Check'),
          desc: `**1d20** = ${nat} vs DC ${flatDc} — **${success ? localize('pf2e.degrees.success', 'Success') : localize('pf2e.degrees.failure', 'Failure')}**`,
          traits,
        });
      } else if (checkType === 'custom' && formula) {
        const rollObj = await window.Loom?.roll?.({
          formula,
          meta: { system: 'pf2e', label: item.name, checkType: 'custom' },
        });
        if (rollObj) {
          void sendChatCard(this.document, {
            name: item.name,
            glyph,
            type: localize('pf2e.rolls.check', 'Check'),
            desc: `**${formula}** = **${rollObj.total}**\n\n${readDescription(isys.description)}`,
            traits,
          });
        }
      } else {
        let cardText = '';
        if (isys.trigger) cardText += `**${localize('pf2e.actions.trigger', 'Trigger')}:** ${isys.trigger}\n`;
        if (isys.requirements) cardText += `**${localize('pf2e.actions.requirements', 'Requirements')}:** ${isys.requirements}\n`;
        if (isys.dc) cardText += `**DC:** ${isys.dc}\n`;
        const actionDesc = readDescription(isys.description);
        if (cardText && actionDesc) cardText += '\n';
        cardText += actionDesc;
        void sendChatCard(this.document, {
          name: item.name,
          glyph,
          type: localize('pf2e.itemTypes.action', 'Action'),
          desc: cardText,
          traits,
        });
      }
      return;
    }
    if (action === 'action-damage') {
      const itemId = id || target?.dataset?.id || target?.closest?.('[data-id]')?.dataset?.id;
      const item = this._findItem(itemId);
      if (!item) return;
      const isys = item.system || item.data || {};
      window.Loom?.dispatchRoll?.({
        formula: isys.damage || '1d6',
        actorId: this.document.id,
        mode: 'public',
        meta: { system: 'pf2e', rollType: 'damage', label: item.name, damageType: isys.damageType || 'bludgeoning' },
      });
      return;
    }
    if (action === 'set-exploration') {
      const actId = target?.dataset?.activity || target?.closest?.('[data-activity]')?.dataset?.activity || id;
      if (!actId) return;
      const sd = this.document?.systemData || {};
      const current = (sd.explorationActivity || 'none').replace(/_/g, '-');
      const next = current === actId ? 'none' : actId;
      await this._updateSystemData((s) => {
        s.explorationActivity = next;
        return s;
      });
      const actLabel = next === 'none'
        ? localize('pf2e.exploration.none', 'None')
        : (localize(`pf2e.exploration.${actId === 'avoid-notice' ? 'avoidNotice' : (actId === 'repeat-spell' ? 'repeatSpell' : actId)}`, actId));
      void sendChatCard(this.document, {
        name: this.document?.name || 'PF2E',
        glyph: '🧭',
        type: localize('pf2e.sheets.activeExploration', 'Exploration Activity'),
        desc: next === 'none'
          ? localize('pf2e.exploration.none', 'None')
          : `**${localize('pf2e.sheets.activeExploration', 'Active Exploration')}:** ${actLabel}`,
      });
      return;
    }
    if (action === 'roll-exploration') {
      const actId = target?.dataset?.activity || target?.closest?.('[data-activity]')?.dataset?.activity || id;
      if (actId === 'avoid-notice') {
        void rollSkill(this.document, 'stealth');
      } else if (actId === 'search') {
        void rollPerception(this.document);
      } else if (actId === 'investigate') {
        void showRecallKnowledgeDialog(this.document);
      } else if (actId === 'scout') {
        void rollInitiative(this.document);
      } else {
        await this.onAction('standard-action-chat', actId, target);
      }
      return;
    }
    if (action === 'downtime-act') {
      const actId = target?.dataset?.activity || target?.closest?.('[data-activity]')?.dataset?.activity || id;
      if (actId === 'craft') {
        return this.onAction('downtime-craft', null, target);
      }
      if (actId === 'earn-income') {
        return this.onAction('downtime-earn-income', null, target);
      }
      if (actId === 'treat-disease') {
        const dcInput = await promptLoomInput({
          title: localize('pf2e.downtime.treatDiseaseTitle', 'Tratar Doença (Medicina)'),
          label: localize('pf2e.downtime.treatDiseaseDC', 'CD da Doença (ex: 15, 20)'),
          defaultValue: '15',
        });
        if (dcInput === null || dcInput === undefined) return;
        const dc = num(dcInput) || 15;
        void rollSkill(this.document, 'medicine', {
          label: `${localize('pf2e.downtime.treatDisease', 'Tratar Doença')} (${localize('pf2e.skills.medicine', 'Medicina')})`,
          dc,
        });
        return;
      }
      if (actId === 'retrain') {
        const details = await promptLoomInput({
          title: localize('pf2e.downtime.retrainTitle', 'Retreinar'),
          label: localize('pf2e.downtime.retrainPrompt', 'Detalhe o retreino:'),
          defaultValue: '',
        });
        if (!details) return;
        void sendChatCard(this.document, {
          name: this.document?.name || 'PF2E',
          glyph: '◆',
          type: localize('pf2e.downtime.retrainTitle', 'Retreinar'),
          desc: `**${localize('pf2e.downtime.retrain', 'Retreino')}:** ${details}`,
        });
        return;
      }
      if (actId === 'subsist') {
        const dcInput = await promptLoomInput({
          title: localize('pf2e.downtime.subsistTitle', 'Subsistir'),
          label: localize('pf2e.downtime.subsistDC', 'CD do Local (ex: 15)'),
          defaultValue: '15',
        });
        if (dcInput === null || dcInput === undefined) return;
        const dc = num(dcInput) || 15;
        void rollSkill(this.document, 'survival', {
          label: `${localize('pf2e.downtime.subsist', 'Subsistir')} (${localize('pf2e.skills.survival', 'Sobrevivência')})`,
          dc,
        });
        return;
      }
      await this.onAction('standard-action-chat', actId, target);
      return;
    }
    if (action === 'edit-mitigations') {
      const mitType = target?.dataset?.type || 'resistances';
      const sd = this.document?.systemData || {};
      const curList = Array.isArray(sd.traits?.[mitType]) ? sd.traits[mitType].join(', ') : (sd.traits?.[mitType] || '');
      const typeLabel = localize(`pf2e.sheets.${mitType}`, mitType);
      const input = await promptLoomInput({
        title: `Editar ${typeLabel}`,
        label: `${typeLabel} (separados por vírgula):`,
        defaultValue: curList,
      });
      if (input !== null && input !== undefined) {
        const nextList = input.split(',').map((s) => s.trim()).filter(Boolean);
        const next = JSON.parse(JSON.stringify(sd));
        if (!next.traits) next.traits = {};
        next.traits[mitType] = nextList;
        void api.put(`${this.apiRoute}/${this.document.id}`, { systemData: next }).then(() => this._reloadDocument());
      }
      return;
    }
    if (action === 'edit-languages') {
      const sd = this.document?.systemData || {};
      const curList = Array.isArray(sd.details?.languages) ? sd.details.languages.join(', ') : (sd.details?.languages || 'Comum');
      const input = await promptLoomInput({
        title: 'Editar Idiomas',
        label: 'Idiomas (separados por vírgula):',
        defaultValue: curList,
      });
      if (input !== null && input !== undefined) {
        const nextList = input.split(',').map((s) => s.trim()).filter(Boolean);
        const next = JSON.parse(JSON.stringify(sd));
        if (!next.details) next.details = {};
        next.details.languages = nextList;
        void api.put(`${this.apiRoute}/${this.document.id}`, { systemData: next }).then(() => this._reloadDocument());
      }
      return;
    }
    if (action === 'edit-senses') {
      const sd = this.document?.systemData || {};
      const curList = Array.isArray(sd.traits?.senses) ? sd.traits.senses.join(', ') : (sd.traits?.senses || 'Visão no Escuro');
      const input = await promptLoomInput({
        title: 'Editar Sentidos',
        label: 'Sentidos (separados por vírgula):',
        defaultValue: curList,
      });
      if (input !== null && input !== undefined) {
        const nextList = input.split(',').map((s) => s.trim()).filter(Boolean);
        const next = JSON.parse(JSON.stringify(sd));
        if (!next.traits) next.traits = {};
        next.traits.senses = nextList;
        void api.put(`${this.apiRoute}/${this.document.id}`, { systemData: next }).then(() => this._reloadDocument());
      }
      return;
    }
    if (action === 'cycle-skill-rank') {
      const skillKey = target?.dataset?.key || target?.closest?.('[data-key]')?.dataset?.key;
      if (!skillKey) return;
      const sd = this.document?.systemData || {};
      const currentRank = sd.skills?.[skillKey]?.rank || 'U';
      const rankCycle = ['U', 'T', 'E', 'M', 'L'];
      const nextIdx = (rankCycle.indexOf(currentRank) + 1) % rankCycle.length;
      const nextRank = rankCycle[nextIdx];
      const next = JSON.parse(JSON.stringify(sd));
      setPathValue(next, `skills.${skillKey}.rank`, nextRank);
      void api.put(`${this.apiRoute}/${this.document.id}`, { systemData: next })
        .then(() => this._reloadDocument());
      return;
    }
    if (action === 'cycle-lore-rank') {
      const name = target?.dataset?.name || target?.closest?.('[data-name]')?.dataset?.name;
      if (!name) return;
      const sd = this.document?.systemData || {};
      const rankCycle = ['U', 'T', 'E', 'M', 'L'];
      const lore = (sd.lore || []).map((e) => {
        if (String(e?.name || '').toLowerCase() === String(name).toLowerCase()) {
          const cur = e?.rank || 'U';
          const nextIdx = (rankCycle.indexOf(cur) + 1) % rankCycle.length;
          return { ...e, rank: rankCycle[nextIdx] };
        }
        return e;
      });
      void api.put(`${this.apiRoute}/${this.document.id}`, { systemData: { ...sd, lore } })
        .then(() => this._reloadDocument());
      return;
    }
    if (action === 'cycle-defense-rank') {
      const path = target?.dataset?.path || target?.closest?.('[data-path]')?.dataset?.path;
      if (!path) return;
      const sd = this.document?.systemData || {};
      let currentRank = 'U';
      if (path === 'armor.rank') currentRank = sd.armor?.rank || 'U';
      else if (path.startsWith('saves.')) {
        const k = path.split('.')[1];
        currentRank = sd.saves?.[k]?.rank || 'U';
      } else if (path === 'perception.rank') currentRank = sd.perception?.rank || 'U';
      else if (path === 'classDC.rank') currentRank = sd.classDC?.rank || 'U';
      const rankCycle = ['U', 'T', 'E', 'M', 'L'];
      const nextIdx = (rankCycle.indexOf(currentRank) + 1) % rankCycle.length;
      const nextRank = rankCycle[nextIdx];
      const next = JSON.parse(JSON.stringify(sd));
      setPathValue(next, path, nextRank);
      void api.put(`${this.apiRoute}/${this.document.id}`, { systemData: next })
        .then(() => this._reloadDocument());
      return;
    }
    if (action === 'action-pip') {
      const idx = num(target?.dataset?.idx);
      await this._saveTurn({ spent: idx < this._turnState.spent ? idx : idx + 1 });
      return;
    }
    if (action === 'reaction-pip') {
      await this._saveTurn({ reactionSpent: !this._turnState.reactionSpent });
      return;
    }
    if (action === 'vials') {
      const delta = num(target?.dataset?.delta);
      await this._updateSystemData((sd) => {
        const { value, max } = vialState(sd);
        sd.versatileVials = Math.min(max, Math.max(0, value + delta));
        return sd;
      });
      return;
    }
    if (action === 'new-turn') {
      await this._saveTurn({ spent: 0, reactionSpent: false });
      return;
    }
    if (action === 'rank-seal') {
      const sel = target?.parentElement?.querySelector('select.rank-select');
      if (sel) {
        sel.style.display = sel.style.display === 'none' ? '' : 'none';
        if (sel.style.display !== 'none') sel.focus();
      }
      return;
    }
    if (action === 'roll-attribute') {
      const sd = this.document?.systemData || {};
      const key = target?.dataset?.key || target?.closest?.('[data-key]')?.dataset?.key || 'check';
      const attrName = localize(`pf2e.attributes.${key}`, key.toUpperCase());
      const label = `${localize('pf2e.rolls.check', 'Check')} (${attrName})`;
      void rollCheck(this.document, { label, modifier: num(sd.abilities?.[key]?.value), extraMeta: { ability: key, checkType: 'ability' } });
      return;
    }
    if (action === 'roll-save') {
      void rollSave(this.document, target?.dataset?.key);
      return;
    }
    if (action === 'roll-perception') {
      void rollPerception(this.document);
      return;
    }
    if (action === 'roll-initiative') {
      void rollInitiative(this.document);
      return;
    }
    if (action === 'roll-skill') {
      void rollSkill(this.document, target?.dataset?.key);
      return;
    }
    if (action === 'roll-lore') {
      void rollSkill(this.document, `lore:${target?.dataset?.name || ''}`);
      return;
    }
    if (action === 'roll-spell-attack') {
      const spell = target?.dataset?.id ? this._findItem(target.dataset.id) : null;
      void rollSpellAttack(this.document, spell ? { item: spell, castRank: num(target.dataset.rank) || null } : {});
      return;
    }
    if (action === 'roll-crafting') {
      void rollSkill(this.document, 'crafting');
      return;
    }
    if (action === 'weapon-mode') {
      const { mode, value } = target?.dataset || {};
      if (!id || !['twoHands', 'versatile', 'thrown'].includes(mode)) return;
      const now = this.document?.systemData?.weaponModes?.[id]?.[mode];
      const next = mode === 'versatile' ? (now === value ? '' : value) : !now;
      await api.put(`${this.apiRoute}/${this.document.id}`, { systemData: { weaponModes: { [id]: { [mode]: next } } } });
      await this._reloadDocument();
      return;
    }
    if (action === 'roll-attack') {
      const item = id === '__unarmed__' ? {
        id: '__unarmed__',
        name: localize('pf2e.sheets.unarmedStrike', 'Unarmed Strike'),
        type: 'weapon',
        system: {
          category: 'unarmed',
          damage: '1d4',
          damageType: 'bludgeoning',
          rank: this.document?.systemData?.attacksRank || 'T',
          traits: ['agile', 'finesse', 'unarmed'],
          agile: true,
          finesse: true,
        },
      } : (id ? (this._strikeItem(id) || this._findItem(id)) : null);
      void rollAttack(this.document, item, num(target?.dataset?.index)).then((rolled) => rolled && this._reloadDocument());
      return;
    }
    if (action === 'reload-weapon') {
      const state = reloadState(this._findItem(id), this.document?.systemData);
      if (!state) return;
      void window.Loom.api.put(`/actors/${encodeURIComponent(this.document.id)}`, { systemData: { weaponLoads: { [id]: state.capacity } } })
        .then(() => { void spendActions(this.document, state.cost); this._reloadDocument(); });
      return;
    }
    if (action === 'roll-damage' || action === 'roll-damage-crit') {
      const item = id === '__unarmed__' ? {
        id: '__unarmed__',
        name: localize('pf2e.sheets.unarmedStrike', 'Unarmed Strike'),
        type: 'weapon',
        system: {
          category: 'unarmed',
          damage: '1d4',
          damageType: 'bludgeoning',
          rank: this.document?.systemData?.attacksRank || 'T',
          traits: ['agile', 'finesse', 'unarmed'],
          agile: true,
          finesse: true,
        },
      } : (id ? (this._strikeItem(id) || this._findItem(id)) : null);
      void rollDamage(this.document, item, { critical: action === 'roll-damage-crit' });
      return;
    }
    if (action === 'cond-inc' || action === 'cond-dec') {
      const sd = this.document?.systemData || {};
      const cur = num(sd.conditions?.[id]);
      void this._setCondition(id, action === 'cond-inc' ? cur + 1 : cur - 1);
      return;
    }
    if (action === 'cond-remove') {
      void this._setCondition(id, null);
      return;
    }
    if (action === 'vital-inc' || action === 'vital-dec') {
      const cond = target?.dataset?.cond;
      if (['dying', 'wounded', 'doomed'].includes(cond)) {
        const sd = this.document?.systemData || {};
        const cur = num(sd.conditions?.[cond]);
        const next = action === 'vital-inc' ? cur + 1 : Math.max(0, cur - 1);
        void this._setCondition(cond, next === 0 ? null : next);
      }
      return;
    }
    if (action === 'set-dying') {
      const clicked = num(target?.dataset?.value || target?.closest?.('[data-value]')?.dataset?.value);
      const cur = num(this.document?.systemData?.conditions?.dying);
      const next = cur === clicked ? clicked - 1 : clicked;
      void this._setCondition('dying', next <= 0 ? null : next);
      return;
    }
    if (action === 'set-wounded') {
      const clicked = num(target?.dataset?.value || target?.closest?.('[data-value]')?.dataset?.value);
      const cur = num(this.document?.systemData?.conditions?.wounded);
      const next = cur === clicked ? clicked - 1 : clicked;
      void this._setCondition('wounded', next <= 0 ? null : next);
      return;
    }
    if (action === 'set-doomed') {
      const clicked = num(target?.dataset?.value || target?.closest?.('[data-value]')?.dataset?.value);
      const cur = num(this.document?.systemData?.conditions?.doomed);
      const next = cur === clicked ? clicked - 1 : clicked;
      void this._setCondition('doomed', next <= 0 ? null : next);
      return;
    }
    if (action === 'rest-recovery') {
      if (this._resting || !this.document?.id) return;
      this._resting = true;
      const notify = (message, type) => window.Loom?.showToast?.(message, type);
      try {
        await this._flushPendingFields();
        await this._reloadDocument();
        const actor = this.document;
        const armor = resolveArmorStats(getWornArmor(actor.items));
        const { systemData, healed, blocked } = restRecovery(this._prepared()?.systemData || {}, {
          sleepingInArmor: armor.category !== 'unarmored',
          worldTime: window.Loom?.time?.now,
        });
        if (blocked) {
          const message = blocked === 'tooSoon'
            ? localize('pf2e.sheets.restTooSoon', 'A character can benefit from rest once per 24 hours of game time.')
            : localize('pf2e.sheets.restDying', 'A dying or dead character cannot rest.');
          notify(message, 'info');
          return;
        }

        await api.put(`${this.apiRoute}/${actor.id}`, { systemData });
        const desc = localize('pf2e.sheets.restResult', 'Rest completed. HP recovered: {healed}.', { healed });
        notify(desc, 'success');
        await sendChatCard(actor, {
          name: localize('pf2e.sheets.restTitle', 'Full Rest'),
          glyph: '☾',
          type: localize('pf2e.sheets.restTitle', 'Full Rest'),
          desc,
        }).catch((err) => console.warn('[pf2e] Could not post the rest to chat:', err));
        try {
          await this._reloadDocument();
        } catch (err) {
          console.warn('[pf2e] Could not refresh the sheet after resting:', err);
        }
      } catch (err) {
        console.warn('[pf2e] Could not save the rest:', err);
        notify(localize('pf2e.sheets.restError', 'Could not save the rest. Check your connection and permission to edit this character.'), 'error');
      } finally {
        this._resting = false;
      }
      return;
    }
    if (action === 'item-open') {
      if (id) windowManager.open(`item-sheet-${id}`, Pf2eItemSheet, { itemId: id });
      return;
    }
    if (action === 'item-delete') {
      if (id) {
        const item = itemsArray(this.document?.items).find((i) => i.id === id);
        if (item) {
          try {
            await removeItemEffects(item, this.document.id);
          } catch (err) {
            console.warn(`[pf2e] Failed to remove effects for deleted item ${id}:`, err);
          }
        }
        void api.delete(`/items/${id}`).then(() => this._reloadDocument());
      }
      return;
    }
    if (action === 'item-toggle-equip') {
      if (id) {
        const item = itemsArray(this.document?.items).find((i) => i.id === id);
        if (item) {
          const idata = { ...(item.data || item.system || {}) };
          const currentEquipped = Boolean(idata.equipped || idata.worn);
          idata.equipped = !currentEquipped;
          idata.worn = !currentEquipped;
          await api.put(`/items/${id}`, { data: idata });
          try {
            await syncEquippedEffect({ ...item, data: idata, actorId: this.document.id }, this.document);
          } catch (err) {
            console.warn(`[pf2e] Failed to sync equipped effect for item ${id}:`, err);
          }
          await this._reloadDocument();
        }
      }
      return;
    }
    if (action === 'item-qty-inc' || action === 'item-qty-dec') {
      if (id) {
        const item = itemsArray(this.document?.items).find((i) => i.id === id);
        if (item) {
          const idata = { ...(item.data || item.system || {}) };
          const currentQty = num(idata.quantity ?? 1);
          idata.quantity = action === 'item-qty-inc' ? currentQty + 1 : Math.max(0, currentQty - 1);
          void api.put(`/items/${id}`, { data: idata }).then(() => this._reloadDocument());
        }
      }
      return;
    }
    if (action === 'item-consume') {
      if (!id) return;
      const item = itemsArray(this.document?.items).find((i) => i.id === id);
      if (!item) return;

      const idata = item.data || item.system || {};
      const consumed = consumeItemData(idata);
      if (!consumed.success) {
        window.Loom?.showToast?.(localize('pf2e.sheets.noUsesRemaining', 'No uses or charges remaining.'), 'warning');
        return;
      }

      const shouldDestroy = idata.autoDestroy === true || (idata.uses?.autoDestroy === true && consumed.remainingQty === 0);
      if (consumed.remainingQty <= 0 && shouldDestroy) {
        await api.delete(`/items/${id}`);
      } else {
        await api.put(`/items/${id}`, { data: consumed.data });
      }
      this._reloadDocument();

      const healFormula = extractConsumableHealing(item);
      const targets = currentTargetIds();
      const targetIds = targets.length > 0 ? targets : [this.document.id];

      if (healFormula && window.Loom?.dispatchRoll) {
        window.Loom.dispatchRoll({
          formula: healFormula,
          actorId: this.document.id,
          mode: 'public',
          meta: {
            label: `${item.name} - ${localize('pf2e.combatTools.heal', 'Heal')}`,
            system: 'pf2e',
            rollType: 'damage',
            damageType: 'healing',
            isHeal: true,
            itemId: item.id,
            targetIds,
            autoApply: true,
          },
        });
      } else {
        void sendChatCard(this.document, {
          name: item.name,
          glyph: '⚗️',
          type: localize('pf2e.itemTypes.consumable', 'Consumable'),
          desc: idata.description || localize('pf2e.chat.itemConsumed', '{name} was consumed.', { name: item.name }),
        });
      }

      if (idata.effects?.length || item.system?.effects?.length) {
        try {
          await applyItemEffect(this.document, item);
        } catch (err) {
          console.warn(`[pf2e] Failed to apply consumable effect for ${item.name}:`, err);
        }
      }
      return;
    }
    if (action === 'lore-add') {
      const input = this.element?.querySelector('input[name="new-lore-name"]');
      const lname = (input?.value || '').trim();
      if (!lname) return;
      const sd = this.document?.systemData || {};
      const lore = [...(sd.lore || []), { name: lname, rank: 'U', item: 0, extra: 0 }];
      void api.put(`${this.apiRoute}/${this.document.id}`, { systemData: { ...sd, lore } })
        .then(() => this._reloadDocument());
      return;
    }
    if (action === 'lore-remove') {
      const sd = this.document?.systemData || {};
      const lname = String(target?.dataset?.name || '').toLowerCase();
      const lore = (sd.lore || []).filter((e) => String(e?.name || '').toLowerCase() !== lname);
      void api.put(`${this.apiRoute}/${this.document.id}`, { systemData: { ...sd, lore } })
        .then(() => this._reloadDocument());
      return;
    }
    if (action === 'apply-damage' || action === 'apply-damage-crit') {
      const isCritical = action === 'apply-damage-crit';
      const input = await promptLoomInput({
        title: localize('pf2e.combatTools.damageTitle', 'Take Damage'),
        label: localize('pf2e.combatTools.damageLabel', 'Damage and type (e.g. 8 fire)'),
        defaultValue: '',
      });
      if (input === null || input === undefined) return;
      const parsed = parseDamageInput(input);
      if (!parsed) {
        window.Loom?.showToast?.(localize('pf2e.combatTools.invalid', 'Invalid value'), 'info');
        return;
      }
      const mitigation = mitigationFromActor(this._prepared()?.systemData);
      let report = null;
      await this._updateSystemData((sd) => {
        const out = applyIncomingDamage(withPreparedHp(sd, this._prepared()?.systemData), {
          dyingMax: this._prepared()?.systemData?.derived?.dyingMax,
          amount: parsed.amount,
          damageType: parsed.damageType,
          isCritical,
          isNpc: this.document?.type === 'npc',
          mitigation,
        });
        report = out.report;
        return out.systemData;
      });
      if (report) {
        const desc = report.immune
          ? localize('pf2e.combatTools.immune', 'Immune to {type}.', { type: parsed.damageType })
          : localize('pf2e.combatTools.damageResult', '{requested} {type} damage → {effective} after mitigation ({hp} HP lost, {temp} temp HP absorbed).', {
            requested: report.requested,
            type: parsed.damageType,
            effective: report.effective,
            hp: report.hpLost,
            temp: report.tempAbsorbed,
          });
        void sendChatCard(this.document, {
          name: this.document?.name || 'PF2E',
          glyph: '✦',
          type: localize('pf2e.combatTools.damage', 'Damage'),
          desc: report.died ? `${desc} ${localize('pf2e.combatTools.died', 'Dead.')}` : desc,
        });
      }
      return;
    }
    if (action === 'apply-healing') {
      const input = await promptLoomInput({
        title: localize('pf2e.combatTools.healTitle', 'Heal'),
        label: localize('pf2e.combatTools.healLabel', 'Hit points to restore'),
        defaultValue: '',
      });
      if (input === null || input === undefined) return;
      const amount = parseInt(String(input).trim(), 10);
      if (!Number.isFinite(amount) || amount <= 0) {
        window.Loom?.showToast?.(localize('pf2e.combatTools.invalid', 'Invalid value'), 'info');
        return;
      }
      let healed = 0;
      await this._updateSystemData((sd) => {
        const out = applyHealingToActor(withPreparedHp(sd, this._prepared()?.systemData), amount);
        healed = out.healed;
        return out.systemData;
      });
      void sendChatCard(this.document, {
        name: this.document?.name || 'PF2E',
        glyph: '✚',
        type: localize('pf2e.combatTools.heal', 'Heal'),
        desc: localize('pf2e.combatTools.healResult', '{healed} hit points restored.', { healed }),
      });
      return;
    }
    if (action === 'recovery-check') {
      const dying = num(this.document?.systemData?.conditions?.dying);
      if (dying <= 0) return;
      const derived = this._prepared()?.systemData?.derived || {};
      const check = rollRecoveryFlatCheck(dying, derived.recoveryDC);
      await this._updateSystemData((sd) => resolveRecoveryCheck(sd, check.degree, derived.dyingMax).systemData);
      void sendChatCard(this.document, {
        name: this.document?.name || 'PF2E',
        glyph: '☠',
        type: localize('pf2e.combatTools.recovery', 'Recovery Check'),
        desc: localize('pf2e.combatTools.recoveryResult', 'Flat check d20: {natural} vs DC {dc} — {degree}.', {
          natural: check.natural,
          dc: check.dc,
          degree: localize(`pf2e.degrees.${check.degree}`, check.degree),
        }),
      });
      return;
    }
    if (action === 'persistent-add') {
      const input = await promptLoomInput({
        title: localize('pf2e.combatTools.persistentTitle', 'Persistent Damage'),
        label: localize('pf2e.combatTools.persistentLabel', 'Damage and type (e.g. 1d6 fire)'),
        defaultValue: '',
      });
      if (input === null || input === undefined) return;
      const entry = parsePersistentInput(input);
      if (!entry) {
        window.Loom?.showToast?.(localize('pf2e.combatTools.invalid', 'Invalid value'), 'info');
        return;
      }
      await this._updateSystemData((sd) => {
        sd.conditions = sd.conditions || {};
        const list = Array.isArray(sd.conditions.persistentDamage) ? sd.conditions.persistentDamage : [];
        sd.conditions.persistentDamage = [...list, entry];
        return sd;
      });
      return;
    }
    if (action === 'persistent-remove') {
      const entryId = id || target?.dataset?.id;
      if (!entryId) return;
      await this._updateSystemData((sd) => {
        const list = Array.isArray(sd.conditions?.persistentDamage) ? sd.conditions.persistentDamage : [];
        const next = list.filter((e) => e?.id !== entryId);
        if (next.length > 0) sd.conditions.persistentDamage = next;
        else if (sd.conditions) delete sd.conditions.persistentDamage;
        return sd;
      });
      return;
    }
    if (action === 'set-hero') {
      const val = num(target?.dataset?.value || target?.closest?.('[data-value]')?.dataset?.value);
      await this._updateSystemData((sd) => {
        sd.heroPoints = sd.heroPoints || { value: 1, max: 3 };
        sd.heroPoints.value = sd.heroPoints.value === val ? val - 1 : val;
        return sd;
      });
      return;
    }
    if (action === 'spend-hero-point') {
      let success = false;
      let remaining = 0;
      await this._updateSystemData((sd) => {
        const out = spendHeroPoint(sd);
        success = out.success;
        remaining = num(out.systemData?.heroPoints?.value);
        return out.systemData;
      });
      if (!success) {
        window.Loom?.showToast?.(localize('pf2e.spellcasting.noHeroPoints', 'No Hero Points remaining.'), 'info');
        return;
      }
      void sendChatCard(this.document, {
        name: this.document?.name || 'PF2E',
        glyph: '★',
        type: localize('pf2e.spellcasting.spendHeroPoint', 'Hero Point'),
        desc: localize('pf2e.spellcasting.spendHeroPointSuccess', 'Spent 1 Hero Point for a reroll ({remaining} remaining).', { remaining }),
      });
      return;
    }
    if (action === 'heroic-recovery') {
      let success = false;
      await this._updateSystemData((sd) => {
        const out = heroicRecovery(sd);
        success = out.success;
        return out.systemData;
      });
      if (!success) {
        window.Loom?.showToast?.(localize('pf2e.spellcasting.notDying', 'Not currently dying or no hero points.'), 'info');
        return;
      }
      void sendChatCard(this.document, {
        name: this.document?.name || 'PF2E',
        glyph: '★',
        type: localize('pf2e.spellcasting.heroicRecovery', 'Heroic Recovery'),
        desc: localize('pf2e.spellcasting.heroicRecoverySuccess', 'Heroic Recovery! Spent all Hero Points to stabilize at 0 HP.'),
      });
      return;
    }
    if (action === 'set-focus') {
      const val = num(target?.dataset?.value || target?.closest?.('[data-value]')?.dataset?.value);
      await this._updateSystemData((sd) => {
        sd.focus = sd.focus || { value: 0, max: 1 };
        sd.focus.value = sd.focus.value === val ? val - 1 : val;
        return sd;
      });
      return;
    }
    if (action === 'refocus') {
      let restored = 0;
      await this._updateSystemData((sd) => {
        const out = refocusActor(sd);
        restored = out.restored;
        return out.systemData;
      });
      const desc = restored > 0
        ? localize('pf2e.spellcasting.refocusSuccess', 'Refocused! Restored {restored} Focus Point.', { restored })
        : localize('pf2e.spellcasting.refocusFull', 'Focus points are already full.');
      void sendChatCard(this.document, {
        name: this.document?.name || 'PF2E',
        glyph: '◆',
        type: localize('pf2e.spellcasting.refocus', 'Refocus'),
        desc,
      });
      return;
    }
    if (action === 'daily-prep') {
      const completed = await this._updateSystemData((sd) => {
        if (Number.isFinite(window.Loom?.time?.now)) {
          if (!Number.isFinite(sd.restedAt) || sd.preparedForRest === sd.restedAt) return false;
          const { systemData } = dailyPreparation(sd);
          systemData.preparedForRest = sd.restedAt;
          return systemData;
        }
        return dailyPreparation(sd).systemData;
      });
      if (!completed) {
        window.Loom?.showToast?.(localize('pf2e.spellcasting.dailyPrepNeedsRest'), 'info');
        return;
      }
      // shortcut: Quick Alchemy items also expire at the start of a linked actor's turn (applyTurnStart in pf2e.mjs); an unlinked cast has no item list there, so it keeps them until this daily preparation.
      for (const i of itemsArray(this.document?.items)) {
        if ((i.system || i.data || {}).temporary === 'quick-alchemy') await api.delete(`/items/${i.id}`).catch((err) => console.warn('[pf2e] Could not remove a Quick Alchemy item:', err));
      }
      void sendChatCard(this.document, {
        name: this.document?.name || 'PF2E',
        glyph: '☀',
        type: localize('pf2e.spellcasting.dailyPrep', 'Daily Prep'),
        desc: localize('pf2e.spellcasting.dailyPrepSuccess', 'Daily preparation completed. Spell slots and Focus Points restored.'),
      });
      return;
    }
    if (action === 'slot-expend') {
      const rank = num(target?.dataset?.rank || id);
      if (rank >= 1 && rank <= 10) {
        await this._updateSystemData((sd) => {
          sd.spellSlots = sd.spellSlots || {};
          if (sd.spellSlots[rank]) {
            sd.spellSlots[rank].value = Math.max(0, num(sd.spellSlots[rank].value) - 1);
          }
          return sd;
        });
      }
      return;
    }
    if (action === 'add-spell-entry') {
      await this._updateSystemData((sd) => {
        sd.extraSpellcasting = Array.isArray(sd.extraSpellcasting) ? sd.extraSpellcasting : [];
        sd.extraSpellcasting.push({
          id: `entry-${Date.now()}`,
          label: localize('pf2e.spellcasting.secondaryEntry', 'Secondary'),
          tradition: 'divine',
          type: 'spontaneous',
          attribute: 'wis',
          rank: 'T',
          slots: { 1: { value: 1, max: 1 } },
        });
        return sd;
      });
      return;
    }
    if (action === 'remove-spell-entry') {
      const entryId = target?.dataset?.entryId || id;
      await this._updateSystemData((sd) => {
        sd.extraSpellcasting = (Array.isArray(sd.extraSpellcasting) ? sd.extraSpellcasting : []).filter((e) => e?.id !== entryId);
        return sd;
      });
      return;
    }
    if (action === 'extra-slot-expend' || action === 'extra-slot-recover') {
      const entryId = target?.dataset?.entryId;
      const rank = num(target?.dataset?.rank || id);
      const delta = action === 'extra-slot-expend' ? -1 : 1;
      if (entryId && rank >= 1 && rank <= 10) {
        await this._updateSystemData((sd) => {
          const entry = (Array.isArray(sd.extraSpellcasting) ? sd.extraSpellcasting : []).find((e) => e?.id === entryId);
          if (entry) {
            entry.slots = entry.slots || {};
            const cur = entry.slots[rank] || { value: 0, max: 0 };
            entry.slots[rank] = { value: Math.max(0, Math.min(num(cur.max), num(cur.value) + delta)), max: num(cur.max) };
          }
          return sd;
        });
      }
      return;
    }
    if (action === 'slot-recover') {
      const rank = num(target?.dataset?.rank || id);
      if (rank >= 1 && rank <= 10) {
        await this._updateSystemData((sd) => {
          sd.spellSlots = sd.spellSlots || {};
          if (sd.spellSlots[rank]) {
            const max = num(sd.spellSlots[rank].max);
            sd.spellSlots[rank].value = Math.min(max, num(sd.spellSlots[rank].value) + 1);
          }
          return sd;
        });
      }
      return;
    }
    if (action === 'unprepare-slot') {
      const rank = num(target?.dataset?.rank);
      const index = num(target?.dataset?.index);
      await this._updateSystemData((sd) => {
        if (sd.preparedSlots?.[rank]?.[index]) {
          sd.preparedSlots[rank][index] = { spellId: '', spellName: '', expended: false };
        }
        return sd;
      });
      return;
    }
    if (action === 'toggle-prepared-slot') {
      const rank = num(target?.dataset?.rank);
      const index = num(target?.dataset?.index);
      await this._updateSystemData((sd) => {
        if (sd.preparedSlots?.[rank]?.[index]) {
          const wasExpended = !!sd.preparedSlots[rank][index].expended;
          sd.preparedSlots[rank][index].expended = !wasExpended;
          if (sd.spellSlots?.[rank]) {
            if (!wasExpended) {
              sd.spellSlots[rank].value = Math.max(0, num(sd.spellSlots[rank].value) - 1);
            } else {
              sd.spellSlots[rank].value = Math.min(num(sd.spellSlots[rank].max), num(sd.spellSlots[rank].value) + 1);
            }
          }
        }
        return sd;
      });
      return;
    }
    if (action === 'cast-prepared-slot') {
      const rank = num(target?.dataset?.rank);
      const index = num(target?.dataset?.index);
      const slot = this.document?.systemData?.preparedSlots?.[rank]?.[index];
      if (!slot?.spellId) return;
      await castSpell(this.document.id, slot.spellId, { slot: { rank, index } });
      await this._reloadDocument();
      return;
    }
    if (action === 'cast-spell') {
      const itemId = id || target?.dataset?.id;
      const castRank = num(target?.closest?.('[data-id]')?.parentElement?.querySelector?.(`.pf2e-cast-rank[data-id="${CSS.escape(String(itemId))}"]`)?.value);
      await castSpell(this.document.id, itemId, { castRank });
      await this._reloadDocument();
      return;
    }
    if (action === 'roll-spell-damage') {
      const itemId = id || target?.dataset?.id;
      const item = this._findItem(itemId);
      if (!item) return;
      const castRank = num(target?.dataset?.rank) || spellRank(item.system || item.data);
      void rollSpellDamage(this.document, item, { castRank, critical: target?.dataset?.crit === 'true' });
      return;
    }
    if (action === 'roll-spell-save') {
      const dc = num(target?.dataset?.dc) || 10;
      const stat = target?.dataset?.stat || 'fortitude';
      const basic = target?.dataset?.basic === '1' || target?.dataset?.basic === 'true';
      void rollSpellSave(this.document, { dc, statistic: stat, basic });
      return;
    }
    if (action === 'open-character-builder') {
      if (this.document?.id) {
        Pf2eCharacterBuilderDialog.open(this.document.id);
      }
      return;
    }
    if (action === 'level-up') {
      const currentLevel = num(this.document?.systemData?.level) || 1;
      if (currentLevel >= 20) {
        window.Loom?.showToast?.('Maximum level 20 already reached!', 'info');
        return;
      }
      if (this.document?.id) {
        Pf2eLevelUpDialog.open(this.document.id);
      }
      return;
    }
    if (action === 'roll-check') {
      const armor = this._prepared()?.systemData?.armor || {};
      window.Loom?.showToast?.(`${localize('pf2e.defenses.ac', 'AC')} ${num(armor.value)}${armor.breakdown ? `: ${armor.breakdown}` : ''}`, 'info');
      return;
    }
    if (action === 'toggle-roll-option') {
      const opt = target?.dataset?.option || id;
      if (opt) {
        await this._updateSystemData((sd) => {
          sd.rollOptions = sd.rollOptions || {};
          sd.rollOptions[opt] = !sd.rollOptions[opt];
          return sd;
        });
      }
      return;
    }
    if (action === 'toggle-sanctification') {
      await this._updateSystemData((sd) => {
        sd.details = sd.details || {};
        const cur = sd.details.sanctification;
        if (!cur) sd.details.sanctification = 'holy';
        else if (cur === 'holy') sd.details.sanctification = 'unholy';
        else sd.details.sanctification = null;
        return sd;
      });
      return;
    }
    if (action === 'downtime-earn-income') {
      const sd = this.document?.systemData || {};
      const charLevel = num(sd.level) || 1;
      const input = await promptLoomInput({
        title: localize('pf2e.downtime.earnIncomeTitle', 'Earn Income'),
        label: `${localize('pf2e.downtime.taskLevel', 'Task Level (0–20)')} [ex: ${charLevel} 1d]`,
        defaultValue: `${charLevel}`,
      });
      if (input === null || input === undefined) return;
      const parts = String(input).trim().split(/\s+/);
      const taskLevel = Math.max(0, Math.min(20, parseInt(parts[0], 10) || charLevel));
      const days = Math.max(1, parseInt(parts[1], 10) || 1);

      const craftingProf = sd.skills?.crafting?.rank || 'U';
      const performanceProf = sd.skills?.performance?.rank || 'U';
      const bestRank = [craftingProf, performanceProf].includes('L') ? 'L'
        : [craftingProf, performanceProf].includes('M') ? 'M'
        : [craftingProf, performanceProf].includes('E') ? 'E'
        : [craftingProf, performanceProf].includes('T') ? 'T' : 'U';

      const targetDC = DC_BY_LEVEL[taskLevel] || 15;
      const rollRes = await rollSkill(this.document, 'crafting');
      if (!rollRes) return;

      const total = num(rollRes.total || rollRes.formula);
      const degree = (total >= targetDC + 10) ? 'critSuccess'
        : (total >= targetDC) ? 'success'
        : (total <= targetDC - 10) ? 'critFailure' : 'failure';

      const out = calculateEarnIncome({ taskLevel, proficiencyRank: bestRank, degree, days });
      const desc = localize('pf2e.downtime.earnedResult', 'Earned {income} gp over {days} days ({rate} gp/day).', {
        income: out.incomeGp,
        days: out.days,
        rate: out.ratePerDayGp,
      });

      void sendChatCard(this.document, {
        name: this.document?.name || 'PF2E',
        glyph: '💰',
        type: localize('pf2e.downtime.earnIncomeTitle', 'Earn Income'),
        desc: `**${localize(`pf2e.degrees.${degree}`, degree)}** (DC ${targetDC})\n${desc}`,
      });
      return;
    }
    if (action === 'downtime-craft') {
      const sd = this.document?.systemData || {};
      const charLevel = num(sd.level) || 1;
      const craftingRank = sd.skills?.crafting?.effectiveRank || sd.skills?.crafting?.rank || 'U';
      if (craftingRank === 'U') {
        window.Loom?.showToast?.(localize('pf2e.skills.crafting', 'Crafting requires Trained proficiency.'), 'warning');
        return;
      }

      const input = await promptLoomInput({
        title: localize('pf2e.downtime.craftTitle', 'Craft Item'),
        label: `${localize('pf2e.downtime.itemLevel', 'Item Level')} & ${localize('pf2e.downtime.itemPrice', 'Price')} (e.g. 1 15gp)`,
        defaultValue: `${Math.max(0, charLevel - 1)} 10`,
      });
      if (input === null || input === undefined) return;
      const parts = String(input).replace(/[a-zA-Z]/g, ' ').trim().split(/\s+/);
      const itemLevel = Math.max(0, Math.min(20, parseInt(parts[0], 10) || 0));
      const itemPrice = Math.max(0.1, parseFloat(parts[1]) || 10);

      const targetDC = DC_BY_LEVEL[itemLevel] || 15;
      const rollRes = await rollSkill(this.document, 'crafting');
      if (!rollRes) return;

      const total = num(rollRes.total || rollRes.formula);
      const degree = (total >= targetDC + 10) ? 'critSuccess'
        : (total >= targetDC) ? 'success'
        : (total <= targetDC - 10) ? 'critFailure' : 'failure';

      const out = calculateCraftingProgress({
        itemLevel,
        itemPriceGp: itemPrice,
        crafterLevel: charLevel,
        proficiencyRank: craftingRank,
        degree,
      });

      let desc = '';
      if (out.success) {
        desc = localize('pf2e.downtime.craftSuccess', 'Successfully crafted! Paid {initial} gp upfront + {remaining} gp remaining (Saved {discount} gp). Net price: {net} gp.', {
          initial: out.initialCostGp,
          remaining: out.remainingCostGp,
          discount: out.discountGp,
          net: out.netPriceGp,
        });
      } else if (degree === 'critFailure') {
        desc = localize('pf2e.downtime.craftCritFailed', 'Crafting critically failed! Ruined {ruined} gp of raw materials (Salvaged {salvage} gp).', {
          ruined: out.ruinedGp,
          salvage: out.salvageGp,
        });
      } else {
        desc = localize('pf2e.downtime.craftFailed', 'Crafting failed. Raw materials ({salvage} gp) were preserved.', {
          salvage: out.salvageGp,
        });
      }

      void sendChatCard(this.document, {
        name: this.document?.name || 'PF2E',
        glyph: '🔨',
        type: localize('pf2e.downtime.craftTitle', 'Craft Item'),
        desc: `**${localize(`pf2e.degrees.${degree}`, degree)}** (DC ${targetDC})\n${desc}`,
      });
      return;
    }
    if (typeof super.onAction === 'function') super.onAction(action, id, target);
  }
}
