"""
services/ai.py — HuggingFace BART-large-mnli zero-shot classification

Classifies the claim as Supported / Refuted / Uncertain and returns a confidence score.
"""

import os
import requests

HF_API_TOKEN = os.environ.get("HF_API_TOKEN", "")
HF_MODEL_URL = "https://api-inference.huggingface.co/models/facebook/bart-large-mnli"

CANDIDATE_LABELS = [
    "this claim is factually correct and supported by evidence",
    "this claim is false, misleading, or misinformation",
    "this claim cannot be verified or requires more context",
]

LABEL_MAP = {
    "this claim is factually correct and supported by evidence": "Supported",
    "this claim is false, misleading, or misinformation":        "Refuted",
    "this claim cannot be verified or requires more context":    "Uncertain",
}


def get_ai_verdict(claim: str) -> dict:
    """
    Send the claim to HuggingFace BART-large-mnli for zero-shot classification.
    Returns {"verdict": str, "confidence": float}.
    """
    headers = {"Authorization": f"Bearer {HF_API_TOKEN}"}

    payload = {
        "inputs":     claim[:512],
        "parameters": {
            "candidate_labels": CANDIDATE_LABELS,
            "multi_label":      False,
        }
    }

    try:
        resp = requests.post(HF_MODEL_URL, headers=headers, json=payload, timeout=15)

        # HF returns 503 while model is loading — handle gracefully
        if resp.status_code == 503:
            print("[AI] HuggingFace model is loading — falling back")
            return _fallback_verdict(claim)

        resp.raise_for_status()
        data = resp.json()

        labels = data.get("labels", [])
        scores = data.get("scores", [])

        if not labels or not scores:
            return _fallback_verdict(claim)

        best_label  = labels[0]
        best_score  = scores[0]
        verdict     = LABEL_MAP.get(best_label, "Uncertain")
        confidence  = round(float(best_score), 4)

        return {"verdict": verdict, "confidence": confidence}

    except requests.exceptions.Timeout:
        print("[AI] HuggingFace request timed out")
        return _fallback_verdict(claim)
    except Exception as e:
        print(f"[AI] Error: {e}")
        return _fallback_verdict(claim)


def _fallback_verdict(claim: str) -> dict:
    """
    Simple keyword-based fallback when HuggingFace is unavailable.
    Used to keep the pipeline functional at all times.
    """
    text = claim.lower()

    refuted_kw   = ["fake", "false", "hoax", "lie", "mislead", "fabricat", "deepfake",
                    "manipulat", "wrong", "debunk", "misinformation"]
    supported_kw = ["official", "confirmed", "government", "verified", "study shows",
                    "research proves", "legitimate", "correct"]

    for kw in refuted_kw:
        if kw in text:
            return {"verdict": "Refuted", "confidence": 0.62}

    for kw in supported_kw:
        if kw in text:
            return {"verdict": "Supported", "confidence": 0.58}

    return {"verdict": "Uncertain", "confidence": 0.45}
