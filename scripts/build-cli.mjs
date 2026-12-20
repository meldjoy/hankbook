import { build } from 'esbuild';
await build({ entryPoints: ['cli/main.ts'], bundle: true, platform: 'node', format: 'esm', target: 'node20', outfile: 'cli/yarnchive.mjs', external: ['pdfjs-dist'], banner: { js: '#!/usr/bin/env node' }, logLevel: 'warning' });
console.log('built cli/yarnchive.mjs');
