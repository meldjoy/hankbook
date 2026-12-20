# Yarnchive

**Read old patterns, teach new readers.** Yarnchive turns printed knitting and crochet patterns (leaflets, pattern books, magazine pages and archival scans) into labelled, openly licensed training data. It also includes the rule-based reader that turns a page into a followable, step-by-step pattern.

It's a separate open-source utility. Apps such as Ewetelier call it from their pattern libraries (see [Using it from an app](#using-it-from-an-app)).

Licence: Apache-2.0. Every dependency is open source (see `THIRD_PARTY.md`).

## What's here

| Part | What it does |
|---|---|
| `src/core/` | TypeScript library: PDF text and word boxes (pdf.js), the pattern parser, row splitting into checkable chunks with counted repeats, rule-based prelabelling, and exporters (Hugging Face JSONL, relations, rows, COCO, ALTO v4, plain text). Runs in browsers, Node and React Native. |
| `src/annotator/` | Web annotator. It reads PDFs and page images, recognises text offline with tesseract.js, and lets you label words and picture regions, link captions to pictures and steps to sections, review page by page, preview the result, and export a dataset zip. |
| `cli/` | `yarnchive extract / prelabel / parse / export` for batch work. |
| `python/` | `prepare.py` (300 dpi render, OpenCV deskew, Tesseract; keeps the untouched scan), `to_hf.py`, `train.py` (LiLT), `predict.py` (model labels go back for review), `export_onnx.py`. |
| `data/seed/` | Silver-labelled seed documents from public-domain Project Gutenberg pattern books, not yet reviewed. |

## Quick start

```bash
npm install
npm run dev               # annotator at http://localhost:5173
npm run build             # static site in dist/ (works from any folder, offline)
node scripts/build-cli.mjs
node cli/yarnchive.mjs extract leaflet.pdf --title "Star Book No. 189" --rights public-domain
node cli/yarnchive.mjs prelabel star-book-no-189.yarnchive.json
```

## The loop

1. **Collect.** Use PDFs with a text layer as they are. Run scans through `python/prepare.py`, or open them in the annotator.
2. **Suggest.** The rules (or a trained model, via `predict.py`) label every page. These are silver labels.
3. **Review.** Fix labels in the annotator and mark each page reviewed. Record provenance and rights for each document.
4. **Export.** Use "Dataset for Hugging Face (.zip)" or `yarnchive export --format hf`.
5. **Train.** Run `python python/to_hf.py data/ --push you/yarnchive-pages`, then `python python/train.py yarnchive-pages --push you/yarnchive-lilt`.
6. **Repeat.** Run the new model over unreviewed pages, review again, and retrain.

`python python/train.py data/seed --tiny` checks the whole pipeline in about a minute on a CPU, with no downloads.

## Built for archives

- **Originals stay untouched.** Straightening and recognition happen on a working copy; `page.original` keeps the scan.
- **Provenance travels with the data.** Title, creator, date, publisher, identifier, source, rights, rights note, language and transcription notes follow Dublin Core practice. They go into every export, including ALTO `OtherTag`s and the dataset card.
- **ALTO v4 output.** Libraries and digitisation projects can load the results directly. Layout labels are `TAGREFS`, and pictures are `Illustration` elements.
- **Honest labels.** Every label records where it came from (`prelabel`, `model` or `human`), and pages carry a review status. Undo, redo and a history log keep the work traceable.
- **Rights check.** `to_hf.py` refuses to push pages whose rights are unknown or not open.
- **Old pattern language.** The parser understands vintage conventions such as "repeat from * 3 times more" (4 in all), ordinal rows ("1st ROW", "9th and 10th rounds"), run-in rows, "d c" and "s c" spacing, and two-column leaflets.

## Labels

Text labels: `TITLE BYLINE SECTION STEP MATERIALS GAUGE SIZES ABBREV NOTE CAPTION HEADING PAGE_FURNITURE ADVERT`.
Picture regions: `PHOTO ILLUSTRATION CHART TABLE DECORATION`.
Relations: `caption_of continues in_section refers_to illustrates`.
See `src/core/schema.ts` for the document format (`yarnchive/1`).

## Models

The default is [LiLT](https://huggingface.co/SCUT-DLVCLab/lilt-roberta-en-base) (MIT). It uses only words and boxes, which keeps it small enough for phones and its weights shareable. LayoutLMv3 is not used by default because its weights are CC BY-NC-SA. `export_onnx.py` produces an int8 ONNX model for onnxruntime-web or onnxruntime-react-native.

## Using it from an app

The core is plain TypeScript with no DOM requirement beyond what pdf.js needs. Ewetelier's Barn vendors `src/core/parse.ts`, `techniques.ts` and `segment.ts`:

- The Barn reads a PDF on the phone and parses it.
- It shows the current row as a checklist using `segmentRow` / `ticks` and saves exactly where in the row you stopped.
- Optionally, the Barn can send only a pattern the user chooses to share to a Yarnchive collection for review.

When a trained model is published, the app runs its ONNX version locally and uses `parseLabeled` in place of the rules.

## Contributing

See `CONTRIBUTING.md`. Please add only pages you have the right to share.
