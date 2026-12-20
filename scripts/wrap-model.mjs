// For static hosts that refuse .gz files: wrap the OCR model in a script the annotator can load.
import { readFileSync, writeFileSync } from 'node:fs';
const [src = 'dist/tess/eng.traineddata.gz', out = 'dist/tess/eng-traineddata.js'] = process.argv.slice(2);
writeFileSync(out, `globalThis.__yarnchiveEng=${JSON.stringify(readFileSync(src).toString('base64'))};\n`);
console.log(`wrote ${out}`);
