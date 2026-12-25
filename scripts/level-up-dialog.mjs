// PF2E — scripts/level-up-dialog.mjs
// Interactive Level-Up Wizard for LoomVTT PF2e.
// Guides players through HP gains, attribute boosts, skill increases, and feat selection.
import { LoomHandlebarsMixin, BaseWindow, api, windowManager } from '/_loom/sdk/index.js';
import { localize } from './i18n.mjs';
import { ATTRIBUTE_KEYS, SKILL_ABILITIES } from './config.mjs';
import { fmtMod } from './utils.mjs';
import { CASTERS, CLASS_HP, getProgressionChoicesForLevel, SKILL_RANK_MIN_LEVEL } from './progression-tables.mjs';
import { levelUpCharacter } from './character-builder.mjs';
import { sendChatCard } from './chat-card.mjs';
import { applyCompendiumGrants, resolveItemChoices } from './item-actions.mjs';
import { isFeatForSlot, isSpellForLevel } from './level-up-options.mjs';

const RULESET_OWNER = 'pf2e';
let _featsCache = null;
let _spellsCache = null;

async function loadCompendiumEntries(filterFn) {
  try {
    const sources = await api.get('/compendium/sources');
    const owned = (Array.isArray(sources) ? sources : []).filter((s) => s.ownerName === RULESET_OWNER && filterFn(String(s.sourceId || '').toLowerCase()));
    const list = [];
    await Promise.all(owned.map(async (source) => {
      try {
        const res = await api.get(`/compendium/sources/${encodeURIComponent(source.sourceId)}/entries`);
        for (const e of (res?.entries ?? [])) {
          list.push({ id: `${source.sourceId}::${e.id}`, sourceId: source.sourceId, entryId: e.id, name: e.name, type: e.type, imgUrl: e.imgUrl });
        }
      } catch (err) {
        console.warn(`[PF2E LevelUp] Could not load entries from ${source.sourceId}:`, err);
      }
    }));
    return list;
  } catch (err) {
    console.error('[PF2E LevelUp] Could not load compendium:', err);
    return [];
  }
}

async function loadCompendiumFeats() {
  return _featsCache ||= await loadCompendiumEntries((sid) => sid.includes('feats'));
}

async function loadCompendiumSpells() {
  return _spellsCache ||= await loadCompendiumEntries((sid) => sid.includes('spells'));
}

async function fetchFullItem(itemRef) {
  if (!itemRef?.sourceId || !itemRef?.entryId) return null;
  try {
    const full = await api.get(`/compendium/sources/${encodeURIComponent(itemRef.sourceId)}/entries/${encodeURIComponent(itemRef.entryId)}`);
    return {
      name: full?.name || itemRef.name,
      type: full?.type || itemRef.type,
      imgUrl: full?.imgUrl || itemRef.imgUrl || '',
      system: full?.data || {},
      data: full?.data || {},
    };
  } catch (err) {
    console.warn(`[PF2E LevelUp] Could not fetch full feat ${itemRef.id}:`, err);
    return null;
  }
}

export class Pf2eLevelUpDialog extends LoomHandlebarsMixin(BaseWindow) {
  static DEFAULT_OPTIONS = {
    position: { width: 720, height: 600 },
  };

  static PARTS = {
    main: { template: '/marketplace/rulesets/pf2e/templates/level-up-dialog.hbs' },
  };

  _actor = null;
  _items = [];
  _selectedBoosts = new Set();
  _selectedSkill = '';
  _selectedFeats = {};
  _searchBySlot = {};
  _selectedSpells = new Map();
  _spellSearchQuery = '';

  constructor(props = {}) {
    super({
      ...props,
      id: `pf2e-levelup-${props.actorId}`,
      title: localize('pf2e.levelup.wizardTitle', 'Assistente de Subida de Nível'),
      width: 720,
      height: 600,
      showFooter: false,
      resizable: true,
      allowOverflow: true,
      classes: ['pf2e-sheet', 'pf2e-levelup-window', 'pf2e-ui'],
    });
    this.actorId = props.actorId;
  }

  get title() {
    return localize('pf2e.levelup.wizardTitle', 'Assistente de Subida de Nível');
  }

  async _loadActorData() {
    if (!this.actorId) return null;
    try {
      this._actor = await api.get(`/actors/${this.actorId}`);
      const itemsRes = await api.get(`/items?actorId=${this.actorId}`);
      this._items = Array.isArray(itemsRes) ? itemsRes : (itemsRes?.contents ?? []);
    } catch (err) {
      console.error('[PF2E LevelUp] Failed to load actor data:', err);
    }
  }

  async _prepareContext() {
    if (!this._actor) {
      await this._loadActorData();
    }

    const sd = this._actor?.systemData || {};
    const currentLevel = Number(sd.level) || 1;
    const nextLevel = Math.min(20, currentLevel + 1);

    const classItem = this._items.find((i) => i.type === 'class');
    const ancestryItem = this._items.find((i) => i.type === 'ancestry');
    const cdata = classItem?.system ?? classItem?.data ?? {};
    const classSlug = String(cdata.slug || classItem?.name || '').trim().toLowerCase();
    const classHp = Number(cdata.hp) || CLASS_HP[classSlug] || 8;
    const conMod = Number(sd.abilities?.con?.value) || 0;
    const hpGain = Math.max(1, classHp + conMod);

    const perks = getProgressionChoicesForLevel(nextLevel, classSlug);

    // Attribute Boosts
    const boostCountNeeded = perks.attributeBoosts || 0;
    const currentBoostsCount = this._selectedBoosts.size;
    const attributeList = ATTRIBUTE_KEYS.map((k) => {
      const cur = Number(sd.abilities?.[k]?.value) || 0;
      const isSelected = this._selectedBoosts.has(k);
      return {
        key: k,
        labelKey: `pf2e.attributes.${k}`,
        currentMod: fmtMod(cur),
        nextMod: fmtMod(isSelected ? cur + 1 : cur),
        isSelected,
        canSelect: isSelected || currentBoostsCount < boostCountNeeded,
      };
    });

    // Skill Increases
    const skillList = [];
    if (perks.skillIncrease) {
      const RANK_NEXT = { U: 'T', T: 'E', E: 'M', M: 'L', L: 'L' };
      const RANK_LABELS = {
        U: localize('pf2e.ranks.U', 'Destreinado'),
        T: localize('pf2e.ranks.T', 'Treinado'),
        E: localize('pf2e.ranks.E', 'Especialista'),
        M: localize('pf2e.ranks.M', 'Mestre'),
        L: localize('pf2e.ranks.L', 'Lendário'),
      };

      for (const k of Object.keys(SKILL_ABILITIES)) {
        const curRank = sd.skills?.[k]?.rank || 'U';
        const nextRank = RANK_NEXT[curRank] || 'T';
        const minLvl = SKILL_RANK_MIN_LEVEL[nextRank] || 1;
        const canAdvance = curRank !== 'L' && nextLevel >= minLvl;
        skillList.push({
          key: k,
          labelKey: `pf2e.skills.${k}`,
          currentRank: curRank,
          currentRankLabel: RANK_LABELS[curRank] || curRank,
          nextRank,
          nextRankLabel: RANK_LABELS[nextRank] || nextRank,
          canAdvance,
          isSelected: this._selectedSkill === k,
        });
      }
    }

    // Feats: build one slot per feat type granted at this level (e.g. Class Feat + Skill Feat at even levels)
    const slotDefs = [
      perks.classFeat && { key: 'classFeat', label: localize('pf2e.itemTypes.feat', 'Talento de Classe') },
      perks.skillFeat && { key: 'skillFeat', label: localize('pf2e.featCategories.skill', 'Talento de Perícia') },
      perks.generalFeat && { key: 'generalFeat', label: localize('pf2e.featCategories.general', 'Talento Geral') },
      perks.ancestryFeat && { key: 'ancestryFeat', label: localize('pf2e.featCategories.ancestry', 'Talento de Ancestralidade') },
    ].filter(Boolean);

    const allFeats = slotDefs.length ? await loadCompendiumFeats() : [];
    const owned = new Set(this._items.map((i) => `${i.type}:${i.name}`));
    const slugOf = (i) => String((i?.system ?? i?.data)?.slug || i?.name || '').trim().toLowerCase().replace(/\s+/g, '-');
    const origin = { level: nextLevel, classSlug, ancestrySlugs: this._items.filter((i) => ['ancestry', 'heritage'].includes(i.type)).map(slugOf) };
    const featSlots = slotDefs.map((slot) => {
      const q = String(this._searchBySlot[slot.key] || '').toLowerCase().trim();
      const selected = this._selectedFeats[slot.key] || null;
      const feats = allFeats
        .filter((f) => (!q || (f.name || '').toLowerCase().includes(q)) && !owned.has(`feat:${f.name}`) && isFeatForSlot(f.entryId, slot.key, origin))
        .slice(0, 30)
        .map((f) => ({ ...f, slotKey: slot.key, isSelected: selected?.id === f.id }));
      return { key: slot.key, label: slot.label, searchQuery: this._searchBySlot[slot.key] || '', selectedFeat: selected, feats };
    });

    const isCaster = Boolean(CASTERS[classSlug]?.slots);
    let spellList = [];
    if (isCaster) {
      const allSpells = await loadCompendiumSpells();
      const sq = this._spellSearchQuery.toLowerCase().trim();
      spellList = allSpells
        .filter((s) => (!sq || (s.name || '').toLowerCase().includes(sq)) && !owned.has(`spell:${s.name}`) && isSpellForLevel(s.entryId, nextLevel, sd.spellcasting?.tradition || CASTERS[classSlug].tradition))
        .slice(0, 30)
        .map((s) => ({ ...s, isSelected: this._selectedSpells.has(s.id) }));
    }

    return {
      actorName: this._actor?.name || 'Personagem',
      currentLevel,
      nextLevel,
      hpGain,
      boostCountNeeded,
      hasAttributeBoosts: boostCountNeeded > 0,
      attributes: attributeList,
      hasSkillIncrease: !!perks.skillIncrease,
      skills: skillList,
      hasFeatChoice: featSlots.length > 0,
      featSlots,
      isCaster,
      spells: spellList,
      spellSearchQuery: this._spellSearchQuery,
      isMaxLevel: currentLevel >= 20,
    };
  }

  async onAction(action, id, target) {
    if (action === 'toggle-boost') {
      const attr = target?.dataset?.attr || id;
      if (!attr) return;
      if (this._selectedBoosts.has(attr)) {
        this._selectedBoosts.delete(attr);
      } else {
        const sd = this._actor?.systemData || {};
        const perks = getProgressionChoicesForLevel((Number(sd.level) || 1) + 1);
        if (this._selectedBoosts.size < (perks.attributeBoosts || 0)) {
          this._selectedBoosts.add(attr);
        }
      }
      this.render();
      return;
    }

    if (action === 'select-skill') {
      const skill = target?.dataset?.skill || id;
      this._selectedSkill = this._selectedSkill === skill ? '' : skill;
      this.render();
      return;
    }

    if (action === 'select-feat') {
      const featId = target?.dataset?.id || id;
      const slot = target?.dataset?.slot || 'classFeat';
      const allFeats = await loadCompendiumFeats();
      const ref = allFeats.find((f) => f.id === featId);
      if (ref) {
        this._selectedFeats[slot] = this._selectedFeats[slot]?.id === ref.id ? null : ref;
        this.render();
      }
      return;
    }

    if (action === 'filter-feats') {
      const slot = target?.dataset?.slot || 'classFeat';
      this._searchBySlot[slot] = target?.value || '';
      this.render();
      return;
    }

    if (action === 'toggle-spell') {
      const spellId = target?.dataset?.id || id;
      if (this._selectedSpells.has(spellId)) {
        this._selectedSpells.delete(spellId);
      } else {
        const allSpells = await loadCompendiumSpells();
        const ref = allSpells.find((s) => s.id === spellId);
        if (ref) this._selectedSpells.set(spellId, ref);
      }
      this.render();
      return;
    }

    if (action === 'filter-spells') {
      this._spellSearchQuery = target?.value || '';
      this.render();
      return;
    }

    if (action === 'confirm-level-up') {
      if (!this._actor) return;
      const sd = this._actor.systemData || {};
      const classItem = this._items.find((i) => i.type === 'class');
      const ancestryItem = this._items.find((i) => i.type === 'ancestry');

      const selectedRefs = Object.values(this._selectedFeats).filter(Boolean);
      const fullFeatItems = (await Promise.all(selectedRefs.map((ref) => fetchFullItem(ref)))).filter(Boolean);
      const fullSpellItems = (await Promise.all(Array.from(this._selectedSpells.values()).map((ref) => fetchFullItem(ref)))).filter(Boolean);

      const out = levelUpCharacter(sd, {
        classItem,
        ancestryItem,
        boosts: Array.from(this._selectedBoosts),
        skillIncrease: this._selectedSkill || undefined,
        featItems: fullFeatItems,
        spellItems: fullSpellItems,
      });

      // 1. Update actor
      await api.put(`/actors/${this.actorId}`, {
        systemData: out.systemData,
      });

      // 2. Add feat and any class features unlocked at the new level
      const existingItems = Array.isArray(this._actor.items) ? this._actor.items : (this._actor.items?.contents ?? []);
      const newLevel = Number(out.systemData?.level || this._actor.systemData?.level || 1);
      const classFeatureRefs = Object.values(classItem?.data?.items || classItem?.system?.items || {})
        .filter((entry) => Number(entry?.level) === newLevel && entry?.uuid);

      const extraFeatures = [];
      if (classFeatureRefs.length > 0) {
        try {
          const sources = await api.get('/compendium/sources');
          const cfSource = (Array.isArray(sources) ? sources : []).find(
            (s) => s.ownerName === 'pf2e' && String(s.sourceId || '').toLowerCase().includes('class-features')
          );
          if (cfSource) {
            for (const ref of classFeatureRefs) {
              const entryId = String(ref.uuid).split('.').at(-1);
              if (!entryId) continue;
              const full = await api.get(`/compendium/sources/${encodeURIComponent(cfSource.sourceId)}/entries/${encodeURIComponent(entryId)}`).catch(() => null);
              if (full?.name) {
                extraFeatures.push({
                  name: full.name,
                  type: full.type || 'feat',
                  imgUrl: full.imgUrl || '',
                  data: full.data || {},
                });
              }
            }
          }
        } catch (err) {
          console.warn('[PF2E LevelUp] Could not fetch class features:', err);
        }
      }

      const itemsToCreate = [...(out.itemsToCreate || []), ...extraFeatures];
      const allGrantUuids = [];
      const actorContext = { ...this._actor, systemData: out.systemData, items: [...existingItems] };
      for (const it of itemsToCreate) {
        if (existingItems.some((ex) => ex.type === it.type && ex.name === it.name)) continue;
        const resolved = await resolveItemChoices(actorContext, { name: it.name, type: it.type, data: it.data || {} });
        const itemData = resolved.cancelled ? (it.data || {}) : resolved.data;
        if (!resolved.cancelled) {
          for (const u of resolved.grantUuids) {
            if (!allGrantUuids.includes(u)) allGrantUuids.push(u);
          }
        }
        await api.post(`/actors/${this.actorId}/items`, {
          name: it.name,
          type: it.type,
          imgUrl: it.imgUrl || '',
          data: itemData,
        });
        actorContext.items.push({ name: it.name, type: it.type, data: itemData });
      }
      await applyCompendiumGrants(this.actorId, allGrantUuids, 0);

      // 3. Post summary to chat
      const perkNotices = [];
      if (this._selectedBoosts.size > 0) {
        perkNotices.push(`Atributos: ${Array.from(this._selectedBoosts).map((k) => k.toUpperCase()).join(', ')}`);
      }
      if (this._selectedSkill) {
        perkNotices.push(`Perícia: ${localize(`pf2e.skills.${this._selectedSkill}`)}`);
      }
      for (const f of fullFeatItems) {
        perkNotices.push(`Talento: ${f.name}`);
      }

      const desc = `${localize('pf2e.levelup.success', 'Advanced to Level {level}!', { level: out.newLevel })}\n${perkNotices.join(' · ')}`;
      void sendChatCard(this._actor, {
        name: this._actor.name || 'PF2E',
        glyph: '▲',
        type: localize('pf2e.levelup.button', 'Level Up'),
        desc,
      });

      // 4. Reload sheet if open
      const sheet = windowManager?.get?.(`actor-sheet-${this.actorId}`);
      if (sheet?._reloadDocument) await sheet._reloadDocument();

      // 5. Close this wizard
      this.close();
    }
  }

  static async open(actorId) {
    const wm = windowManager || window.Loom?.windowManager;
    if (!wm || !actorId) return null;
    const windowId = `pf2e-levelup-${actorId}`;
    await wm.open(windowId, Pf2eLevelUpDialog, { actorId });
    return wm.get?.(windowId);
  }
}
