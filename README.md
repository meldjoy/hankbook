# Yarnchive

**Read old patterns, teach new readers.** Yarnchive turns printed knitting and crochet patterns (leaflets, pattern books, magazine pages and archival scans) into labelled, openly licensed training data. It also includes the rule-based reader that turns a page into a followable, step-by-step pattern.

It's a separate utility. Apps such as Ewetelier call it from their pattern libraries (see [Using it from an app](#using-it-from-an-app)).

Licence: Copyright (c) 2026 meldjoy. All rights reserved; free for personal, non-commercial use (see `LICENSE`). Every dependency is open source (see `THIRD_PARTY.md`).

## What's here

| Part | What it does |
|---|---|
| `src/core/` | TypeScript library: PDF text and word boxes (pdf.js), the pattern parser, row splitting into checkable chunks with counted repeats, rule-based prelabelling, and exporters (Hugging Face JSONL, relations, rows, COCO, ALTO v4, plain text, and the pretty pattern as HTML or Markdown). Runs in browsers, Node and React Native. |
| `src/annotator/` | Web app with two modes, Craft and Improve Yarnchive (below). It reads PDFs and page images, recognises text offline with tesseract.js, and lets you label words and picture regions, link captions to pictures and steps to sections, review page by page, preview the result, and export a dataset zip. |
| `cli/` | `yarnchive extract / prelabel / parse / export` for batch work. |
| `python/` | `prepare.py` (300 dpi render, OpenCV deskew, Tesseract; keeps the untouched scan), `to_hf.py`, `train.py` (LiLT), `predict.py` (model labels go back for review), `export_onnx.py`. |
| `data/seed/` | Silver-labelled seed documents from public-domain Project Gutenberg pattern books, not yet reviewed. |

## Two modes

The start screen shows a live example row and offers both ways in, with your documents listed under "Pick up where you left off" (Follow shows how much you've ticked; Label shows pages reviewed). Inside a document, switch modes at the top. Both use the same documents, so a fix made in one shows in the other.

- **Craft** (the default) is for makers. Open a pattern PDF or page photos and follow it row by row. Each row is a card with its side (RS/WS), the rows it covers and the stitch count it ends on. The row is split into small numbered steps to tick off. Repeats are counted groups ("Repeat 4 times in all") that log each pass for you. Abbreviations expand on tap, and vintage wording is brought up to date, with the printed text one tap away. Photos of the finished piece sit under the title, and charts, diagrams and tables appear between the rows where they were printed. The printed page can be shown alongside. Ticks are remembered in the browser. "Save to follow offline" writes the pattern as one HTML page.
- **Improve Yarnchive** is the annotation workspace: label words and picture regions, link captions and steps, review page by page, and export datasets. Its Reader preview shows the same cards Craft does.

A short walkthrough runs the first time you see the start screen, Craft and Improve Yarnchive. The ? button at the top shows it again. A document nobody has labelled gets the rule-based labels when it opens in Craft. If a row reads wrong, fix the labels in Improve Yarnchive. Links can open a mode directly with `#craft` or `#improve`.

## Chrome extension

Yarnchive also comes as a Chrome extension with the whole annotator inside it. It works offline, and nothing is uploaded.

- **Toolbar button:** opens the PDF or image in the current tab, or the annotator's home page.
- **Right-click a PDF link:** "Open in Yarnchive".
- **Right-click an image:** "Read this image in Yarnchive", for scans in online archives.
- **Right-click while viewing a PDF:** "Open this PDF in Yarnchive".
- **The source address is recorded** as the document's source link, for provenance.
- **Site access is asked for as needed.** If a site blocks downloads from extensions, Yarnchive asks for permission to read files from that one site. Granting it also lets Yarnchive open files behind your sign-in there.
- **Files on your computer:** turn on "Allow access to file URLs" for Yarnchive in `chrome://extensions`, or use Open file.

To build and install it:

```bash
npm run build:extension     # → build/extension/ and build/yarnchive-extension.zip
```

Then, in Chrome:

1. Open `chrome://extensions`.
2. Turn on **Developer mode**.
3. Choose **Load unpacked** and select `build/extension`.

To publish it, upload the zip in the Chrome Web Store developer dashboard. The store listing needs:
- **Privacy:** no data is collected or sent; documents stay in the browser's own storage.
- **Permissions:** `contextMenus` and `activeTab`, plus optional per-site access only when you open a file from that site.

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
- **Every record keeps its licence.** Each exported record (page, relation and row lines, COCO images, ALTO pages, transcriptions and pattern files) repeats the source document's licence statement: `rights` (the code), `rights_note` and `license` (the statement in words). COCO images point to entries in `licenses`, and ALTO pages carry it as `dc:rights`.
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

## Sharing corrections and feedback

Both features are optional and send nothing until someone presses Send. Both need the small collection API in `server/` (see `server/README.md` and `.do/app.yaml`). The site is built with the API's address in the `YARNCHIVE_API_URL` repository variable.

- **Share my corrections** (Improve Yarnchive → Source & export, Beta) sends only the corrected words, with at most two words either side and never more than 12 words per correction (`src/core/share.ts`). Only documents marked public domain, CC0 or CC BY can be shared, and the server checks this again. A person can also choose to add the whole document's words, positions and labels, without images.
- **Send feedback** (bottom of every screen) posts a Feature request, Bug, Praise, Question or Other as a public GitHub Issue. Without the API, the form opens GitHub's own Issue page, filled in.

## Contributing

See `CONTRIBUTING.md`. Please add only pages you have the right to share.
