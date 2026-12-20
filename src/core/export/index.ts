// Exporters. Every format keeps the page images untouched and carries provenance.
//  - hf:    Hugging Face token classification (LiLT / LayoutLM style): words, 0–1000 boxes, BIO tags
//  - rel:   relation pairs for entity linking (caption → photo, step → section)
//  - rows:  row text with its checklist segments, for teaching row splitting
//  - coco:  every entity and picture region as a box, for layout detectors (DETR, YOLO, …)
//  - alto:  ALTO v4 XML per page, the standard libraries and archives use for OCR text
//  - text:  a plain reading-order transcription with a provenance header
// Every record carries the source document's licence statement (rights, rights_note, license).
import { LABELS, REGION_KINDS, SCHEMA_VERSION, entityBox, entityText, isRegionKind, type Box, type Entity, type Page, type YDoc } from '../schema';
import { segmentRow } from '../segment';

// The licence statement of the original document, carried by every exported record so that
// a record cut loose from its document still says what may be done with it.
const RIGHTS_NAMES: Record<string, string> = {
  'public-domain': 'Public domain',
  cc0: 'CC0 1.0 Universal',
  'cc-by': 'Creative Commons Attribution (CC BY)',
  permission: 'Used with permission',
  unknown: 'Rights not known',
};
const RIGHTS_URLS: Record<string, string> = {
  'public-domain': 'https://creativecommons.org/publicdomain/mark/1.0/',
  cc0: 'https://creativecommons.org/publicdomain/zero/1.0/',
};
export type LicenseFields = { rights: string; rights_note: string | null; license: string };
export function licenseOf(doc: YDoc): LicenseFields & { url: string } {
  const { rights, rightsNote } = doc.provenance;
  const note = rightsNote?.trim() || null;
  const name = RIGHTS_NAMES[rights] ?? rights;
  return { rights, rights_note: note, license: !note ? name : note.toLowerCase().startsWith(name.toLowerCase()) ? note : `${name}: ${note}`, url: RIGHTS_URLS[rights] ?? '' };
}
const licenseFields = (doc: YDoc): LicenseFields => {
  const { rights, rights_note, license } = licenseOf(doc);
  return { rights, rights_note, license };
};

export const TOKEN_LABELS = LABELS.map((l) => l.id);
export const BIO = ['O', ...TOKEN_LABELS.flatMap((l) => [`B-${l}`, `I-${l}`])];

const norm = (b: Box, p: Page): Box => {
  const c = (v: number, max: number) => Math.max(0, Math.min(1000, Math.round((v / max) * 1000)));
  return [c(b[0], p.width), c(b[1], p.height), c(b[2], p.width), c(b[3], p.height)];
};

export type HfRecord = {
  id: string;
  doc: string;
  page: number;
  image: string | null;
  width: number;
  height: number;
  words: string[];
  bboxes: Box[];
  ner_tags: string[];
  reviewed: boolean;
} & LicenseFields;

// One record per page. Reading order follows the words' order on the page.
export function toHf(doc: YDoc, opts: { onlyReviewed?: boolean; imagePath?: (p: Page) => string | null } = {}): HfRecord[] {
  const out: HfRecord[] = [];
  for (const p of doc.pages) {
    if (opts.onlyReviewed && p.status !== 'reviewed') continue;
    if (!p.words.length) continue;
    const tag = new Map<string, string>();
    for (const e of doc.entities.filter((x) => x.page === p.n && !isRegionKind(x.label) && x.words?.length)) {
      const order = new Map(p.words.map((w, i) => [w.id, i]));
      const ws = [...e.words!].sort((a, b) => (order.get(a) ?? 0) - (order.get(b) ?? 0));
      ws.forEach((w, i) => tag.set(w, `${i ? 'I' : 'B'}-${e.label}`));
    }
    out.push({
      id: `${doc.id}-p${p.n}`,
      doc: doc.id,
      page: p.n,
      image: opts.imagePath ? opts.imagePath(p) : null,
      width: p.width,
      height: p.height,
      words: p.words.map((w) => w.text),
      bboxes: p.words.map((w) => norm(w.box, p)),
      ner_tags: p.words.map((w) => tag.get(w.id) ?? 'O'),
      reviewed: p.status === 'reviewed',
      ...licenseFields(doc),
    });
  }
  return out;
}

export function toRelations(doc: YDoc) {
  const byId = new Map(doc.entities.map((e) => [e.id, e]));
  const side = (e: Entity) => {
    const p = doc.pages.find((x) => x.n === e.page)!;
    const b = entityBox(doc, e);
    return { id: e.id, label: e.label, page: e.page, text: entityText(doc, e), box: b ? norm(b, p) : null };
  };
  return doc.relations
    .filter((r) => byId.has(r.head) && byId.has(r.tail))
    .map((r) => ({ doc: doc.id, type: r.type, head: side(byId.get(r.head)!), tail: side(byId.get(r.tail)!), origin: r.origin, ...licenseFields(doc) }));
}

export function toRows(doc: YDoc) {
  return doc.entities
    .filter((e) => e.label === 'STEP')
    .map((e) => {
      const text = entityText(doc, e);
      return { doc: doc.id, page: e.page, text, segments: segmentRow(text), ...licenseFields(doc) };
    });
}

export function toCoco(docs: YDoc[], imagePath: (d: YDoc, p: Page) => string = (d, p) => `${d.id}/page-${p.n}.png`) {
  const cats = [...LABELS, ...REGION_KINDS].map((c, i) => ({ id: i + 1, name: c.id, supercategory: isRegionKind(c.id) ? 'region' : 'text' }));
  const catId = new Map(cats.map((c) => [c.name, c.id]));
  // COCO keeps licences in a top-level list that each image points to; one entry per distinct statement
  const licenses: { id: number; name: string; url: string; rights: string; rights_note: string | null }[] = [];
  const licenseId = (d: YDoc) => {
    const l = licenseOf(d);
    let hit = licenses.find((x) => x.name === l.license && x.url === l.url);
    if (!hit) licenses.push((hit = { id: licenses.length + 1, name: l.license, url: l.url, rights: l.rights, rights_note: l.rights_note }));
    return hit.id;
  };
  const images: { id: number; file_name: string; width: number; height: number; license: number; doc: string; page: number }[] = [];
  const annotations: { id: number; image_id: number; category_id: number; bbox: number[]; area: number; iscrowd: 0; text?: string }[] = [];
  for (const d of docs)
    for (const p of d.pages) {
      // COCO is in pixels of the page image; PDF points are scaled to the image if we know its size
      const id = images.length + 1;
      images.push({ id, file_name: imagePath(d, p), width: Math.round(p.width), height: Math.round(p.height), license: licenseId(d), doc: d.id, page: p.n });
      for (const e of d.entities.filter((x) => x.page === p.n)) {
        const b = entityBox(d, e);
        if (!b) continue;
        const w = b[2] - b[0], h = b[3] - b[1];
        annotations.push({ id: annotations.length + 1, image_id: id, category_id: catId.get(e.label)!, bbox: [b[0], b[1], w, h].map((v) => Math.round(v * 10) / 10), area: Math.round(w * h), iscrowd: 0, ...(e.words ? { text: entityText(d, e) } : {}) });
      }
    }
  return { info: { description: 'Yarnchive layout annotations', version: SCHEMA_VERSION }, licenses, categories: cats, images, annotations };
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// ALTO v4. PDF points become 1/1200 inch; scans stay in pixels.
export function toAlto(doc: YDoc, p: Page, fileName = `${doc.id}-p${p.n}`): string {
  const unit = p.unit === 'pt' ? 'inch1200' : 'pixel';
  const k = p.unit === 'pt' ? 1200 / 72 : 1;
  const pos = (b: Box) => `HPOS="${Math.round(b[0] * k)}" VPOS="${Math.round(b[1] * k)}" WIDTH="${Math.max(1, Math.round((b[2] - b[0]) * k))}" HEIGHT="${Math.max(1, Math.round((b[3] - b[1]) * k))}"`;
  const ents = doc.entities.filter((e) => e.page === p.n);
  const wordEntity = new Map<string, Entity>();
  for (const e of ents) for (const w of e.words ?? []) wordEntity.set(w, e);
  const words = new Map(p.words.map((w) => [w.id, w]));
  const tags = [...LABELS, ...REGION_KINDS].map((l) => `    <LayoutTag ID="TAG_${l.id}" LABEL="${l.id}" DESCRIPTION="${esc("help" in l ? l.help : l.id)}"/>`).join('\n');

  // Blocks: consecutive lines that share an entity form one TextBlock; unlabelled lines get their own
  const blocks: { tag?: string; lines: typeof p.lines }[] = [];
  for (const l of p.lines) {
    const e = wordEntity.get(l.words[0]);
    const last = blocks[blocks.length - 1];
    if (last && e && last.tag === e.id) last.lines.push(l);
    else blocks.push({ tag: e?.id, lines: [l] });
  }
  const tb = blocks
    .map((b, bi) => {
      const e = b.tag ? ents.find((x) => x.id === b.tag) : undefined;
      const box: Box = [Math.min(...b.lines.map((l) => l.box[0])), Math.min(...b.lines.map((l) => l.box[1])), Math.max(...b.lines.map((l) => l.box[2])), Math.max(...b.lines.map((l) => l.box[3]))];
      const lines = b.lines
        .map((l, li) => {
          const strings = l.words
            .map((wid) => words.get(wid))
            .filter((w): w is NonNullable<typeof w> => !!w)
            .map((w) => `          <String ID="${w.id}" ${pos(w.box)} CONTENT="${esc(w.text)}"${w.conf !== undefined ? ` WC="${(w.conf / 100).toFixed(2)}"` : ''}/>`)
            .join('\n          <SP/>\n');
          return `        <TextLine ID="b${bi}l${li}" ${pos(l.box)}>\n${strings}\n        </TextLine>`;
        })
        .join('\n');
      return `      <TextBlock ID="b${bi}" ${pos(box)}${e ? ` TAGREFS="TAG_${e.label}"` : ''}>\n${lines}\n      </TextBlock>`;
    })
    .join('\n');
  const ill = p.regions
    .map((r) => {
      const type = r.kind === 'TABLE' ? 'table' : r.kind === 'CHART' ? 'chart' : r.kind === 'DECORATION' ? 'decoration' : r.kind === 'PHOTO' ? 'photo' : 'illustration';
      return `      <Illustration ID="${r.id}" TYPE="${type}" ${pos(r.box)} TAGREFS="TAG_${r.kind}"/>`;
    })
    .join('\n');
  const pv = doc.provenance;
  return `<?xml version="1.0" encoding="UTF-8"?>
<alto xmlns="http://www.loc.gov/standards/alto/ns-v4#" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xsi:schemaLocation="http://www.loc.gov/standards/alto/ns-v4# http://www.loc.gov/alto/v4/alto-4-4.xsd">
  <Description>
    <MeasurementUnit>${unit}</MeasurementUnit>
    <sourceImageInformation><fileName>${esc(fileName)}</fileName></sourceImageInformation>
    <Processing ID="proc1">
      <processingStepDescription>${p.textSource === 'ocr' ? `Text recognised with ${esc(p.ocrEngine ?? 'OCR')}` : 'Text taken from the PDF text layer'}; layout labelled in Yarnchive (${SCHEMA_VERSION}); page ${p.status === 'reviewed' ? 'reviewed by a person' : 'not yet reviewed'}</processingStepDescription>
      <processingSoftware><softwareName>Yarnchive</softwareName></processingSoftware>
    </Processing>
  </Description>
  <Tags>
${tags}
    <OtherTag ID="RIGHTS" LABEL="rights" VALUE="${esc(pv.rights)}"/>
    <OtherTag ID="DC_RIGHTS" LABEL="dc:rights" VALUE="${esc(licenseOf(doc).license)}"/>
${pv.title ? `    <OtherTag ID="DC_TITLE" LABEL="dc:title" VALUE="${esc(pv.title)}"/>\n` : ''}${pv.creator ? `    <OtherTag ID="DC_CREATOR" LABEL="dc:creator" VALUE="${esc(pv.creator)}"/>\n` : ''}${pv.date ? `    <OtherTag ID="DC_DATE" LABEL="dc:date" VALUE="${esc(pv.date)}"/>\n` : ''}${pv.source ? `    <OtherTag ID="DC_SOURCE" LABEL="dc:source" VALUE="${esc(pv.source)}"/>\n` : ''}${pv.identifier ? `    <OtherTag ID="DC_IDENTIFIER" LABEL="dc:identifier" VALUE="${esc(pv.identifier)}"/>\n` : ''}  </Tags>
  <Layout>
    <Page ID="p${p.n}" PHYSICAL_IMG_NR="${p.n}" WIDTH="${Math.round(p.width * k)}" HEIGHT="${Math.round(p.height * k)}"${p.rotation ? ` ROTATION="${p.rotation}"` : ''}>
    <PrintSpace HPOS="0" VPOS="0" WIDTH="${Math.round(p.width * k)}" HEIGHT="${Math.round(p.height * k)}">
${tb}
${ill}
    </PrintSpace>
    </Page>
  </Layout>
</alto>
`;
}

// Reading-order transcription: labelled entities in order, unlabelled lines kept as they are
export function toText(doc: YDoc): string {
  const pv = doc.provenance;
  const head = [
    `# ${pv.title ?? doc.file.name}`,
    pv.creator ? `Creator: ${pv.creator}` : '',
    pv.date ? `Date: ${pv.date}` : '',
    pv.publisher ? `Publisher: ${pv.publisher}` : '',
    pv.identifier ? `Identifier: ${pv.identifier}` : '',
    pv.source ? `Source: ${pv.source}${pv.sourceUrl ? ` <${pv.sourceUrl}>` : ''}` : '',
    `Rights: ${licenseOf(doc).license}`,
    pv.transcriptionNotes ? `Transcription notes: ${pv.transcriptionNotes}` : '',
  ].filter(Boolean);
  const body: string[] = [];
  for (const p of doc.pages) {
    body.push(`\n[page ${p.n}]`);
    const wordEntity = new Map<string, Entity>();
    for (const e of doc.entities.filter((x) => x.page === p.n)) for (const w of e.words ?? []) wordEntity.set(w, e);
    const byId = new Map(p.words.map((w) => [w.id, w.text]));
    let last: Entity | undefined;
    for (const l of p.lines) {
      const e = wordEntity.get(l.words[0]);
      if (e?.label === 'PAGE_FURNITURE') continue;
      // Captions are written with their picture below
      if (e?.label === 'CAPTION' && doc.relations.some((r) => r.type === 'caption_of' && r.head === e.id)) continue;
      const t = l.words.map((w) => byId.get(w) ?? '').join(' ');
      if (e && e === last) body[body.length - 1] += ` ${t}`;
      else body.push(e?.label === 'SECTION' || e?.label === 'TITLE' ? `\n## ${t}` : t);
      last = e;
    }
    for (const r of p.regions) {
      const cap = doc.relations.find((x) => x.type === 'caption_of' && doc.entities.find((e) => e.id === x.tail)?.region === r.id);
      const capE = cap && doc.entities.find((e) => e.id === cap.head);
      body.push(`[${r.kind.toLowerCase()}${capE ? `: ${entityText(doc, capE)}` : ''}]`);
    }
  }
  return `${head.join('\n')}\n${body.join('\n')}\n`;
}

export const jsonl = (rows: unknown[]) => rows.map((r) => JSON.stringify(r)).join('\n') + (rows.length ? '\n' : '');
