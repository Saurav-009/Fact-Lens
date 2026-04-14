"""
database/db.py — SQLite connection and table initialisation
"""

import sqlite3
import os

DB_PATH = os.path.join(os.path.dirname(__file__), "..", "viral_radar.db")


def get_db() -> sqlite3.Connection:
    """Return a new SQLite connection."""
    conn = sqlite3.connect(DB_PATH, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    return conn


def init_db() -> None:
    """Create all required tables if they don't already exist."""
    conn = get_db()
    cursor = conn.cursor()

    cursor.executescript("""
        CREATE TABLE IF NOT EXISTS claims (
            id         INTEGER PRIMARY KEY AUTOINCREMENT,
            text       TEXT    NOT NULL,
            created_at TEXT    NOT NULL
        );

        CREATE TABLE IF NOT EXISTS analysis (
            id              INTEGER PRIMARY KEY AUTOINCREMENT,
            claim_id        INTEGER NOT NULL REFERENCES claims(id),
            virality_score  REAL,
            sentiment_score REAL,
            verdict         TEXT,
            confidence      REAL
        );

        CREATE TABLE IF NOT EXISTS news (
            id       INTEGER PRIMARY KEY AUTOINCREMENT,
            claim_id INTEGER NOT NULL REFERENCES claims(id),
            title    TEXT    NOT NULL
        );

        CREATE TABLE IF NOT EXISTS media (
            id          INTEGER PRIMARY KEY AUTOINCREMENT,
            claim_id    INTEGER NOT NULL,
            file_path   TEXT    NOT NULL,
            file_type   TEXT    NOT NULL,
            uploaded_at TEXT    NOT NULL
        );
    """)

    conn.commit()
    conn.close()
    print("[DB] Database initialised successfully.")
