// PF2E — scripts/character-builder-dialog.mjs
// Step-by-step character creation wizard window for LoomVTT PF2e.
import { LoomHandlebarsMixin, BaseWindow, api, windowManager } from '/_loom/sdk/index.js';
import { localize } from './i18n.mjs';
import { ATTRIBUTE_KEYS, SKILL_ABILITIES } from './config.mjs';
import { fmtMod } from './utils.mjs';
import { buildInitialCharacter, getAncestryAttributes, getBackgroundBenefits, getLevelOneChoices, resolveBackgroundChoices } from './character-builder.mjs';
import { sendChatCard } from './chat-card.mjs';
import { applyCompendiumGrants, resolveItemChoices } from './item-actions.mjs';
import { CLASSES_WITH_LEVEL_1_FEAT } from './progression-tables.mjs';
import { HERITAGE_ANCESTRY_INDEX, LEVEL1_FEAT_INDEX, LEVEL1_SPELL_INDEX } from './builder-index.mjs';

const CASTER_SPECS = {
  bard: { tradition: 'occult', cantrips: 5, rank1: 2 },
  cleric: { tradition: 'divine', cantrips: 5, rank1: 2 },
  druid: { tradition: 'primal', cantrips: 5, rank1: 2 },
  oracle: { tradition: 'divine', cantrips: 5, rank1: 2 },
  psychic: { tradition: 'occult', cantrips: 3, rank1: 1 },
  sorcerer: { tradition: null, cantrips: 5, rank1: 2 },
  summoner: { tradition: null, cantrips: 5, rank1: 1 },
  witch: { tradition: null, cantrips: 5, rank1: 2 },
  wizard: { tradition: 'arcane', cantrips: 5, rank1: 2 },
  magus: { tradition: 'arcane', cantrips: 5, rank1: 1 },
  animist: { tradition: 'divine', cantrips: 5, rank1: 2 },
};

const RULESET_OWNER = 'pf2e';

// Cache compendium entries by pack category
let _builderPacksCache = null;

async function loadBuilderPacks() {
  if (_builderPacksCache) return _builderPacksCache;
  try {
    const sources = await api.get('/compendium/sources');
    const owned = (Array.isArray(sources) ? sources : []).filter((s) => s.ownerName === RULESET_OWNER);

    const out = {
      ancestries: [],
      heritages: [],
      backgrounds: [],
      classes: [],
      feats: [],
      spells: [],
      grantSources: {},
    };

    await Promise.all(owned.map(async (source) => {
      const sid = String(source.sourceId || '').toLowerCase().split(/[/:]/).at(-1).replace(/\.sqlite$/, '');
      const grantKey = sid === 'actions' || (sid.includes('actions') && !sid.includes('adventure') && !sid.includes('macro'))
        ? 'actions'
        : sid === 'spells'
          ? 'spells'
          : sid === 'feats'
            ? 'feats'
            : sid.includes('class-features')
              ? 'class-features'
              : null;
      if (grantKey) {
        if (!Array.isArray(out.grantSources[grantKey])) out.grantSources[grantKey] = [];
        if (String(source.sourceId).includes('sqlite') || String(source.sourceId).includes('packs-orc')) {
          out.grantSources[grantKey].unshift(source.sourceId);
        } else {
          out.grantSources[grantKey].push(source.sourceId);
        }
      }
      let cat = null;
      if (sid.includes('ancestries')) cat = 'ancestries';
      else if (sid.includes('heritages')) cat = 'heritages';
      else if (sid.includes('backgrounds')) cat = 'backgrounds';
      else if (sid.includes('classes') && !sid.includes('class-features')) cat = 'classes';
      else if (sid === 'feats') cat = 'feats';
      else if (sid === 'spells') cat = 'spells';

      if (!cat) return;

      try {
        const res = await api.get(`/compendium/sources/${encodeURIComponent(source.sourceId)}/entries`);
        const entries = (res?.entries ?? []).map((e) => ({
          id: `${source.sourceId}::${e.id}`,
          sourceId: source.sourceId,
          entryId: e.id,
          name: e.name,
          type: e.type,
          imgUrl: e.imgUrl,
        }));
        out[cat].push(...entries);
      } catch (err) {
        console.warn(`[PF2E Builder] Could not load ${source.sourceId}:`, err);
      }
    }));

    _builderPacksCache = out;
    return out;
  } catch (err) {
    console.error('[PF2E Builder] Could not load builder packs:', err);
    return { ancestries: [], heritages: [], backgrounds: [], classes: [], feats: [], grantSources: {} };
  }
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
    console.warn(`[PF2E Builder] Could not fetch full item ${itemRef.id}:`, err);
    return null;
  }
}

async function fetchBackgroundGrant({ uuid, skill }, sources) {
  const [, , pack, , entryId] = uuid?.split('.') ?? [];
  const key = { 'feats-srd': 'feats', actionspf2e: 'actions', 'spells-srd': 'spells', classfeatures: 'class-features' }[pack];
  const rawSrc = sources[key];
  const candidates = Array.isArray(rawSrc) ? rawSrc : (rawSrc ? [rawSrc] : []);
  let item = null;
  for (const sourceId of candidates) {
    item = await fetchFullItem({ sourceId, entryId });
    if (item?.name && item.type) break;
  }
  if (!item?.name || !item.type) throw new Error(`Missing background grant: ${uuid}`);
  if (skill) {
    item.data = {
      ...item.data,
      backgroundGrant: { skill },
    };
  }
  if (key === 'spells') {
    item.data = { ...item.data, traditions: ['divine'] };
  }
  return item;
}

export class Pf2eCharacterBuilderDialog extends LoomHandlebarsMixin(BaseWindow) {
  static DEFAULT_OPTIONS = {
    position: { width: 800, height: 680 },
  };

  static PARTS = {
    main: { template: '/marketplace/rulesets/pf2e/templates/character-builder.hbs' },
  };

  _step = 1;
  _search = '';
  _backgroundItem = null;
  _ancestryItem = null;
  _classItem = null;
  _attributeChoices = { alternateAncestry: false, ancestryBoosts: [], classKey: '', classSkill: '', freeBoosts: [] };
  _backgroundChoices = { boosts: [], skill: '', lore: '', blessing: '' };
  _finishing = false;
  _selections = {
    ancestry: null,
    heritage: null,
    background: null,
    classItem: null,
    trainedSkills: new Set(),
    feats: {},
    spells: new Set(),
  };

  constructor(props = {}) {
    super({
      ...props,
      id: `pf2e-builder-${props.actorId}`,
      title: localize('pf2e.builder.title', 'Criador de Personagem'),
      width: 800,
      height: 680,
      showFooter: false,
      resizable: true,
      allowOverflow: true,
      classes: ['pf2e-sheet', 'pf2e-builder-window-shell', 'pf2e-ui'],
    });
    this.actorId = props.actorId;
  }

  _searchFocused = false;

  get title() {
    return localize('pf2e.builder.title', 'Criador de Personagem');
  }

  _postRender() {
    if (typeof super._postRender === 'function') super._postRender();
    const searchIn = this.element?.querySelector('input.builder-search');
    if (searchIn) {
      searchIn.value = this._search || '';
      searchIn.oninput = (e) => {
        this._search = e.target.value;
        this._searchFocused = true;
        this.render();
      };
      if (this._searchFocused) {
        this._searchFocused = false;
        searchIn.focus();
        const len = searchIn.value.length;
        searchIn.setSelectionRange(len, len);
      }
    }
    for (const field of this.element?.querySelectorAll('[data-background-choice]') ?? []) {
      const choice = field.dataset.backgroundChoice;
      if (choice === 'lore' && field.tagName === 'INPUT') {
        field.oninput = () => { this._backgroundChoices.lore = field.value; };
        continue;
      }
      field.onchange = () => {
        if (choice === 'boost') {
          this._backgroundChoices.boosts[Number(field.dataset.index)] = field.value;
          this.render();
        } else {
          this._backgroundChoices[choice] = field.value;
        }
      };
    }
    for (const field of this.element?.querySelectorAll('[data-attribute-choice]') ?? []) {
      field.onchange = () => {
        const choice = field.dataset.attributeChoice;
        if (choice === 'alternateAncestry') {
          this._attributeChoices.alternateAncestry = field.checked;
          this._attributeChoices.ancestryBoosts = [];
        } else if (choice === 'ancestryBoost') {
          this._attributeChoices.ancestryBoosts[Number(field.dataset.index)] = field.value;
        } else {
          this._attributeChoices[choice] = field.value;
        }
        this.render();
      };
    }
  }

  _getTraining() {
    const benefits = getBackgroundBenefits(this._backgroundItem);
    const { boosts, skill } = this._backgroundChoices;
    const background = { boosts, skills: [...benefits.skills, ...(benefits.skillChoices.includes(skill) ? [skill] : [])] };
    const input = { ancestryItem: this._ancestryItem, classItem: this._classItem, background, ...this._attributeChoices };
    const preview = getLevelOneChoices(input);
    const trainedSkills = [...this._selections.trainedSkills].filter((key) => !preview.grantedSkills.has(key));
    return { ...getLevelOneChoices({ ...input, trainedSkills }), trainedSkills };
  }

  async _prepareContext() {
    const packs = await loadBuilderPacks();
    const query = this._search.toLowerCase().trim();

    const filterList = (list) => {
      if (!query) return list;
      return list.filter((item) => (item.name || '').toLowerCase().includes(query));
    };

    const ancestries = filterList(packs.ancestries).map((item) => ({
      ...item,
      selected: this._selections.ancestry?.id === item.id,
    }));

    let heritagesSource = packs.heritages;
    if (this._selections.ancestry?.name) {
      const aName = this._selections.ancestry.name.trim().toLowerCase();
      const aSlug = (this._selections.ancestry.data?.slug || this._selections.ancestry.system?.slug || aName).toLowerCase();
      const matching = [];
      const versatile = [];
      for (const h of heritagesSource) {
        const idxAnc = h.entryId && (h.entryId in HERITAGE_ANCESTRY_INDEX) ? HERITAGE_ANCESTRY_INDEX[h.entryId] : undefined;
        const hAnc = idxAnc !== undefined ? idxAnc : (h.data?.ancestry ?? h.system?.ancestry ?? null);
        if (hAnc) {
          const hAncName = (hAnc.name || '').trim().toLowerCase();
          const hAncSlug = (hAnc.slug || '').trim().toLowerCase();
          if (hAncName === aName || (aSlug && hAncSlug === aSlug)) {
            matching.push(h);
          }
        } else {
          // Versatile heritages (ancestry === null) are available to all ancestries
          versatile.push(h);
        }
      }
      heritagesSource = [...matching, ...versatile];
    }

    const heritages = filterList(heritagesSource).map((item) => ({
      ...item,
      selected: this._selections.heritage?.id === item.id,
    }));

    const backgrounds = filterList(packs.backgrounds).map((item) => ({
      ...item,
      selected: this._selections.background?.id === item.id,
    }));

    const classes = filterList(packs.classes).map((item) => ({
      ...item,
      selected: this._selections.classItem?.id === item.id,
    }));

    const selectedAncSlug = (this._selections.ancestry?.data?.slug || this._selections.ancestry?.system?.slug || this._selections.ancestry?.name || '').trim().toLowerCase();
    const selectedHerSlug = (this._selections.heritage?.data?.slug || this._selections.heritage?.system?.slug || this._selections.heritage?.name || '').trim().toLowerCase();
    const selectedClassSlug = (this._selections.classItem?.data?.slug || this._selections.classItem?.system?.slug || this._selections.classItem?.name || '').trim().toLowerCase();

    const ancestryFeats = [];
    const classFeats = [];
    for (const f of packs.feats) {
      const idx = f.entryId ? LEVEL1_FEAT_INDEX[f.entryId] : null;
      if (!idx) continue; // Only level <= 1 feats from the builder index

      const cat = idx.category;
      const traitSet = new Set(idx.traits);

      if (cat === 'class') {
        if (!selectedClassSlug || traitSet.has(selectedClassSlug)) classFeats.push(f);
      } else if (cat === 'ancestry') {
        if (!selectedAncSlug || traitSet.has(selectedAncSlug) || (selectedHerSlug && traitSet.has(selectedHerSlug))) {
          ancestryFeats.push(f);
        }
      }
    }

    // Everyone starts with an ancestry feat; most martial classes with a class feat too
    const featSlots = [
      { slot: 'ancestry', label: localize('pf2e.featCategories.ancestry', 'Ancestry Feat'), list: ancestryFeats },
      ...(CLASSES_WITH_LEVEL_1_FEAT.has(selectedClassSlug) ? [{ slot: 'class', label: localize('pf2e.featCategories.class', 'Class Feat'), list: classFeats }] : []),
    ].map(({ slot, label, list }) => ({
      label,
      feats: filterList(list).slice(0, 120).map((item) => ({ ...item, slot, selected: this._selections.feats[slot]?.id === item.id })),
    }));

    const casterSpec = CASTER_SPECS[selectedClassSlug] || null;
    const isCaster = Boolean(casterSpec);
    const maxStep = isCaster ? 8 : 7;

    const cantrips = [];
    const rank1Spells = [];
    let selectedCantripCount = 0;
    let selectedRank1Count = 0;
    if (isCaster) {
      const tradFilter = casterSpec.tradition;
      for (const s of packs.spells) {
        const idx = s.entryId ? LEVEL1_SPELL_INDEX[s.entryId] : null;
        if (!idx) continue;
        if (tradFilter && !idx.traditions.includes(tradFilter)) continue;
        const isSelected = this._selections.spells.has(s.id);
        if (isSelected) {
          if (idx.isCantrip) selectedCantripCount++;
          else selectedRank1Count++;
        }
        if (query && !(s.name || '').toLowerCase().includes(query)) continue;
        const entry = {
          ...s,
          selected: isSelected,
        };
        if (idx.isCantrip) {
          if (cantrips.length < 80) cantrips.push(entry);
        } else if (rank1Spells.length < 80) {
          rank1Spells.push(entry);
        }
      }
    }

    const benefits = getBackgroundBenefits(this._backgroundItem);
    const choices = this._backgroundChoices;
    const backgroundBoosts = benefits.boosts.map((allowed, index) => ({
      index,
      label: this._backgroundItem?.name === 'Amnesiac' && index === 2
        ? localize('pf2e.builder.gmBoost', 'Attribute boost chosen by the GM')
        : this._backgroundItem?.name === 'Raised by Belief' && index === 0
          ? localize('pf2e.builder.divineBoost', 'Attribute boost granted by your deity')
          : localize('pf2e.builder.backgroundBoost', 'Background attribute boost {index}', { index: index + 1 }),
      options: allowed.map((value) => ({
        value,
        label: localize(`pf2e.attributes.${value}`, value),
        selected: choices.boosts[index] === value,
        disabled: choices.boosts.some((other, position) => position !== index && other === value),
      })),
    }));
    const skillLabel = (skill) => localize(`pf2e.skills.${skill}`, skill);
    const training = this._getTraining();
    const attributeLabel = (key) => localize(`pf2e.attributes.${key}`, key.toUpperCase());
    const ancestry = getAncestryAttributes(this._ancestryItem, this._attributeChoices.alternateAncestry);
    const freeBoosts = this._attributeChoices.freeBoosts;
    const attributes = ATTRIBUTE_KEYS.map((k) => ({
        key: k,
        label: attributeLabel(k),
        modFmt: fmtMod(training.attributes[k]),
        hasFreeBoost: freeBoosts.includes(k),
        cannotAddBoost: freeBoosts.length >= 4 || training.attributes[k] >= 4,
    }));

    const skills = Object.keys(SKILL_ABILITIES).map((k) => ({
      key: k,
      label: skillLabel(k),
      trained: training.grantedSkills.has(k) || training.trainedSkills.includes(k),
      granted: training.grantedSkills.has(k),
      disabled: training.grantedSkills.has(k) || (!training.trainedSkills.includes(k)
        && (!training.classValid || training.trainedSkills.length >= training.maxSkillChoices)),
    }));

    return {
      step: this._step,
      maxStep,
      isCaster,
      casterSpec,
      cantrips,
      rank1Spells,
      selectedCantripCount,
      selectedRank1Count,
      maxCantrips: casterSpec?.cantrips ?? 0,
      maxRank1: casterSpec?.rank1 ?? 0,
      selectedSpellCount: this._selections.spells.size,
      ancestries,
      heritages,
      backgrounds,
      classes,
      featSlots,
      attributes,
      skills,
      classItem: this._classItem,
      ancestryItem: this._ancestryItem,
      alternateAncestry: this._attributeChoices.alternateAncestry,
      ancestryFlaws: ancestry.flaws.map(attributeLabel).join(', '),
      ancestryBoosts: ancestry.boosts.map((allowed, index) => ({
        index,
        fixed: allowed.length === 1 ? attributeLabel(allowed[0]) : '',
        options: allowed.map((value) => ({
          value,
          label: attributeLabel(value),
          selected: training.ancestrySelections[index] === value,
          disabled: training.ancestrySelections.some((other, position) => position !== index && other === value),
        })),
      })),
      fixedClassKey: training.classKeys.length === 1 ? attributeLabel(training.classKeys[0]) : '',
      classKeys: training.classKeys.map((value) => ({ value, label: attributeLabel(value), selected: training.keyAttribute === value })),
      fighterSkills: training.fighterSkills.map((value) => ({
        value, label: skillLabel(value), selected: this._attributeChoices.classSkill === value,
      })),
      freeBoostCount: freeBoosts.length,
      skillCount: training.trainedSkills.length,
      maxSkillChoices: training.maxSkillChoices,
      backgroundItem: this._backgroundItem,
      backgroundBoosts,
      backgroundSkills: benefits.skills.map(skillLabel).join(', '),
      backgroundSkillOptions: benefits.skillChoices.map((value) => ({
        value, label: skillLabel(value), selected: choices.skill === value,
      })),
      fixedBackgroundLore: benefits.lore.length === 1 ? benefits.lore[0] : '',
      backgroundLoreOptions: benefits.lore.length > 1 ? benefits.lore.map((value) => ({
        value, selected: choices.lore === value,
      })) : [],
      needsCustomLore: benefits.needsCustomLore,
      loreName: choices.lore,
      choosesBlessing: this._backgroundItem?.name === 'Blessed',
      guidanceSelected: choices.blessing === 'guidance',
      gmBlessingSelected: choices.blessing === 'gm',
    };
  }

  async onAction(action, id, target) {
    if (action === 'goto-step') {
      const targetStep = Number(target?.dataset?.step || id);
      if (Number.isFinite(targetStep) && targetStep >= 1 && targetStep <= 8) {
        this._step = targetStep;
        this._search = '';
        this.render();
      }
      return;
    }

    if (action === 'prev-step') {
      this._step = Math.max(1, this._step - 1);
      this._search = '';
      this.render();
      return;
    }

    if (action === 'next-step') {
      const cSlug = (this._selections.classItem?.data?.slug || this._selections.classItem?.system?.slug || this._selections.classItem?.name || '').trim().toLowerCase();
      const maxStep = CASTER_SPECS[cSlug] ? 8 : 7;
      this._step = Math.min(maxStep, this._step + 1);
      this._search = '';
      this.render();
      return;
    }

    if (action === 'select-ancestry') {
      const packs = await loadBuilderPacks();
      const found = packs.ancestries.find((i) => i.id === id);
      if (!found || found.id === this._selections.ancestry?.id) return;
      this._selections.ancestry = found;
      this._selections.heritage = null;
      this._selections.feats.ancestry = null;
      this._ancestryItem = null;
      this._attributeChoices.ancestryBoosts = [];
      const item = await fetchFullItem(found);
      if (this._selections.ancestry?.id !== found.id) return;
      this._ancestryItem = item;
      if (!item) this._selections.ancestry = null;
      this.render();
      return;
    }

    if (action === 'select-heritage') {
      const packs = await loadBuilderPacks();
      const found = packs.heritages.find((i) => i.id === id);
      if (found) this._selections.heritage = found;
      this.render();
      return;
    }

    if (action === 'select-background') {
      const packs = await loadBuilderPacks();
      const found = packs.backgrounds.find((i) => i.id === id);
      if (!found || found.id === this._selections.background?.id) return;
      this._selections.background = found;
      this._backgroundItem = null;
      this._backgroundChoices = { boosts: [], skill: '', lore: '', blessing: '' };
      const item = await fetchFullItem(found);
      if (this._selections.background?.id !== found.id) return;
      this._backgroundItem = item;
      if (!item) {
        this._selections.background = null;
        window.Loom?.showToast?.(localize('pf2e.builder.backgroundLoadError'), 'error');
      }
      this.render();
      return;
    }

    if (action === 'select-class') {
      const packs = await loadBuilderPacks();
      const found = packs.classes.find((i) => i.id === id);
      if (!found || found.id === this._selections.classItem?.id) return;
      this._selections.classItem = found;
      this._selections.feats.class = null;
      this._selections.spells = new Set();
      this._classItem = null;
      this._attributeChoices.classKey = '';
      this._attributeChoices.classSkill = '';
      const item = await fetchFullItem(found);
      if (this._selections.classItem?.id !== found.id) return;
      this._classItem = item;
      if (!item) this._selections.classItem = null;
      this.render();
      return;
    }

    if (action === 'attr-inc') {
      const key = target?.dataset?.key || id;
      const free = this._attributeChoices.freeBoosts;
      if (ATTRIBUTE_KEYS.includes(key) && !free.includes(key) && free.length < 4
        && this._getTraining().attributes[key] < 4) {
        free.push(key);
        this.render();
      }
      return;
    }

    if (action === 'attr-dec') {
      const key = target?.dataset?.key || id;
      this._attributeChoices.freeBoosts = this._attributeChoices.freeBoosts.filter((value) => value !== key);
      this.render();
      return;
    }

    if (action === 'toggle-skill') {
      const key = target?.dataset?.key || id;
      const training = this._getTraining();
      if (!Object.hasOwn(SKILL_ABILITIES, key) || training.grantedSkills.has(key)) return;
      if (this._selections.trainedSkills.has(key)) {
        this._selections.trainedSkills.delete(key);
      } else if (training.classValid && training.trainedSkills.length < training.maxSkillChoices) {
        this._selections.trainedSkills.add(key);
      }
      this.render();
      return;
    }

    if (action === 'select-feat') {
      const packs = await loadBuilderPacks();
      const found = packs.feats.find((i) => i.id === id);
      const slot = target?.dataset?.slot || 'ancestry';
      if (found) this._selections.feats[slot] = this._selections.feats[slot]?.id === found.id ? null : found;
      this.render();
      return;
    }

    if (action === 'toggle-spell') {
      if (!id) return;
      if (this._selections.spells.has(id)) {
        this._selections.spells.delete(id);
      } else {
        const cSlug = (this._selections.classItem?.data?.slug || this._selections.classItem?.system?.slug || this._selections.classItem?.name || '').trim().toLowerCase();
        const spec = CASTER_SPECS[cSlug];
        const entryId = id.includes('::') ? id.split('::').pop() : id;
        const isCantrip = Boolean(LEVEL1_SPELL_INDEX[entryId]?.isCantrip);
        if (spec) {
          let curCantrips = 0;
          let curRank1 = 0;
          for (const sid of this._selections.spells) {
            const se = sid.includes('::') ? sid.split('::').pop() : sid;
            if (LEVEL1_SPELL_INDEX[se]?.isCantrip) curCantrips++;
            else curRank1++;
          }
          if (isCantrip && curCantrips >= spec.cantrips) {
            window.Loom?.showToast?.(`Limite de ${spec.cantrips} truques atingido.`, 'info');
            return;
          }
          if (!isCantrip && curRank1 >= spec.rank1) {
            window.Loom?.showToast?.(`Limite de ${spec.rank1} magia(s) de 1º grau atingido.`, 'info');
            return;
          }
        }
        this._selections.spells.add(id);
      }
      this.render();
      return;
    }

    if (action === 'finish-builder' && !this._finishing) {
      this._finishing = true;
      try {
        await this._finishCreation();
      } finally {
        this._finishing = false;
      }
      return;
    }

    if (typeof super.onAction === 'function') super.onAction(action, id, target);
  }

  async _finishCreation() {
    if (!this.actorId) return;
    const notify = (key, type) => window.Loom?.showToast?.(localize(key), type);
    const backgroundItem = this._backgroundItem;
    const background = resolveBackgroundChoices(backgroundItem, this._backgroundChoices);
    const blessing = this._backgroundChoices.blessing;
    if (!backgroundItem || !background || (backgroundItem.name === 'Blessed' && !blessing)) {
      this._step = 3;
      this.render();
      notify('pf2e.builder.backgroundChoicesMissing', 'error');
      return;
    }
    const training = this._getTraining();
    const invalidStep = !this._ancestryItem ? [1, 'ancestryRequired']
      : !this._classItem ? [4, 'classRequired']
      : (!training.ancestryValid || !training.classValid || !training.freeBoostsValid) ? [5, 'attributeChoicesMissing']
      : !training.skillsValid ? [6, 'skillChoicesMissing']
      : null;
    if (invalidStep) {
      this._step = invalidStep[0];
      this._search = '';
      this.render();
      notify(`pf2e.builder.${invalidStep[1]}`, 'error');
      return;
    }
    let backgroundGrants = [];
    try {
      if (backgroundItem && background) {
        const { grantSources } = await loadBuilderPacks();
        const grants = [...background.grants];
        if (blessing === 'guidance') {
          grants.push({ uuid: 'Compendium.pf2e.spells-srd.Item.izcxFQFwf3woCnFs' });
        }
        backgroundGrants = await Promise.all(grants.map((grant) => fetchBackgroundGrant(grant, grantSources)));
      }
    } catch (err) {
      console.warn('[PF2E Builder] Could not load background grants:', err);
      notify('pf2e.builder.backgroundLoadError', 'error');
      return;
    }

    // Fetch full data for each chosen item
    const ancestryItem = this._ancestryItem;
    const heritageItem = await fetchFullItem(this._selections.heritage);
    const classItem = this._classItem;
    const featItems = (await Promise.all(Object.values(this._selections.feats).map((ref) => fetchFullItem(ref)))).filter(Boolean);
    const { spells: spellPackList = [], grantSources = {} } = await loadBuilderPacks();
    const chosenSpells = await Promise.all(
      Array.from(this._selections.spells)
        .map((sid) => spellPackList.find((s) => s.id === sid))
        .filter(Boolean)
        .map((s) => fetchFullItem(s))
    );

    const classFeatureEntries = Object.values(classItem?.system?.items || classItem?.data?.items || {})
      .filter((entry) => Number(entry?.level) <= 1 && entry?.uuid);
    const classFeatures = (await Promise.all(
      classFeatureEntries.map((entry) => fetchBackgroundGrant({ uuid: entry.uuid }, grantSources).catch(() => null))
    )).filter(Boolean);

    // Read actor systemData right before applying
    let actor;
    try {
      actor = await api.get(`/actors/${this.actorId}?populate=true`);
    } catch (err) {
      console.error('[PF2E Builder] Could not load actor:', err);
      notify('pf2e.builder.creationError', 'error');
      return;
    }

    const { systemData, itemsToCreate } = buildInitialCharacter(actor?.systemData, {
      ancestryItem,
      heritageItem,
      backgroundItem,
      classItem,
      featItems,
      levelOne: training,
      trainedSkills: training.trainedSkills,
      backgroundChoices: background,
      backgroundGrants,
    });

    for (const cf of classFeatures) {
      if (itemsToCreate.some((it) => it.type === cf.type && it.name === cf.name)) continue;
      itemsToCreate.push({
        name: cf.name,
        type: cf.type,
        imgUrl: cf.imgUrl || '',
        data: cf.data || {},
      });
    }

    for (const sp of chosenSpells) {
      if (!sp) continue;
      itemsToCreate.push({
        name: sp.name,
        type: 'spell',
        imgUrl: sp.imgUrl || '',
        data: sp.data || {},
      });
    }

    // Create the items on the actor (embedded route avoids creating world-sidebar items)
    const existingItems = Array.isArray(actor.items) ? actor.items : (actor.items?.contents ?? []);
    const allGrantUuids = [];
    const actorContext = { ...actor, systemData, items: [...existingItems] };
    try {
      for (const item of itemsToCreate) {
        if (existingItems.some((existing) => existing.type === item.type && existing.name === item.name)) continue;
        let itemData = item.data || {};
        if (['feat', 'action', 'class', 'ancestry', 'heritage'].includes(item.type)) {
          const resolved = await resolveItemChoices(actorContext, { name: item.name, type: item.type, data: itemData });
          if (!resolved.cancelled) {
            itemData = resolved.data;
            for (const u of resolved.grantUuids) {
              if (!allGrantUuids.includes(u)) allGrantUuids.push(u);
            }
          }
        }
        await api.post(`/actors/${this.actorId}/items`, {
          name: item.name,
          type: item.type,
          imgUrl: item.imgUrl || '',
          data: itemData,
        });
        actorContext.items.push({ name: item.name, type: item.type, data: itemData });
      }
      await api.put(`/actors/${this.actorId}`, { systemData });
      await applyCompendiumGrants(this.actorId, allGrantUuids, 0);
      window.Loom?.showToast?.(localize('pf2e.builder.success', 'Character created successfully!'), 'success');
      void sendChatCard(actor, {
        name: actor.name || 'PF2E',
        glyph: '✦',
        type: localize('pf2e.builder.title', 'Character Builder'),
        desc: `${localize('pf2e.builder.success', 'Character created successfully!')} (${classItem?.name || 'Adventurer'})`,
      });
    } catch (err) {
      console.error('[PF2E Builder] Could not save actor:', err);
      notify('pf2e.builder.creationError', 'error');
      return;
    }

    // Reload actor sheet if open
    const sheet = windowManager?.get?.(`actor-sheet-${this.actorId}`);
    try {
      if (sheet?._reloadDocument) await sheet._reloadDocument();
    } catch (err) {
      console.warn('[PF2E Builder] Character created but sheet refresh failed:', err);
    }

    windowManager.close(`pf2e-builder-${this.actorId}`);
  }

  static open(actorId) {
    if (!actorId) return;
    windowManager.open(`pf2e-builder-${actorId}`, Pf2eCharacterBuilderDialog, { actorId });
  }
}
