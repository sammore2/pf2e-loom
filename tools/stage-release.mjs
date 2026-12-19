import { cpSync, existsSync, mkdirSync, readFileSync, statSync } from 'node:fs';
import { dirname, isAbsolute, relative, resolve } from 'node:path';

const [manifestFile, destination] = process.argv.slice(2);
if (!manifestFile || !destination || existsSync(destination)) {
  throw new Error('Usage: node tools/stage-release.mjs <manifest> <new staging directory>');
}

const root = dirname(resolve(manifestFile));
const manifest = JSON.parse(readFileSync(manifestFile, 'utf8'));
const runtimeFiles = new Set([
  relative(root, resolve(manifestFile)), manifest.client,
  ...manifest.styles, ...manifest.languages.map(({ path }) => path),
  ...manifest.packs.map(({ path }) => path), ...manifest.compendiums,
  'templates', 'scripts', 'assets', 'README.md', 'LICENSE',
  'ORC-NOTICE.md', 'PAIZO-COMMUNITY-USE.md',
]);

for (const file of runtimeFiles) {
  const source = resolve(root, file);
  const key = relative(root, source);
  if (!key || key.startsWith('..') || isAbsolute(key)) {
    throw new Error(`Invalid release path: ${file}`);
  }
  const target = resolve(destination, key);
  mkdirSync(dirname(target), { recursive: true });
  cpSync(source, target, { recursive: statSync(source).isDirectory() });
}
