// PF2e — tools/build-level-up-index.mjs
// Writes scripts/level-up-index.json: level, category and traits of feats, rank and traditions of spells. The server's entry list
// has none of them, so the level-up dialog could not tell which ones fit. Run: node tools/build-level-up-index.mjs
import { DatabaseSync } from 'node:sqlite';
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

function entries(pack) {
  const db = new DatabaseSync(join(root, 'packs-orc', `${pack}.sqlite`), { readOnly: true });
  const rows = db.prepare('SELECT id, type, data FROM entries ORDER BY id').all().map((r) => ({ id: r.id, type: r.type, data: JSON.parse(r.data) }));
  db.close();
  return rows;
}

const level = (data) => Number(data.level?.value ?? data.level) || 0;

/** `{ feats: { id: [level, category, traits] }, spells: { id: [rank, traditions] } }`; cantrips have rank 0, focus spells and rituals are left out. */
export function buildLevelUpIndex() {
  const feats = {};
  for (const { id, type, data } of entries('feats')) {
    if (type === 'feat') feats[id] = [level(data), String(data.category || ''), data.traits?.value ?? []];
  }
  const spells = {};
  for (const { id, type, data } of entries('spells')) {
    const traits = data.traits?.value ?? [];
    if (type !== 'spell' || data.ritual || traits.includes('focus')) continue;
    spells[id] = [traits.includes('cantrip') ? 0 : level(data), data.traits?.traditions ?? []];
  }
  return { feats, spells };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  writeFileSync(join(root, 'scripts', 'level-up-index.json'), JSON.stringify(buildLevelUpIndex()));
}
