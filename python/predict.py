"""Run a trained model over Yarnchive documents and write its labels back for review.

    python predict.py you/yarnchive-lilt new-leaflet.yarnchive.json

Model labels arrive marked origin "model" on pages that nobody has reviewed; open the file in
the annotator, fix what's wrong, mark pages reviewed, export, retrain. Pages already reviewed
are never changed.
"""
from __future__ import annotations

import argparse
import itertools

import torch
from transformers import AutoTokenizer, LiltForTokenClassification

from common import BIO, load_doc, norm_box, save_doc


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("model")
    ap.add_argument("docs", nargs="+")
    a = ap.parse_args()
    tok = AutoTokenizer.from_pretrained(a.model, add_prefix_space=True)
    model = LiltForTokenClassification.from_pretrained(a.model).eval()
    labels = [model.config.id2label[i] for i in range(model.config.num_labels)] if model.config.id2label else BIO
    ids = itertools.count()
    for path in a.docs:
        d = load_doc(path)
        for p in d["pages"]:
            if p.get("status") == "reviewed" or not p["words"]:
                continue
            words = [w["text"] for w in p["words"]]
            boxes = [norm_box(w["box"], p["width"], p["height"]) for w in p["words"]]
            word_label = ["O"] * len(words)
            enc = tok(words, is_split_into_words=True, truncation=True, max_length=512, stride=64, return_overflowing_tokens=True, return_tensors="pt", padding=True)
            for i in range(enc["input_ids"].shape[0]):
                wids = enc.word_ids(i)
                bbox = torch.tensor([[boxes[w] if w is not None else [0, 0, 0, 0] for w in wids]])
                with torch.no_grad():
                    logits = model(input_ids=enc["input_ids"][i : i + 1], attention_mask=enc["attention_mask"][i : i + 1], bbox=bbox).logits[0]
                prev = None
                for t, w in enumerate(wids):
                    if w is not None and w != prev:
                        word_label[w] = labels[int(logits[t].argmax())]
                    prev = w
            # B/I tags → entities; regions and human labels on this page stay
            d["entities"] = [e for e in d["entities"] if not (e["page"] == p["n"] and e.get("words") and e.get("origin") != "human")]
            cur = None
            for w, lab in zip(p["words"], word_label):
                if lab == "O":
                    cur = None
                    continue
                kind, name = lab.split("-", 1)
                if cur and cur["label"] == name and kind == "I":
                    cur["words"].append(w["id"])
                else:
                    cur = {"id": f"m{next(ids)}", "label": name, "page": p["n"], "words": [w["id"]], "origin": "model"}
                    d["entities"].append(cur)
            p["status"] = "prelabelled"
        d.setdefault("history", []).append({"at": __import__("datetime").datetime.now().isoformat(timespec="seconds"), "what": f"labelled with {a.model}"})
        save_doc(d, path)
        print(f"{path}: labelled with {a.model}")


if __name__ == "__main__":
    main()
