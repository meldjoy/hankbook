"""Shared helpers for the Hankbook training kit: reading documents and label lists."""
from __future__ import annotations

import json
from pathlib import Path

# Kept in step with src/core/schema.ts (LABELS)
LABELS = ["TITLE", "BYLINE", "SECTION", "STEP", "MATERIALS", "GAUGE", "SIZES", "ABBREV", "NOTE", "CAPTION", "HEADING", "PAGE_FURNITURE", "ADVERT"]
BIO = ["O"] + [f"{p}-{l}" for l in LABELS for p in ("B", "I")]
LABEL2ID = {l: i for i, l in enumerate(BIO)}
SCHEMA = "hankbook/1"

# Kept in step with licenseOf() in src/core/export/index.ts
RIGHTS_NAMES = {
    "public-domain": "Public domain",
    "cc0": "CC0 1.0 Universal",
    "cc-by": "Creative Commons Attribution (CC BY)",
    "permission": "Used with permission",
    "unknown": "Rights not known",
}


def license_fields(prov: dict) -> dict:
    """The source document's licence statement, repeated on every exported record."""
    rights = prov.get("rights") or "unknown"
    note = (prov.get("rightsNote") or "").strip() or None
    name = RIGHTS_NAMES.get(rights, rights)
    if not note:
        statement = name
    elif note.lower().startswith(name.lower()):
        statement = note
    else:
        statement = f"{name}: {note}"
    return {"rights": rights, "rights_note": note, "license": statement}


def load_doc(path: str | Path) -> dict:
    d = json.loads(Path(path).read_text())
    # Documents saved before the rename say "yarnchive/1"; the format is the same
    if not str(d.get("schema", "")).startswith(("hankbook/", "yarnchive/")):
        raise ValueError(f"{path} is not a Hankbook document")
    d["schema"] = SCHEMA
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
            **license_fields(d["provenance"]),
        }


def read_records(paths, only_reviewed=False):
    """Records from .hankbook.json files, or from a pages.jsonl the annotator exported."""
    out = []
    for path in paths:
        path = Path(path)
        if path.suffix == ".jsonl":
            for l in path.read_text().splitlines():
                if l.strip():
                    r = json.loads(l)
                    # Older exports only had the rights code
                    if "license" not in r:
                        r.update(license_fields({"rights": r.get("rights"), "rightsNote": r.get("rights_note")}))
                    out.append(r)
        elif path.is_dir():
            # Folders may still hold files saved under the old name
            found = sorted(set(path.glob("**/*.hankbook.json")) | set(path.glob("**/*.yarnchive.json")))
            out += read_records(found, only_reviewed)
        else:
            out += list(page_records(load_doc(path), only_reviewed))
    if only_reviewed:
        out = [r for r in out if r.get("reviewed")]
    return out
