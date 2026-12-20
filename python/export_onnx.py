"""Export a trained Yarnchive model to ONNX for on-device use (phones, browsers).

    pip install "optimum[onnxruntime]"
    python export_onnx.py yarnchive-lilt --out yarnchive-lilt-onnx --quantize

The quantized model is a few tens of MB and runs with onnxruntime-web or onnxruntime-react-native,
so apps such as Ewetelier's Barn can read patterns without sending pages anywhere.
"""
import argparse
from pathlib import Path

import torch
from transformers import AutoTokenizer, LiltForTokenClassification


def main():
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("model")
    ap.add_argument("--out", default="yarnchive-onnx")
    ap.add_argument("--quantize", action="store_true", help="int8 weights (needs onnxruntime)")
    a = ap.parse_args()
    out = Path(a.out)
    out.mkdir(parents=True, exist_ok=True)
    model = LiltForTokenClassification.from_pretrained(a.model).eval()
    tok = AutoTokenizer.from_pretrained(a.model)
    n = 16
    dummy = (torch.ones(1, n, dtype=torch.long), torch.zeros(1, n, 4, dtype=torch.long), torch.ones(1, n, dtype=torch.long))
    torch.onnx.export(model, dummy, out / "model.onnx", input_names=["input_ids", "bbox", "attention_mask"], output_names=["logits"],
                      dynamic_axes={k: {0: "batch", 1: "tokens"} for k in ["input_ids", "bbox", "attention_mask", "logits"]}, opset_version=17)
    tok.save_pretrained(out)
    model.config.save_pretrained(out)
    if a.quantize:
        from onnxruntime.quantization import QuantType, quantize_dynamic

        quantize_dynamic(str(out / "model.onnx"), str(out / "model.int8.onnx"), weight_type=QuantType.QInt8)
    print(f"→ {out}")


if __name__ == "__main__":
    main()
