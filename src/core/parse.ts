// Turns text pulled from a pattern (PDF text layer, or on-device text recognition)
// into a structured pattern: title, materials, gauge, sizes, abbreviations, and
// sections of steps with row labels and row ranges, so the Barn can count along.
// Pure TypeScript with no app imports, so it runs in tests too.
import { guessCraft, techniquesIn, type CraftGuess } from './techniques';

export type RawLine = { t: string; s?: number; b?: boolean; page?: number; y?: number; x?: number; id?: string };
// What the parser decided each line was (by line id), for prelabelling annotation tools.
export type Trace = Map<string, { role: string; group: number }>;
export type RawPage = { n: number; w: number; h: number; lines: RawLine[] };
export type RawPhoto = { page: number; x?: number; y: number; w: number; h: number; pxW?: number; pxH?: number; data: string };

export type StepKind = 'row' | 'round' | 'step';
export type Step = {
  id: string;
  label: string | null; // "Row 3", "Rnds 5–8", "Next row"
  kind: StepKind;
  text: string;
  rowStart?: number;
  rowEnd?: number;
  side?: 'RS' | 'WS';
  techniques: string[];
};
export type Section = { title: string; steps: Step[] };
export type Abbrev = { abbr: string; meaning: string };
export type Photo = { uri: string; w: number; h: number; caption?: string };
export type ParsedPattern = {
  title: string;
  designer?: string;
  craftId?: CraftGuess;
  intro: string[];
  sizes: string[];
  materials: string[];
  gauge: string[];
  abbreviations: Abbrev[];
  notes: string[];
  sections: Section[];
  photos: Photo[];
  source: 'pdf' | 'scan' | 'photo' | 'text';
  warnings: string[];
};

// ---------------------------------------------------------------- vocabulary

const ORD: Record<string, number> = {
  first: 1, second: 2, third: 3, fourth: 4, fifth: 5, sixth: 6, seventh: 7, eighth: 8, ninth: 9, tenth: 10,
  eleventh: 11, twelfth: 12, thirteenth: 13, fourteenth: 14, fifteenth: 15, sixteenth: 16, seventeenth: 17,
  eighteenth: 18, nineteenth: 19, twentieth: 20, thirtieth: 30, fortieth: 40,
};
const TENS: Record<string, number> = { twenty: 20, thirty: 30, forty: 40, fifty: 50 };
const ORD_WORD = '(?:(?:twenty|thirty|forty|fifty)[- ])?(?:first|second|third|fourth|fifth|sixth|seventh|eighth|ninth|tenth|eleventh|twelfth|thirteenth|fourteenth|fifteenth|sixteenth|seventeenth|eighteenth|nineteenth|twentieth|thirtieth|fortieth)';
function ordinal(word: string): number | undefined {
  const w = word.toLowerCase().replace(/\s+/g, '-');
  if (ORD[w]) return ORD[w];
  const [a, b] = w.split('-');
  if (TENS[a] && ORD[b]) return TENS[a] + ORD[b];
  const n = parseInt(w, 10);
  return Number.isFinite(n) ? n : undefined;
}

const UNIT = '(?:rows?|rnds?|rounds?|r(?=\\s*\\d))';
const NUM = `(?:\\d{1,3}(?:st|nd|rd|th)?|${ORD_WORD})`;
const RANGE_SEP = '(?:\\s*(?:-|–|—|to|through|thru|&|and|,)\\s*)';
const SIDE = '(?:\\s*\\((?:rs|ws|right side|wrong side)\\))';

// "Row 3:", "Rows 5-8 (RS):", "Rnd 12.", "R4:", "Set-up row:", "Next 3 rows:", "Last row:"
const ROW_A = new RegExp(`^(${UNIT})\\s*(${NUM})(?:${RANGE_SEP}(?:${UNIT}\\s*)?(${NUM}))*(?:\\s*\\(?(?:and|&)\\s+(?:all\\s+)?(?:following\\s+)?(?:alt(?:ernate)?|odd|even|ws|rs)\\s+${UNIT}\\)?)?(${SIDE})?\\s*(?:[:.]|—|–|-(?!\\d)|\\s(?=[A-Z*(]))\\s*`, 'i');
// "1st ROW:", "2nd AND ALL EVEN ROWS:", "Fifth row :—", "17th, 18th (19th, 20th) ROUNDS:"
const ROW_B = new RegExp(`^(${NUM})(?:(?:${RANGE_SEP}|\\s*\\(\\s*)(?:${NUM})\\)?)*\\s*(?:\\(\\s*${NUM}(?:${RANGE_SEP}${NUM})*\\s*\\)\\s*)?(?:and all (?:even|odd|following) )?(${UNIT})(${SIDE})?\\s*(?::—|:-|[:.]|—|–)\\s*`, 'i');
const ROW_NEXT = new RegExp(`^((?:set[- ]?up|foundation|next|last|final|following)(?:\\s+(\\d+))?\\s+${UNIT})(${SIDE})?\\s*(?:[:.]|—|–)\\s*`, 'i');
const NUMBERED = /^(\d{1,3})\.\s+(?=[A-Z*(])/; // "1. Purl 2, slip..." (old leaflets)

export const ROW_MARK_INLINE = new RegExp(
  `(?<=^|[.;)!]\\s{1,3}|\\.\\s*—\\s*)(?:(?:${UNIT})\\s*${NUM}(?:${RANGE_SEP}(?:${UNIT}\\s*)?${NUM})*${SIDE}?\\s*[:.]|${NUM}(?:(?:${RANGE_SEP}|\\s*\\(\\s*)${NUM}\\)?)*\\s*(?:\\(\\s*${NUM}(?:${RANGE_SEP}${NUM})*\\s*\\)\\s*)?(?:and all (?:even|odd|following) )?${UNIT}${SIDE}?\\s*(?::—|[:.]|—)|(?:set[- ]?up|foundation|next|last)(?:\\s+\\d+)?\\s+${UNIT}${SIDE}?\\s*[:.])`,
  'gi',
);
// "TOP:", "SHAPE PEAK AS FOLLOWS:", "FINISHING:", "CHIN STRAP for Ladies hat:"
const CAPS_LABEL_INLINE = /(?<=^|[.;)]\s{1,3})([A-Z][A-Z’'&/-]+(?:\s+[A-Z][A-Z’'&/-]+){0,5}(?:\s+(?:for|of|and|to)\s+[A-Za-z’' ]{1,24})?(?:\s*\([^)]{1,24}\))?)(?::\s+|\s?—\s?)/g;

const HEAD = {
  materials: /^(?:materials?(?: required| needed| list)?|you(?:’ll| will)? need|what you(?:’ll)? need|supplies|yarn and (?:needles|hook)|yarn)\s*:?$/i,
  gauge: /^(?:gauge|tension)\s*:?$/i,
  abbreviations: /^(?:(?:knitting|crochet|special)\s+)?(?:abbreviations(?: and terms(?: used)?)?|stitch guide|special stitches|terms used|explanation of (?:the )?terms.*)\s*:?$/i,
  sizes: /^(?:sizes?|finished (?:size|measurements?)|measurements?|to fit)\s*:?$/i,
  notes: /^(?:notes?|pattern notes|before you begin|hints?)\s*:?$/i,
};
// Common section names in patterns, recognised even when there's no font information (scans).
const SECTION_WORDS = /^(?:instructions|directions|pattern|the pattern|method|body|back|front|left front|right front|fronts|sleeves?|yoke|neck(?:band| edge)?|collar|hood|brim|crown|band|cuff|cuffs|ribbing|edging|border|finishing|assembly|making up|to make up|blocking|hat|cap|beret|tam|scarf|cowl|mittens?|gloves?|socks?|booties|bootees|slippers|sweater|cardigan|jacket|vest|shawl|stole|afghan|blanket|pillow|square|motif|joining|heel|toe|foot|leg|gusset|thumb|top|bottom|sides?|straps?|ties|pocket|pockets|skirt|bodice|tassels?|fringe|flowers?|leaves|bow|button|buttons|i-cord)(?:\s*\((?:make|work) \d+\))?\s*:?$/i;

const INLINE = {
  materials: /^(?:materials?(?: required| needed)?|you(?:’ll| will)? need|supplies)\s*:\s*(.+)$/i,
  gauge: /^(?:gauge|tension)\s*:?\s*(.+)$/i,
  sizes: /^(?:sizes?|finished (?:size|measurements?)|measurements?)\s*:\s*(.+)$|^((?:approximate|approx\.?|finished)(?: blocked)? (?:size|measurements?)\b.+)$/i,
  designer: /^(?:by|designed by|design(?:er)?\s*:|pattern by|©\s*\d{4})\s+(.{2,60})$/i,
};
const JUNK = [
  /^page\s+\d+(?:\s+of\s+\d+)?$/i,
  /^\d{1,3}$/,
  /^(?:©|copyright)\b.*(?:all rights|reserved|\d{4})/i,
  /^(?:www\.|https?:\/\/)\S+$/i,
  /^continued (?:on|from) page \d+/i,
  /^(?:uncaptioned|photo|image|illustration|fig(?:ure)?\.? ?\d+)$/i,
];

// ---------------------------------------------------------------- helpers

// A running header such as "10 Handbook of Wool Knitting" or "Leaflet No. 4 · page 2"
const looksLikeRunningHeader = (t: string) => /^\d{1,3}\s+[A-Z]/.test(t) || /[A-Za-z]\s+\d{1,3}$/.test(t) || /[|·•]/.test(t) || /^[^A-Za-z]*$/.test(t);
const letterShare = (t: string) => t.replace(/[^A-Za-z]/g, '').length / Math.max(1, t.length);
const BULLET = /^[•▪●◦»›+–]\s+|^[-*]\s+(?=[A-Z0-9])/;

const clean = (s: string) =>
  s
    .replace(/\u00ad/g, '')
    .replace(/[\u2010\u2011]/g, '-')
    .replace(/\ufb01/g, 'fi')
    .replace(/\ufb02/g, 'fl')
    .replace(/\s+/g, ' ')
    .trim();
const isCapsLine = (t: string) => {
  const letters = t.replace(/[^A-Za-z]/g, '');
  return letters.length >= 3 && letters === letters.toUpperCase() && t.length <= 48 && !/\d{2,}/.test(t) && !/[,;]/.test(t);
};
const endsSentence = (t: string) => /[.!?:;)\]]["”’]?$/.test(t);
const startsLower = (t: string) => /^[a-z(]/.test(t);

export function rowMeta(text: string): Omit<Step, 'id' | 'techniques'> {
  let m = text.match(ROW_A);
  if (m) {
    const unit = m[1].toLowerCase();
    const nums = [...m[0].matchAll(new RegExp(NUM, 'gi'))].map((x) => ordinal(x[0].replace(/(st|nd|rd|th)$/i, ''))).filter((n): n is number => !!n);
    const start = nums[0];
    const end = nums.length > 1 ? nums[nums.length - 1] : start;
    const round = unit.startsWith('r') && unit !== 'r' && !unit.startsWith('row');
    const side = /\b(rs|right side)\b/i.test(m[5] ?? '') ? 'RS' : /\b(ws|wrong side)\b/i.test(m[5] ?? '') ? 'WS' : undefined;
    const label = `${round ? 'Rnd' : 'Row'}${start !== end ? 's' : ''} ${start}${start !== end ? `–${end}` : ''}${/even|odd|alt|following/i.test(m[0]) ? ` (and ${m[0].match(/even|odd|alt\w*|following/i)![0].toLowerCase()} ${round ? 'rnds' : 'rows'})` : ''}`;
    return { label, kind: round ? 'round' : 'row', text: text.slice(m[0].length).trim(), rowStart: start, rowEnd: end, side };
  }
  m = text.match(ROW_B);
  if (m) {
    const unit = m[2].toLowerCase();
    const round = unit.startsWith('rnd') || unit.startsWith('round');
    const head = m[0];
    const nums = [...head.replace(/\([^)]*\)/g, ' ').matchAll(new RegExp(NUM, 'gi'))].map((x) => ordinal(x[0].replace(/(st|nd|rd|th)$/i, ''))).filter((n): n is number => !!n);
    const start = nums[0];
    const end = nums.length > 1 ? nums[nums.length - 1] : start;
    const side = /\b(rs|right side)\b/i.test(m[3] ?? '') ? 'RS' : /\b(ws|wrong side)\b/i.test(m[3] ?? '') ? 'WS' : undefined;
    const allEven = /and all (even|odd|following)/i.exec(head);
    const label = `${round ? 'Rnd' : 'Row'}${start !== end ? 's' : ''} ${start}${start !== end ? `–${end}` : ''}${allEven ? ` (and all ${allEven[1].toLowerCase()})` : ''}`;
    return { label, kind: round ? 'round' : 'row', text: text.slice(head.length).trim(), rowStart: start, rowEnd: end, side };
  }
  m = text.match(ROW_NEXT);
  if (m) {
    const round = /rnd|round/i.test(m[1]);
    const words = m[1].replace(/\s+/g, ' ');
    return { label: words.charAt(0).toUpperCase() + words.slice(1).toLowerCase(), kind: round ? 'round' : 'row', text: text.slice(m[0].length).trim() };
  }
  return { label: null, kind: 'step', text };
}

// Split run-in paragraphs ("... across row. 2nd ROW: P 1 ...") at row markers and
// capitalised sub-labels ("TOP:", "FINISHING:").
export function splitRunIn(text: string): { label?: string; text: string }[] {
  const cuts: { at: number; label?: string; len: number }[] = [];
  for (const m of text.matchAll(ROW_MARK_INLINE)) if (m.index! > 0) cuts.push({ at: m.index!, len: 0 });
  for (const m of text.matchAll(CAPS_LABEL_INLINE)) {
    const label = m[1].trim();
    if (/^(?:K|P|SC|DC|HDC|TR|CH|RS|WS|MC|CC|OR|AND|NOTE)$/.test(label) || /(?:^|\s)(?:ROWS?|ROUNDS?|RNDS?)$/.test(label)) continue;
    if (ROW_A.test(m[0]) || ROW_B.test(m[0]) || ROW_NEXT.test(m[0])) continue;
    cuts.push({ at: m.index!, label, len: m[0].length });
  }
  cuts.sort((a, b) => a.at - b.at);
  const out: { label?: string; text: string }[] = [];
  let pos = 0;
  let pendingLabel: string | undefined;
  for (const c of cuts) {
    if (c.at < pos) continue;
    const piece = text.slice(pos, c.at).trim();
    if (piece) out.push({ label: pendingLabel, text: piece });
    pendingLabel = c.label;
    pos = c.at + c.len;
    if (c.label === undefined) pendingLabel = undefined;
  }
  const rest = text.slice(pos).trim();
  if (rest || pendingLabel) out.push({ label: pendingLabel, text: rest });
  // A label with no text of its own heads the next piece
  return out.filter((p) => p.text || p.label);
}

function parseAbbrev(line: string): Abbrev | null {
  const t = clean(line);
  let m = t.match(/^([A-Za-z0-9][\w.&/() ]{0,12}?)\s*(?:[–—=:~]|\s-\s)\s*(.{2,80})$/);
  if (m) return { abbr: m[1].trim(), meaning: m[2].trim() };
  // "Chain ch" / "Single Crochet s c" (meaning first, abbreviation last, lower case)
  m = t.match(/^([A-Z][A-Za-z ]{2,40}?)\s+((?:[a-z][a-z.]{0,4})(?:\s[a-z][a-z.]{0,4}){0,3})$/);
  if (m) return { abbr: m[2].trim(), meaning: m[1].trim() };
  // "K Knit" / "dpn Double pointed needle" (abbreviation first)
  m = t.match(/^([A-Za-z][A-Za-z.()\-/]{0,8}(?:\s[a-z.]{1,3})?)\s{1,3}([A-Z][a-z].{1,60})$/);
  if (m) return { abbr: m[1].trim(), meaning: m[2].trim() };
  return null;
}

// ---------------------------------------------------------------- main

type Block = { t: string; heading: boolean; size: number; page: number; y: number; ids: string[] };

export function parsePattern(
  input: { pages?: RawPage[]; lines?: RawLine[]; photos?: RawPhoto[] },
  opts: { source: ParsedPattern['source']; fallbackTitle?: string; photoUri?: (p: RawPhoto, i: number) => string; trace?: Trace },
): ParsedPattern {
  const warnings: string[] = [];
  let groupN = 0;
  const mark = (ids: (string | undefined)[], role: string, group = ++groupN) => {
    if (opts.trace) for (const id of ids) if (id) opts.trace.set(id, { role, group });
  };
  const pages: RawPage[] = input.pages ?? [{ n: 1, w: 612, h: 792, lines: input.lines ?? [] }];

  // 1. Drop running headers/footers: text that repeats on 2+ pages near the edges
  const sig = (t: string) => t.replace(/\d+/g, '#').toLowerCase();
  const seen: Record<string, number> = {};
  for (const p of pages) for (const k of new Set(p.lines.filter((l) => (l.y ?? 400) < p.h * 0.09 || (l.y ?? 0) > p.h * 0.91).map((l) => sig(l.t)))) seen[k] = (seen[k] ?? 0) + 1;
  const lines: (RawLine & { page: number })[] = [];
  for (const p of pages)
    for (const l of p.lines) {
      const t = clean(l.t);
      if (!t) continue;
      const edge = (l.y ?? 400) < p.h * 0.09 || (l.y ?? 0) > p.h * 0.91;
      if (edge && pages.length > 1 && (seen[sig(t)] ?? 0) >= 2) {
        mark([l.id], 'PAGE_FURNITURE');
        continue;
      }
      if (JUNK.some((re) => re.test(t))) {
        mark([l.id], 'PAGE_FURNITURE');
        continue;
      }
      lines.push({ ...l, t, page: p.n });
    }

  // 2. Body size = the size most text is set in
  const sizeChars: Record<string, number> = {};
  for (const l of lines) if (l.s) sizeChars[l.s.toFixed(1)] = (sizeChars[l.s.toFixed(1)] ?? 0) + l.t.length;
  const body = Number(Object.entries(sizeChars).sort((a, b) => b[1] - a[1])[0]?.[0] ?? 0) || 0;

  // 3. Title: the biggest type near the top of page 1
  let title = '';
  let titleIdx: number[] = [];
  const firstPage = lines.filter((l) => l.page === pages[0].n).slice(0, 14);
  if (body && firstPage.some((l) => (l.s ?? 0) >= body * 1.3)) {
    const max = Math.max(...firstPage.map((l) => l.s ?? 0));
    const idx = firstPage.map((l, i) => ((l.s ?? 0) >= max * 0.92 ? i : -1)).filter((i) => i >= 0);
    // consecutive lines of the title size
    const run = [idx[0]];
    for (let k = 1; k < idx.length && idx[k] === run[run.length - 1] + 1; k++) run.push(idx[k]);
    title = run.map((i) => firstPage[i].t).join(' ');
    titleIdx = run;
  } else {
    const i = firstPage.findIndex(
      (l) => l.t.length > 3 && l.t.length < 70 && letterShare(l.t) > 0.6 && /[a-z]/i.test(l.t) && l.t.split(' ').length <= 10 && !looksLikeRunningHeader(l.t) && !Object.values(HEAD).some((re) => re.test(l.t)) && !rowMeta(l.t).label && !/^(?:designed|by|pattern by|©)/i.test(l.t),
    );
    if (i >= 0) {
      title = firstPage[i].t;
      titleIdx = [i];
      const nx = firstPage[i + 1];
      if (nx && /^(?:with|and|for|in|of|&)\b/i.test(nx.t) && nx.t.length < 40) {
        title += ` ${nx.t}`;
        titleIdx.push(i + 1);
      }
    }
  }
  const titleLines = new Set(titleIdx.map((i) => firstPage[i]));
  mark([...titleLines].map((l) => l.id), 'TITLE');
  title = titleCase(title.replace(/\s*[-–—:]\s*$/, '').trim()) || opts.fallbackTitle || 'Imported pattern';

  // 3b. Captions: a short line set just under a photo (smaller than body text when sizes are known)
  const captionOf = new Map<number, string>();
  const captionLines = new Set<RawLine>();
  (input.photos ?? []).forEach((p, i) => {
    const pg = pages.find((x) => x.n === p.page);
    const cap = pg?.lines.find(
      (l) =>
        l.y !== undefined &&
        l.y > p.y + p.h - 2 &&
        l.y < p.y + p.h + 24 &&
        clean(l.t).length <= 70 &&
        (l.x === undefined || p.x === undefined || (l.x >= p.x - 6 && l.x <= p.x + p.w)) &&
        (!body || (l.s ?? body) < body * 0.97) &&
        !rowMeta(clean(l.t)).label,
    );
    if (cap) {
      captionLines.add(cap);
      mark([cap.id], 'CAPTION');
      if (!/^(?:uncaptioned|photo|image|illustration)$/i.test(clean(cap.t))) captionOf.set(i, clean(cap.t));
    }
  });

  // 4. Blocks: headings, and paragraphs re-joined across line wraps
  const blocks: Block[] = [];
  const isHeading = (l: RawLine) => {
    const t = l.t;
    if (rowMeta(t).label || t.length > 64) return false;
    if (Object.values(HEAD).some((re) => re.test(t)) || SECTION_WORDS.test(t)) return true;
    if (!body && t.length <= 32 && t.replace(/[^A-Za-z]/g, '').length >= 4 && /^[A-Z]/.test(t) && !/[\d,;.]/.test(t) && t.split(' ').length <= 4 && letterShare(t) > 0.7 && !looksLikeRunningHeader(t)) return true;
    if (/[,;]\s|\.\s+\S/.test(t)) return false;
    if (body && (l.s ?? 0) >= body * 1.12) return true;
    if (l.b && t.length <= 48 && !endsSentence(t.replace(/:$/, ''))) return true;
    return isCapsLine(t) && !INLINE.gauge.test(t);
  };
  let listMode = false; // under Materials, Gauge, Sizes or Abbreviations each line is its own item
  for (const raw of lines) {
    if (titleLines.has(raw) || [...captionLines].some((c) => c.t === raw.t && c.y === raw.y && raw.page === pages.find((pg) => pg.lines.includes(c))?.n)) continue;
    if (!body && looksLikeRunningHeader(raw.t) && raw.t.length > 8) {
      mark([raw.id], 'PAGE_FURNITURE');
      continue;
    }
    const bullet = BULLET.test(raw.t);
    const l = bullet ? { ...raw, t: raw.t.replace(BULLET, '') } : raw;
    // Inside a list, capitals ("AMERICAN THREAD DAWN WORSTED") are items, not headings
    const heading = isHeading(l) && !(listMode && !Object.values(HEAD).some((re) => re.test(l.t.replace(/:$/, ''))) && !SECTION_WORDS.test(l.t) && !(body && (l.s ?? 0) >= body * 1.12));
    if (heading) listMode = [HEAD.materials, HEAD.gauge, HEAD.sizes, HEAD.abbreviations].some((re) => re.test(l.t.replace(/:$/, '')));
    else if (INLINE.materials.test(l.t)) listMode = true;
    else if (looksLikeInstruction(l.t)) listMode = false;
    const prev = blocks[blocks.length - 1];
    // "... (9th, 10th)" + "ROUNDS: Work even" is one label broken across lines
    const labelWrap = prev && !prev.heading && /\b\d+(?:st|nd|rd|th)\)?$/i.test(prev.t) && /^(?:rows?|rounds?|rnds?)\b/i.test(l.t);
    const continues = prev && !prev.heading && (labelWrap || startsLower(l.t) || /^(?:or|and|&|OR ANY)\b/.test(l.t) || /(?:[,(&]|\b(?:or|and|of|for|in|with|result in))$/i.test(prev.t));
    const newItem = heading || bullet || !prev || prev.heading || (listMode && !continues) || (rowMeta(l.t).label && !labelWrap) || NUMBERED.test(l.t) || INLINE.gauge.test(l.t) || INLINE.sizes.test(l.t) || INLINE.materials.test(l.t);
    const gap = prev && l.page === prev.page && l.y !== undefined && (l.s ?? body) ? l.y - prev.y > (l.s || body || 10) * 2.1 : false;
    const join = (labelWrap && !gap) || (!newItem && !gap && prev && (!endsSentence(prev.t) || startsLower(l.t)) && !(prev.page !== l.page && endsSentence(prev.t)));
    if (join && prev) {
      prev.t = /[a-z]-$/.test(prev.t) && startsLower(l.t) ? prev.t.slice(0, -1) + l.t : `${prev.t} ${l.t}`;
      prev.y = l.y ?? prev.y;
      prev.page = l.page;
      prev.ids.push(raw.id ?? '');
    } else blocks.push({ t: l.t, heading, size: l.s ?? 0, page: l.page, y: l.y ?? 0, ids: [raw.id ?? ''] });
  }

  // 5. Walk the blocks into the pattern's parts
  const out: ParsedPattern = { title, intro: [], sizes: [], materials: [], gauge: [], abbreviations: [], notes: [], sections: [], photos: [], source: opts.source, warnings };
  type Mode = 'intro' | 'materials' | 'gauge' | 'abbreviations' | 'sizes' | 'notes' | 'steps';
  let mode: Mode = 'intro';
  let section: Section | null = null;
  let stepNo = 0;
  const allText: string[] = [];
  const pushStep = (piece: { label?: string; text: string }) => {
    if (!section) {
      section = { title: '', steps: [] };
      out.sections.push(section);
    }
    if (piece.label && !piece.text) {
      section = { title: titleCase(piece.label), steps: [] };
      out.sections.push(section);
      return;
    }
    const numbered = piece.text.match(NUMBERED);
    let meta = rowMeta(piece.text);
    if (!meta.label && numbered) meta = { label: `Row ${numbered[1]}`, kind: 'row', text: piece.text.slice(numbered[0].length), rowStart: +numbered[1], rowEnd: +numbered[1] };
    if (piece.label && meta.label) meta.label = `${titleCase(piece.label)} · ${meta.label}`;
    else if (piece.label) meta.label = titleCase(piece.label);
    section.steps.push({ id: `s${++stepNo}`, ...meta, text: meta.text || piece.text, techniques: [] });
    allText.push(piece.text);
  };
  const newSection = (t: string) => {
    section = { title: titleCase(t.replace(/:$/, '')), steps: [] };
    out.sections.push(section);
    mode = 'steps';
  };

  for (const b of blocks) {
    const t = b.t;
    const role = (r: string) => mark(b.ids, r);
    if (b.heading) {
      const h = t.replace(/:$/, '');
      role(Object.values(HEAD).some((re) => re.test(h)) ? 'HEADING' : mode === 'materials' && !out.materials.length && !/instructions|directions|pattern/i.test(h) ? 'MATERIALS' : 'SECTION');
      if (HEAD.materials.test(h)) mode = 'materials';
      else if (HEAD.gauge.test(h)) mode = 'gauge';
      else if (HEAD.abbreviations.test(h)) mode = 'abbreviations';
      else if (HEAD.sizes.test(h)) mode = 'sizes';
      else if (HEAD.notes.test(h)) mode = 'notes';
      else if (mode === 'materials' && !out.materials.length && !/instructions|directions|pattern/i.test(h)) out.materials.push(h); // e.g. yarn brand in caps
      else newSection(h);
      continue;
    }
    // Labelled facts anywhere
    const designer = t.match(INLINE.designer);
    if (designer && !out.designer && t.length < 70) {
      role('BYLINE');
      out.designer = designer[1].replace(/[.,;]$/, '');
      continue;
    }
    const mat = t.match(INLINE.materials);
    if (mat) {
      role('MATERIALS');
      mode = 'materials';
      out.materials.push(...splitList(mat[1]));
      continue;
    }
    const g = t.match(INLINE.gauge);
    if (g && t.length < 180) {
      role('GAUGE');
      out.gauge.push(g[1].replace(/^[:\s]+/, ''));
      if (mode === 'materials') mode = 'gauge';
      continue;
    }
    const sz = t.match(INLINE.sizes);
    if (sz && t.length < 200) {
      role('SIZES');
      out.sizes.push(sz[1] ?? sz[2]);
      continue;
    }
    if (/^(?:directions are given|instructions are (?:written|given)|note\s*:)/i.test(t)) {
      role('NOTE');
      out.notes.push(t.replace(/^note\s*:\s*/i, ''));
      continue;
    }
    const before = { st: allText.length, m: out.materials.length, g: out.gauge.length, z: out.sizes.length, a: out.abbreviations.length, n: out.notes.length, i: out.intro.length };
    switch (mode) {
      case 'materials':
        if (looksLikeInstruction(t)) {
          mode = 'steps';
          splitRunIn(t).forEach(pushStep);
        } else out.materials.push(...splitList(t));
        break;
      case 'gauge':
        if (looksLikeInstruction(t)) {
          mode = 'steps';
          splitRunIn(t).forEach(pushStep);
        } else out.gauge.push(t);
        break;
      case 'sizes':
        if (looksLikeInstruction(t)) {
          mode = 'steps';
          splitRunIn(t).forEach(pushStep);
        } else out.sizes.push(t);
        break;
      case 'abbreviations': {
        if (looksLikeInstruction(t)) {
          mode = 'steps';
          splitRunIn(t).forEach(pushStep);
          break;
        }
        const AB = '(?:sl st|s c|d c|h d c|tr c|dc tr|[A-Za-z][\\w()./]{0,6})';
        const many = [...t.matchAll(new RegExp(`(?:^|\\s)(${AB})\\s+[-–—=~]\\s+(.+?)(?=\\s+${AB}\\s+[-–—=~]\\s|$)`, 'g'))];
        if (many.length > 1) many.forEach((m) => out.abbreviations.push({ abbr: m[1].trim(), meaning: m[2].trim() }));
        else {
          const a = parseAbbrev(t);
          if (a) out.abbreviations.push(a);
          else if (t.length > 80) out.notes.push(t);
        }
        break;
      }
      case 'notes':
        if (looksLikeInstruction(t)) {
          mode = 'steps';
          splitRunIn(t).forEach(pushStep);
        } else out.notes.push(t);
        break;
      case 'intro':
        if (looksLikeInstruction(t)) {
          mode = 'steps';
          splitRunIn(t).forEach(pushStep);
        } else out.intro.push(t);
        break;
      default:
        splitRunIn(t).forEach(pushStep);
    }
    if (allText.length > before.st) role('STEP');
    else if (out.materials.length > before.m) role('MATERIALS');
    else if (out.gauge.length > before.g) role('GAUGE');
    else if (out.sizes.length > before.z) role('SIZES');
    else if (out.abbreviations.length > before.a) role('ABBREV');
    else if (out.notes.length > before.n || out.intro.length > before.i) role('NOTE');
  }
  out.sections = out.sections.filter((s) => s.steps.length);

  // 6. Craft and techniques
  const corpus = [out.materials.join(' '), allText.join(' ')].join(' ');
  out.craftId = guessCraft(corpus);
  for (const s of out.sections) for (const st of s.steps) st.techniques = techniquesIn(`${st.label ?? ''} ${st.text}`, out.craftId);

  // 7. Photos, with captions found above; the biggest one leads (yarn-label ads are small)
  (input.photos ?? []).forEach((p, i) => {
    out.photos.push({ uri: opts.photoUri ? opts.photoUri(p, i) : p.data, w: p.pxW ?? p.w, h: p.pxH ?? p.h, caption: captionOf.get(i) });
  });
  const area = (i: number) => (input.photos![i].w ?? 0) * (input.photos![i].h ?? 0);
  if (out.photos.length > 1) {
    const big = out.photos.map((_, i) => i).sort((a, b) => area(b) - area(a))[0];
    if (big > 0) out.photos.unshift(...out.photos.splice(big, 1));
  }

  if (!out.sections.length) warnings.push('No steps were found. You can still view the original and count by hand.');
  if (!out.materials.length) warnings.push('No materials list was found.');
  return out;
}

function looksLikeInstruction(t: string) {
  return !!rowMeta(t).label || NUMBERED.test(t) || /^(?:with|using|cast on|ch \d|chain|starting|beg(?:in)?|work|join|attach|make|knit|purl|rep(?:eat)?|turn|fasten|sl(?:ip)?)\b/i.test(t) || ROW_MARK_INLINE.test(t);
}

function splitList(t: string): string[] {
  const parts = t
    .split(/\s*(?:;|•|▪|\n)\s*/)
    .map((x) => x.trim())
    .filter(Boolean);
  return parts.length ? parts : [t];
}

function titleCase(s: string) {
  if (s !== s.toUpperCase()) return s;
  const small = new Set(['a', 'an', 'and', 'at', 'for', 'in', 'of', 'on', 'or', 'the', 'to', 'with']);
  return s
    .toLowerCase()
    .split(' ')
    .map((w, i) => (i > 0 && small.has(w) ? w : w.replace(/(^|[(/-])([a-z’'])/g, (_m, a: string, b: string) => a + b.toUpperCase())))
    .join(' ');
}

// ---------------------------------------------------------------- counting

// The counter walks the pattern step by step; a row range ("Rows 5–8") counts as
// one position per row, so the big number always matches the pattern's own rows.
export type Position = { sectionIdx: number; stepIdx: number; row?: number; of?: number };
export function positions(p: ParsedPattern): Position[] {
  const out: Position[] = [];
  p.sections.forEach((s, si) =>
    s.steps.forEach((st, ti) => {
      if (st.rowStart && st.rowEnd && st.rowEnd > st.rowStart && st.rowEnd - st.rowStart < 200) {
        for (let r = st.rowStart; r <= st.rowEnd; r++) out.push({ sectionIdx: si, stepIdx: ti, row: r, of: st.rowEnd });
      } else out.push({ sectionIdx: si, stepIdx: ti, row: st.rowStart });
    }),
  );
  return out;
}

// Plain text of the steps, one per line, for the "edit steps" view.
export const stepsAsText = (p: ParsedPattern) => p.sections.flatMap((s) => [...(s.title ? [`${s.title}:`] : []), ...s.steps.map((st) => (st.label ? `${st.label}: ${st.text}` : st.text))]).join('\n');
