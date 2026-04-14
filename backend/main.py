"""
Viral Claim Radar — FastAPI Backend
main.py — Application entry point, routes, startup
"""

from fastapi import FastAPI, UploadFile, File, Form, HTTPException, Depends
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from contextlib import asynccontextmanager
from pydantic import BaseModel
import os, shutil, uuid, datetime
import nltk

from database.db import init_db, get_db
from services.fact_check import get_fact_check
from services.news       import get_news_headlines
from services.trends     import get_virality_score
from services.sentiment  import get_sentiment
from services.ai         import get_ai_verdict

# ─── Ensure NLTK VADER lexicon is present ────────────────────────────────────
def ensure_nltk():
    try:
        nltk.data.find('sentiment/vader_lexicon.zip')
    except LookupError:
        nltk.download('vader_lexicon', quiet=True)


@asynccontextmanager
async def lifespan(app: FastAPI):
    """Startup / shutdown lifecycle."""
    ensure_nltk()
    init_db()
    os.makedirs("uploads", exist_ok=True)
    yield


app = FastAPI(
    title="Viral Claim Radar API",
    description="AI-powered misinformation detection backend",
    version="2.0.0",
    lifespan=lifespan,
)

# Allow frontend (localhost:517x) to call the backend
app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Serve uploaded files
app.mount("/uploads", StaticFiles(directory="uploads"), name="uploads")


# ─── Request / Response models ────────────────────────────────────────────────

class AnalyzeRequest(BaseModel):
    claim: str


class AnalyzeResponse(BaseModel):
    fact_check: dict          # {"rating": str, "source": str}
    virality:   float         # 0-100
    news:       list[str]     # up to 3 headlines
    sentiment:  dict          # {"compound": float}
    ai_verdict: str           # Supported / Refuted / Uncertain
    confidence: float         # 0-1


# ─── Routes ───────────────────────────────────────────────────────────────────

@app.get("/", tags=["Health"])
def root():
    return {"status": "ok", "service": "Viral Claim Radar API v2.0"}


@app.get("/health", tags=["Health"])
def health():
    return {"status": "healthy", "timestamp": datetime.datetime.utcnow().isoformat()}


@app.post("/analyze", response_model=AnalyzeResponse, tags=["Analysis"])
async def analyze(body: AnalyzeRequest):
    """
    Main analysis endpoint.  Runs all five intelligence pipelines in parallel
    and saves the result to the SQLite database.
    """
    claim = body.claim.strip()
    if not claim:
        raise HTTPException(status_code=400, detail="claim must not be empty")

    import asyncio

    # Run all pipelines concurrently
    fc_task  = asyncio.to_thread(get_fact_check,      claim)
    vt_task  = asyncio.to_thread(get_virality_score,  claim)
    nw_task  = asyncio.to_thread(get_news_headlines,  claim)
    sn_task  = asyncio.to_thread(get_sentiment,       claim)
    ai_task  = asyncio.to_thread(get_ai_verdict,      claim)

    fc, vt, nw, sn, ai = await asyncio.gather(fc_task, vt_task, nw_task, sn_task, ai_task)

    # Persist to DB
    try:
        db = get_db()
        cursor = db.cursor()
        now_iso = datetime.datetime.utcnow().isoformat()

        cursor.execute(
            "INSERT INTO claims (text, created_at) VALUES (?, ?)",
            (claim, now_iso)
        )
        claim_id = cursor.lastrowid

        cursor.execute(
            "INSERT INTO analysis (claim_id, virality_score, sentiment_score, verdict, confidence) VALUES (?, ?, ?, ?, ?)",
            (claim_id, vt, sn["compound"], ai["verdict"], ai["confidence"])
        )

        for headline in nw:
            cursor.execute(
                "INSERT INTO news (claim_id, title) VALUES (?, ?)",
                (claim_id, headline)
            )

        db.commit()
        db.close()
    except Exception as e:
        print(f"[DB] Error saving analysis: {e}")

    return AnalyzeResponse(
        fact_check = fc,
        virality   = vt,
        news       = nw,
        sentiment  = sn,
        ai_verdict = ai["verdict"],
        confidence = ai["confidence"],
    )


@app.post("/upload", tags=["Media"])
async def upload_file(
    file: UploadFile = File(...),
    claim_id: int    = Form(default=0),
):
    """
    Upload an image file, save to /uploads/, and record in the media table.
    Returns the saved file path.
    """
    allowed_types = {"image/jpeg", "image/png", "image/webp", "image/gif"}
    if file.content_type not in allowed_types:
        raise HTTPException(
            status_code=400,
            detail=f"Unsupported file type: {file.content_type}. Allowed: {allowed_types}"
        )

    # Generate unique filename
    ext = os.path.splitext(file.filename or "upload")[1] or ".jpg"
    unique_name = f"{uuid.uuid4().hex}{ext}"
    save_path   = os.path.join("uploads", unique_name)

    with open(save_path, "wb") as f:
        shutil.copyfileobj(file.file, f)

    # Record in DB
    try:
        db = get_db()
        cursor = db.cursor()
        cursor.execute(
            "INSERT INTO media (claim_id, file_path, file_type, uploaded_at) VALUES (?, ?, ?, ?)",
            (claim_id or 0, save_path, file.content_type, datetime.datetime.utcnow().isoformat())
        )
        db.commit()
        media_id = cursor.lastrowid
        db.close()
    except Exception as e:
        print(f"[DB] Error saving media: {e}")
        media_id = None

    return {
        "media_id":  media_id,
        "file_path": save_path,
        "file_type": file.content_type,
        "url":       f"/uploads/{unique_name}",
    }


@app.get("/history", tags=["History"])
def get_history(limit: int = 20):
    """Return the last N analysis records."""
    try:
        db = get_db()
        cursor = db.cursor()
        cursor.execute("""
            SELECT c.id, c.text, c.created_at,
                   a.virality_score, a.sentiment_score, a.verdict, a.confidence
            FROM claims c
            LEFT JOIN analysis a ON a.claim_id = c.id
            ORDER BY c.id DESC
            LIMIT ?
        """, (limit,))
        rows = cursor.fetchall()
        db.close()
        return [{
            "id": r[0], "claim": r[1], "created_at": r[2],
            "virality": r[3], "sentiment": r[4],
            "verdict": r[5], "confidence": r[6],
        } for r in rows]
    except Exception as e:
        raise HTTPException(status_code=500, detail=str(e))
