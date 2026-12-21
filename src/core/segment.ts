// Splits one row's instruction into small chunks a maker can tick off, and pulls out
// repeat groups so they can be counted: "* K 2, P 2; repeat from * 4 times".
// Shared by the Hankbook annotator and any app that uses the core.

export type Chunk = { text: string };
export type Segment =
  | { kind: 'work'; chunks: Chunk[] }
  // passes: how many times the group is worked in all (null = "across", "around"...)
  | { kind: 'repeat'; chunks: Chunk[]; times: number | null; passes: number | null; until: string | null; marker: string };

const MAX_ATOMS = 3; // stitch instructions per chunk
const MAX_CHARS = 34;

// Split on commas and semicolons that are not inside brackets
function atoms(text: string): string[] {
  const out: string[] = [];
  let depth = 0;
  let cur = '';
  for (const ch of text) {
    if (ch === '(' || ch === '[') depth++;
    if (ch === ')' || ch === ']') depth = Math.max(0, depth - 1);
    if ((ch === ',' || ch === ';') && depth === 0) {
      if (cur.trim()) out.push(cur.trim());
      cur = '';
    } else cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

// Group atoms into readable chunks: "in next st K 1, P 1, K 1 (3 sts in 1 st)" stays together.
function chunk(parts: string[]): Chunk[] {
  const out: Chunk[] = [];
  let cur: string[] = [];
  let holding = false; // inside an "in next st …" group
  const push = () => {
    if (cur.length) out.push({ text: cur.join(', ') });
    cur = [];
    holding = false;
  };
  for (const a of parts) {
    // An aside like "(3 sts in 1 st)" belongs to the stitch before it
    if (/^\(.*\)\.?$/.test(a) && !cur.length && out.length) {
      out[out.length - 1].text += `, ${a}`;
      continue;
    }
    const starts = /^(?:then\s+)?(?:in|into) (?:next|same|each|the next)\b/i.test(a) || /^then\b/i.test(a);
    if (starts) {
      push();
      holding = /^(?:then\s+)?(?:in|into)\b/i.test(a);
    }
    cur.push(a.replace(/^then\s+/i, 'then '));
    const len = cur.join(', ').length;
    if (holding) {
      if (/\)$/.test(a) || cur.length >= 4) push();
    } else if (cur.length >= MAX_ATOMS || len >= MAX_CHARS || /\b(?:turn|across(?: row)?|to end|around)$/i.test(a)) push();
  }
  push();
  // A bare label ("1st PATTERN ROW:") is not something to tick
  return out.filter((c) => !(/:$/.test(c.text) && c.text.length < 32));
}

const NUM_WORDS: Record<string, number> = { once: 1, twice: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12 };
const times = (s: string | undefined): number | null => {
  if (!s) return null;
  const t = s.toLowerCase().trim();
  if (NUM_WORDS[t]) return NUM_WORDS[t];
  const n = parseInt(t, 10);
  return Number.isFinite(n) ? n : null;
};

// "repeat from * 4 times more", "rep from * across", "rpt from * to last 4 sts", "repeat between *'s once"
const REPEAT_TAIL = /[,;.]?\s*(?:and\s+)?(?:rep(?:eat)?|rpt)\s+(?:from|between)\s+(\*{1,2}|†|‡|beg(?:inning)?)(?:['’]s)?\s*(?:(\d+|once|twice|three|four|five|six|seven|eight|nine|ten|eleven|twelve)(?:\s+times?)?(?:\s+more)?|((?:all\s+)?(?:across|around|to end|to last|until|to within|to corner|to next)[^.;,]*?)(?=\s+ending\b|[.;,]|$))?/i;

// Tail segments: an opening aside "(seed st)" belongs to what came before
function attach(segs: Segment[], more: Segment[]) {
  const first = more[0];
  if (first?.kind === 'work' && /^\(.*\)\.?$/.test(first.chunks[0]?.text ?? '') && segs.length) {
    const last = segs[segs.length - 1];
    if (last.chunks.length) last.chunks[last.chunks.length - 1].text += ` ${first.chunks[0].text}`;
    first.chunks.shift();
  }
  segs.push(...more.filter((x) => x.chunks.length));
}

export function segmentRow(text: string): Segment[] {
  // Sentences are worked one after another: "Repeat last 2 rows. 1st ROW: K 1, …"
  const sentences = text.trim().split(/(?<=[.:])\s+(?=[A-Z*(])/);
  if (sentences.length > 1) {
    const all: Segment[] = [];
    for (const x of sentences) attach(all, segmentClause(x));
    // Join neighbouring plain parts so short sentences share a box
    return all.reduce<Segment[]>((acc, sg) => {
      const last = acc[acc.length - 1];
      if (last?.kind === 'work' && sg.kind === 'work') last.chunks.push(...sg.chunks);
      else acc.push(sg);
      return acc;
    }, []);
  }
  return segmentClause(text);
}

function segmentClause(text: string): Segment[] {
  const t = text.trim();
  if (!t) return [];
  const segs: Segment[] = [];

  // 1) Star repeats: "lead, * body, repeat from * N times, tail"
  const rep = REPEAT_TAIL.exec(t);
  const fromBeg = !!rep && /^beg/i.test(rep[1]);
  // "repeat from beg": the repeated part is everything since the start of this clause
  const marker = rep ? (fromBeg ? '' : rep[1]) : undefined;
  let star = marker ? t.indexOf(marker) : -1;
  if (rep && fromBeg) {
    const before = t.slice(0, rep.index);
    const cut = Math.max(before.lastIndexOf(';'), before.lastIndexOf(':'), before.lastIndexOf('. '), before.lastIndexOf('then ') - 1);
    star = cut > 0 ? cut + 1 : 0;
  }
  if (rep && marker !== undefined && star >= 0 && star < rep.index) {
    const lead = t.slice(0, star).trim().replace(/[,;]$/, '');
    let body = t.slice(star + marker.length, rep.index).trim().replace(/^then\s+/i, '').replace(/[,;]$/, '');
    // A second star closes the group ("* … *, repeat between *'s")
    const close = marker ? body.lastIndexOf(marker) : -1;
    if (close > 0) body = body.slice(0, close).trim().replace(/[,;]$/, '');
    let tail = t.slice(rep.index + rep[0].length).trim().replace(/^[,;.]\s*/, '');
    // "(seed st)" right after the repeat names it
    const aside = /^(\([^()]{1,30}\))[,;.]?\s*/.exec(tail);
    let name = '';
    if (aside) {
      name = ` ${aside[1]}`;
      tail = tail.slice(aside[0].length);
    }
    if (lead) segs.push({ kind: 'work', chunks: chunk(atoms(lead)) });
    // Vintage and US convention: "repeat from * 3 times" = 4 in all (the first pass is worked as written)
    const n = times(rep[2]);
    const body_ = chunk(atoms(body));
    if (name && body_.length) body_[body_.length - 1].text += name;
    segs.push({ kind: 'repeat', chunks: body_, times: n, passes: n === null ? null : n + 1, until: rep[3]?.trim() ?? null, marker: marker || 'beg' });
    if (tail) attach(segs, segmentClause(tail));
    return segs.filter((s) => s.chunks.length);
  }

  // 2) Bracket repeats: "(K 2, P 2) 3 times", "[k2tog, yo] x 4"
  const br = /[([]([^()[\]]{3,})[)\]]\s*(?:(\d+|twice|three|four|five|six|seven|eight|nine|ten)\s*times|x\s?(\d+))/i.exec(t);
  if (br && atoms(br[1]).length >= 2) {
    const lead = t.slice(0, br.index).trim().replace(/[,;]$/, '');
    const tail = t.slice(br.index + br[0].length).trim().replace(/^[,;.]\s*/, '');
    if (lead) segs.push(...segmentClause(lead));
    const n = times(br[2] ?? br[3]);
    segs.push({ kind: 'repeat', chunks: chunk(atoms(br[1])), times: n, passes: n, until: null, marker: '()' });
    if (tail) attach(segs, segmentClause(tail));
    return segs.filter((s) => s.chunks.length);
  }

  // 3) Plain work
  return [{ kind: 'work', chunks: chunk(atoms(t)) }];
}

// Worth showing as a checklist? Short rows ("K across.") are one tap.
export const isComplex = (text: string) => {
  const s = segmentRow(text);
  return s.some((x) => x.kind === 'repeat') || s.reduce((n, x) => n + x.chunks.length, 0) >= 3;
};

// The flat list of things to tick for a row: each chunk, with repeat groups unrolled
// into one pass per repeat when the count is known (open-ended repeats get one pass
// the maker can tick as many times as needed).
export type Tick = { seg: number; chunk: number; pass: number; passes: number | null; text: string; repeat: boolean };
export function ticks(text: string): Tick[] {
  const out: Tick[] = [];
  segmentRow(text).forEach((s, si) => {
    const passes = s.kind === 'repeat' ? s.passes : 1;
    const n = s.kind === 'repeat' && s.passes ? s.passes : 1;
    for (let p = 1; p <= n; p++) s.chunks.forEach((c, ci) => out.push({ seg: si, chunk: ci, pass: p, passes, text: c.text, repeat: s.kind === 'repeat' }));
  });
  return out;
}
