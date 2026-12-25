// PF2E — scripts/vehicle-sheet.mjs
// Ficha de Veículo (Veículos terrestres, aquáticos e aéreos).
// Propulsão, tripulação, passageiros, carga, dureza, limiar de quebra e teste de colisão.
import { LoomHandlebarsMixin, LoomActorSheet, api } from '/_loom/sdk/index.js';
import { loadHolder, setPathValue, resolveActorPortrait } from './utils.mjs';
import { SKILL_ABILITIES } from './config.mjs';
import { selectedTokenIds } from './battlefield.mjs';
import { chooseFrom } from './eidolon.mjs';
import { rollCheck, rollSkill } from './roll-engine.mjs';
import { prepareActorRow } from './prepare-data.mjs';
import { actionRow, documentItems, runItemRow, strikeRow } from './npc-sheet.mjs';
import { localize } from './i18n.mjs';

function num(v) {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

export class Pf2eVehicleSheet extends LoomHandlebarsMixin(LoomActorSheet) {
  static DEFAULT_OPTIONS = { position: { width: 620, height: 720 } };

  _formSaveTimer;
  _pendingFields = new Map();
  _focusedField = null;

  constructor(props) {
    super({
      ...props,
      id: props.id || `actor-sheet-${props.actorId}`,
      documentId: props.actorId,
      title: (props.title && props.title !== 'undefined') ? props.title : localize('pf2e.vehicle.title', 'PF2e Vehicle'),
      showFooter: false,
      resizable: true,
      allowOverflow: true,
      classes: ['pf2e-sheet', 'pf2e-vehicle-sheet', 'pf2e-ui'],
    });
  }

  static PARTS = { main: { template: '/marketplace/rulesets/pf2e/templates/vehicle-sheet.hbs' } };

  get title() {
    const n = this.document?.name;
    return (n && n !== 'undefined') ? n : localize('pf2e.vehicle.title', 'PF2e Vehicle');
  }

  get apiRoute() { return this._apiRouteOverride ?? '/actors'; }

  async _prepareContext() {
    const doc = this.document || {};
    const sd = doc.systemData || doc.data || {};

    const level = num(sd.level ?? sd.details?.level?.value) || 1;
    const hpObj = sd.hp || sd.attributes?.hp || {};
    const hpVal = num(hpObj.value ?? hpObj.max ?? 20);
    const hpMax = num(hpObj.max) || 20;
    const bt = num(hpObj.brokenThreshold) || Math.floor(hpMax / 2);
    const hpPct = hpMax > 0 ? Math.max(0, Math.min(100, Math.round((hpVal / hpMax) * 100))) : 0;

    const items = documentItems(doc);
    const weapons = items.filter((i) => i.type === 'melee').map((i) => strikeRow(prepareActorRow({ ...doc, systemData: sd, items }), i));
    const actionItems = items.filter((i) => i.type === 'action').map(actionRow);

    return {
      weapons,
      actionItems,
      hasRows: weapons.length + actionItems.length > 0,
      name: (doc.name && doc.name !== 'undefined') ? doc.name : '',
      avatarUrl: resolveActorPortrait(doc),
      level,
      price: sd.price || (sd.details?.price !== undefined ? `${sd.details.price} PO` : ''),
      size: String(sd.size || sd.traits?.size?.value || 'huge').toUpperCase(),
      crew: sd.crew || sd.details?.crew || '1',
      passengers: num(sd.passengers ?? sd.details?.passengers),
      cargo: num(sd.cargo),
      piloting: {
        check: sd.piloting?.check || sd.details?.pilotingCheck || '',
        dc: num(sd.piloting?.dc) || 15,
      },
      ac: num(sd.ac ?? sd.attributes?.ac?.value) || 10,
      hardness: num(sd.hardness ?? sd.attributes?.hardness) || 5,
      hp: { value: hpVal, max: hpMax, brokenThreshold: bt, pct: hpPct, broken: hpVal <= bt },
      speed: {
        type: sd.speed?.type || 'wind',
        value: typeof sd.speed === 'object' ? (num(sd.speed?.value) || 20) : (sd.speed || sd.details?.speed || 20),
      },
      collision: {
        dc: num(sd.collision?.dc ?? sd.attributes?.collisionDC?.value) || 15,
        damage: sd.collision?.damage || sd.attributes?.collisionDamage?.value || '2d6',
      },
      immunities: sd.immunities || '',
      description: sd.description || sd.details?.description || '',
    };
  }

  async mount() {
    await super.mount?.();
    if (!this.element) return;

    this.element.addEventListener('input', (e) => this._onFieldChange(e));
    this.element.addEventListener('change', (e) => this._onFieldChange(e));
  }

  _onFieldChange(event) {
    const el = event.target;
    if (!el || !el.name) return;
    const name = el.name;
    const value = el.type === 'checkbox' ? el.checked : (el.type === 'number' ? (el.value === '' ? null : Number(el.value)) : el.value);

    this._pendingFields.set(name, value);
    clearTimeout(this._formSaveTimer);
    this._formSaveTimer = setTimeout(() => void this._flushFormChanges(), 250);
  }

  async _flushFormChanges() {
    if (this._pendingFields.size === 0) return;
    const pending = new Map(this._pendingFields);
    this._pendingFields.clear();

    const currentDoc = this.document;
    if (!currentDoc) return;
    const actorId = currentDoc.id;
    const worldId = currentDoc.worldId;

    const baseUpdate = {};
    const nextSystemData = JSON.parse(JSON.stringify(currentDoc.systemData || currentDoc.data || {}));

    for (const [key, value] of pending.entries()) {
      if (key.startsWith('sd:')) {
        setPathValue(nextSystemData, key.slice(3), value);
      } else {
        setPathValue(baseUpdate, key, value);
      }
    }

    try {
      await api.put(`${this.apiRoute}/${actorId}`, {
        worldId,
        ...baseUpdate,
        systemData: nextSystemData,
      });
      await this._reloadDocument();
    } catch (err) {
      console.error('Failed to save vehicle form changes:', err);
    }
  }

  async _reloadDocument() {
    if (!this.document?.id) return;
    try {
      const updated = await api.get(`${this.apiRoute}/${this.document.id}${this._apiRouteOverride ? '' : '?populate=true'}`);
      if (updated) {
        if (updated.data && !updated.systemData) updated.systemData = updated.data;
        this.document = updated;
        this.render?.();
      }
    } catch (err) {
      console.error('Failed to reload vehicle document:', err);
    }
  }

  /** The driver rolls: the selected token's character, with one of the skills the vehicle accepts ("Arcana (DC 22)"). */
  async _rollPiloting() {
    const sd = this.document?.systemData || {};
    const fallback = num(sd.piloting?.dc) || 15;
    const text = String(sd.piloting?.check || sd.details?.pilotingCheck || '');
    const options = [...text.matchAll(/([A-Za-z][A-Za-z' ]*?)\s*\(DC (\d+)\)/g)].map(([, name, dc]) => ({ name: name.replace(/^or /i, '').trim(), dc: Number(dc) }));
    const tokenId = selectedTokenIds()[0];
    const driver = tokenId ? (await loadHolder(tokenId).catch(() => null))?.holder : null;
    if (!driver || driver.type === 'vehicle') {
      window.Loom?.showToast?.(localize('pf2e.vehicle.selectDriver', 'Select the token of whoever is driving.'), 'warning');
      return;
    }
    const labels = options.map((o) => `${o.name} (${localize('pf2e.rolls.dc', 'DC')} ${o.dc})`);
    const picked = options.length > 1 ? options[labels.indexOf(await chooseFrom(localize('pf2e.vehicle.pilotingCheck', 'Piloting Check'), labels))] : options[0] ?? { name: '', dc: fallback };
    if (!picked) return;
    const skill = Object.keys(SKILL_ABILITIES).find((k) => k === picked.name.toLowerCase());
    const lore = (driver.systemData?.lore || []).find((l) => /pilot|driving|sailing/i.test(l?.name || '') || (picked.name && picked.name.toLowerCase().startsWith(String(l?.name).toLowerCase())));
    const label = `${localize('pf2e.vehicle.pilotingCheck', 'Piloting Check')} (${picked.name || localize('pf2e.skills.lore', 'Lore')})`;
    if (skill) await rollSkill(driver, skill, { label, dc: picked.dc });
    else if (lore) await rollSkill(driver, `lore:${lore.name}`, { label, dc: picked.dc });
    // Untrained in the Lore: Intelligence alone
    else await rollCheck(driver, { label, modifier: num(driver.systemData?.abilities?.int?.value), dc: picked.dc });
  }

  async onAction(action, id, target) {
    if (await runItemRow(this.document, action, id, target)) return;
    if (action === 'pick-portrait') {
      window.Loom?.openAssetPicker?.({
        type: 'image',
        current: this.document?.avatarUrl,
        onSelect: async (path) => {
          await api.put(`${this.apiRoute}/${this.document.id}`, { avatarUrl: path });
          await this._reloadDocument();
        },
      });
      return;
    }

    if (action === 'roll-piloting') {
      await this._rollPiloting();
      return;
    }

    if (action === 'roll-collision') {
      const sd = this.document?.systemData || {};
      const formula = String(sd.collision?.damage || sd.attributes?.collisionDamage?.value || '2d6');
      // The targets halve or avoid it with a basic Reflex save against the collision DC
      window.Loom?.dispatchRoll?.({
        formula,
        actorId: this.document.id,
        mode: 'public',
        meta: { label: localize('pf2e.vehicle.collisionDamage', 'Collision Damage'), system: 'pf2e', rollType: 'damage', damageType: 'bludgeoning' },
      });
      return;
    }
  }
}
