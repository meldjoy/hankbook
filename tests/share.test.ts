// "Share my corrections": only changed words leave, within the caps, and only from open documents.
import { readFileSync } from 'node:fs';

import { prelabel } from '../src/core/prelabel';
import type { YDoc } from '../src/core/schema';
import { SNIPPET_MAX_WORDS, buildShare, canShare, wordCount } from '../src/core/share';

const assert = (c: unknown, m: string) => {
  if (!c) throw new Error(m);
};
const load = (): YDoc => JSON.parse(readFileSync('data/seed/05-single-block-set.yarnchive.json', 'utf8'));
const opts = { contributor: '00000000-0000-4000-8000-000000000000', appVersion: 'test' };
const textOf = (d: YDoc, ids: string[]) => ids.map((id) => d.pages[0].words.find((w) => w.id === id)!.text).join(' ');

// 1. An untouched document has nothing to share
{
  const d = load();
  const fresh = prelabel(d);
  d.entities = fresh.entities;
  d.relations = fresh.relations;
  const s = buildShare(d, opts)!;
  assert(s.snippets.length === 0, `untouched document should give no snippets, got ${JSON.stringify(s.snippets)}`);
  assert(!s.document, 'no document unless asked for');
}

// 2. A relabel, a join, a split and an OCR fix each give one small snippet
{
  const d = load();
  const fresh = prelabel(d);
  d.entities = fresh.entities;
  const steps = d.entities.filter((e) => e.page === 1 && e.label === 'STEP' && e.words!.length >= 4);
  const [a, b, c] = steps;
  // relabel: a whole step becomes a NOTE
  a.label = 'NOTE';
  a.origin = 'human';
  // join: b swallows the step after it
  const after = d.entities[d.entities.indexOf(b) + 1];
  assert(after?.label === 'STEP', 'seed should have consecutive steps');
  b.words = [...b.words!, ...after.words!];
  b.origin = 'human';
  d.entities.splice(d.entities.indexOf(after), 1);
  // split: c is cut in two after its second word
  const tail = c.words!.splice(2);
  c.origin = 'human';
  d.entities.push({ id: 'split-tail', label: 'STEP', page: 1, words: tail, origin: 'human' });
  // OCR fix on one word
  const w = d.pages[0].words.find((x) => x.text.length > 3)!;
  w.ocr = w.text.replace(/.$/, 'q');

  const s = buildShare(d, opts)!;
  const kinds = s.snippets.map((x) => (x.kind === 'structure' ? x.action : x.kind));
  for (const k of ['relabel', 'join', 'split', 'ocr']) assert(kinds.includes(k), `expected a ${k} snippet, got ${kinds.join(', ')}`);
  const relabel = s.snippets.find((x) => x.kind === 'structure' && x.action === 'relabel')!;
  assert(relabel.kind === 'structure' && relabel.action === 'relabel' && relabel.from === 'STEP' && relabel.to === 'NOTE', 'relabel records STEP → NOTE');
  assert(relabel.kind === 'structure' && relabel.action === 'relabel' && textOf(d, a.words!).startsWith(relabel.text.split(' ')[0]), 'relabel text comes from the changed words');
  const ocr = s.snippets.find((x) => x.kind === 'ocr')!;
  assert(ocr.kind === 'ocr' && ocr.before.includes(w.ocr) && ocr.after.includes(w.text), 'ocr snippet holds the misread and the fix');

  // Caps: nothing longer than SNIPPET_MAX_WORDS anywhere
  for (const x of s.snippets)
    for (const v of Object.values(x)) if (typeof v === 'string') assert(wordCount(v.replace('|', ' ')) <= SNIPPET_MAX_WORDS, `snippet too long: ${v}`);
  // No document text beyond the snippets: the share holds far fewer words than the page
  const shared = s.snippets.flatMap((x) => Object.values(x).filter((v) => typeof v === 'string') as string[]).join(' ');
  assert(wordCount(shared) < d.pages[0].words.length / 3, 'share should be a small fraction of the page');
}

// 3. Long changed runs are cut to the cap
{
  const d = load();
  d.entities = prelabel(d).entities.filter((e) => e.page !== 1 || e.label !== 'STEP');
  const words = d.pages[0].words.slice(40, 80).map((w) => w.id);
  d.entities = d.entities.filter((e) => !e.words?.some((w) => words.includes(w)));
  d.entities.push({ id: 'long', label: 'NOTE', page: 1, words, origin: 'human' });
  const s = buildShare(d, opts)!;
  for (const x of s.snippets) if (x.kind === 'structure' && x.action === 'relabel') assert(wordCount(`${x.context_before} ${x.text} ${x.context_after}`) <= SNIPPET_MAX_WORDS, 'relabel over the cap');
}

// 4. Blocked unless public domain, CC0 or CC BY
for (const rights of ['unknown', 'permission'] as const) {
  const d = load();
  d.provenance.rights = rights;
  assert(!canShare(d).ok && buildShare(d, opts) === null, `${rights} must be blocked`);
}

// 5. The full document, when asked for, carries no images or file name
{
  const d = load();
  d.pages[0].image = 'data:image/png;base64,AAAA';
  d.pages[0].original = 'data:image/png;base64,BBBB';
  const s = buildShare(d, { ...opts, includeDocument: true })!;
  const json = JSON.stringify(s.document);
  assert(!json.includes('data:image'), 'document must not carry images');
  assert(!('name' in s.document!.file), 'document must not carry the file name');
  assert(!('history' in s.document!), 'document must not carry the edit history');
}
