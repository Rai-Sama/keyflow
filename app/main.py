import os
from typing import Any, Dict, List, Optional

from fastapi import FastAPI, HTTPException, Query
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from app import database as db
from app.corpus import corpus_manager

STATIC_DIR = os.path.join(os.path.dirname(os.path.dirname(__file__)), "static")

app = FastAPI(title="Keyflow Typing Practice", version="1.0.0")


@app.on_event("startup")
def on_startup() -> None:
    db.init_db()
    corpus_manager.reload()


# --- Pydantic Schemas ---

class TelemetryPayload(BaseModel):
    char_stats: Dict[str, Dict[str, Any]] = Field(default_factory=dict)
    bigram_stats: Dict[str, Dict[str, Any]] = Field(default_factory=dict)
    confusion_pairs: Dict[str, int] = Field(default_factory=dict)


class SessionCreatePayload(BaseModel):
    mode: str = Field(..., pattern="^(timed|infinite|drill)$")
    duration_sec: float = Field(..., ge=0.5)
    time_limit_sec: int = Field(default=0, ge=0)
    net_wpm: float = Field(..., ge=0)
    raw_wpm: float = Field(..., ge=0)
    accuracy: float = Field(..., ge=0, le=100)
    consistency: float = Field(default=0, ge=0, le=100)
    chars_typed: int = Field(..., ge=0)
    mistakes: int = Field(..., ge=0)
    backspaces: int = Field(..., ge=0)
    corrected_mistakes: int = Field(default=0, ge=0)
    opt_uppercase: bool = True
    opt_punctuation: bool = True
    opt_numbers: bool = False
    opt_special: bool = False
    opt_developer: bool = False
    telemetry: Optional[TelemetryPayload] = None


class TargetedDrillRequest(BaseModel):
    target_chars: List[str] = Field(default_factory=list)
    target_bigrams: List[str] = Field(default_factory=list)
    count: int = Field(default=4, ge=1, le=12)
    developer: bool = False
    uppercase: bool = True
    punctuation: bool = True
    use_ollama: bool = False
    ollama_model: str = "qwen2.5-coder:7b"


# --- API Routes ---

@app.get("/api/health")
def health() -> Dict[str, Any]:
    return {"status": "ok", "corpus": corpus_manager.stats()}


@app.get("/api/text/generate")
def generate_text(
    count: int = Query(default=4, ge=1, le=12),
    uppercase: bool = True,
    punctuation: bool = True,
    numbers: bool = False,
    special: bool = False,
    developer: bool = False,
) -> Dict[str, Any]:
    return corpus_manager.generate_text(
        count=count,
        uppercase=uppercase,
        punctuation=punctuation,
        numbers=numbers,
        special=special,
        developer=developer,
    )


@app.post("/api/text/targeted")
def generate_targeted(req: TargetedDrillRequest) -> Dict[str, Any]:
    target_chars = req.target_chars
    target_bigrams = req.target_bigrams

    # Auto-pull top weak keys/bigrams from DB if none manually specified
    if not target_chars and not target_bigrams:
        insights = db.get_insights(mode_filter="all", limit=10)
        target_chars = [c["char"] for c in insights["problem_chars"][:6]]
        target_bigrams = [b["bigram"] for b in insights["problem_bigrams"][:5]]

    if req.use_ollama:
        return corpus_manager.generate_ollama_drill(
            target_chars=target_chars,
            target_bigrams=target_bigrams,
            model=req.ollama_model,
            developer=req.developer,
        )

    return corpus_manager.generate_targeted_drill(
        target_chars=target_chars,
        target_bigrams=target_bigrams,
        count=req.count,
        developer=req.developer,
        uppercase=req.uppercase,
        punctuation=req.punctuation,
    )


@app.post("/api/sessions")
def create_session(payload: SessionCreatePayload) -> Dict[str, Any]:
    session_id = db.save_session(payload.model_dump(exclude={"telemetry"}))
    if payload.telemetry:
        db.upsert_telemetry(
            payload.telemetry.char_stats,
            payload.telemetry.bigram_stats,
            payload.telemetry.confusion_pairs,
        )
    return {"id": session_id, "status": "saved"}


@app.post("/api/telemetry/flush")
def flush_telemetry(payload: TelemetryPayload) -> Dict[str, str]:
    db.upsert_telemetry(
        payload.char_stats,
        payload.bigram_stats,
        payload.confusion_pairs,
    )
    return {"status": "flushed"}


@app.get("/api/insights")
def get_insights(
    mode: str = Query(default="timed", pattern="^(all|timed|infinite|drill)$"),
    time_limit: int = Query(default=0, ge=0),
    limit: int = Query(default=100, ge=10, le=500),
) -> Dict[str, Any]:
    return db.get_insights(mode_filter=mode, time_limit=time_limit, limit=limit)


@app.delete("/api/sessions/{session_id}")
def remove_session(session_id: int) -> Dict[str, Any]:
    deleted = db.delete_session(session_id)
    if not deleted:
        raise HTTPException(status_code=404, detail="Session not found")
    return {"status": "deleted", "id": session_id}


@app.post("/api/corpus/reload")
def reload_corpus() -> Dict[str, Any]:
    return corpus_manager.reload()


@app.post("/api/corpus/reset-seen")
def reset_seen() -> Dict[str, Any]:
    db.clear_seen_hashes()
    return {"status": "reset", "corpus": corpus_manager.stats()}


@app.post("/api/stats/reset")
def reset_stats() -> Dict[str, str]:
    db.reset_all_stats()
    return {"status": "reset"}


# --- Static Frontend ---

app.mount("/static", StaticFiles(directory=STATIC_DIR), name="static")


@app.get("/")
def serve_index() -> FileResponse:
    return FileResponse(os.path.join(STATIC_DIR, "index.html"))
