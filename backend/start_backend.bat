@echo off
echo ============================================
echo   Viral Claim Radar - Backend Setup
echo ============================================
echo.

cd /d "%~dp0"

echo [1/3] Installing Python dependencies...
python -m pip install -r requirements.txt
if errorlevel 1 (
    echo ERROR: pip install failed. Make sure Python 3.11+ is installed.
    pause
    exit /b 1
)

echo.
echo [2/3] Downloading NLTK VADER lexicon...
python -c "import nltk; nltk.download('vader_lexicon', quiet=False)"

echo.
echo [3/3] Starting FastAPI server on http://localhost:8000
echo    Docs:   http://localhost:8000/docs
echo    Health: http://localhost:8000/health
echo    Analyze: POST http://localhost:8000/analyze
echo.
python -m uvicorn main:app --reload --host 0.0.0.0 --port 8000
