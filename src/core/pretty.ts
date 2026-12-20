// The "pretty pattern": each row as a card a maker can follow at a glance.
//  - row label, side (RS/WS), how many rows it covers, and the stitch count it ends on
//  - the row broken into small numbered steps to tick off
//  - repeats as counted groups ("Repeat 4 times in all"), never "3 times more"
//  - vintage wording brought up to date ("d c" → dc, "K 2 tog" → k2tog, "ch 1 to turn" → ch 1, turn)
//  - every abbreviation known, so a reader can tap it for the meaning
// Pure TypeScript, shared by the annotator, the CLI and the exporters.
import type { LabeledFigure } from './labeled';
import type { Abbrev, ParsedPattern, Step } from './parse';
import { rowMeta, splitRunIn } from './parse';
import { segmentRow } from './segment';

export type Token = { text: string; meaning?: string };
export type PrettyStep = { tokens: Token[]; text: string };
export type PrettyBlock =
  | { kind: 'work'; steps: PrettyStep[] }
  // passes: times worked in all; null when open-ended ("across", "around")
  | { kind: 'repeat'; steps: PrettyStep[]; passes: number | null; heading: string };
export type PrettyRow = {
  label: string;
  side?: 'RS' | 'WS';
  rows?: number; // how many rows or rounds this card covers, when more than one
  count?: string; // "24 sts": what you should have at the end
  blocks: PrettyBlock[];
  printed: string; // the text as printed, for checking
  reworded: boolean;
};
export type PrettyFigure = Pick<LabeledFigure, 'kind' | 'page' | 'box' | 'pageW' | 'pageH' | 'image' | 'caption'>;
// figures[i].before: the row index it comes before (rows.length = after the last row)
export type PrettySection = { title: string; rows: PrettyRow[]; figures: { before: number; fig: PrettyFigure }[] };
export type PrettyPattern = {
  title: string;
  designer?: string;
  craft?: 'knit' | 'crochet';
  sizes: string[];
  materials: string[];
  gauge: string[];
  notes: string[];
  glossary: Abbrev[];
  photos: PrettyFigure[]; // the finished piece, shown under the title
  sections: PrettySection[];
};

// ------------------------------------------------------------------ glossary

const COMMON: Abbrev[] = [
  { abbr: 'st(s)', meaning: 'stitch(es)' },
  { abbr: 'beg', meaning: 'beginning' },
  { abbr: 'rep', meaning: 'repeat' },
  { abbr: 'rpt', meaning: 'repeat' },
  { abbr: 'rnd(s)', meaning: 'round(s)' },
  { abbr: 'inc', meaning: 'increase' },
  { abbr: 'dec', meaning: 'decrease' },
  { abbr: 'tog', meaning: 'together' },
  { abbr: 'patt', meaning: 'pattern' },
  { abbr: 'rem', meaning: 'remaining' },
  { abbr: 'RS', meaning: 'right side (the side that will show)' },
  { abbr: 'WS', meaning: 'wrong side (the inside)' },
  { abbr: 'MC', meaning: 'main color' },
  { abbr: 'CC', meaning: 'contrast color' },
  { abbr: 'yo', meaning: 'yarn over' },
];
const KNIT: Abbrev[] = [
  { abbr: 'k', meaning: 'knit' },
  { abbr: 'p', meaning: 'purl' },
  { abbr: 'k2tog', meaning: 'knit 2 stitches together (a right-leaning decrease)' },
  { abbr: 'p2tog', meaning: 'purl 2 stitches together' },
  { abbr: 'k3tog', meaning: 'knit 3 stitches together' },
  { abbr: 'ssk', meaning: 'slip, slip, knit: slip 2 stitches one at a time knitwise, then knit them together through the back' },
  { abbr: 'sl', meaning: 'slip a stitch from the left needle to the right without working it' },
  { abbr: 'psso', meaning: 'pass the slipped stitch over the stitch just worked' },
  { abbr: 'kfb', meaning: 'knit into the front and back of the same stitch (an increase)' },
  { abbr: 'm1', meaning: 'make 1: lift the bar between stitches and knit into it (an increase)' },
  { abbr: 'st st', meaning: 'stockinette stitch: knit on the right side, purl on the wrong side' },
  { abbr: 'dpn', meaning: 'double-pointed needle' },
  { abbr: 'cn', meaning: 'cable needle' },
  { abbr: 'wyib', meaning: 'with yarn in back' },
  { abbr: 'wyif', meaning: 'with yarn in front' },
  { abbr: 'pm', meaning: 'place marker' },
  { abbr: 'sm', meaning: 'slip marker' },
];
const CROCHET: Abbrev[] = [
  { abbr: 'ch(s)', meaning: 'chain(s)' },
  { abbr: 'sl st', meaning: 'slip stitch' },
  { abbr: 'sc', meaning: 'single crochet' },
  { abbr: 'hdc', meaning: 'half double crochet' },
  { abbr: 'dc', meaning: 'double crochet' },
  { abbr: 'tr', meaning: 'treble crochet' },
  { abbr: 'dtr', meaning: 'double treble crochet' },
  { abbr: 'sk', meaning: 'skip' },
  { abbr: 'sp(s)', meaning: 'space(s)' },
  { abbr: 'lp(s)', meaning: 'loop(s)' },
  { abbr: 'blo', meaning: 'back loop only' },
  { abbr: 'flo', meaning: 'front loop only' },
];

const escRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

// The pattern's own abbreviations come first; the common ones fill the gaps.
export function glossaryFor(own: Abbrev[], craft: 'knit' | 'crochet' | undefined): Abbrev[] {
  const out = new Map<string, Abbrev>();
  const key = (a: string) => a.toLowerCase().replace(/[.\s]/g, '');
  for (const a of own) if (a.abbr && a.meaning) out.set(key(a.abbr), { abbr: a.abbr.replace(/\.$/, ''), meaning: a.meaning });
  const extra = [...COMMON, ...(craft === 'crochet' ? CROCHET : craft === 'knit' ? KNIT : [...KNIT, ...CROCHET])];
  for (const a of extra) if (!out.has(key(a.abbr))) out.set(key(a.abbr), a);
  return [...out.values()];
}

// Every way an abbreviation can appear: "st(s)" → st, sts; "p.s.s.o." → psso
function forms(abbr: string): string[] {
  const a = abbr.replace(/\./g, '').trim();
  const m = /^(.*)\((\w{1,3})\)$/.exec(a);
  return m ? [m[1] + m[2], m[1]] : [a];
}

export function tokenize(text: string, glossary: Abbrev[]): Token[] {
  const meaning = new Map<string, string>();
  for (const g of glossary) {
    const fs = forms(g.abbr);
    fs.forEach((f, i) => {
      // "st(s)": sts → stitches, st → stitch
      const plural = fs.length > 1 && i === 0;
      const m = fs.length > 1 ? g.meaning.replace(/\((\w{1,3})\)/g, plural ? '$1' : '') : g.meaning;
      if (f.length && !meaning.has(f.toLowerCase())) meaning.set(f.toLowerCase(), m);
    });
  }
  const alts = [...meaning.keys()].sort((a, b) => b.length - a.length).map((f) => escRe(f).replace(/\\? /g, '\\s'));
  if (!alts.length) return [{ text }];
  // Not inside a word; a number may follow ("k2", "ch 3", "sc2tog" is its own entry if listed)
  const re = new RegExp(`(?<![A-Za-z0-9])(?:${alts.join('|')})(?![A-Za-z])`, 'gi');
  const out: Token[] = [];
  let pos = 0;
  for (const m of text.matchAll(re)) {
    // Single letters ("k", "p") only count as stitches when a number or comma follows,
    // or they stand alone: never the article "a" or a stray capital.
    const w = m[0];
    if (w.length === 1 && !/^[\s\d,;.)]|^$/.test(text.slice(m.index! + 1, m.index! + 2))) continue;
    if (m.index! > pos) out.push({ text: text.slice(pos, m.index) });
    out.push({ text: w, meaning: meaning.get(w.toLowerCase().replace(/\s+/g, ' ')) });
    pos = m.index! + w.length;
  }
  if (pos < text.length) out.push({ text: text.slice(pos) });
  return out;
}

// ------------------------------------------------------------------ wording

// Old leaflets space and dot their abbreviations and count repeats differently.
// Each rule keeps the meaning; the printed text stays with the card for checking.
const MODERN: [RegExp, string | ((...m: string[]) => string)][] = [
  [/\bh\.?\s?d\.?\s?c\b\.?/gi, 'hdc'],
  [/\bd\.?\s?tr\b\.?/gi, 'dtr'],
  [/\b([sd])\.\s?c\.(?=\s|,|;|$)/gi, (_, a) => `${a.toLowerCase()}c`],
  [/\b([sd])\s+c\b(?!\.\w)/gi, (_, a) => `${a.toLowerCase()}c`],
  [/\bsl\.?\s+st\b\.?/gi, 'sl st'],
  [/\bp\.\s?s\.\s?s\.\s?o\.?/gi, 'psso'],
  [/\b([kp])\.?\s?(\d+)\s?tog\b/gi, (_, a, n) => `${a.toLowerCase()}${n}tog`],
  [/\b([KP])\.?\s?(\d+)\b(?!\s*(?:sts?|stitches|rows?|rnds?|inch|in\.|oz|times))/g, (_, a, n) => `${a.toLowerCase()}${n}`],
  [/\b([kp])\s(\d+)\b(?!\s*(?:sts?|stitches|rows?|rnds?|inch|in\.|oz|times))/g, (_, a, n) => `${a}${n}`],
  [/\bch(?:ain)?\s?(\d+)\s+to turn all rows\b/gi, 'ch $1, turn (end every row this way)'],
  [/\bch(?:ain)?\s?(\d+)\s+to turn\b/gi, 'ch $1, turn'],
  [/\bthread over\b/gi, 'yarn over'],
  [/\s+,/g, ','],
  [/\s{2,}/g, ' '],
];

export function modernize(text: string): string {
  let t = text;
  for (const [re, to] of MODERN) t = t.replace(re, to as string);
  return t.trim();
}

const cap = (s: string) => s.replace(/^([("“]*)([a-z])/, (_, p, c) => p + c.toUpperCase());

// "across ch" → "to the end of the chain"
function untilPhrase(u: string | null): string {
  if (!u) return '';
  const c = /\s*\((\d+ [a-z]+)\)\s*$/i.exec(u);
  if (c) return `${untilPhrase(u.slice(0, c.index))} · ends with ${c[1]}`;
  const t = u.replace(/^all\s+/i, '').trim().toLowerCase();
  if (/^across(?: row)?$/.test(t) || t === 'to end') return 'to the end of the row';
  if (/^across ch(?:ain)?$/.test(t)) return 'to the end of the chain';
  if (/^around$/.test(t)) return 'all the way around';
  const last = /^to (?:within )?last (\d+) (sts?|stitches|ch|sc|dc)$/.exec(t);
  if (last) return `until ${last[1]} ${last[2]} remain`;
  return t;
}

// The stitch count a row ends on: "(24 sts)", "— 72 sc", "There are 60 sts on needle."
const COUNT_UNITS = 'sts?|stitches|sc|dc|hdc|tr|ch|sps?|spaces|loops?|meshes|blocks|shells|points|groups|ribs';
const COUNT_TAIL = new RegExp(`[\\s,;.]*(?:[—–-]\\s*|\\(\\s*|\\[\\s*)(\\d+)\\s+(${COUNT_UNITS})(?:\\s+(?:on needle|in all|in row|in rnd|remain(?:ing)?|left))?\\s*[)\\]]?\\.?\\s*$`, 'i');
const COUNT_SENTENCE = new RegExp(`(?:^|[.;]\\s+)(?:there (?:are|should be|will be)|you should have|you now have|having)\\s+(\\d+)\\s+(${COUNT_UNITS})(?:\\s+(?:on (?:the )?needle|in all|in (?:the )?row|in (?:the )?rnd|remain(?:ing)?))?\\.?\\s*$`, 'i');
const CAST_ON = new RegExp(`\\bcast on (\\d+)\\s+(sts?|stitches)\\b`, 'i');

export function stitchCount(text: string): { count?: string; rest: string } {
  for (const re of [COUNT_TAIL, COUNT_SENTENCE]) {
    const m = re.exec(text);
    if (m) return { count: `${m[1]} ${m[2].toLowerCase().replace(/^stitches$/, 'sts').replace(/^st$/, 'sts')}`, rest: text.slice(0, m.index).replace(/[,;]\s*$/, '').trim() + (/[.]$/.test(text.slice(0, m.index).trim()) ? '' : '.') };
  }
  const c = CAST_ON.exec(text);
  if (c) return { count: `${c[1]} sts`, rest: text };
  return { rest: text };
}

// ------------------------------------------------------------------ rows

function step(text: string, glossary: Abbrev[]): PrettyStep {
  const t = cap(text.replace(/^[,;.\s]+/, '').replace(/[,;]\s*$/, '').trim());
  return { text: t, tokens: tokenize(t, glossary) };
}

// The segmenter splits on commas, so a colour list ("2 rows each of J, I, H, G") comes
// apart. A piece that opens with a lone letter or a colour name is the list going on.
function mergeLists(steps: PrettyStep[], glossary: Abbrev[]): PrettyStep[] {
  const out: PrettyStep[] = [];
  for (const x of steps) {
    const cont = /^(?:[A-JL-OQ-Z]|[A-Z][a-z]+)(?:,|\.?$|\s+then\b)/.test(x.text) && !/^(?:Then|Join|Turn|Work|Skip|Repeat|Rep|Rpt|Fasten|Cut|With|Insert|Draw|Sew|Continue|Place|Attach|Ch|Sc|Dc|Hdc|Tr|Sl|Knit|Purl|Bind|Cast|Slip|Break|Pick|Weave)\b/.test(x.text);
    const prev = out[out.length - 1];
    if (cont && prev) {
      const t = `${prev.text.replace(/[.]$/, '')}, ${x.text}`;
      out[out.length - 1] = { text: t, tokens: tokenize(t, glossary) };
    } else out.push(x);
  }
  return out;
}

export function prettyRow(st: Pick<Step, 'label' | 'text' | 'side' | 'rowStart' | 'rowEnd'>, glossary: Abbrev[], fallback: string): PrettyRow {
  const printed = st.text;
  const modern = modernize(printed);
  const { count, rest } = stitchCount(modern);
  const blocks: PrettyBlock[] = segmentRow(rest).map((s) => {
    const steps = mergeLists(s.chunks.map((c) => step(c.text, glossary)).filter((x) => x.text), glossary);
    if (s.kind === 'work') return { kind: 'work', steps };
    const until = untilPhrase(s.until);
    const heading =
      s.passes === 1 ? 'Work once' : s.passes ? `Repeat ${s.passes} times in all` : until ? `Repeat ${until}` : 'Repeat as needed';
    return { kind: 'repeat', steps, passes: s.passes, heading };
  });
  const span = st.rowStart && st.rowEnd && st.rowEnd > st.rowStart ? st.rowEnd - st.rowStart + 1 : undefined;
  return {
    label: st.label ?? fallback,
    side: st.side,
    rows: span,
    count,
    blocks: blocks.filter((b) => b.steps.length),
    printed,
    reworded: modern.replace(/\s+/g, ' ') !== printed.replace(/\s+/g, ' ').trim(),
  };
}

// A step whose text runs into the next rows ("… turn all rows. 2nd ROW: S c in …")
// becomes one card per row.
// "1st PATTERN ROW:", "PATTERN ROW 2:" (the parser leaves these inside the text)
const PATTERN_ROW = /(?:^|(?<=[.;]\s{1,3}))(?:(\d{1,2})(?:st|nd|rd|th)\s+)?PATTERN\s+(ROW|RND|ROUND)\s*(\d{1,2})?\s*:\s*/gi;

function splitPatternRows(st: Step): Step[] {
  const cuts = [...st.text.matchAll(PATTERN_ROW)];
  if (!cuts.length) return [st];
  const out: Step[] = [];
  const head = st.text.slice(0, cuts[0].index).trim();
  if (head) out.push({ ...st, text: head });
  cuts.forEach((m, i) => {
    const end = i + 1 < cuts.length ? cuts[i + 1].index : st.text.length;
    const n = m[1] ?? m[3];
    const unit = /^r(?:nd|ound)$/i.test(m[2]) ? 'Pattern rnd' : 'Pattern row';
    out.push({ ...st, id: `${st.id}.p${i}`, label: n ? `${unit} ${n}` : unit, side: undefined, rowStart: undefined, rowEnd: undefined, text: st.text.slice(m.index! + m[0].length, end).trim() });
  });
  return out;
}

function splitStep(st: Step): Step[] {
  const pieces = splitRunIn(st.text);
  if (pieces.length < 2) return [st];
  return pieces.map((p, i) => {
    if (i === 0 && !p.label) return { ...st, text: p.text };
    const meta = rowMeta(p.text);
    const label = p.label ? cap(p.label.toLowerCase()) : meta.label;
    return { ...st, id: `${st.id}.${i}`, ...meta, label, text: meta.text };
  });
}

const figOf = (f: LabeledFigure): PrettyFigure => ({ kind: f.kind, page: f.page, box: f.box, pageW: f.pageW, pageH: f.pageH, image: f.image, caption: f.caption });

export function prettyPattern(p: ParsedPattern & { figures?: LabeledFigure[] }): PrettyPattern {
  const glossary = glossaryFor(p.abbreviations, p.craftId);
  const figs = p.figures ?? [];
  // Photos of the finished piece lead; charts, diagrams and tables stay where they were printed
  const atTop = (f: LabeledFigure) => f.section < 0 || (f.kind === 'PHOTO' && !f.linked);
  const sections = p.sections
    .map((s, si) => {
      let n = 0;
      // Remember which printed step each card came from, so pictures land between the right cards
      const from: number[] = [];
      const rows = s.steps
        .flatMap((st, oi) => {
          const parts = splitStep(st).flatMap(splitPatternRows).filter((x) => x.text.trim() && x.text.replace(/[.:\s]+$/, '').toLowerCase() !== (x.label ?? '').toLowerCase());
          parts.forEach(() => from.push(oi));
          return parts;
        })
        .map((st) => prettyRow(st, glossary, `Step ${++n}`));
      const figures = figs
        .filter((f) => f.section === si && !atTop(f))
        .map((f) => {
          const at = from.findIndex((oi) => oi >= f.after);
          return { before: at < 0 ? rows.length : at, fig: figOf(f) };
        });
      return { title: s.title, rows, figures };
    })
    .filter((s) => s.rows.length || s.figures.length);
  // Only list the abbreviations this pattern actually uses
  const used = new Set(sections.flatMap((s) => s.rows.flatMap((r) => r.blocks.flatMap((b) => b.steps.flatMap((x) => x.tokens.filter((t) => t.meaning).map((t) => t.text.toLowerCase().replace(/\s+/g, ' ')))))));
  return {
    title: p.title,
    designer: p.designer,
    craft: p.craftId,
    sizes: p.sizes,
    materials: p.materials,
    gauge: p.gauge,
    notes: p.notes,
    photos: figs.filter(atTop).map(figOf),
    glossary: glossary.filter((g) => forms(g.abbr).some((f) => used.has(f.toLowerCase())) || p.abbreviations.some((a) => a.abbr === g.abbr)),
    sections,
  };
}

export const stepCount = (r: PrettyRow) => r.blocks.reduce((n, b) => n + b.steps.length, 0);
