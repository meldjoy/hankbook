// "Share my corrections": turns what a person fixed in a document into small,
// self-contained training records, and nothing more.
//
//  - Only the changed words are kept, with at most CONTEXT_WORDS words either side,
//    and never more than SNIPPET_MAX_WORDS words in one record.
//  - No page images, no whole rows or pages, no file names, no titles.
//  - Sharing is blocked unless the source document is public domain, CC0 or CC BY
//    (OPEN_RIGHTS). The collection server enforces the same rules on its side.
//  - A whole document (words, boxes and labels, still without images) can be added
//    only for those open documents, and only if the person ticks the box for it.
//
// Pure TypeScript, so it can be tested without a browser.
import { prelabel } from './prelabel';
import { SCHEMA_VERSION, isRegionKind, type Entity, type Page, type YDoc } from './schema';

export const SHARE_FORMAT = 'yarnchive-share/1';
export const OPEN_RIGHTS = ['public-domain', 'cc0', 'cc-by'] as const;
export const SNIPPET_MAX_WORDS = 12;
export const CONTEXT_WORDS = 2;
// Shown to the person before they send, and recorded with what they send
export const CONSENT_VERSION = 'draft-2026-12';

export const isOpenRights = (r: string | undefined): boolean => (OPEN_RIGHTS as readonly string[]).includes(r ?? '');

export type Snippet =
  // A misread word or words: what OCR read, and what the person corrected it to
  | { kind: 'ocr'; before: string; after: string }
  // Words the person gave a different label (or a label where the reader gave none)
  | { kind: 'structure'; action: 'relabel'; context_before: string; text: string; context_after: string; from: string | null; to: string }
  // Where the person joined two blocks the reader split, or split one it joined: "a b | c d"
  | { kind: 'structure'; action: 'join' | 'split'; boundary: string }
  // A row the reader understood wrong (steps, repeats, counts). Filled in once cards can be edited.
  | { kind: 'reading'; printed: string; machine: Record<string, unknown>; corrected: Record<string, unknown> };

export type SharedDocument = Omit<YDoc, 'file' | 'history' | 'pages'> & {
  file: { kind: YDoc['file']['kind'] };
  pages: Omit<Page, 'image' | 'original'>[];
};

export type SharePayload = {
  format: typeof SHARE_FORMAT;
  schema: typeof SCHEMA_VERSION;
  app_version: string;
  contributor: string;
  consent: { version: string; accepted: true };
  rights: string;
  snippets: Snippet[];
  document?: SharedDocument;
};

export const wordCount = (s: string) => s.split(/\s+/).filter(Boolean).length;

// Keep a span of words plus up to CONTEXT_WORDS either side, within SNIPPET_MAX_WORDS in total
function clip(words: string[], start: number, end: number) {
  const span = words.slice(start, end).slice(0, SNIPPET_MAX_WORDS);
  const room = SNIPPET_MAX_WORDS - span.length;
  const nb = Math.min(CONTEXT_WORDS, start, Math.floor(room / 2));
  const na = Math.min(CONTEXT_WORDS, words.length - end, room - nb);
  return { before: words.slice(start - nb, start), span, after: words.slice(end, end + na) };
}

const textEntities = (es: Entity[], page: number) => es.filter((e) => e.page === page && e.words?.length && !isRegionKind(e.label));

// Labels the person set, compared with a fresh run of the reader over the same words
function structureSnippets(doc: YDoc): Snippet[] {
  const machine = prelabel(doc).entities;
  const out: Snippet[] = [];
  for (const p of doc.pages) {
    const words = p.words.map((w) => w.text);
    const idx = new Map(p.words.map((w, i) => [w.id, i]));
    const ofWord = (es: Entity[]) => {
      const m = new Map<number, Entity>();
      for (const e of textEntities(es, p.n)) for (const w of e.words!) if (idx.has(w)) m.set(idx.get(w)!, e);
      return m;
    };
    const mach = ofWord(machine);
    const human = ofWord(doc.entities);

    // Relabels: runs of words, inside blocks a person labelled, whose label differs from the reader's
    let run: { start: number; from: string | null; to: string } | null = null;
    const flush = (end: number) => {
      if (!run) return;
      const c = clip(words, run.start, end);
      out.push({ kind: 'structure', action: 'relabel', context_before: c.before.join(' '), text: c.span.join(' '), context_after: c.after.join(' '), from: run.from, to: run.to });
      run = null;
    };
    for (let i = 0; i <= words.length; i++) {
      const h = human.get(i);
      const from = mach.get(i)?.label ?? null;
      const changed = !!h && h.origin === 'human' && h.label !== from;
      if (changed && run && run.from === from && run.to === h!.label) continue;
      flush(i);
      if (changed) run = { start: i, from, to: h!.label };
    }

    // Joins and splits: neighbouring words the person and the reader grouped differently
    for (let i = 0; i + 1 < words.length; i++) {
      const [ha, hb, ma, mb] = [human.get(i), human.get(i + 1), mach.get(i), mach.get(i + 1)];
      const byPerson = ha?.origin === 'human' || hb?.origin === 'human';
      if (!byPerson || !ha || !hb) continue;
      const sameHuman = ha === hb;
      const sameMachine = !!ma && ma === mb;
      if (sameHuman === sameMachine) continue;
      const left = words.slice(Math.max(0, i + 1 - CONTEXT_WORDS), i + 1).join(' ');
      const right = words.slice(i + 1, i + 1 + CONTEXT_WORDS).join(' ');
      out.push({ kind: 'structure', action: sameHuman ? 'join' : 'split', boundary: `${left} | ${right}` });
    }
  }
  return out;
}

// Words a person retyped. `ocr` keeps what the OCR read; `text` is the correction.
function ocrSnippets(doc: YDoc): Snippet[] {
  const out: Snippet[] = [];
  for (const p of doc.pages) {
    const ws = p.words;
    for (let i = 0; i < ws.length; i++) {
      if (ws[i].ocr === undefined || ws[i].ocr === ws[i].text) continue;
      let j = i;
      while (j + 1 < ws.length && ws[j + 1].ocr !== undefined && ws[j + 1].ocr !== ws[j + 1].text) j++;
      const nb = Math.min(CONTEXT_WORDS, i);
      const na = Math.min(CONTEXT_WORDS, ws.length - 1 - j);
      const pick = (k: 'ocr' | 'text') => ws.slice(i - nb, j + 1 + na).map((w, n) => (n >= nb && n <= nb + j - i ? (w[k] ?? w.text) : w.text));
      const before = pick('ocr'), after = pick('text');
      if (before.length <= SNIPPET_MAX_WORDS && after.length <= SNIPPET_MAX_WORDS) out.push({ kind: 'ocr', before: before.join(' '), after: after.join(' ') });
      i = j;
    }
  }
  return out;
}

export function slimDocument(doc: YDoc): SharedDocument {
  return {
    schema: doc.schema,
    id: doc.id,
    file: { kind: doc.file.kind },
    provenance: doc.provenance,
    pages: doc.pages.map(({ image: _i, original: _o, ...p }) => p),
    entities: doc.entities,
    relations: doc.relations,
  };
}

export type ShareCheck = { ok: true } | { ok: false; reason: string };
export function canShare(doc: YDoc): ShareCheck {
  if (!isOpenRights(doc.provenance.rights))
    return { ok: false, reason: 'Only documents that are public domain, CC0 or CC BY can be shared for now. Set the rights above if this one is.' };
  return { ok: true };
}

export function buildShare(doc: YDoc, opts: { contributor: string; appVersion: string; includeDocument?: boolean }): SharePayload | null {
  if (!canShare(doc).ok) return null;
  const snippets = [...ocrSnippets(doc), ...structureSnippets(doc)];
  return {
    format: SHARE_FORMAT,
    schema: SCHEMA_VERSION,
    app_version: opts.appVersion,
    contributor: opts.contributor,
    consent: { version: CONSENT_VERSION, accepted: true },
    rights: doc.provenance.rights,
    snippets,
    ...(opts.includeDocument ? { document: slimDocument(doc) } : {}),
  };
}
