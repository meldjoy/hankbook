---
license: mit
language: [en]
library_name: transformers
pipeline_tag: token-classification
tags: [document-layout, knitting, crochet, cultural-heritage, lilt, yarnchive]
datasets: [yarnchive/pattern-pages]
---

# Yarnchive pattern reader

Labels the words on a printed knitting or crochet pattern page (title, materials, gauge, sizes,
abbreviations, section headings, row and round instructions, captions, running headers) from the
words and their positions. Trained with [Yarnchive](https://github.com/yarnchive/yarnchive) on
public-domain leaflets, books and scans.

- Base model: {{base}}
- Entity F1 on held-out documents: {{f1}}

## Use

Give it the words and 0–1000 boxes from OCR or a PDF text layer (see `python/predict.py`).
The Yarnchive core library turns the labelled words into a followable pattern, splitting long rows
into chunks with counted repeats.

## Scores per label

```
{{report}}
```

## Limits

Trained on English-language patterns, mostly American leaflets from 1900–1975. Expect weaker results
on charts, non-English patterns and handwritten notes. Labels describe layout only; check the pattern
itself before relying on it.
