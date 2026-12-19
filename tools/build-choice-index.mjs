// PF2e — tools/build-choice-index.mjs
// Writes scripts/choice-index.json: for each ChoiceSet filter of the packs, the entries it picks from. The server's entry
// list has no levels or traits, so the sheet cannot evaluate a filter itself. Run: node tools/build-choice-index.mjs
import { DatabaseSync } from 'node:sqlite';
import { readdirSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { evaluatePredicate } from '../scripts/predicate.mjs';
import { kebab } from '../scripts/checks.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const MAX_ENTRIES = 400;

/** `{"lte": ["item:level", "parent:granter:level"]}`: kept as `levelCap`, applied by the sheet. */
const isLevelCap = (s) => Array.isArray(s?.lte) && s.lte[0] === 'item:level' && String(s.lte[1]).startsWith('parent:');

/** The statements a filter can be evaluated with from the entry alone; those with parent, self or `{actor|…}`-style placeholders are left out. */
function splitFilter(filter) {
  let levelCap = false;
  const kept = [];
  for (const s of filter) {
    if (isLevelCap(s)) levelCap = true;
    else if (!/parent:|self:|\{\w+\|/.test(JSON.stringify(s))) kept.push(s);
  }
  return { levelCap, kept };
}

/** Roll options an entry offers a filter. */
function optionsOf(type, name, data) {
  const traits = Array.isArray(data.traits) ? data.traits : (data.traits?.value ?? []);
  const options = new Set([`item:type:${type}`, `item:slug:${kebab(name)}`, `item:level:${Number(data.level?.value ?? 0)}`]);
  for (const t of traits) options.add(`item:trait:${String(t).toLowerCase()}`);
  for (const t of Array.isArray(data.tags) ? data.tags : []) options.add(`item:tag:${String(t).toLowerCase()}`);
  const single = { category: data.category, group: data.group, base: data.baseItem, ancestry: data.ancestry?.value ?? data.ancestry, rarity: data.traits?.rarity };
  for (const [key, value] of Object.entries(single)) if (typeof value === 'string') options.add(`item:${key}:${value.toLowerCase()}`);
  return options;
}

/** The index: `${itemType}:${JSON of the filter}` -> `{levelCap, entries: [[name, uuid, level]]}`. */
export function buildChoiceIndex(packsDir = join(root, 'packs-orc')) {
  const dbs = readdirSync(packsDir).filter((f) => f.endsWith('.sqlite')).sort()
    .map((f) => ({ pack: basename(f, '.sqlite'), db: new DatabaseSync(join(packsDir, f), { readOnly: true }) }));
  try {
    const filters = new Map();
    for (const { db } of dbs) {
      for (const { data } of db.prepare(`SELECT data FROM entries WHERE data LIKE '%"filter":%'`).all()) {
        for (const rule of JSON.parse(data).rules ?? []) {
          const spec = rule?.key === 'ChoiceSet' ? rule.choices : null;
          if (!Array.isArray(spec?.filter)) continue;
          const itemType = spec.itemType ?? 'feat';
          filters.set(`${itemType}:${JSON.stringify(spec.filter)}`, { itemType, filter: spec.filter });
        }
      }
    }
    const candidates = new Map();
    const entriesOf = (itemType) => {
      if (!candidates.has(itemType)) {
        candidates.set(itemType, dbs.flatMap(({ pack, db }) => db.prepare('SELECT id, name, data FROM entries WHERE type = ? ORDER BY name, id').all(itemType)
          .map((row) => {
            const data = JSON.parse(row.data || '{}');
            return { uuid: `Compendium.pf2e.${pack}.Item.${row.id}`, name: row.name, level: Number(data.level?.value ?? 0), options: optionsOf(itemType, row.name, data) };
          })));
      }
      return candidates.get(itemType);
    };
    const index = {};
    for (const key of [...filters.keys()].sort()) {
      const { itemType, filter } = filters.get(key);
      const { levelCap, kept } = splitFilter(filter);
      if (!kept.length && !levelCap) continue; // nothing left to pick by: it would list every entry of the type
      const seen = new Set();
      const entries = [];
      for (const c of entriesOf(itemType)) {
        if (seen.has(c.name) || !evaluatePredicate(kept, c.options)) continue;
        seen.add(c.name);
        entries.push([c.name, c.uuid, c.level]);
      }
      if (entries.length && entries.length <= MAX_ENTRIES) index[key] = { levelCap, entries };
    }
    return index;
  } finally {
    for (const { db } of dbs) db.close();
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const index = buildChoiceIndex();
  writeFileSync(join(root, 'scripts', 'choice-index.json'), JSON.stringify(index));
  console.log(`${Object.keys(index).length} filters indexed`);
}
