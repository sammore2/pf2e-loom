// Writes the painted icons of scripts/item-icons.mjs into the spell and equipment compendiums,
// replacing only generic placeholder icons. Running it again changes nothing.
//
// Usage: node tools/apply-item-icons.mjs
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { resolveItemIcon } from '../scripts/item-icons.mjs';

const packs = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'packs-orc');
for (const file of ['spells.sqlite', 'equipment.sqlite']) {
  const db = new DatabaseSync(path.join(packs, file));
  const update = db.prepare('UPDATE entries SET imgUrl = ?, data = ? WHERE id = ?');
  let changed = 0;
  db.exec('BEGIN');
  try {
    for (const row of db.prepare('SELECT id, name, type, imgUrl, data FROM entries').all()) {
      const data = JSON.parse(row.data);
      const icon = resolveItemIcon({ ...row, data });
      if (icon === row.imgUrl) continue;
      if (data.imgUrl) data.imgUrl = icon;
      update.run(icon, JSON.stringify(data), row.id);
      changed++;
    }
    db.exec('COMMIT');
  } catch (error) {
    db.exec('ROLLBACK');
    throw error;
  } finally {
    db.close();
  }
  console.log(`${file}: ${changed} icons`);
}
