import { build } from 'esbuild';
import { readFileSync, mkdirSync, writeFileSync } from 'node:fs';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const noticesRoot = resolve(root, 'licenses/third-party');
const provenance = JSON.parse(readFileSync(resolve(noticesRoot, 'provenance.json'), 'utf8'));
const license = readFileSync(resolve(root, 'LICENSE'), 'utf8');
const thirdParty = provenance.files.map(({ path }) =>
  `${path}\n${readFileSync(resolve(noticesRoot, path), 'utf8')}`).join('\n\n');
const notices = `${license}\nThird-party notices:\n${thirdParty}`;
const banner = `/*! Non-REM ADM Player\n${notices.replaceAll('*/', '* /')}*/`;
mkdirSync(resolve(root, 'dist'), { recursive: true });
for (const [entry, name, format] of [['src/browser.js', 'adm-player.min.js', 'iife'], ['src/index.js', 'adm-player.mjs', 'esm']]) {
  const result = await build({ absWorkingDir: root, entryPoints: [entry], outfile: `dist/${name}`, bundle: true,
    minify: true, format, platform: 'browser', target: ['es2022'], charset: 'utf8', banner: { js: banner },
    legalComments: 'inline', metafile: true });
  if (Object.values(result.metafile.outputs).some(output => output.imports.length)) throw new Error('Bundle contains external imports.');
  writeFileSync(resolve(root, `dist/${name}.meta.json`), JSON.stringify(result.metafile, null, 2));
  console.log(`Built dist/${name} (${readFileSync(resolve(root, `dist/${name}`)).length} bytes), no external imports.`);
}
