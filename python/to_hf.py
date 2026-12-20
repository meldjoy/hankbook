"""Yarnchive annotations → a Hugging Face dataset (local folder, or pushed to the Hub).

    python to_hf.py docs/ --out yarnchive-pages
    python to_hf.py export/data/pages.jsonl --push you/yarnchive-pages --only-reviewed

Refuses to push documents whose rights are unknown or not open.
"""
from __future__ import annotations

import argparse

from datasets import ClassLabel, Dataset, Features, Sequence, Value

from common import BIO, read_records

OPEN = {"public-domain", "cc0", "cc-by"}


def build(paths, only_reviewed=False) -> Dataset:
    recs = read_records(paths, only_reviewed)
    feats = Features({
        "id": Value("string"), "doc": Value("string"), "page": Value("int32"),
        "words": Sequence(Value("string")), "bboxes": Sequence(Sequence(Value("int32"), length=4)),
        "ner_tags": Sequence(ClassLabel(names=BIO)), "reviewed": Value("bool"),
        "rights": Value("string"), "rights_note": Value("string"), "license": Value("string"),
    })
    rows = [{k: r[k] for k in feats} for r in recs]
    return Dataset.from_list(rows, features=feats)


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("inputs", nargs="+")
    ap.add_argument("--out", default="yarnchive-pages")
    ap.add_argument("--push", help="Hub repo id, e.g. your-name/yarnchive-pages")
    ap.add_argument("--only-reviewed", action="store_true")
    ap.add_argument("--test-size", type=float, default=0.15)
    a = ap.parse_args()
    ds = build(a.inputs, a.only_reviewed)
    closed = sorted({r for r in ds["rights"] if r not in OPEN})
    if a.push and closed:
        raise SystemExit(f"Not pushing: some pages have rights {closed}. Set rights in the annotator, or leave those documents out.")
    # Split by document, so pages of one leaflet never sit on both sides
    docs = sorted(set(ds["doc"]))
    n_test = max(1, round(len(docs) * a.test_size)) if len(docs) > 2 else 0
    test_docs = set(docs[-n_test:]) if n_test else set()
    splits = {"train": ds.filter(lambda r: r["doc"] not in test_docs)}
    if test_docs:
        splits["test"] = ds.filter(lambda r: r["doc"] in test_docs)
    from datasets import DatasetDict

    dd = DatasetDict(splits)
    print(dd)
    dd.save_to_disk(a.out)
    if a.push:
        dd.push_to_hub(a.push)
        print(f"pushed to https://huggingface.co/datasets/{a.push}")


if __name__ == "__main__":
    main()
