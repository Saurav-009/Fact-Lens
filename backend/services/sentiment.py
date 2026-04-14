"""
services/sentiment.py — NLTK VADER sentiment analysis
Returns {"compound": float, "pos": float, "neu": float, "neg": float}
"""

import nltk


def _ensure_vader():
    try:
        nltk.data.find("sentiment/vader_lexicon.zip")
    except LookupError:
        nltk.download("vader_lexicon", quiet=True)


def get_sentiment(text: str) -> dict:
    """
    Analyse sentiment of the given text with NLTK VADER.
    Returns a dict with compound, pos, neu, neg scores.
    """
    _ensure_vader()

    from nltk.sentiment import SentimentIntensityAnalyzer

    sia    = SentimentIntensityAnalyzer()
    scores = sia.polarity_scores(text)

    return {
        "compound": round(scores["compound"], 4),
        "pos":      round(scores["pos"],      4),
        "neu":      round(scores["neu"],      4),
        "neg":      round(scores["neg"],      4),
    }
