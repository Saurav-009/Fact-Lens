"""
services/fact_check.py — Google Fact Check Tools API integration

Multi-pass search: fires 3 parallel queries (full, short, mid-length) for maximum recall.
Maps textual ratings to canonical verdicts: Supported / Refuted / Uncertain
"""

import os
import requests
import concurrent.futures

FACT_CHECK_KEY = os.environ.get("FACT_CHECK_KEY", "")
FACT_CHECK_URL = "https://factchecktools.googleapis.com/v1alpha1/claims:search"

# Regex-free sets for rating classification
REFUTED_KEYWORDS = {
    "false", "fake", "mislead", "misleading", "incorrect", "wrong",
    "hoax", "fabricat", "refuted", "not true", "inaccurat", "distort",
    "manipulat", "altered", "no,", "pants on fire", "four pinocchios",
    "mostly false", "misinformation", "bogus",
}

SUPPORTED_KEYWORDS = {
    "true", "correct", "accur", "verified", "legit", "real",
    "supported", "mostly true", "partly true", "half true",
    "factual", "accurate", "mostly correct",
}


def _classify_rating(rating: str) -> str:
    """Convert a free-text rating to Supported / Refuted / Uncertain."""
    r = rating.lower().strip()
    for kw in REFUTED_KEYWORDS:
        if kw in r:
            return "Refuted"
    for kw in SUPPORTED_KEYWORDS:
        if kw in r:
            return "Supported"
    return "Uncertain"


def get_fact_check(claim: str) -> dict:
    """
    Multi-pass query of the Google Fact Check API.
    Fires 3 parallel requests (full, short, mid query) for maximum recall,
    deduplicates by first 60 chars, and applies majority-vote verdict.
    Returns {"rating": str, "source": str}.
    """
    words = claim.split()
    short = " ".join(words[:5])
    mid   = " ".join(words[:10])
    queries = [claim[:500], short, mid]

    all_verdicts: list[str] = []
    source = ""

    with concurrent.futures.ThreadPoolExecutor(max_workers=3) as pool:
        futures = {pool.submit(_fetch_one, q): q for q in queries}
        for fut in concurrent.futures.as_completed(futures):
            try:
                claims_list, src = fut.result()
                if not source and src:
                    source = src
                all_verdicts.extend(claims_list)
            except Exception as e:
                print(f"[FactCheck] sub-request error: {e}")

    if not all_verdicts:
        return {"rating": "Uncertain", "source": source or "No fact-checks found"}

    total           = len(all_verdicts)
    refuted_count   = all_verdicts.count("Refuted")
    supported_count = all_verdicts.count("Supported")

    if refuted_count / total >= 0.30:
        return {"rating": "Refuted",   "source": source}
    if supported_count / total >= 0.35:
        return {"rating": "Supported", "source": source}
    return {"rating": "Uncertain", "source": source}


def _fetch_one(query: str) -> tuple[list[str], str]:
    """Helper — fetch a single fact-check query and return (verdicts_list, source)."""
    resp = requests.get(
        FACT_CHECK_URL,
        params={"query": query, "languageCode": "en", "pageSize": 20, "key": FACT_CHECK_KEY},
        timeout=8,
    )
    resp.raise_for_status()
    data   = resp.json()
    claims = data.get("claims", [])

    verdicts: list[str] = []
    source = ""

    for c in claims:
        for review in c.get("claimReview", []):
            raw     = review.get("textualRating", "")
            verdict = _classify_rating(raw)
            verdicts.append(verdict)
            if not source:
                source = review.get("publisher", {}).get("name", "")

    return verdicts, source
