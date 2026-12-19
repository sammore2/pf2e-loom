// PF2E — tests/choice-index.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildChoiceIndex } from '../tools/build-choice-index.mjs';
import { pendingChoices } from '../scripts/choice-sets.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const traitsOf = (d) => (Array.isArray(d.traits) ? d.traits : (d.traits?.value ?? [])).map((t) => String(t).toLowerCase());

// The same shape as a pack filter: an impulse feat with the air trait, up to the granting feat's level, not composite.
const filter = [{ lte: ['item:level', 'parent:granter:level'] }, 'item:trait:impulse', 'item:trait:air', { not: 'item:trait:composite' }];
const item = { name: 'Example', system: { rules: [{ key: 'ChoiceSet', flag: 'pick', choices: { filter, itemType: 'feat' } }] } };

test('the stored index is the one a fresh build makes', () => {
  const stored = JSON.parse(readFileSync(join(root, 'scripts', 'choice-index.json'), 'utf8'));
  assert.deepEqual(buildChoiceIndex(), stored);
});

test('a filter with a level cap offers only the entries with its traits up to the level', () => {
  const expected = new Set();
  for (const file of readdirSync(join(root, 'packs-orc')).filter((f) => f.endsWith('.sqlite'))) {
    const db = new DatabaseSync(join(root, 'packs-orc', file), { readOnly: true });
    for (const { name, data } of db.prepare("SELECT name, data FROM entries WHERE type = 'feat'").all()) {
      const d = JSON.parse(data);
      const traits = traitsOf(d);
      if (traits.includes('impulse') && traits.includes('air') && !traits.includes('composite') && d.level?.value <= 3) expected.add(name);
    }
    db.close();
  }
  const low = pendingChoices(item, { sd: { level: 3 } })[0].choices.map((c) => c.label);
  const high = pendingChoices(item, { sd: { level: 20 } })[0].choices.map((c) => c.label);
  assert.ok(low.length > 0);
  assert.ok(low.every((name) => expected.has(name)));
  assert.ok(high.length > low.length);
});

test('without the actor there are no choices from a filter', () => {
  assert.deepEqual(pendingChoices(item), []);
});
