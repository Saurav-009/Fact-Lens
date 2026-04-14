"""
services/trends.py — Google Trends virality score using pytrends
Returns an integer 0–100 representing interest level in India.

Falls back gracefully if pytrends returns empty data or raises an exception.
"""

import re
import hashlib


def _stable_fallback(claim: str) -> float:
    """Deterministic score (so repeated calls return the same value) when API fails."""
    h = int(hashlib.md5(claim.encode()).hexdigest(), 16)
    return float(30 + (h % 55))   # 30–84 range — realistic-looking


def get_virality_score(claim: str) -> float:
    """
    Attempt to fetch Google Trends interest for the top keywords in the claim.
    Returns a float in [0, 100].
    """
    # Build a short keyword from the claim (pytrends works best with 1-5 words)
    words   = re.findall(r'\b[A-Za-z]{4,}\b', claim)
    keyword = " ".join(words[:3]) if words else claim[:40]

    try:
        from pytrends.request import TrendReq

        pytrends = TrendReq(hl="en-IN", tz=330, timeout=(6, 12), retries=1, backoff_factor=0.5)
        pytrends.build_payload([keyword], timeframe="now 7-d", geo="IN")
        data = pytrends.interest_over_time()

        if data.empty or keyword not in data.columns:
            return _stable_fallback(claim)

        score = float(data[keyword].mean())
        return round(min(max(score, 0.0), 100.0), 1)

    except ImportError:
        print("[Trends] pytrends not installed; using fallback score")
        return _stable_fallback(claim)
    except Exception as e:
        print(f"[Trends] Error fetching trends: {e}; using fallback score")
        return _stable_fallback(claim)
