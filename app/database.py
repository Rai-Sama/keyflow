import sqlite3
import os
import time
from typing import Any, Dict, List, Optional

DB_PATH = os.path.join(os.path.dirname(os.path.dirname(__file__)), "keyflow.db")


def get_conn() -> sqlite3.Connection:
    conn = sqlite3.connect(DB_PATH, timeout=15)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA journal_mode=WAL;")
    conn.execute("PRAGMA synchronous=NORMAL;")
    return conn


def init_db() -> None:
    with get_conn() as conn:
        conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS sessions (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                created_at INTEGER NOT NULL,
                mode TEXT NOT NULL,                 -- 'timed', 'infinite', 'drill'
                duration_sec REAL NOT NULL,
                time_limit_sec INTEGER DEFAULT 0,
                net_wpm REAL NOT NULL,
                raw_wpm REAL NOT NULL,
                accuracy REAL NOT NULL,
                consistency REAL DEFAULT 0,
                chars_typed INTEGER NOT NULL,
                mistakes INTEGER NOT NULL,
                backspaces INTEGER NOT NULL,
                corrected_mistakes INTEGER DEFAULT 0,
                opt_uppercase INTEGER DEFAULT 1,
                opt_punctuation INTEGER DEFAULT 1,
                opt_numbers INTEGER DEFAULT 0,
                opt_special INTEGER DEFAULT 0,
                opt_developer INTEGER DEFAULT 0
            );

            CREATE TABLE IF NOT EXISTS char_stats (
                char TEXT PRIMARY KEY,
                hits INTEGER NOT NULL DEFAULT 0,
                misses INTEGER NOT NULL DEFAULT 0,
                backspaces INTEGER NOT NULL DEFAULT 0,
                total_latency_ms REAL NOT NULL DEFAULT 0,
                latency_count INTEGER NOT NULL DEFAULT 0,
                updated_at INTEGER NOT NULL DEFAULT 0
            );

            CREATE TABLE IF NOT EXISTS bigram_stats (
                bigram TEXT PRIMARY KEY,
                hits INTEGER NOT NULL DEFAULT 0,
                misses INTEGER NOT NULL DEFAULT 0,
                total_latency_ms REAL NOT NULL DEFAULT 0,
                latency_count INTEGER NOT NULL DEFAULT 0,
                updated_at INTEGER NOT NULL DEFAULT 0
            );

            CREATE TABLE IF NOT EXISTS confusion_pairs (
                expected_char TEXT NOT NULL,
                typed_char TEXT NOT NULL,
                count INTEGER NOT NULL DEFAULT 0,
                updated_at INTEGER NOT NULL DEFAULT 0,
                PRIMARY KEY (expected_char, typed_char)
            );

            CREATE TABLE IF NOT EXISTS seen_sentences (
                sentence_hash TEXT PRIMARY KEY,
                last_seen INTEGER NOT NULL
            );

            CREATE INDEX IF NOT EXISTS idx_sessions_created ON sessions(created_at DESC);
            CREATE INDEX IF NOT EXISTS idx_sessions_mode ON sessions(mode);
            """
        )


def save_session(payload: Dict[str, Any]) -> int:
    now = int(time.time())
    with get_conn() as conn:
        cur = conn.execute(
            """
            INSERT INTO sessions (
                created_at, mode, duration_sec, time_limit_sec,
                net_wpm, raw_wpm, accuracy, consistency,
                chars_typed, mistakes, backspaces, corrected_mistakes,
                opt_uppercase, opt_punctuation, opt_numbers, opt_special, opt_developer
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                now,
                payload["mode"],
                float(payload["duration_sec"]),
                int(payload.get("time_limit_sec", 0)),
                float(payload["net_wpm"]),
                float(payload["raw_wpm"]),
                float(payload["accuracy"]),
                float(payload.get("consistency", 0)),
                int(payload["chars_typed"]),
                int(payload["mistakes"]),
                int(payload["backspaces"]),
                int(payload.get("corrected_mistakes", 0)),
                int(bool(payload.get("opt_uppercase", True))),
                int(bool(payload.get("opt_punctuation", True))),
                int(bool(payload.get("opt_numbers", False))),
                int(bool(payload.get("opt_special", False))),
                int(bool(payload.get("opt_developer", False))),
            ),
        )
        return int(cur.lastrowid)


def upsert_telemetry(
    char_updates: Dict[str, Dict[str, Any]],
    bigram_updates: Dict[str, Dict[str, Any]],
    confusion_updates: Dict[str, int],
) -> None:
    now = int(time.time())
    with get_conn() as conn:
        for ch, st in char_updates.items():
            if not ch or len(ch) != 1:
                continue
            conn.execute(
                """
                INSERT INTO char_stats (char, hits, misses, backspaces, total_latency_ms, latency_count, updated_at)
                VALUES (?, ?, ?, ?, ?, ?, ?)
                ON CONFLICT(char) DO UPDATE SET
                    hits = hits + excluded.hits,
                    misses = misses + excluded.misses,
                    backspaces = backspaces + excluded.backspaces,
                    total_latency_ms = total_latency_ms + excluded.total_latency_ms,
                    latency_count = latency_count + excluded.latency_count,
                    updated_at = excluded.updated_at
                """,
                (
                    ch,
                    int(st.get("hits", 0)),
                    int(st.get("misses", 0)),
                    int(st.get("backspaces", 0)),
                    float(st.get("total_latency_ms", 0.0)),
                    int(st.get("latency_count", 0)),
                    now,
                ),
            )

        for bg, st in bigram_updates.items():
            if not bg or len(bg) != 2:
                continue
            conn.execute(
                """
                INSERT INTO bigram_stats (bigram, hits, misses, total_latency_ms, latency_count, updated_at)
                VALUES (?, ?, ?, ?, ?, ?)
                ON CONFLICT(bigram) DO UPDATE SET
                    hits = hits + excluded.hits,
                    misses = misses + excluded.misses,
                    total_latency_ms = total_latency_ms + excluded.total_latency_ms,
                    latency_count = latency_count + excluded.latency_count,
                    updated_at = excluded.updated_at
                """,
                (
                    bg,
                    int(st.get("hits", 0)),
                    int(st.get("misses", 0)),
                    float(st.get("total_latency_ms", 0.0)),
                    int(st.get("latency_count", 0)),
                    now,
                ),
            )

        for pair_key, cnt in confusion_updates.items():
            if "|||" not in pair_key or cnt <= 0:
                continue
            expected, typed = pair_key.split("|||", 1)
            if len(expected) != 1 or len(typed) != 1:
                continue
            conn.execute(
                """
                INSERT INTO confusion_pairs (expected_char, typed_char, count, updated_at)
                VALUES (?, ?, ?, ?)
                ON CONFLICT(expected_char, typed_char) DO UPDATE SET
                    count = count + excluded.count,
                    updated_at = excluded.updated_at
                """,
                (expected, typed, int(cnt), now),
            )


def get_seen_hashes() -> Dict[str, int]:
    with get_conn() as conn:
        rows = conn.execute("SELECT sentence_hash, last_seen FROM seen_sentences").fetchall()
        return {r["sentence_hash"]: r["last_seen"] for r in rows}


def mark_seen_hashes(hashes: List[str]) -> None:
    if not hashes:
        return
    now = int(time.time())
    with get_conn() as conn:
        conn.executemany(
            """
            INSERT INTO seen_sentences (sentence_hash, last_seen)
            VALUES (?, ?)
            ON CONFLICT(sentence_hash) DO UPDATE SET last_seen = excluded.last_seen
            """,
            [(h, now) for h in hashes],
        )


def clear_seen_hashes() -> None:
    with get_conn() as conn:
        conn.execute("DELETE FROM seen_sentences")


def get_insights(mode_filter: str = "timed", time_limit: int = 0, limit: int = 100) -> Dict[str, Any]:
    with get_conn() as conn:
        # Sessions for trend chart
        where_clauses = []
        params: List[Any] = []
        if mode_filter and mode_filter != "all":
            where_clauses.append("mode = ?")
            params.append(mode_filter)
        if time_limit and time_limit > 0:
            where_clauses.append("time_limit_sec = ?")
            params.append(time_limit)

        where_sql = ("WHERE " + " AND ".join(where_clauses)) if where_clauses else ""
        sessions = [
            dict(r)
            for r in conn.execute(
                f"SELECT * FROM sessions {where_sql} ORDER BY created_at DESC LIMIT ?",
                (*params, limit),
            ).fetchall()
        ]
        sessions_chrono = list(reversed(sessions))

        # Overall KPIs (prefer timed sessions for WPM benchmark, fallback to all)
        kpi_row = conn.execute(
            """
            SELECT
                COUNT(*) as total_sessions,
                COALESCE(SUM(chars_typed), 0) as total_chars,
                COALESCE(SUM(mistakes), 0) as total_mistakes,
                COALESCE(SUM(backspaces), 0) as total_backspaces,
                COALESCE(AVG(accuracy), 0) as avg_accuracy
            FROM sessions
            """
        ).fetchone()

        timed_kpi = conn.execute(
            """
            SELECT
                COUNT(*) as timed_count,
                COALESCE(AVG(net_wpm), 0) as avg_wpm,
                COALESCE(MAX(net_wpm), 0) as best_wpm
            FROM sessions WHERE mode = 'timed'
            """
        ).fetchone()

        all_wpm_kpi = conn.execute(
            """
            SELECT
                COALESCE(AVG(net_wpm), 0) as avg_wpm,
                COALESCE(MAX(net_wpm), 0) as best_wpm
            FROM sessions
            """
        ).fetchone()

        use_timed = timed_kpi["timed_count"] > 0
        avg_wpm = round(timed_kpi["avg_wpm"] if use_timed else all_wpm_kpi["avg_wpm"], 1)
        best_wpm = round(timed_kpi["best_wpm"] if use_timed else all_wpm_kpi["best_wpm"], 1)

        # Character stats
        char_rows = [dict(r) for r in conn.execute("SELECT * FROM char_stats").fetchall()]
        char_metrics = []
        total_lat = 0.0
        total_lat_n = 0
        for r in char_rows:
            total = r["hits"] + r["misses"]
            if total == 0:
                continue
            avg_ms = (r["total_latency_ms"] / r["latency_count"]) if r["latency_count"] > 0 else 0.0
            total_lat += r["total_latency_ms"]
            total_lat_n += r["latency_count"]
            err_rate = (r["misses"] / total) * 100.0
            bs_rate = (r["backspaces"] / total) * 100.0
            char_metrics.append(
                {
                    "char": r["char"],
                    "hits": r["hits"],
                    "misses": r["misses"],
                    "backspaces": r["backspaces"],
                    "total": total,
                    "avg_ms": round(avg_ms, 1),
                    "error_rate": round(err_rate, 2),
                    "backspace_rate": round(bs_rate, 2),
                }
            )

        global_avg_ms = (total_lat / total_lat_n) if total_lat_n > 0 else 180.0

        # Composite problem score for each character
        for cm in char_metrics:
            if cm["total"] < 3:
                cm["problem_score"] = 0.0
                continue
            lat_ratio = (cm["avg_ms"] / global_avg_ms) if global_avg_ms > 0 else 1.0
            score = (
                (cm["error_rate"] * 2.2)
                + (cm["backspace_rate"] * 1.4)
                + max(0.0, (lat_ratio - 1.0) * 35.0)
            )
            cm["problem_score"] = round(score, 2)

        problem_chars = sorted(
            [c for c in char_metrics if c["total"] >= 3 and c["char"] != " "],
            key=lambda x: x["problem_score"],
            reverse=True,
        )[:15]

        # Bigram stats
        bg_rows = [dict(r) for r in conn.execute("SELECT * FROM bigram_stats").fetchall()]
        bigram_metrics = []
        for r in bg_rows:
            total = r["hits"] + r["misses"]
            if total < 3:
                continue
            avg_ms = (r["total_latency_ms"] / r["latency_count"]) if r["latency_count"] > 0 else 0.0
            err_rate = (r["misses"] / total) * 100.0
            lat_ratio = (avg_ms / global_avg_ms) if global_avg_ms > 0 else 1.0
            score = (err_rate * 2.0) + max(0.0, (lat_ratio - 1.0) * 30.0)
            bigram_metrics.append(
                {
                    "bigram": r["bigram"],
                    "total": total,
                    "misses": r["misses"],
                    "avg_ms": round(avg_ms, 1),
                    "error_rate": round(err_rate, 2),
                    "problem_score": round(score, 2),
                }
            )

        problem_bigrams = sorted(bigram_metrics, key=lambda x: x["problem_score"], reverse=True)[:12]

        # Confusion pairs
        conf_rows = [
            dict(r)
            for r in conn.execute(
                "SELECT expected_char, typed_char, count FROM confusion_pairs ORDER BY count DESC LIMIT 12"
            ).fetchall()
        ]

        total_chars = kpi_row["total_chars"]
        bs_rate_global = round((kpi_row["total_backspaces"] / total_chars) * 100.0, 2) if total_chars > 0 else 0.0

        return {
            "summary": {
                "total_sessions": kpi_row["total_sessions"],
                "timed_sessions": timed_kpi["timed_count"],
                "avg_wpm": avg_wpm,
                "best_wpm": best_wpm,
                "avg_accuracy": round(kpi_row["avg_accuracy"], 1),
                "total_chars": total_chars,
                "total_mistakes": kpi_row["total_mistakes"],
                "total_backspaces": kpi_row["total_backspaces"],
                "backspace_rate": bs_rate_global,
                "global_avg_ms": round(global_avg_ms, 1),
            },
            "sessions": sessions_chrono,
            "recent_sessions": sessions[:25],
            "char_metrics": char_metrics,
            "problem_chars": problem_chars,
            "problem_bigrams": problem_bigrams,
            "confusion_pairs": conf_rows,
        }


def delete_session(session_id: int) -> bool:
    with get_conn() as conn:
        cur = conn.execute("DELETE FROM sessions WHERE id = ?", (session_id,))
        return cur.rowcount > 0


def reset_all_stats() -> None:
    with get_conn() as conn:
        conn.executescript(
            """
            DELETE FROM sessions;
            DELETE FROM char_stats;
            DELETE FROM bigram_stats;
            DELETE FROM confusion_pairs;
            DELETE FROM seen_sentences;
            """
        )
