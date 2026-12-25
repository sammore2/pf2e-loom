// Puts the attacks, abilities, spells and gear of every creature, hazard and vehicle into the packs the ruleset registers.
// They go in `data.embeddedItems`; scripts/creature-items.mjs turns them into real items once the actor exists.
// Run it after scrub-setting-text.mjs, which rewrites packs-orc from packs.
//
// Usage: node tools/build-creature-items.mjs <packs folder of the json-assets.zip of a foundryvtt/pf2e release>
import { existsSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { normalizeItemData } from '../scripts/utils.mjs';
import { scrubText } from './scrub-setting-text.mjs';

const PACKS = ['pathfinder-monster-core', 'pathfinder-monster-core-2', 'pathfinder-npc-core', 'hazards', 'vehicles'];
const GEAR = new Set(['weapon', 'armor', 'shield', 'equipment', 'consumable', 'ammo', 'backpack', 'treasure']);
const words = (slug) => String(slug).split('-').map((w) => w[0].toUpperCase() + w.slice(1)).join(' ');

/** Glossary abilities only hold `@Localize[key]`: the text goes in its place. */
const withText = (html, strings) => String(html || '').replace(/@Localize\[([^\]]+)\]/g, (_, key) => key.split('.').reduce((at, part) => at?.[part], strings) ?? '');

/** The source's attack: one or more damage rolls, each of its own type. The first one is the weapon's damage. */
export function convertAttack(system, effectNames) {
  const rolls = Object.values(system.damageRolls || {}).filter((r) => r.damage).map((r) => ({ formula: r.damage.replace(/\s+/g, ''), type: r.damageType || '', category: r.category || '' }));
  const main = rolls.find((r) => !r.category) || rolls[0];
  const traits = system.traits?.value || [];
  const range = system.range?.increment || system.range?.max || '';
  return {
    isDirect: true,
    traits,
    agile: traits.includes('agile'),
    finesse: traits.includes('finesse'),
    attackBonus: system.bonus?.value ?? 0,
    damage: main?.formula || '',
    damageType: main?.type || '',
    extraDamage: rolls.filter((r) => r !== main),
    range,
    isRanged: range !== '',
    attackEffects: (system.attackEffects?.value || []).map((slug) => effectNames.get(slug) || words(slug)),
    rules: system.rules || [],
  };
}

/** Spells by the entry they belong to, each with how often it can be cast: `atWill`, `uses`, or the entry's slots. */
export function convertSpells(items) {
  const entries = items.filter((i) => i.type === 'spellcastingEntry').map((e) => ({ id: e._id, system: e.system, name: e.name }));
  const spells = [];
  const add = (item, extra) => spells.push({ item, extra });
  for (const item of items.filter((i) => i.type === 'spell')) {
    const { location = {}, traits, ritual } = item.system;
    const entry = entries.find((e) => e.id === location.value);
    const type = entry?.system.prepared?.value;
    const castRank = location.heightenedLevel || item.system.level?.value || 1;
    const limited = !traits?.value?.includes('cantrip');
    const base = { ...(entry ? { entryId: entry.id } : {}), castRank };
    if (!entry || ritual) add(item, { ...base, atWill: true });
    else if (type === 'innate' && limited) add(item, { ...base, ...(/\((at.will|constant)\)/i.test(item.name) ? { atWill: true } : { uses: location.uses?.max || 1 }) });
    else if (type === 'prepared' && limited) {
      // The same spell can be prepared several times, at several ranks
      for (const [key, slot] of Object.entries(entry.system.slots || {})) {
        const uses = Object.values(slot.prepared || {}).filter((p) => p?.id === item._id).length;
        if (uses) add(item, { ...base, castRank: Number(key.slice(4)), uses });
      }
    } else add(item, base);
  }
  const extraSpellcasting = entries.map(({ id, name, system }) => ({
    id,
    name,
    type: system.prepared?.value || 'innate',
    tradition: system.tradition?.value || '',
    directAttack: system.spelldc?.value ?? 0,
    directDc: system.spelldc?.dc ?? 0,
    ...(system.autoHeightenLevel?.value ? { autoRank: system.autoHeightenLevel.value } : {}),
    slots: system.prepared?.value === 'spontaneous'
      ? Object.fromEntries(Object.entries(system.slots || {}).filter(([k, s]) => k !== 'slot0' && s.max).map(([k, s]) => [k.slice(4), { value: s.max, max: s.max }]))
      : {},
  }));
  return { spells, extraSpellcasting };
}

/** What a source actor adds to its pack entry; null when its text is not under the ORC License. */
export function convertActor(doc, strings) {
  const book = doc.system.details?.publication || {};
  if (book.license !== 'ORC') return null;
  const items = doc.items || [];
  const effectNames = new Map(items.filter((i) => i.type === 'action').map((i) => [i.system.slug || i.name.toLowerCase().replace(/[^a-z0-9]+/g, '-'), i.name]));
  const out = [];
  const add = (item, type, extra = {}) => {
    const { _migration, publication, slug, location, ...system } = item.system;
    const data = { ...normalizeItemData(system, type), ...extra };
    // An item reprinted from an OGL book keeps its name and numbers, not that book's own text
    const foreign = publication?.license !== 'ORC' && publication?.title && publication.title !== book.title;
    const html = system.description?.value || '';
    const allowed = foreign ? (html.match(/@Localize\[[^\]]+\]/g) || []).join('') : html;
    data.description = scrubText(withText(allowed, strings));
    out.push({ name: item.name, type, data });
  };
  const { spells, extraSpellcasting } = convertSpells(items);
  for (const i of items) if (i.type === 'melee') add(i, 'melee', convertAttack(i.system, effectNames));
  for (const i of items) if (i.type === 'action') add(i, 'action');
  for (const { item, extra } of spells) add(item, 'spell', extra);
  for (const i of items) if (GEAR.has(i.type)) add(i, i.type);
  const lore = items.filter((i) => i.type === 'lore').map((i) => ({ name: i.name.replace(/\s+Lore$/i, ''), base: i.system.mod?.value ?? 0 }));
  const focus = extraSpellcasting.some((e) => e.type === 'focus') ? doc.system.resources?.focus?.max || 1 : 0;
  return {
    embeddedItems: out,
    ...(extraSpellcasting.length ? { extraSpellcasting } : {}),
    ...(lore.length ? { lore } : {}),
    ...(focus ? { focus: { value: focus, max: focus } } : {}),
  };
}

function main(source) {
  const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'packs-orc');
  const strings = {};
  for (const file of ['en.json', 're-en.json']) for (const [k, v] of Object.entries(JSON.parse(readFileSync(path.join(source, '..', 'lang', file), 'utf8')))) strings[k] = { ...strings[k], ...v };
  for (const pack of PACKS) {
    const docs = new Map(JSON.parse(readFileSync(path.join(source, `${pack}.json`), 'utf8')).map((d) => [d._id, d]));
    const db = new DatabaseSync(path.join(root, `${pack}.sqlite`));
    const update = db.prepare('UPDATE entries SET data = ? WHERE id = ?');
    const count = { entries: 0, items: 0, notOrc: 0, missing: 0 };
    db.exec('BEGIN');
    for (const row of db.prepare('SELECT id, data FROM entries').all()) {
      const doc = docs.get(row.id);
      const added = doc && convertActor(doc, strings);
      if (!added) { count[doc ? 'notOrc' : 'missing']++; continue; }
      update.run(JSON.stringify({ ...JSON.parse(row.data), ...added }), row.id);
      count.entries++;
      count.items += added.embeddedItems.length;
    }
    db.exec('COMMIT');
    db.exec('VACUUM');
    db.close();
    console.log(pack, JSON.stringify(count));
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const source = process.argv[2];
  if (!source || !existsSync(source)) throw new Error('give the packs folder of the source release');
  main(path.resolve(source));
}
