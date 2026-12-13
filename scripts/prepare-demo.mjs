import { copyFileSync, mkdirSync, readFileSync } from 'node:fs';
import { createHash } from 'node:crypto';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const source = process.argv[2];
if (!source) {
  console.error('Usage: npm run demo:prepare -- /path/to/SurroundDEMO_v1.opus');
  process.exit(1);
}
const target = resolve(root, 'examples/demo/assets/SurroundDEMO_v1.opus');
const expected = 'c99690ebdac3630d1b191d336733dc18902739956ebcd00ec166b35fc9ea59d4';
const sha256 = createHash('sha256').update(readFileSync(source)).digest('hex');
if (sha256 !== expected) throw new Error(`Demo audio SHA-256 mismatch: ${sha256}`);
mkdirSync(dirname(target), { recursive: true }); copyFileSync(source, target);
console.log(`Prepared ignored local demo audio: ${target}\nSHA-256: ${sha256}`);
