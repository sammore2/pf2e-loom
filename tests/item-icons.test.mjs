import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { resolveItemIcon } from '../scripts/item-icons.mjs';

const root = new URL('../', import.meta.url);
const file = (url) => new URL(url.replace('/marketplace/rulesets/pf2e/', ''), root);

test('every icon the module names exists on disk, and every icon file is listed', () => {
  const source = readFileSync(new URL('scripts/item-icons.mjs', root), 'utf8');
  for (const [constant, folder] of [['SPELL_ICON_NAMES', 'spells'], ['EQUIPMENT_ICON_NAMES', 'equipment'], ['MAGIC_ICON_NAMES', 'magic-items']]) {
    const listed = source.match(new RegExp(`const ${constant} = new Set\\('([^']+)'`))[1].split(' ');
    const onDisk = readdirSync(new URL(`assets/icons/${folder}/`, root)).map((f) => f.replace('.webp', ''));
    assert.deepEqual([...listed].sort(), onDisk.sort());
  }
});

test('placeholders become painted icons and chosen icons are kept', () => {
  const placeholder = '/marketplace/rulesets/pf2e/assets/icons/svg/items/spell.svg';
  const icon = (item) => resolveItemIcon({ imgUrl: placeholder, ...item });
  assert.match(icon({ type: 'spell', name: 'Fireball' }), /spells\/fireball\.webp$/);
  assert.match(icon({ type: 'spell', name: 'Force Barrage' }), /spells\/magic-missile\.webp$/);
  assert.match(icon({ type: 'weapon', name: 'Battle Axe', data: { baseItem: 'battle-axe' } }), /equipment\/battleaxe\.webp$/);
  const samples = [
    { type: 'spell', name: 'Unknown Flame', data: { traits: { value: ['fire'] } } },
    { type: 'weapon', name: 'Spiked Gauntlet', data: { baseItem: 'spiked-gauntlet' } },
    { type: 'consumable', name: 'Healing Potion (Lesser)' }, { type: 'equipment', name: 'Odd Thing' }, { type: 'ammo', name: 'Imp Shot' },
  ];
  for (const s of samples) assert.ok(existsSync(file(icon(s))), icon(s));
  assert.equal(resolveItemIcon({ type: 'spell', name: 'Fireball', imgUrl: '/mine.png' }), '/mine.png');
});
