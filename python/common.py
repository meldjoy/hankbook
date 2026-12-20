"""Shared helpers for the Yarnchive training kit: reading documents and label lists."""
from __future__ import annotations

import json
from pathlib import Path

# Kept in step with src/core/schema.ts (LABELS)
LABELS = ["TITLE", "BYLINE", "SECTION", "STEP", "MATERIALS", "GAUGE", "SIZES", "ABBREV", "NOTE", "CAPTION", "HEADING", "PAGE_FURNITURE", "ADVERT"]
BIO = ["O"] + [f"{p}-{l}" for l in LABELS for p in ("B", "I")]
LABEL2ID = {l: i for i, l in enumerate(BIO)}
SCHEMA = "yarnchive/1"


def load_doc(path: str | Path) -> dict:
    d = json.loads(Path(path).read_text())
    if not str(d.get("schema", "")).startswith("yarnchive/"):
        raise ValueError(f"{path} is not a Yarnchive document")
    return d


def save_doc(d: dict, path: str | Path) -> None:
    Path(path).write_text(json.dumps(d, ensure_ascii=False))


def norm_box(box, w, h):
    c = lambda v, m: max(0, min(1000, round(v / m * 1000)))
    return [c(box[0], w), c(box[1], h), c(box[2], w), c(box[3], h)]


def page_records(d: dict, only_reviewed: bool = False):
    """One training record per page: words, 0-1000 boxes, BIO tags (same as the JS exporter)."""
    for p in d["pages"]:
        if only_reviewed and p.get("status") != "reviewed":
            continue
        if not p["words"]:
            continue
        order = {w["id"]: i for i, w in enumerate(p["words"])}
        tag = {}
        for e in d["entities"]:
            if e["page"] != p["n"] or not e.get("words") or e["label"] not in LABELS:
                continue
            for i, wid in enumerate(sorted(e["words"], key=lambda x: order.get(x, 0))):
                tag[wid] = f"{'I' if i else 'B'}-{e['label']}"
        yield {
            "id": f"{d['id']}-p{p['n']}",
            "doc": d["id"],
            "page": p["n"],
            "words": [w["text"] for w in p["words"]],
            "bboxes": [norm_box(w["box"], p["width"], p["height"]) for w in p["words"]],
            "ner_tags": [tag.get(w["id"], "O") for w in p["words"]],
            "reviewed": p.get("status") == "reviewed",
            "rights": d["provenance"].get("rights", "unknown"),
        }


def read_records(paths, only_reviewed=False):
    """Records from .yarnchive.json files, or from a pages.jsonl the annotator exported."""
    out = []
    for path in paths:
        path = Path(path)
        if path.suffix == ".jsonl":
            out += [json.loads(l) for l in path.read_text().splitlines() if l.strip()]
        elif path.is_dir():
            out += read_records(sorted(path.glob("**/*.yarnchive.json")), only_reviewed)
        else:
            out += list(page_records(load_doc(path), only_reviewed))
    if only_reviewed:
        out = [r for r in out if r.get("reviewed")]
    return out
