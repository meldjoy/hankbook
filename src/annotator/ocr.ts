// Text recognition with word boxes, fully offline: tesseract.js with its worker, core
// and English model served from this app's own folder (nothing fetched from a CDN).
import { createWorker, type Worker } from 'tesseract.js';

import type { Box } from '../core/schema';

let worker: Promise<Worker> | null = null;
let onProgress: ((p: number) => void) | null = null;

const base = () => new URL('tess/', document.baseURI).href;

function getWorker() {
  worker ??= createWorker('eng', 1, {
    // The shim falls back to a script-wrapped model on hosts that won't serve .gz files
    workerPath: `${base()}worker-shim.js`,
    corePath: base(),
    langPath: base(),
    workerBlobURL: false,
    logger: (m: { status: string; progress: number }) => {
      if (m.status === 'recognizing text') onProgress?.(m.progress);
    },
  });
  return worker;
}

type TBlock = { paragraphs: { lines: { words: { text: string; confidence: number; bbox: { x0: number; y0: number; x1: number; y1: number } }[] }[] }[] };

export async function ocrImage(img: HTMLCanvasElement | HTMLImageElement, progress?: (p: number) => void) {
  const w = await getWorker();
  onProgress = progress ?? null;
  const { data } = await w.recognize(img, {}, { blocks: true, text: false, hocr: false, tsv: false } as never);
  onProgress = null;
  const blocks = ((data as unknown as { blocks: TBlock[] | null }).blocks ?? []) as TBlock[];
  return blocks.flatMap((b) =>
    b.paragraphs.flatMap((p) =>
      p.lines.map((l) => ({
        words: l.words.map((wd) => ({ text: wd.text, conf: Math.round(wd.confidence), box: [wd.bbox.x0, wd.bbox.y0, wd.bbox.x1, wd.bbox.y1] as Box })),
      })),
    ),
  );
}
