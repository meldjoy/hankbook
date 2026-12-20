// PDF → Yarnchive pages: words with boxes, lines in reading order, image regions.
// Works in browsers (with page images) and in Node (text and regions only).
// pdf.js is passed in so each environment can load it its own way.
import type { Box, Line, Page, Region, Word } from './schema';

type PdfJs = typeof import('pdfjs-dist');
type Run = { str: string; x: number; y: number; w: number; size: number; bold: boolean };

const mul = (a: number[], b: number[]) => [a[0] * b[0] + a[2] * b[1], a[1] * b[0] + a[3] * b[1], a[0] * b[2] + a[2] * b[3], a[1] * b[2] + a[3] * b[3], a[0] * b[4] + a[2] * b[5] + a[4], a[1] * b[4] + a[3] * b[5] + a[5]];

function wordsOfRun(r: Run, pageH: number, nextId: () => string): Word[] {
  const out: Word[] = [];
  const top = pageH - r.y - r.size * 0.82;
  const bottom = pageH - r.y + r.size * 0.22;
  const len = Math.max(1, r.str.length);
  const re = /\S+/g;
  let m: RegExpExecArray | null;
  while ((m = re.exec(r.str))) {
    const x0 = r.x + (r.w * m.index) / len;
    const x1 = r.x + (r.w * (m.index + m[0].length)) / len;
    out.push({ id: nextId(), text: m[0], box: [round(x0), round(top), round(x1), round(bottom)] });
  }
  return out;
}
const round = (n: number) => Math.round(n * 10) / 10;

// Lines in reading order. Same rules as the Ewetelier reader: baseline groups, a wide gap
// starts a new line, and real two-column pages are read left column first.
function buildLines(runs: Run[], pageW: number, pageH: number, nextWord: () => string, nextLine: () => string): { words: Word[]; lines: Line[] } {
  runs.sort((a, b) => b.y - a.y || a.x - b.x);
  const groups: { y: number; runs: Run[] }[] = [];
  for (const r of runs) {
    const g = groups[groups.length - 1];
    if (g && Math.abs(g.y - r.y) < Math.max(2, r.size * 0.4)) g.runs.push(r);
    else groups.push({ y: r.y, runs: [r] });
  }
  type L = { runs: Run[]; x: number; x1: number; y: number; size: number; bold: boolean };
  const raw: L[] = [];
  for (const g of groups) {
    g.runs.sort((a, b) => a.x - b.x);
    let cur: L | null = null;
    for (const r of g.runs) {
      if (cur && r.x - cur.x1 < r.size * 1.6) {
        cur.runs.push(r);
        cur.x1 = Math.max(cur.x1, r.x + r.w);
        cur.size = Math.max(cur.size, r.size);
        cur.bold = cur.bold && r.bold;
      } else {
        cur = { runs: [r], x: r.x, x1: r.x + r.w, y: g.y, size: r.size, bold: r.bold };
        raw.push(cur);
      }
    }
  }
  // Two columns?
  const mid = pageW / 2;
  const inBody = (l: L) => pageH - l.y > pageH * 0.08 && pageH - l.y < pageH * 0.92;
  const leftL = raw.filter((l) => inBody(l) && l.x1 < mid + 6);
  const rightL = raw.filter((l) => inBody(l) && l.x > mid - 6);
  const ext = (ls: L[]) => (ls.length ? Math.max(...ls.map((l) => l.y)) - Math.min(...ls.map((l) => l.y)) : 0);
  const body = raw.filter(inBody);
  const bodyH = body.length ? Math.max(...body.map((l) => l.y)) - Math.min(...body.map((l) => l.y)) : 0;
  let ordered = raw;
  if (leftL.length > 4 && rightL.length > 4 && body.length - leftL.length - rightL.length < body.length * 0.35 && ext(leftL) > bodyH * 0.35 && ext(rightL) > bodyH * 0.35) {
    ordered = [];
    let band: L[] = [];
    const flush = () => {
      ordered.push(...band.filter((l) => l.x1 < mid + 6), ...band.filter((l) => !(l.x1 < mid + 6)));
      band = [];
    };
    for (const l of raw) {
      if (l.x < mid - 6 && l.x1 > mid + 6) {
        flush();
        ordered.push(l);
      } else band.push(l);
    }
    flush();
  }
  const words: Word[] = [];
  const lines: Line[] = [];
  for (const l of ordered) {
    // Runs that touch with no space between them are one word (ligatures like "fl" come as their own run)
    const ws: Word[] = [];
    let prev: Run | null = null;
    for (const r of l.runs) {
      const part = wordsOfRun(r, pageH, nextWord);
      const touching = prev && !/\s$/.test(prev.str) && !/^\s/.test(r.str) && r.x - (prev.x + prev.w) < r.size * 0.12;
      if (touching && ws.length && part.length) {
        const last = ws[ws.length - 1];
        const first = part.shift()!;
        last.text += first.text;
        last.box = [last.box[0], Math.min(last.box[1], first.box[1]), first.box[2], Math.max(last.box[3], first.box[3])];
      }
      ws.push(...part);
      prev = r;
    }
    if (!ws.length) continue;
    words.push(...ws);
    const box: Box = [Math.min(...ws.map((w) => w.box[0])), Math.min(...ws.map((w) => w.box[1])), Math.max(...ws.map((w) => w.box[2])), Math.max(...ws.map((w) => w.box[3]))];
    lines.push({ id: nextLine(), words: ws.map((w) => w.id), box, size: round(l.size), bold: l.bold });
  }
  return { words, lines };
}

async function objGet(objs: { has?: (id: string) => boolean; get: (id: string, cb?: (v: unknown) => void) => unknown }, id: string): Promise<unknown> {
  return new Promise((resolve) => {
    try {
      if (objs.has?.(id)) return resolve(objs.get(id));
      objs.get(id, resolve);
    } catch {
      resolve(null);
    }
    setTimeout(() => resolve(null), 3000);
  });
}

export type ExtractOptions = { renderScale?: number; render?: (page: unknown, scale: number) => Promise<string | undefined> };

export async function extractPdf(pdfjs: PdfJs, data: Uint8Array, opts: ExtractOptions = {}): Promise<{ pages: Page[]; scanned: boolean }> {
  const doc = await pdfjs.getDocument({ data, isEvalSupported: false, useSystemFonts: true, disableFontFace: true }).promise;
  const pages: Page[] = [];
  let chars = 0;
  for (let n = 1; n <= doc.numPages; n++) {
    const page = await doc.getPage(n);
    const vp = page.getViewport({ scale: 1 });
    let wordN = 0;
    let lineN = 0;
    const tc = await page.getTextContent();
    const boldOf: Record<string, boolean> = {};
    const runs: Run[] = [];
    for (const it of tc.items as { str: string; transform: number[]; width: number; height: number; fontName: string }[]) {
      if (!it.str?.trim()) continue;
      if (!(it.fontName in boldOf)) {
        const f = (await objGet(page.commonObjs as never, it.fontName)) as { name?: string } | null;
        boldOf[it.fontName] = /bold|black|heavy|semibold|demi/i.test(f?.name ?? '');
      }
      runs.push({ str: it.str, x: it.transform[4], y: it.transform[5], w: it.width, size: Math.hypot(it.transform[2], it.transform[3]) || it.height || 10, bold: boldOf[it.fontName] });
    }
    const { words, lines } = buildLines(runs, vp.width, vp.height, () => `p${n}w${++wordN}`, () => `p${n}l${++lineN}`);
    chars += words.reduce((a, w) => a + w.text.length, 0);

    // Image regions from the drawing operations
    const regions: Region[] = [];
    try {
      const ops = await page.getOperatorList();
      const O = pdfjs.OPS;
      let ctm = vp.transform.slice();
      const stack: number[][] = [];
      let rn = 0;
      for (let i = 0; i < ops.fnArray.length; i++) {
        const fn = ops.fnArray[i];
        if (fn === O.save) stack.push(ctm.slice());
        else if (fn === O.restore) ctm = stack.pop() ?? ctm;
        else if (fn === O.transform) ctm = mul(ctm, ops.argsArray[i] as number[]);
        else if (fn === O.paintImageXObject || fn === O.paintInlineImageXObject) {
          const w = Math.hypot(ctm[0], ctm[1]);
          const h = Math.hypot(ctm[2], ctm[3]);
          const x0 = ctm[4];
          const y0 = Math.min(ctm[5], ctm[5] + ctm[3]);
          if (w > vp.width * 0.08 && h > 30) regions.push({ id: `p${n}g${++rn}`, kind: 'PHOTO', box: [round(x0), round(y0), round(x0 + w), round(y0 + h)], source: 'pdf' });
        }
      }
    } catch {
      // Region detection is best-effort
    }
    const image = opts.render ? await opts.render(page, opts.renderScale ?? 1.5) : undefined;
    pages.push({ n, width: round(vp.width), height: round(vp.height), unit: 'pt', image, textSource: 'pdf', words, lines, regions, status: 'todo' });
  }
  await doc.destroy();
  return { pages, scanned: chars < 40 * pages.length };
}

// Words from an OCR engine (Tesseract-style: lines of words with pixel boxes) → a page
export function pageFromOcr(n: number, width: number, height: number, ocrLines: { words: { text: string; box: Box; conf?: number }[] }[], image?: string, engine = 'tesseract'): Page {
  const words: Word[] = [];
  const lines: Line[] = [];
  let wn = 0;
  let ln = 0;
  for (const ol of ocrLines) {
    const ws = ol.words.filter((w) => w.text.trim()).map((w) => ({ id: `p${n}w${++wn}`, text: w.text, box: w.box, conf: w.conf }));
    if (!ws.length) continue;
    words.push(...ws);
    const hs = ws.map((w) => w.box[3] - w.box[1]).sort((a, b) => a - b);
    lines.push({ id: `p${n}l${++ln}`, words: ws.map((w) => w.id), box: [Math.min(...ws.map((w) => w.box[0])), Math.min(...ws.map((w) => w.box[1])), Math.max(...ws.map((w) => w.box[2])), Math.max(...ws.map((w) => w.box[3]))], size: hs[Math.floor(hs.length / 2)] });
  }
  return { n, width, height, unit: 'px', image, textSource: 'ocr', ocrEngine: engine, words, lines, regions: [], status: 'todo' };
}
