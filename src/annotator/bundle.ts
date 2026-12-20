// A dataset folder ready for the Hugging Face Hub, zipped: page images, JSONL splits,
// COCO, ALTO, transcriptions, the source documents and a dataset card.
import { strToU8, zipSync } from 'fflate';

import { BIO, jsonl, licenseOf, toAlto, toCoco, toHf, toRelations, toRows, toText } from '../core/export';
import { toPrettyHtml, toPrettyMarkdown } from '../core/export/pretty';
import { LABELS, REGION_KINDS, RELATIONS, SCHEMA_VERSION, type YDoc } from '../core/schema';

const fromDataUrl = (u: string): { bytes: Uint8Array; ext: string } | null => {
  const m = /^data:image\/(\w+);base64,(.*)$/.exec(u);
  if (!m) return null;
  const bin = atob(m[2]);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return { bytes, ext: m[1] === 'jpeg' ? 'jpg' : m[1] };
};

export function datasetZip(docs: YDoc[], opts: { onlyReviewed: boolean }): Uint8Array {
  const files: Record<string, Uint8Array> = {};
  const imgPath: Record<string, string> = {};
  for (const d of docs)
    for (const p of d.pages) {
      const img = p.image && fromDataUrl(p.image);
      if (!img) continue;
      const path = `images/${d.id}/page-${p.n}.${img.ext}`;
      files[path] = img.bytes;
      imgPath[`${d.id}:${p.n}`] = path;
    }
  const pathOf = (d: YDoc, n: number) => imgPath[`${d.id}:${n}`] ?? null;
  const hf = docs.flatMap((d) => toHf(d, { onlyReviewed: opts.onlyReviewed, imagePath: (p) => pathOf(d, p.n) }));
  files['data/pages.jsonl'] = strToU8(jsonl(hf));
  files['data/relations.jsonl'] = strToU8(jsonl(docs.flatMap(toRelations)));
  files['data/rows.jsonl'] = strToU8(jsonl(docs.flatMap(toRows)));
  files['data/coco.json'] = strToU8(JSON.stringify(toCoco(docs, (d, p) => pathOf(d, p.n) ?? '')));
  files['data/labels.json'] = strToU8(JSON.stringify({ schema: SCHEMA_VERSION, bio: BIO, labels: LABELS, regions: REGION_KINDS, relations: RELATIONS }, null, 1));
  for (const d of docs) {
    for (const p of d.pages) files[`alto/${d.id}-p${p.n}.alto.xml`] = strToU8(toAlto(d, p, pathOf(d, p.n) ?? `${d.id}-p${p.n}`));
    files[`text/${d.id}.txt`] = strToU8(toText(d));
    files[`pretty/${d.id}.pattern.html`] = strToU8(toPrettyHtml(d));
    files[`pretty/${d.id}.pattern.md`] = strToU8(toPrettyMarkdown(d));
    // The source annotation, with images pointing at the files above instead of embedded
    const slim = { ...d, pages: d.pages.map((p) => ({ ...p, image: pathOf(d, p.n) ?? undefined })) };
    files[`docs/${d.id}.yarnchive.json`] = strToU8(JSON.stringify(slim));
  }
  files['README.md'] = strToU8(card(docs, hf.length, opts.onlyReviewed));
  return zipSync(files, { level: 6 });
}

function card(docs: YDoc[], pages: number, onlyReviewed: boolean) {
  const rights = [...new Set(docs.map((d) => d.provenance.rights))];
  const license = rights.every((r) => r === 'public-domain' || r === 'cc0') ? 'cc0-1.0' : 'other';
  const counts: Record<string, number> = {};
  for (const d of docs) for (const e of d.entities) counts[e.label] = (counts[e.label] ?? 0) + 1;
  const reviewed = docs.reduce((a, d) => a + d.pages.filter((p) => p.status === 'reviewed').length, 0);
  const total = docs.reduce((a, d) => a + d.pages.length, 0);
  return `---
license: ${license}
language: [en]
task_categories: [token-classification, object-detection]
tags: [document-layout, knitting, crochet, cultural-heritage, ocr, alto, yarnchive]
pretty_name: Yarnchive pattern pages
configs:
- config_name: pages
  data_files: data/pages.jsonl
- config_name: relations
  data_files: data/relations.jsonl
- config_name: rows
  data_files: data/rows.jsonl
---

# Yarnchive pattern pages

Layout annotations for printed knitting and crochet patterns, made with [Yarnchive](https://github.com/yarnchive/yarnchive)
to train readers that turn archival pattern leaflets, books and scans into followable, step-by-step patterns.

- Documents: ${docs.length} · pages: ${total} · reviewed by a person: ${reviewed}${onlyReviewed ? ' (only reviewed pages are in data/pages.jsonl)' : ''}
- Records in \`data/pages.jsonl\`: ${pages}
- Labels: ${Object.entries(counts).sort((a, b) => b[1] - a[1]).map(([k, v]) => `${k} ${v}`).join(', ')}

## Files

| Path | What |
|---|---|
| \`data/pages.jsonl\` | One page per line: \`words\`, \`bboxes\` (0–1000), \`ner_tags\` (BIO over ${LABELS.length} labels), \`image\` |
| \`data/relations.jsonl\` | Linked entity pairs: caption → photo, step → section, text → its continuation |
| \`data/rows.jsonl\` | Row instructions with their checklist segments and repeat groups |
| \`data/coco.json\` | Every labelled block and picture region as a COCO box |
| \`alto/\` | ALTO v4 XML per page, with layout labels as \`TAGREFS\` and pictures as \`Illustration\` |
| \`text/\` | Reading-order transcriptions with provenance |
| \`pretty/\` | Each pattern as row cards to follow (HTML) and as Markdown |
| \`docs/\` | The full Yarnchive annotation files (schema \`${SCHEMA_VERSION}\`) |
| \`images/\` | Page images, as scanned or rendered; never cleaned or cropped |

## Provenance

${docs.map((d) => `- **${d.provenance.title ?? d.file.name}**${d.provenance.date ? ` (${d.provenance.date})` : ''}${d.provenance.creator ? `, ${d.provenance.creator}` : ''}. ${d.provenance.source ?? ''}${d.provenance.sourceUrl ? ` <${d.provenance.sourceUrl}>` : ''}. Rights: ${licenseOf(d).license}.`).join('\n')}

Every record in \`data/\` repeats its source document's licence statement in \`rights\` (a short code), \`rights_note\` and \`license\` (the statement in words).
In \`data/coco.json\` each image points to an entry in \`licenses\`; ALTO files carry it as \`dc:rights\`.

## Label quality

Pages marked \`prelabelled\` carry silver labels from Yarnchive's rule-based reader and have not been checked.
Pages marked \`reviewed\` were corrected by a person. Train on reviewed pages, or weight them more.
`;
}
