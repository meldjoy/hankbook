// hankbook command line: extract PDFs, prelabel, preview and export without a browser.
//   hankbook extract pattern.pdf [--out pattern.hankbook.json] [--title "…"] [--rights public-domain]
//   hankbook prelabel doc.hankbook.json            (adds silver labels, keeps human ones)
//   hankbook parse doc.hankbook.json               (what a maker would see, with row checklists)
//   hankbook export docs/*.hankbook.json --format hf|rel|rows|coco|alto|text|pretty|md [--out dir] [--reviewed]
import { createHash } from 'node:crypto';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';

import { jsonl, toAlto, toCoco, toHf, toRelations, toRows, toText } from '../src/core/export';
import { toPrettyHtml, toPrettyMarkdown } from '../src/core/export/pretty';
import { parseLabeled } from '../src/core/labeled';
import { extractPdf } from '../src/core/pdf';
import { prelabel } from '../src/core/prelabel';
import { SCHEMA_VERSION, upgradeDoc, type Provenance, type YDoc } from '../src/core/schema';

const args = process.argv.slice(2);
const flag = (name: string) => {
  const i = args.indexOf(`--${name}`);
  if (i < 0) return undefined;
  const v = args[i + 1];
  args.splice(i, 2);
  return v;
};
const bool = (name: string) => {
  const i = args.indexOf(`--${name}`);
  if (i >= 0) args.splice(i, 1);
  return i >= 0;
};
const read = (f: string) => upgradeDoc(JSON.parse(readFileSync(f, 'utf8')) as YDoc); // .yarnchive.json files from before the rename open too
const write = (f: string, d: unknown) => writeFileSync(f, typeof d === 'string' ? d : JSON.stringify(d, null, 1));
const slug = (s: string) => s.toLowerCase().replace(/\.[a-z0-9]+$/, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60);

async function main() {
  const cmd = args.shift();
  if (cmd === 'extract') {
    const out = flag('out');
    const title = flag('title');
    const rights = (flag('rights') ?? 'unknown') as Provenance['rights'];
    const file = args[0];
    if (!file) throw new Error('extract needs a PDF');
    const data = new Uint8Array(readFileSync(file));
    const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs');
    const { pages, scanned } = await extractPdf(pdfjs as never, data);
    const doc: YDoc = {
      schema: SCHEMA_VERSION,
      id: slug(basename(file)),
      file: { name: basename(file), sha256: createHash('sha256').update(data).digest('hex'), kind: 'pdf' },
      provenance: { title, rights },
      pages,
      entities: [],
      relations: [],
      history: [{ at: new Date().toISOString(), what: 'extracted text layer' }],
    };
    if (scanned) console.error('This PDF has little or no text layer: it is a scan. Run python/prepare.py (OCR with Tesseract) or open it in the annotator.');
    write(out ?? `${doc.id}.hankbook.json`, doc);
    console.log(`${pages.length} pages, ${pages.reduce((a, p) => a + p.words.length, 0)} words, ${pages.reduce((a, p) => a + p.regions.length, 0)} picture regions → ${out ?? `${doc.id}.hankbook.json`}`);
  } else if (cmd === 'prelabel') {
    for (const f of args) {
      const doc = read(f);
      const keep = doc.entities.filter((e) => e.origin !== 'prelabel');
      const keepPages = new Set(keep.map((e) => e.page));
      const { entities, relations } = prelabel(doc);
      // Pages a person has touched keep their labels
      doc.entities = [...keep, ...entities.filter((e) => !keepPages.has(e.page))];
      const ids = new Set(doc.entities.map((e) => e.id));
      doc.relations = [...doc.relations.filter((r) => r.origin !== 'prelabel'), ...relations.filter((r) => ids.has(r.head) && ids.has(r.tail))];
      for (const p of doc.pages) if (p.status !== 'reviewed' && !keepPages.has(p.n)) p.status = 'prelabelled';
      (doc.history ??= []).push({ at: new Date().toISOString(), what: 'prelabelled with rules' });
      write(f, doc);
      console.log(`${f}: ${entities.length} entities, ${relations.length} relations`);
    }
  } else if (cmd === 'parse') {
    const p = parseLabeled(read(args[0]));
    console.log(JSON.stringify(p, null, 1));
  } else if (cmd === 'export') {
    const format = flag('format') ?? 'hf';
    const outDir = flag('out') ?? 'export';
    const reviewed = bool('reviewed');
    mkdirSync(outDir, { recursive: true });
    const docs = args.map(read);
    const img = (d: YDoc, n: number) => `images/${d.id}/page-${n}.png`;
    if (format === 'hf') write(join(outDir, 'pages.jsonl'), jsonl(docs.flatMap((d) => toHf(d, { onlyReviewed: reviewed, imagePath: (p) => (p.image ? img(d, p.n) : null) }))));
    else if (format === 'rel') write(join(outDir, 'relations.jsonl'), jsonl(docs.flatMap(toRelations)));
    else if (format === 'rows') write(join(outDir, 'rows.jsonl'), jsonl(docs.flatMap(toRows)));
    else if (format === 'coco') write(join(outDir, 'coco.json'), toCoco(docs, (d, p) => img(d, p.n)));
    else if (format === 'alto') for (const d of docs) for (const p of d.pages) write(join(outDir, `${d.id}-p${p.n}.alto.xml`), toAlto(d, p));
    else if (format === 'text') for (const d of docs) write(join(outDir, `${d.id}.txt`), toText(d));
    else if (format === 'pretty') for (const d of docs) write(join(outDir, `${d.id}.pattern.html`), toPrettyHtml(d));
    else if (format === 'md') for (const d of docs) write(join(outDir, `${d.id}.pattern.md`), toPrettyMarkdown(d));
    else throw new Error(`unknown format ${format}`);
    console.log(`${format} → ${outDir}`);
  } else {
    console.log(readFileSync(new URL(import.meta.url)).toString().split('\n').slice(0, 6).join('\n').replace(/^\/\/ ?/gm, ''));
  }
}
main().catch((e) => {
  console.error(e instanceof Error ? e.message : e);
  process.exit(1);
});
