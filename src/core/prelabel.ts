// Silver labels: run the rule-based reader over a document and turn what it decided
// about each line into labelled entities and relations, for a person to review.
import { parsePattern, type ParsedPattern, type RawPage, type RawPhoto, type Trace } from './parse';
import type { Entity, Label, Page, Relation, YDoc } from './schema';

let seq = 0;
export const newId = (p: string) => `${p}${Date.now().toString(36)}${(seq++).toString(36)}`;

export function lineText(page: Page, lineId: string): string {
  const line = page.lines.find((l) => l.id === lineId);
  if (!line) return '';
  const byId = new Map(page.words.map((w) => [w.id, w.text]));
  return line.words.map((w) => byId.get(w) ?? '').join(' ');
}

// The reader's input format, from a Yarnchive document
export function toRaw(doc: YDoc): { pages: RawPage[]; photos: RawPhoto[] } {
  const pages: RawPage[] = doc.pages.map((p) => ({
    n: p.n,
    w: p.width,
    h: p.height,
    lines: p.lines.map((l) => ({
      id: l.id,
      t: lineText(p, l.id),
      s: p.textSource === 'pdf' ? l.size : undefined,
      b: l.bold,
      page: p.n,
      x: Math.round(l.box[0]),
      y: Math.round(l.box[3] - (l.size ?? (l.box[3] - l.box[1]) / 1.04) * 0.22),
    })),
  }));
  const photos: RawPhoto[] = doc.pages.flatMap((p) =>
    p.regions.filter((r) => r.kind === 'PHOTO' || r.kind === 'ILLUSTRATION').map((r) => ({ page: p.n, x: r.box[0], y: r.box[1], w: r.box[2] - r.box[0], h: r.box[3] - r.box[1], data: '' })),
  );
  return { pages, photos };
}

export function prelabel(doc: YDoc): { entities: Entity[]; relations: Relation[]; parsed: ParsedPattern } {
  const trace: Trace = new Map();
  const raw = toRaw(doc);
  const parsed = parsePattern(raw, { source: doc.file.kind === 'pdf' ? 'pdf' : 'scan', fallbackTitle: doc.provenance.title, trace });
  const entities: Entity[] = [];
  const relations: Relation[] = [];

  for (const page of doc.pages) {
    // Regions keep their kind as their label
    for (const r of page.regions) entities.push({ id: newId('e'), label: r.kind, page: page.n, region: r.id, origin: 'prelabel' });
    // Neighbouring lines the reader treated as one block become one entity
    let cur: Entity | null = null;
    let curGroup = -1;
    for (const line of page.lines) {
      const t = trace.get(line.id);
      if (!t) {
        cur = null;
        continue;
      }
      if (cur && t.group === curGroup && cur.label === t.role) cur.words!.push(...line.words);
      else {
        cur = { id: newId('e'), label: t.role as Label, page: page.n, words: [...line.words], origin: 'prelabel' };
        curGroup = t.group;
        entities.push(cur);
      }
    }
  }

  // Relations: captions to the nearest picture, steps to their section
  const centre = (doc_: YDoc, e: Entity) => {
    const p = doc_.pages.find((x) => x.n === e.page)!;
    const boxes = e.region ? [p.regions.find((r) => r.id === e.region)!.box] : p.words.filter((w) => e.words!.includes(w.id)).map((w) => w.box);
    const x0 = Math.min(...boxes.map((b) => b[0])), y0 = Math.min(...boxes.map((b) => b[1])), x1 = Math.max(...boxes.map((b) => b[2])), y1 = Math.max(...boxes.map((b) => b[3]));
    return { x: (x0 + x1) / 2, y: (y0 + y1) / 2, top: y0, bottom: y1 };
  };
  const pics = entities.filter((e) => e.label === 'PHOTO' || e.label === 'ILLUSTRATION' || e.label === 'CHART');
  for (const cap of entities.filter((e) => e.label === 'CAPTION')) {
    const c = centre(doc, cap);
    const near = pics
      .filter((p) => p.page === cap.page)
      .map((p) => ({ p, d: Math.hypot(centre(doc, p).x - c.x, Math.min(Math.abs(c.top - centre(doc, p).bottom), Math.abs(centre(doc, p).top - c.bottom))) }))
      .sort((a, b) => a.d - b.d)[0];
    if (near) relations.push({ id: newId('r'), type: 'caption_of', head: cap.id, tail: near.p.id, origin: 'prelabel' });
  }
  let section: Entity | null = null;
  for (const e of entities) {
    if (e.label === 'SECTION') section = e;
    if (e.label === 'STEP' && section) relations.push({ id: newId('r'), type: 'in_section', head: e.id, tail: section.id, origin: 'prelabel' });
  }
  return { entities, relations, parsed };
}
