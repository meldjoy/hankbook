"""Scans and PDFs → Yarnchive documents, for archives with many pages.

    python prepare.py leaflet.pdf --title "Star Book No. 189" --date 1962 --rights public-domain
    python prepare.py scans/*.tif --title "Handbook of Wool Knitting" --out handbook.yarnchive.json

Pages with a text layer keep it (word boxes from pdfium). Pages without one are rendered at
300 dpi, straightened with OpenCV, and read with Tesseract. The untouched scan is always kept
next to the straightened working copy, and every step is written to the document's history.
"""
from __future__ import annotations

import argparse
import datetime as dt
import hashlib
import re
from pathlib import Path

import cv2
import numpy as np
import pytesseract
from PIL import Image

from common import SCHEMA, save_doc


def now():
    return dt.datetime.now(dt.timezone.utc).isoformat(timespec="seconds")


def slug(s: str) -> str:
    return re.sub(r"[^a-z0-9]+", "-", s.lower()).strip("-")[:60] or "doc"


def deskew_angle(gray: np.ndarray) -> float:
    """Skew of the text block in degrees, from the minimum-area rectangle around ink."""
    small = cv2.resize(gray, None, fx=0.5, fy=0.5) if gray.shape[1] > 2000 else gray
    _, bw = cv2.threshold(small, 0, 255, cv2.THRESH_BINARY_INV + cv2.THRESH_OTSU)
    bw = cv2.morphologyEx(bw, cv2.MORPH_CLOSE, cv2.getStructuringElement(cv2.MORPH_RECT, (25, 3)))
    pts = cv2.findNonZero(bw)
    if pts is None or len(pts) < 500:
        return 0.0
    angle = cv2.minAreaRect(pts)[-1]
    if angle > 45:
        angle -= 90
    return float(angle) if abs(angle) < 8 else 0.0


def rotate(img: np.ndarray, angle: float) -> np.ndarray:
    h, w = img.shape[:2]
    m = cv2.getRotationMatrix2D((w / 2, h / 2), angle, 1.0)
    return cv2.warpAffine(img, m, (w, h), flags=cv2.INTER_CUBIC, borderMode=cv2.BORDER_REPLICATE)


def ocr_page(n: int, img: Image.Image, out_dir: Path, doc_id: str, lang: str, straighten: bool) -> dict:
    original = out_dir / f"page-{n}-original.png"
    img.save(original)
    arr = np.array(img.convert("RGB"))
    gray = cv2.cvtColor(arr, cv2.COLOR_RGB2GRAY)
    angle = deskew_angle(gray) if straighten else 0.0
    work = rotate(arr, angle) if abs(angle) > 0.1 else arr
    working = out_dir / f"page-{n}.png"
    Image.fromarray(work).save(working)
    data = pytesseract.image_to_data(Image.fromarray(work), lang=lang, config="--psm 3", output_type=pytesseract.Output.DICT)
    words, lines = [], []
    by_line: dict[tuple, list] = {}
    for i, t in enumerate(data["text"]):
        if not t.strip() or float(data["conf"][i]) < 0:
            continue
        wid = f"p{n}w{len(words) + 1}"
        x, y, w, h = data["left"][i], data["top"][i], data["width"][i], data["height"][i]
        words.append({"id": wid, "text": t, "box": [x, y, x + w, y + h], "conf": round(float(data["conf"][i]))})
        by_line.setdefault((data["block_num"][i], data["par_num"][i], data["line_num"][i]), []).append(words[-1])
    for ws in by_line.values():
        hs = sorted(w["box"][3] - w["box"][1] for w in ws)
        lines.append({
            "id": f"p{n}l{len(lines) + 1}",
            "words": [w["id"] for w in ws],
            "box": [min(w["box"][0] for w in ws), min(w["box"][1] for w in ws), max(w["box"][2] for w in ws), max(w["box"][3] for w in ws)],
            "size": hs[len(hs) // 2],
        })
    rel = lambda p: f"images/{doc_id}/{p.name}"
    return {
        "n": n, "width": work.shape[1], "height": work.shape[0], "unit": "px",
        "image": rel(working), "original": rel(original), "deskew": round(angle, 2),
        "textSource": "ocr", "ocrEngine": f"tesseract {pytesseract.get_tesseract_version()} ({lang})",
        "words": words, "lines": lines, "regions": [], "status": "todo",
    }


def text_page(n: int, page, out_dir: Path, doc_id: str, scale: float) -> dict:
    """A page with a text layer: word boxes from pdfium's characters, plus a render for viewing."""
    w, h = page.get_size()
    tp = page.get_textpage()
    words, cur = [], None
    for i in range(tp.count_chars()):
        ch = tp.get_text_range(i, 1)
        l, b, r, t = tp.get_charbox(i)
        box = [l, h - t, r, h - b]
        if not ch.strip():
            cur = None
            continue
        if cur and abs(cur["box"][1] - box[1]) < 3 and box[0] - cur["box"][2] < 2.5:
            cur["text"] += ch
            cur["box"] = [cur["box"][0], min(cur["box"][1], box[1]), box[2], max(cur["box"][3], box[3])]
        else:
            cur = {"id": f"p{n}w{len(words) + 1}", "text": ch, "box": box}
            words.append(cur)
    lines = []
    for wd in words:
        last = lines[-1] if lines else None
        if last and abs(last["box"][1] - wd["box"][1]) < 3 and wd["box"][0] - last["box"][2] < 25:
            last["words"].append(wd["id"])
            last["box"] = [last["box"][0], min(last["box"][1], wd["box"][1]), wd["box"][2], max(last["box"][3], wd["box"][3])]
        else:
            lines.append({"id": f"p{n}l{len(lines) + 1}", "words": [wd["id"]], "box": list(wd["box"]), "size": round(wd["box"][3] - wd["box"][1], 1)})
    for wd in words:
        wd["box"] = [round(v, 1) for v in wd["box"]]
    img = page.render(scale=scale).to_pil()
    path = out_dir / f"page-{n}.png"
    img.save(path)
    return {"n": n, "width": round(w, 1), "height": round(h, 1), "unit": "pt", "image": f"images/{doc_id}/{path.name}", "textSource": "pdf", "words": words, "lines": lines, "regions": [], "status": "todo"}


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("files", nargs="+", help="one PDF, or page images in order")
    ap.add_argument("--out", help="output .yarnchive.json (images go in images/<id>/ beside it)")
    ap.add_argument("--title"), ap.add_argument("--creator"), ap.add_argument("--date"), ap.add_argument("--publisher")
    ap.add_argument("--identifier"), ap.add_argument("--source"), ap.add_argument("--source-url")
    ap.add_argument("--rights", default="unknown", choices=["public-domain", "cc0", "cc-by", "permission", "unknown"])
    ap.add_argument("--rights-note"), ap.add_argument("--craft", choices=["knit", "crochet", "other"])
    ap.add_argument("--lang", default="eng", help="Tesseract languages, e.g. eng or eng+fra")
    ap.add_argument("--dpi", type=int, default=300)
    ap.add_argument("--no-straighten", action="store_true", help="keep scans exactly as they are")
    ap.add_argument("--force-ocr", action="store_true", help="read every PDF page with OCR, even with a text layer")
    a = ap.parse_args()

    first = Path(a.files[0])
    doc_id = slug(a.title or first.stem)
    out = Path(a.out or f"{doc_id}.yarnchive.json")
    img_dir = out.parent / "images" / doc_id
    img_dir.mkdir(parents=True, exist_ok=True)
    pages, history = [], [{"at": now(), "what": f"prepared with python/prepare.py from {', '.join(Path(f).name for f in a.files)}"}]
    sha = hashlib.sha256(first.read_bytes()).hexdigest()

    if first.suffix.lower() == ".pdf":
        import pypdfium2 as pdfium

        pdf = pdfium.PdfDocument(str(first))
        for i in range(len(pdf)):
            page = pdf[i]
            has_text = page.get_textpage().count_chars() > 40
            if has_text and not a.force_ocr:
                pages.append(text_page(i + 1, page, img_dir, doc_id, a.dpi / 72))
            else:
                img = page.render(scale=a.dpi / 72).to_pil()
                pages.append(ocr_page(i + 1, img, img_dir, doc_id, a.lang, not a.no_straighten))
            print(f"page {i + 1}: {pages[-1]['textSource']}, {len(pages[-1]['words'])} words" + (f", straightened {pages[-1].get('deskew')}°" if pages[-1].get("deskew") else ""))
        kind = "pdf"
    else:
        for i, f in enumerate(a.files):
            pages.append(ocr_page(i + 1, Image.open(f), img_dir, doc_id, a.lang, not a.no_straighten))
            print(f"page {i + 1}: {len(pages[-1]['words'])} words, straightened {pages[-1]['deskew']}°")
        kind = "image"

    prov = {k: v for k, v in {
        "title": a.title, "creator": a.creator, "date": a.date, "publisher": a.publisher, "identifier": a.identifier,
        "source": a.source, "sourceUrl": a.source_url, "rights": a.rights, "rightsNote": a.rights_note, "craft": a.craft,
        "language": a.lang.split("+")[0][:2],
    }.items() if v}
    doc = {"schema": SCHEMA, "id": doc_id, "file": {"name": first.name, "sha256": sha, "kind": kind}, "provenance": prov,
           "pages": pages, "entities": [], "relations": [], "history": history}
    save_doc(doc, out)
    print(f"→ {out}. Next: `yarnchive prelabel {out}` for suggested labels, then review in the annotator.")


if __name__ == "__main__":
    main()
