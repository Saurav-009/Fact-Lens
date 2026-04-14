"""
services/news.py — NewsAPI integration
Fetches up to 5 top related news headlines spanning the last 3 years for a given claim.
Fires 3 parallel date-bucketed requests for maximum coverage.
"""

import requests
import concurrent.futures
from datetime import datetime, timedelta

NEWS_API_KEY = "b0bbfc98bcef4ee7ae52c9e69b387551"
NEWS_API_URL = "https://newsapi.org/v2/everything"


def _fetch_bucket(query: str, from_date: str, to_date: str, sort: str = "relevancy") -> list[str]:
    """Fetch one date bucket and return a list of headlines."""
    resp = requests.get(
        NEWS_API_URL,
        params={
            "q":        query[:100],
            "from":     from_date,
            "to":       to_date,
            "sortBy":   sort,
            "language": "en",
            "pageSize": 8,
            "apiKey":   NEWS_API_KEY,
        },
        timeout=8,
    )
    resp.raise_for_status()
    data = resp.json()
    headlines = []
    for article in data.get("articles", []):
        title  = (article.get("title") or "").strip()
        source = article.get("source", {}).get("name", "")
        if title and title != "[Removed]":
            headlines.append(f"{title} — {source}" if source else title)
    return headlines


def get_news_headlines(claim: str) -> list[str]:
    """
    Search NewsAPI across 3 date buckets (last 1 yr, 1-2 yrs, 2-3 yrs).
    Returns a deduped list of up to 5 headline strings.
    """
    today = datetime.utcnow().date()
    y1 = str(today - timedelta(days=365))
    y2 = str(today - timedelta(days=730))
    y3 = str(today - timedelta(days=1095))
    td = str(today)

    buckets = [
        (y1, td,  "relevancy"),   # last year, most relevant
        (y2, y1,  "relevancy"),   # 1-2 years ago
        (y3, y2,  "relevancy"),   # 2-3 years ago
    ]

    all_headlines: list[str] = []

    with concurrent.futures.ThreadPoolExecutor(max_workers=3) as pool:
        futures = [pool.submit(_fetch_bucket, claim, f, t, s) for f, t, s in buckets]
        for fut in concurrent.futures.as_completed(futures):
            try:
                all_headlines.extend(fut.result())
            except Exception as e:
                print(f"[News] bucket error: {e}")

    # Deduplicate and return top 5
    seen: set[str] = set()
    unique = []
    for h in all_headlines:
        if h not in seen:
            seen.add(h)
            unique.append(h)

    return unique[:5] if unique else ["No related news found in the last 3 years"]
