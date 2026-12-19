// PF2E — scripts/item-tooltips.mjs
// Rich item tooltips for Character Builder cards, character sheets, sidebar, and compendiums.
import { api } from '/_loom/sdk/index.js';
import { resolveItemIcon } from './item-icons.mjs';

const _tipCache = new Map();
let registered = false;
let tipEl = null;
let hoverTimer = null;
let activeAnchor = null;

function escapeHtml(str) {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function stripTags(html) {
  return String(html || '')
    .replace(/@UUID\[[^\]]+\]\{([^}]+)\}/g, '$1')
    .replace(/@(?:UUID|Check|Damage|Template)\[[^\]]+\]/g, '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function renderTipCard(item) {
  if (!item) return null;
  const sys = item.data || item.system || {};
  const name = item.name || 'Item';
  const imgUrl = resolveItemIcon(item);
  const level = sys.level?.value ?? sys.level;
  const typeLabel = item.type ? String(item.type).toUpperCase() : '';
  const rawTraits = Array.isArray(sys.traits?.value)
    ? sys.traits.value
    : (Array.isArray(sys.traits) ? sys.traits : []);
  const traits = rawTraits.slice(0, 6).map((t) => `<span class="pf2e-tip-trait">${escapeHtml(t)}</span>`).join('');
  const rawDesc = sys.description?.value ?? sys.description ?? '';
  const cleanDesc = stripTags(rawDesc).slice(0, 380);
  const metaParts = [];
  if (typeLabel) metaParts.push(typeLabel);
  if (level !== undefined && level !== null && level !== '') metaParts.push(`Nv ${level}`);

  return `
    <div class="pf2e-item-tip">
      <div class="pf2e-item-tip__head">
        ${imgUrl ? `<img class="pf2e-item-tip__img" src="${escapeHtml(imgUrl)}" alt="" />` : ''}
        <div class="pf2e-item-tip__title-wrap">
          <div class="pf2e-item-tip__title">${escapeHtml(name)}</div>
          ${metaParts.length ? `<div class="pf2e-item-tip__meta">${escapeHtml(metaParts.join(' · '))}</div>` : ''}
        </div>
      </div>
      ${traits ? `<div class="pf2e-item-tip__traits">${traits}</div>` : ''}
      ${cleanDesc ? `<div class="pf2e-item-tip__desc">${escapeHtml(cleanDesc)}${stripTags(rawDesc).length > 380 ? '…' : ''}</div>` : ''}
    </div>
  `.trim();
}

async function fetchTooltipItem(anchor) {
  let id = anchor?.dataset?.tooltipId || anchor?.dataset?.entryId || anchor?.dataset?.itemId || anchor?.dataset?.id;
  if (!id) return null;

  let source = anchor.dataset.tooltipSource || '';
  let pack = anchor.dataset.tooltipPack || '';
  if (!source && id.includes('::')) {
    const sep = id.lastIndexOf('::');
    source = 'source';
    pack = id.slice(0, sep);
    id = id.slice(sep + 2);
  } else if (!source) {
    const windowEl = anchor.closest('.loom-window');
    const windowId = windowEl?.id ?? '';
    if (windowId.startsWith('compendium-source-')) {
      source = 'source';
      pack = windowId.slice('compendium-source-'.length);
    } else if (windowId.startsWith('compendium-pack-')) {
      source = 'pack';
      pack = windowId.slice('compendium-pack-'.length);
    }
  }

  const cacheKey = `${source || 'item'}:${pack}:${id}`;
  if (_tipCache.has(cacheKey)) return _tipCache.get(cacheKey);

  let item = null;
  if (source === 'source') {
    item = await api.get(`/compendium/sources/${encodeURIComponent(pack)}/entries/${encodeURIComponent(id)}`);
  } else if (source === 'pack') {
    const packObj = await api.get(`/compendium/${encodeURIComponent(pack)}`);
    item = packObj?.entries?.find((entry) => entry.id === id) || null;
  } else {
    item = await api.get(`/items/${encodeURIComponent(id)}`);
  }

  if (item) {
    if (_tipCache.size > 200) _tipCache.clear();
    _tipCache.set(cacheKey, item);
    // Items on a sheet can be edited at any time; compendium entries cannot.
    if (!source) setTimeout(() => _tipCache.delete(cacheKey), 5000);
  }
  return item;
}

function ensureTipEl() {
  if (tipEl && document.body.contains(tipEl)) return tipEl;
  tipEl = document.createElement('div');
  tipEl.className = 'pf2e-floating-tooltip';
  tipEl.setAttribute('role', 'tooltip');
  tipEl.hidden = true;
  tipEl.style.display = 'none';
  document.body.appendChild(tipEl);
  return tipEl;
}

function hideTip() {
  clearTimeout(hoverTimer);
  activeAnchor = null;
  if (tipEl) {
    tipEl.hidden = true;
    tipEl.style.display = 'none';
  }
}

function positionTip(anchor) {
  const el = ensureTipEl();
  el.hidden = false;
  el.style.display = 'block';
  const r = anchor.getBoundingClientRect();
  const w = el.offsetWidth || 320;
  const h = el.offsetHeight || 140;
  let left = r.right + 10;
  if (left + w > window.innerWidth - 8) {
    left = Math.max(8, r.left - w - 10);
  }
  const top = Math.min(Math.max(8, r.top), window.innerHeight - h - 8);
  el.style.left = `${left}px`;
  el.style.top = `${top}px`;
}

// Whole rows on the sheets (spells, prepared slots, actions, strikes, feats, inventory) and compendium entries
const ANCHORS = [
  '.builder-card[data-id]', '.cp-entry-row', '[data-entity-type="item"][data-id]',
  ...['.tat-actionrow', '.pf2e-prepared-slot-card', '.pf2e-action-item-card', '.tat-strike', '.pf2e-feat-card', '.pf2e-inv-row'].map((row) => `${row}[data-id]:not([data-id="__unarmed__"])`),
].join(', ');

export function registerItemTooltips() {
  if (registered || typeof window === 'undefined' || typeof document === 'undefined') return;
  registered = true;

  document.addEventListener('pointerover', (event) => {
    const target = event.target instanceof Element ? event.target : null;
    if (!target) return;
    const anchor = target.closest(ANCHORS);
    if (!anchor || anchor === activeAnchor) return;

    clearTimeout(hoverTimer);
    activeAnchor = anchor;
    hoverTimer = setTimeout(async () => {
      if (activeAnchor !== anchor) return;
      const fallbackName = anchor.querySelector('strong, .cp-entry-name, .item-name')?.textContent?.trim();
      const fallbackImg = anchor.querySelector('img')?.getAttribute('src') || '';
      if (fallbackName) {
        const el = ensureTipEl();
        el.innerHTML = renderTipCard({ name: fallbackName, imgUrl: fallbackImg, data: {} });
        positionTip(anchor);
      }
      try {
        const item = await fetchTooltipItem(anchor);
        if (activeAnchor !== anchor || !item) return;
        const html = renderTipCard(item);
        if (!html) return;
        const el = ensureTipEl();
        el.innerHTML = html;
        positionTip(anchor);
      } catch (err) {
        console.warn('[PF2E Tooltips] Failed to load item:', err);
      }
    }, 150);
  }, true);

  document.addEventListener('pointerout', (event) => {
    if (!activeAnchor) return;
    const related = event.relatedTarget instanceof Element ? event.relatedTarget : null;
    if (related && activeAnchor.contains(related)) return;
    const leftAnchor = event.target instanceof Element ? event.target.closest(ANCHORS) : null;
    if (leftAnchor === activeAnchor) hideTip();
  }, true);

  document.addEventListener('pointerdown', hideTip, true);
  window.addEventListener('scroll', hideTip, true);
}
