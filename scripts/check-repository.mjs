import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync, readdirSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));
assert.equal(pkg.private, true, 'Package must remain private until publication is authorized.');
assert.equal(pkg.name, 'adm-player');

const noticesRoot = join(root, 'licenses/third-party');
const provenance = JSON.parse(readFileSync(join(noticesRoot, 'provenance.json'), 'utf8'));
assert.ok(Array.isArray(provenance.files) && provenance.files.length > 0,
  'License provenance must include at least one notice.');
for (const entry of provenance.files) {
  const bytes = readFileSync(join(noticesRoot, entry.path));
  const actual = createHash('sha256').update(bytes).digest('hex');
  assert.equal(actual, entry.sha256, `Third-party notice SHA-256 changed: ${entry.path}`);
}

const { path: decoderPath, sha256: expectedDecoderHash } = provenance.decoderBundle;
const decoderHash = createHash('sha256').update(readFileSync(join(root, decoderPath))).digest('hex');
assert.equal(decoderHash, expectedDecoderHash, `Decoder bundle SHA-256 changed: ${decoderPath}`);

function sourceFiles(directory) {
  return readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    if (['.git', 'node_modules', 'dist', 'build', 'coverage', '.cache', '.tmp', 'tmp'].includes(entry.name)) return [];
    const path = join(directory, entry.name);
    if (entry.isDirectory()) return sourceFiles(path);
    return /\.(?:js|mjs|cjs)$/.test(entry.name) ? [path] : [];
  });
}

const files = sourceFiles(root);
for (const path of files) {
  const check = spawnSync(process.execPath, ['--check', path], { encoding: 'utf8' });
  assert.equal(check.status, 0, `${path}\n${check.error?.message || check.stderr}`);
}

console.log(`OK: ${provenance.files.length} third-party notice hashes, decoder bundle hash, ${files.length} JS syntax checks, private package settings.`);
console.log('Scope: repository integrity and syntax only; no decode, browser playback, or listening verification.');
