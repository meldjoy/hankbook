# Hankbook: starting a new chat

Attach `Hankbook.zip` to a new chat and paste this:

> This is Hankbook, a free-for-personal-use tool (all rights reserved, meldjoy) for turning printed knitting and crochet patterns, especially archival prints, scans and PDFs, into labelled training data and followable patterns. It's a standalone tool; other apps can use its core library (`src/core/parse.ts`, `techniques.ts`, `segment.ts`).
> Unzip it, run `npm install && npm run build`, and read README.md.
> First task: make the reader output of each step prettier and less like the PDF. Format rows as clear cards with:
> - the row label and side (RS/WS)
> - stitch counts
> - repeats shown as counted groups
> - abbreviations expanded on tap
> - plain-language rewrites of vintage wording ("d c" → dc, "repeat from * 3 times more" → "4 times in all")
>
> Show this in the annotator's Reader preview and export it as a clean "pretty pattern" (HTML or Markdown) alongside ALTO and text.

## Where things are
- Annotator (Vite, vanilla TypeScript): `src/annotator/`. The live demo is the "Hankbook annotator" artifact.
- Core:
  - `src/core/schema.ts`: document format `hankbook/1`.
  - `pdf.ts`: word boxes.
  - `parse.ts`: rule reader, with a `trace` used for prelabels.
  - `segment.ts`: row chunks and repeats.
  - `prelabel.ts`, `labeled.ts`, `export/`.
- CLI: `cli/main.ts` → `node scripts/build-cli.mjs`.
- Python kit (`python/`):
  - `prepare.py`: 300 dpi render, OpenCV deskew, Tesseract.
  - `to_hf.py`, `train.py` (LiLT, MIT; `--tiny` for an offline check), `predict.py`, `export_onnx.py`.
- Seed data: `data/seed/`. Silver labels, not yet reviewed.
- OCR runs offline with tesseract.js. Hosts that refuse `.gz` get the model through `tess/worker-shim.js` + `scripts/wrap-model.mjs`.

## Verified
- The annotator works end to end in headless Chrome: PDF sample, 1918 scan OCR (about 19 s), label, review, undo, preview, zip export.
- The training pipeline runs end to end with `--tiny`.
- ALTO output is well-formed.
