"""
database/models.py — Pydantic data models used across the application
"""

from pydantic import BaseModel
from typing import Optional


class ClaimRecord(BaseModel):
    id:         int
    text:       str
    created_at: str


class AnalysisRecord(BaseModel):
    id:              int
    claim_id:        int
    virality_score:  Optional[float]
    sentiment_score: Optional[float]
    verdict:         Optional[str]
    confidence:      Optional[float]


class NewsRecord(BaseModel):
    id:       int
    claim_id: int
    title:    str


class MediaRecord(BaseModel):
    id:          int
    claim_id:    int
    file_path:   str
    file_type:   str
    uploaded_at: str
