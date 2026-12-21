---
license: mit
language: [en]
library_name: transformers
pipeline_tag: token-classification
tags: [document-layout, knitting, crochet, cultural-heritage, lilt, hankbook]
datasets: [hankbook/pattern-pages]
---

# Hankbook pattern reader

Labels the words on a printed knitting or crochet pattern page (title, materials, gauge, sizes,
abbreviations, section headings, row and round instructions, captions, running headers) from the
words and their positions. Trained with [Hankbook](https://github.com/meldjoy/hankbook) on
public-domain leaflets, books and scans.

- Base model: {{base}}
- Entity F1 on held-out documents: {{f1}}

## Use

Give it the words and 0–1000 boxes from OCR or a PDF text layer (see `python/predict.py`).
The Hankbook core library turns the labelled words into a followable pattern, splitting long rows
into chunks with counted repeats.

## Scores per label

```
{{report}}
```

## Limits

Trained on English-language patterns, mostly American leaflets from 1900–1975. Expect weaker results
on charts, non-English patterns and handwritten notes. Labels describe layout only; check the pattern
itself before relying on it.
