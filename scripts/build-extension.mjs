// Builds the Chrome extension: the annotator (built with Vite) goes in app/, next to the
// manifest, background worker and icons. Output: build/extension/ and build/yarnchive-extension.zip
// (load the folder with "Load unpacked" in chrome://extensions, or upload the zip to the Chrome Web Store).
import { execSync } from 'node:child_process';
import { cpSync, mkdirSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { join, relative } from 'node:path';
import { zipSync } from 'fflate';

const out = 'build/extension';
rmSync('build', { recursive: true, force: true });
execSync(`npx vite build --outDir ${out}/app --emptyOutDir`, { stdio: 'inherit' });
for (const f of ['manifest.json', 'background.js']) cpSync(`extension/${f}`, `${out}/${f}`);
mkdirSync(`${out}/icons`, { recursive: true });
for (const f of readdirSync('extension/icons')) if (f.endsWith('.png')) cpSync(`extension/icons/${f}`, `${out}/icons/${f}`);
// The extension serves the plain .gz model, so the script-wrapped copy isn't needed
rmSync(`${out}/app/tess/eng-traineddata.js`, { force: true });

// Chrome rejects files whose names start with "_" inside the extension
const walk = (d) => readdirSync(d).flatMap((f) => (statSync(join(d, f)).isDirectory() ? walk(join(d, f)) : [join(d, f)]));
const bad = walk(out).filter((f) => f.split('/').some((p) => p.startsWith('_')));
if (bad.length) throw new Error(`Files starting with "_" aren't allowed in extensions: ${bad.join(', ')}`);

const files = Object.fromEntries(walk(out).map((f) => [relative(out, f), readFileSync(f)]));
writeFileSync('build/yarnchive-extension.zip', zipSync(files, { level: 9 }));
const v = JSON.parse(readFileSync(`${out}/manifest.json`, 'utf8')).version;
console.log(`Yarnchive ${v}: ${Object.keys(files).length} files → build/extension and build/yarnchive-extension.zip`);
