"""Fine-tune a layout-aware token classifier on Yarnchive pages.

Default model: LiLT (SCUT-DLVCLab/lilt-roberta-en-base, MIT licence). It reads words and
their boxes only, no page image, so it runs on phones and the weights can be shared openly.
(LayoutLMv3's weights are CC BY-NC-SA and are deliberately not the default.)

    python train.py yarnchive-pages --out yarnchive-lilt --epochs 30
    python train.py yarnchive-pages --push you/yarnchive-lilt
    python train.py docs/ --tiny        # minutes on a laptop CPU, no downloads: checks the pipeline
"""
from __future__ import annotations

import argparse
import json
from pathlib import Path

import numpy as np
import torch
from datasets import DatasetDict, load_from_disk
from seqeval.metrics import classification_report, f1_score, precision_score, recall_score
from transformers import (AutoTokenizer, LiltConfig, LiltForTokenClassification,
                          PreTrainedTokenizerFast, Trainer, TrainingArguments, default_data_collator)

from common import BIO, LABEL2ID

MAX_LEN = 512


def load(path: str, only_reviewed: bool):
    p = Path(path)
    if p.is_dir() and (p / "dataset_dict.json").exists():
        return load_from_disk(str(p))
    from to_hf import build

    ds = build([path], only_reviewed)
    if len(set(ds["doc"])) > 2:
        docs = sorted(set(ds["doc"]))
        test = set(docs[-max(1, len(docs) // 6):])
        return DatasetDict(train=ds.filter(lambda r: r["doc"] not in test), test=ds.filter(lambda r: r["doc"] in test))
    sp = ds.train_test_split(test_size=0.2, seed=0) if len(ds) > 4 else DatasetDict(train=ds, test=ds)
    return sp


def tiny_tokenizer(ds) -> PreTrainedTokenizerFast:
    """A word-level tokenizer built from the data itself, for offline pipeline checks."""
    from tokenizers import Tokenizer, models, pre_tokenizers, trainers

    tok = Tokenizer(models.WordLevel(unk_token="[UNK]"))
    tok.pre_tokenizer = pre_tokenizers.Whitespace()
    tok.train_from_iterator((" ".join(w) for w in ds["train"]["words"]), trainers.WordLevelTrainer(special_tokens=["[PAD]", "[UNK]", "[CLS]", "[SEP]"]))
    return PreTrainedTokenizerFast(tokenizer_object=tok, pad_token="[PAD]", unk_token="[UNK]", cls_token="[CLS]", sep_token="[SEP]")


def encoder(tok):
    def enc(batch):
        out = tok(batch["words"], is_split_into_words=True, truncation=True, max_length=MAX_LEN, padding="max_length", return_overflowing_tokens=True, stride=64)
        labels, boxes = [], []
        for i in range(len(out["input_ids"])):
            src = out["overflow_to_sample_mapping"][i]
            word_ids = out.word_ids(i)
            prev, lab, box = None, [], []
            for w in word_ids:
                if w is None:
                    lab.append(-100)
                    box.append([0, 0, 0, 0])
                else:
                    box.append(batch["bboxes"][src][w])
                    # Label the first piece of each word; the rest are ignored in the loss
                    lab.append(batch["ner_tags"][src][w] if w != prev else -100)
                prev = w
            labels.append(lab)
            boxes.append(box)
        out["labels"] = labels
        out["bbox"] = boxes
        out.pop("overflow_to_sample_mapping")
        return out

    return enc


def metrics(p):
    preds = np.argmax(p.predictions, axis=-1)
    y_true, y_pred = [], []
    for pr, lb in zip(preds, p.label_ids):
        t, q = [], []
        for a, b in zip(pr, lb):
            if b == -100:
                continue
            t.append(BIO[b])
            q.append(BIO[a])
        y_true.append(t)
        y_pred.append(q)
    return {"precision": precision_score(y_true, y_pred, zero_division=0), "recall": recall_score(y_true, y_pred, zero_division=0), "f1": f1_score(y_true, y_pred, zero_division=0)}


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("data", help="a dataset folder from to_hf.py, a pages.jsonl, or a folder of .yarnchive.json files")
    ap.add_argument("--model", default="SCUT-DLVCLab/lilt-roberta-en-base")
    ap.add_argument("--out", default="yarnchive-lilt")
    ap.add_argument("--epochs", type=float, default=30)
    ap.add_argument("--lr", type=float, default=5e-5)
    ap.add_argument("--batch", type=int, default=4)
    ap.add_argument("--only-reviewed", action="store_true")
    ap.add_argument("--push", help="Hub repo id for the model, e.g. you/yarnchive-lilt")
    ap.add_argument("--tiny", action="store_true", help="tiny random model and data-built tokenizer: no downloads")
    a = ap.parse_args()

    ds = load(a.data, a.only_reviewed)
    id2label = dict(enumerate(BIO))
    if a.tiny:
        tok = tiny_tokenizer(ds)
        cfg = LiltConfig(vocab_size=len(tok), hidden_size=96, num_hidden_layers=2, num_attention_heads=2, intermediate_size=192,
                         channel_shrink_ratio=4, max_position_embeddings=MAX_LEN + 2, num_labels=len(BIO), id2label=id2label, label2id=LABEL2ID,
                         pad_token_id=tok.pad_token_id)
        model = LiltForTokenClassification(cfg)
        a.epochs = min(a.epochs, 3)
    else:
        tok = AutoTokenizer.from_pretrained(a.model, add_prefix_space=True)
        model = LiltForTokenClassification.from_pretrained(a.model, num_labels=len(BIO), id2label=id2label, label2id=LABEL2ID)

    cols = ds["train"].column_names
    enc = ds.map(encoder(tok), batched=True, remove_columns=cols)
    args = TrainingArguments(
        output_dir=a.out, num_train_epochs=a.epochs, learning_rate=a.lr, per_device_train_batch_size=a.batch, per_device_eval_batch_size=a.batch,
        eval_strategy="epoch", save_strategy="epoch", load_best_model_at_end=True, metric_for_best_model="f1", save_total_limit=2,
        logging_steps=10, report_to=[], push_to_hub=bool(a.push), hub_model_id=a.push, use_cpu=not torch.cuda.is_available() and not torch.backends.mps.is_available(),
    )
    trainer = Trainer(model=model, args=args, train_dataset=enc["train"], eval_dataset=enc["test"], processing_class=tok,
                      data_collator=default_data_collator, compute_metrics=metrics)
    trainer.train()
    res = trainer.evaluate()
    print(json.dumps(res, indent=1))
    trainer.save_model(a.out)
    tok.save_pretrained(a.out)
    # Per-label report for the model card
    pred = trainer.predict(enc["test"])
    y_t, y_p = [], []
    for pr, lb in zip(np.argmax(pred.predictions, -1), pred.label_ids):
        y_t.append([BIO[b] for b in lb if b != -100])
        y_p.append([BIO[x] for x, b in zip(pr, lb) if b != -100])
    report = classification_report(y_t, y_p, zero_division=0)
    Path(a.out, "eval.txt").write_text(report)
    print(report)
    card = Path(__file__).with_name("MODEL_CARD.md").read_text()
    Path(a.out, "README.md").write_text(card.replace("{{f1}}", f"{res.get('eval_f1', 0):.3f}").replace("{{report}}", report).replace("{{base}}", "tiny random LiLT (pipeline check only)" if a.tiny else a.model))
    if a.push:
        trainer.push_to_hub()
        print(f"pushed to https://huggingface.co/{a.push}")


if __name__ == "__main__":
    main()
