// Bundles each tests/*.test.ts with esbuild and runs it. A test file throws to fail.
import { build } from 'esbuild';
import { mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';

const dir = mkdtempSync(join(tmpdir(), 'yarnchive-tests-'));
let failed = 0;
try {
  for (const f of readdirSync('tests').filter((x) => x.endsWith('.test.ts')).sort()) {
    const out = join(dir, f.replace(/\.ts$/, '.mjs'));
    await build({ entryPoints: [join('tests', f)], bundle: true, platform: 'node', format: 'esm', outfile: out, logLevel: 'warning', external: ['pdfjs-dist'] });
    try {
      await import(pathToFileURL(out).href);
      console.log(`ok   ${f}`);
    } catch (e) {
      failed++;
      console.log(`FAIL ${f}\n     ${e?.stack ?? e}`);
    }
  }
} finally {
  rmSync(dir, { recursive: true, force: true });
}
if (failed) process.exit(1);
