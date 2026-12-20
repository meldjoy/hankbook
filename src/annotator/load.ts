// Loading files into Yarnchive documents in the browser: PDFs (text layer, or OCR for
// scans) and page images (OCR). Page images are kept as they are for preservation.
import * as pdfjs from 'pdfjs-dist';
import workerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';

import { extractPdf, pageFromOcr } from '../core/pdf';
import { SCHEMA_VERSION, type Page, type Provenance, type YDoc } from '../core/schema';
import { ocrImage } from './ocr';

pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

export type Progress = (msg: string) => void;

const slug = (s: string) => s.toLowerCase().replace(/\.[a-z0-9]+$/, '').replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 60) || 'doc';

async function sha256(data: ArrayBuffer) {
  try {
    const h = await crypto.subtle.digest('SHA-256', data);
    return [...new Uint8Array(h)].map((b) => b.toString(16).padStart(2, '0')).join('');
  } catch {
    return undefined;
  }
}

function canvasOf(w: number, h: number) {
  const c = document.createElement('canvas');
  c.width = Math.round(w);
  c.height = Math.round(h);
  return c;
}

// Render a PDF page to a JPEG data URL at the given scale
async function renderPage(page: pdfjs.PDFPageProxy, scale: number) {
  const vp = page.getViewport({ scale });
  const c = canvasOf(vp.width, vp.height);
  await page.render({ canvasContext: c.getContext('2d')!, viewport: vp }).promise;
  return { url: c.toDataURL('image/jpeg', 0.86), canvas: c };
}

export async function loadPdf(name: string, data: ArrayBuffer, provenance: Provenance, progress: Progress): Promise<YDoc> {
  progress('Reading the PDF…');
  const bytes = new Uint8Array(data.slice(0));
  const { pages, scanned } = await extractPdf(pdfjs as never, bytes.slice(), {
    renderScale: 1.5,
    render: async (page) => (await renderPage(page as pdfjs.PDFPageProxy, 1.5)).url,
  });
  // Scanned pages (no text layer): recognise the text in a sharper render
  if (scanned) {
    const pdf = await pdfjs.getDocument({ data: bytes.slice(), isEvalSupported: false }).promise;
    for (let i = 0; i < pages.length; i++) {
      progress(`Recognising text on page ${i + 1} of ${pages.length}…`);
      const pg = await pdf.getPage(i + 1);
      const { url, canvas } = await renderPage(pg, 2.5);
      const lines = await ocrImage(canvas, (p) => progress(`Recognising text on page ${i + 1} of ${pages.length}… ${Math.round(p * 100)}%`));
      pages[i] = pageFromOcr(i + 1, canvas.width, canvas.height, lines, url, 'tesseract.js 5 (LSTM, eng best_int)');
    }
    await pdf.destroy();
  }
  for (const p of pages) p.status = 'todo';
  return newDoc(name, 'pdf', pages, provenance, await sha256(data), scanned ? 'recognised text in scanned PDF' : 'extracted PDF text layer');
}

export async function loadImages(files: { name: string; url: string }[], provenance: Provenance, progress: Progress, rotate: Record<number, number> = {}): Promise<YDoc> {
  const pages: Page[] = [];
  for (let i = 0; i < files.length; i++) {
    progress(`Recognising text on page ${i + 1} of ${files.length}…`);
    const img = await loadImg(files[i].url);
    const canvas = rotated(img, rotate[i + 1] ?? 0);
    const lines = await ocrImage(canvas, (p) => progress(`Recognising text on page ${i + 1} of ${files.length}… ${Math.round(p * 100)}%`));
    const page = pageFromOcr(i + 1, canvas.width, canvas.height, lines, canvas.toDataURL('image/jpeg', 0.9), 'tesseract.js 5 (LSTM, eng best_int)');
    page.rotation = ((rotate[i + 1] ?? 0) % 360) as Page['rotation'];
    pages.push(page);
  }
  return newDoc(files[0]?.name ?? 'pages', 'image', pages, provenance, undefined, 'recognised text in page images');
}

// Re-run recognition on one page, optionally turned by 90° steps (for pages scanned sideways)
export async function reOcrPage(page: Page, turn: number, progress: Progress): Promise<Page> {
  if (!page.image) return page;
  const img = await loadImg(page.image);
  const canvas = rotated(img, turn);
  const lines = await ocrImage(canvas, (p) => progress(`Recognising text… ${Math.round(p * 100)}%`));
  const next = pageFromOcr(page.n, canvas.width, canvas.height, lines, canvas.toDataURL('image/jpeg', 0.9), 'tesseract.js 5 (LSTM, eng best_int)');
  next.rotation = ((((page.rotation ?? 0) + turn) % 360) as Page['rotation']);
  return next;
}

function rotated(img: HTMLImageElement, turn: number) {
  const t = ((turn % 360) + 360) % 360;
  const side = t === 90 || t === 270;
  const c = canvasOf(side ? img.naturalHeight : img.naturalWidth, side ? img.naturalWidth : img.naturalHeight);
  const g = c.getContext('2d')!;
  g.translate(c.width / 2, c.height / 2);
  g.rotate((t * Math.PI) / 180);
  g.drawImage(img, -img.naturalWidth / 2, -img.naturalHeight / 2);
  return c;
}

export function loadImg(url: string): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const i = new Image();
    i.onload = () => resolve(i);
    i.onerror = () => reject(new Error(`Could not open ${url.slice(0, 60)}`));
    i.src = url;
  });
}

function newDoc(name: string, kind: 'pdf' | 'image', pages: Page[], provenance: Provenance, sha?: string, what = 'loaded'): YDoc {
  return {
    schema: SCHEMA_VERSION,
    id: `${slug(provenance.title || name)}-${Date.now().toString(36).slice(-4)}`,
    file: { name, sha256: sha, kind },
    provenance: { ...provenance, rights: provenance.rights ?? 'unknown' },
    pages,
    entities: [],
    relations: [],
    history: [{ at: new Date().toISOString(), what }],
  };
}

export const fileToDataUrl = (f: Blob) =>
  new Promise<string>((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result));
    r.onerror = () => reject(r.error);
    r.readAsDataURL(f);
  });
