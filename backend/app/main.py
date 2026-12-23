"""FastAPI backend for the local Climbing & Finger Strength AI Coach."""

from __future__ import annotations

import asyncio
import contextlib
import json
import logging
import shutil
import uuid
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any

from fastapi import FastAPI, File, HTTPException, UploadFile
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from app.ai_coach import (
    COACH_MODES,
    apply_holiday_macro_plan,
    apply_program_adaptation,
    build_coach_context_pack,
    build_holiday_macro_plan_preview,
    get_agy_status,
    parse_thecrag_url_metadata,
    propose_program_adaptation,
    run_climbing_holiday_analysis,
    run_coach_query,
    spawn_agy_login,
    stream_climbing_holiday_sse,
    stream_coach_query_sse,
    stream_program_adaptation_sse,
    undo_last_program_revision,
)
from app.analytics import (
    compute_climbing_with_watch,
    compute_daily_battery,
    compute_health_readiness_series,
    compute_training_priorities_and_travel,
    compute_watch_sync_reminder,
    enrich_finger_sessions,
    get_climbing_holiday_config,
    get_dashboard_payload,
    get_program_payload,
    get_travel_mode_config,
    save_climbing_holiday_config,
    save_travel_mode_config,
)
from app.db import (
    DEFAULT_DB_PATH,
    INBOX_DIR,
    PROJECT_ROOT,
    db_session,
    get_setting,
    init_db,
    normalize_forearm_feeling,
    normalize_sleep_feeling,
    set_setting,
    upsert_climbing_sessions,
    upsert_daily_checkins,
    upsert_daily_health,
    upsert_finger_sessions,
    upsert_program_weeks,
    upsert_watch_workouts,
    utc_now_iso,
)
from app.knowledge_base import (
    CLIMBING_METHOD_CATALOG,
    FINGER_EXERCISE_CATALOG,
    TECHNIQUE_MENTAL_CUES,
    TRAINING_PRINCIPLES,
)
from app.parsers.apple_health import parse_incremental_health_payload
from app.parsers.climbing_notes import format_week_date_range, resolve_week_start_date
from app.parsers.pwa_json import apply_pwa_deletions, mark_matching_program_sessions, parse_pwa_payload
from app.sync_service import (
    DEFAULT_ICLOUD_BUNDLE_DISPLAY,
    _retroactively_backfill_watch_on_sessions,
    build_iphone_bundle_payload,
    ensure_shared_icloud_inbox,
    sanitize_display_path,
    sync_all_sources,
    sync_from_macos_notes,
    write_shared_iphone_bundle,
)

FRONTEND_DIST = PROJECT_ROOT / "frontend" / "dist"
AUTO_WATCH_INTERVAL_SEC = 10
logger = logging.getLogger(__name__)


def _run_background_sync_once() -> None:
    with db_session(DEFAULT_DB_PATH) as conn:
        sync_all_sources(conn, force=False)


async def _auto_sync_loop() -> None:
    """Poll shared local & iCloud Drive inbox folders for new iPhone logs or Watch health drops."""
    while True:
        await asyncio.sleep(AUTO_WATCH_INTERVAL_SEC)
        try:
            await asyncio.to_thread(_run_background_sync_once)
        except Exception as exc:
            logger.debug("Auto-sync loop skipped iteration: %s", exc)


@asynccontextmanager
async def lifespan(_app: FastAPI):
    init_db(DEFAULT_DB_PATH)
    with db_session(DEFAULT_DB_PATH) as conn:
        ensure_shared_icloud_inbox(conn)
        sync_all_sources(conn)
        write_shared_iphone_bundle(conn)
    watch_task = asyncio.create_task(_auto_sync_loop())
    try:
        yield
    finally:
        watch_task.cancel()
        with contextlib.suppress(asyncio.CancelledError):
            await watch_task


app = FastAPI(title="Climbing & Finger AI Coach", version="3.0.0", lifespan=lifespan)

ALLOWED_LOCAL_ORIGINS = [
    "http://127.0.0.1:8000",
    "http://localhost:8000",
    "http://127.0.0.1:5173",
    "http://localhost:5173",
]

app.add_middleware(
    CORSMiddleware,
    allow_origins=ALLOWED_LOCAL_ORIGINS,
    allow_credentials=False,
    allow_methods=["GET", "POST", "PUT", "DELETE", "OPTIONS"],
    allow_headers=["*"],
)


class CoachAskRequest(BaseModel):
    model: str = "carbon_high"
    mode: str = "weekly_review"
    question: str = ""


class MemoryCreateRequest(BaseModel):
    category: str = "coach_note"
    content: str = Field(..., min_length=2)


class SettingsUpdateRequest(BaseModel):
    icloud_inbox_dir: str | None = None
    model_slug_carbon_high: str | None = None
    model_slug_neon: str | None = None


class FingerSessionCreate(BaseModel):
    id: str | None = None
    date: str
    protocol_type: str = "pickup_block"
    grip_type: str = "half crimp"
    edge_mm: float | None = 10.0
    sets: int | None = 3
    reps: int | None = 4
    weight_kg: float | None = None
    hold_sec: float | None = 3.0
    rest_sec: int | None = 180
    rir_left: float | None = None
    rir_right: float | None = None
    feeling_strong: int | None = 3
    sleep_ok: bool | int | None = None
    watch_sleep_score: float | None = None
    is_deload: bool = False
    warmup_ok: bool = True
    adherence_status: str | None = None
    completed: bool = True
    notes: str = ""


class ClimbingSessionCreate(BaseModel):
    id: str | None = None
    date: str
    session_type: str = "Endurance"
    drill_type: str | None = None
    rope_mode: str | None = None
    wall_angle: str | None = None
    session_ending: str | None = None
    category: str = ""
    location_style: str = ""
    duration_min: float | None = None
    rpe: float | None = None
    peak_pump: float | None = None
    feeling_strong: int | None = 3
    sleep_ok: bool | int | None = None
    watch_sleep_score: float | None = None
    is_deload: bool = False
    warmup_ok: bool = True
    technique_cue: str | None = None
    sets_count: int | None = None
    rest_min: float | None = None
    adherence_status: str | None = None
    deviation_reason: str | None = None
    arc_minutes: float | None = None
    green_circuit_max_hold: int | None = None
    grades_summary: str = ""
    set_logs: list[dict[str, Any]] | None = None
    notes: str = ""


class ProgramSessionUpdateRequest(BaseModel):
    session_type: str | None = None
    drill_type: str | None = None
    rope_mode: str | None = None
    is_deload: int | None = None
    prescription_summary: str | None = None
    stop_rule: str | None = None
    technique_cue: str | None = None
    include_finger: int | None = None
    finger_prescription: str | None = None
    finger_sets: int | None = None
    finger_reps: int | None = None
    finger_weight_kg: float | None = None
    status: str | None = None


class ProgramWeekUpdateRequest(BaseModel):
    week_code: str
    date_range: str | None = None
    start_date: str | None = None
    phase_label: str | None = None
    is_deload: int | None = None
    week_notes: str | None = None


class ProgramAdaptRequest(BaseModel):
    model: str = "carbon_high"
    note: str = ""
    conversation_id: int | None = None
    report_markdown: str = ""
    use_rule_fallback: bool = True


class ProgramApplyRequest(BaseModel):
    proposed_weeks: list[dict[str, Any]]
    summary: str = "AI Program Adaptation"
    model_used: str = "AI Coach"


class DailyCheckinUpsertRequest(BaseModel):
    date: str
    sleep_feeling: str | None = None
    forearm_feeling: str | None = None
    notes: str | None = None


class SessionBatchCreate(BaseModel):
    entries: list[dict[str, Any]] = Field(default_factory=list)


class TravelModeUpdateRequest(BaseModel):
    enabled: bool | None = None
    destination: str | None = None
    international_arrival_date: str | None = None
    timezone_shift_hours: int | None = None
    equipment: dict[str, bool] | None = None


class ClimbingHolidayRequest(BaseModel):
    thecrag_url: str = ""
    location: str = ""
    start_date: str = ""
    end_date: str = ""
    climbing_rhythm: str = "two_on_one_off"
    effective_climbing_days: int = 5
    jetlag_on_arrival: bool = False
    target_onsight_grade: str = "6a+–6b+"
    target_redpoint_grade: str = "6c–7a+"
    route_styles: list[str] = Field(default_factory=list)
    trip_focus: str = "balanced"
    climate_conditions: str = "mild"
    has_portable_block: bool = True
    extra_notes: str = ""
    model: str = "carbon_high"


class HolidayApplyPlanRequest(BaseModel):
    holiday_config: dict[str, Any] = Field(default_factory=dict)
    proposed_weeks: list[dict[str, Any]] | None = None


@app.get("/api/healthcheck")
def healthcheck() -> dict[str, str]:
    return {"status": "ok"}


@app.get("/api/catalog")
def api_catalog() -> dict[str, Any]:
    with db_session(DEFAULT_DB_PATH) as conn:
        pump_scale = [dict(r) for r in conn.execute("SELECT * FROM pump_scale ORDER BY level ASC").fetchall()]
    return {
        "methods_by_type": CLIMBING_METHOD_CATALOG,
        "finger_exercises": FINGER_EXERCISE_CATALOG,
        "technique_cues": TECHNIQUE_MENTAL_CUES,
        "principles": [{"category": c, "content": txt} for c, txt in TRAINING_PRINCIPLES],
        "pump_scale": pump_scale,
    }


@app.get("/api/health/trends")
def api_health_trends() -> dict[str, Any]:
    with db_session(DEFAULT_DB_PATH) as conn:
        return compute_health_readiness_series(conn, limit=None)


@app.get("/api/dashboard")
def api_dashboard() -> dict[str, Any]:
    with db_session(DEFAULT_DB_PATH) as conn:
        return get_dashboard_payload(conn)


@app.get("/api/finger")
def api_get_finger() -> dict[str, Any]:
    with db_session(DEFAULT_DB_PATH) as conn:
        sessions = enrich_finger_sessions(conn)
        return {"sessions": sessions[::-1]}


@app.post("/api/finger")
def api_create_finger(payload: FingerSessionCreate) -> dict[str, Any]:
    entry = payload.model_dump()
    entry["id"] = entry.get("id") or f"web-{uuid.uuid4().hex[:10]}"
    entry["type"] = "finger"
    f_rows, _ = parse_pwa_payload([entry])
    with db_session(DEFAULT_DB_PATH) as conn:
        conn.execute(
            "DELETE FROM deleted_pwa_sessions WHERE external_id IN (?, ?)",
            (f_rows[0]["external_id"], str(entry["id"])),
        )
        upsert_finger_sessions(conn, f_rows)
        mark_matching_program_sessions(conn, [entry])
        _retroactively_backfill_watch_on_sessions(conn)
        write_shared_iphone_bundle(conn)
    return {"saved": len(f_rows), "external_id": f_rows[0]["external_id"]}


@app.get("/api/climbing")
def api_get_climbing() -> dict[str, Any]:
    with db_session(DEFAULT_DB_PATH) as conn:
        data = compute_climbing_with_watch(conn)
        schedule = [
            dict(r)
            for r in conn.execute("SELECT * FROM planned_schedule ORDER BY start_date ASC").fetchall()
        ]
        pump_scale = [
            dict(r)
            for r in conn.execute("SELECT * FROM pump_scale ORDER BY level ASC").fetchall()
        ]
        return {
            "sessions": data["sessions"][::-1],
            "climbing_workouts": data["climbing_workouts"][::-1],
            "green_circuit_trend": data["green_circuit_trend"],
            "schedule": schedule,
            "pump_scale": pump_scale,
        }


@app.post("/api/climbing")
def api_create_climbing(payload: ClimbingSessionCreate) -> dict[str, Any]:
    entry = payload.model_dump()
    entry["id"] = entry.get("id") or f"web-{uuid.uuid4().hex[:10]}"
    entry["type"] = "climbing"
    _, c_rows = parse_pwa_payload([entry])
    with db_session(DEFAULT_DB_PATH) as conn:
        conn.execute(
            "DELETE FROM deleted_pwa_sessions WHERE external_id IN (?, ?)",
            (c_rows[0]["external_id"], str(entry["id"])),
        )
        upsert_climbing_sessions(conn, c_rows)
        mark_matching_program_sessions(conn, [entry])
        _retroactively_backfill_watch_on_sessions(conn)
        write_shared_iphone_bundle(conn)
    return {"saved": len(c_rows), "external_id": c_rows[0]["external_id"]}


@app.post("/api/session-batch")
def api_create_session_batch(req: SessionBatchCreate) -> dict[str, Any]:
    if not req.entries:
        raise HTTPException(status_code=400, detail="entries list cannot be empty")
    normalized_entries: list[dict[str, Any]] = []
    for raw in req.entries:
        item = dict(raw)
        item["id"] = item.get("id") or f"web-{uuid.uuid4().hex[:10]}"
        normalized_entries.append(item)
    f_rows, c_rows = parse_pwa_payload(normalized_entries)
    with db_session(DEFAULT_DB_PATH) as conn:
        for row in f_rows:
            conn.execute(
                "DELETE FROM deleted_pwa_sessions WHERE external_id = ?",
                (row["external_id"],),
            )
        for row in c_rows:
            conn.execute(
                "DELETE FROM deleted_pwa_sessions WHERE external_id = ?",
                (row["external_id"],),
            )
        if f_rows:
            upsert_finger_sessions(conn, f_rows)
        if c_rows:
            upsert_climbing_sessions(conn, c_rows)
        mark_matching_program_sessions(conn, normalized_entries)
        _retroactively_backfill_watch_on_sessions(conn)
        write_shared_iphone_bundle(conn)
    return {
        "saved_finger": len(f_rows),
        "saved_climbing": len(c_rows),
        "external_ids": [r["external_id"] for r in f_rows + c_rows],
    }


@app.delete("/api/pwa-entry/{entry_id}")
def api_delete_pwa_entry(entry_id: str) -> dict[str, int]:
    with db_session(DEFAULT_DB_PATH) as conn:
        res = apply_pwa_deletions(conn, [{"id": entry_id, "deleted_at": utc_now_iso()}])
        write_shared_iphone_bundle(conn)
        return res


@app.get("/api/program")
def api_get_program(date: str | None = None) -> dict[str, Any]:
    with db_session(DEFAULT_DB_PATH) as conn:
        return get_program_payload(conn, target_date=date)


@app.put("/api/program/session/{session_id}")
def api_update_program_session(session_id: str, req: ProgramSessionUpdateRequest) -> dict[str, Any]:
    updates = {k: v for k, v in req.model_dump().items() if v is not None}
    if not updates:
        raise HTTPException(status_code=400, detail="No fields provided to update.")
    updates["updated_by"] = "user"
    updates["updated_at"] = utc_now_iso()

    set_clause = ", ".join(f"{k} = :{k}" for k in updates)
    updates["id"] = session_id
    with db_session(DEFAULT_DB_PATH) as conn:
        cur = conn.execute(f"UPDATE program_sessions SET {set_clause} WHERE id = :id", updates)
        if cur.rowcount == 0:
            raise HTTPException(status_code=404, detail="Program session not found.")
        row = conn.execute("SELECT * FROM program_sessions WHERE id = ?", (session_id,)).fetchone()
        write_shared_iphone_bundle(conn)
        return dict(row)


@app.post("/api/program/week")
def api_upsert_program_week(req: ProgramWeekUpdateRequest) -> dict[str, Any]:
    with db_session(DEFAULT_DB_PATH) as conn:
        existing = conn.execute("SELECT * FROM program_weeks WHERE week_code = ?", (req.week_code,)).fetchone()
        try:
            resolved_start_date = resolve_week_start_date(
                req.week_code,
                req.start_date,
                existing["start_date"] if existing else None,
            )
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

        resolved_notes = (
            req.week_notes
            if req.week_notes is not None
            else (existing["week_notes"] if existing and existing["week_notes"] is not None else "")
        )
        resolved_deload = (
            int(req.is_deload)
            if req.is_deload is not None
            else (int(existing["is_deload"]) if existing and existing["is_deload"] is not None else 0)
        )
        resolved_date_range = (
            req.date_range
            if (req.date_range is not None and req.date_range.strip())
            else (existing["date_range"] if existing and existing["date_range"] else format_week_date_range(resolved_start_date))
        )
        resolved_phase = (
            req.phase_label
            if (req.phase_label is not None and req.phase_label.strip())
            else (existing["phase_label"] if existing and existing["phase_label"] else "Training Block")
        )
        row = {
            "week_code": req.week_code,
            "date_range": resolved_date_range,
            "start_date": resolved_start_date,
            "phase_label": resolved_phase,
            "is_deload": resolved_deload,
            "week_notes": resolved_notes,
            "updated_by": "user",
            "updated_at": utc_now_iso(),
        }
        upsert_program_weeks(conn, [row])
        if req.is_deload is not None:
            conn.execute("UPDATE program_sessions SET is_deload = ? WHERE week_code = ?", (resolved_deload, req.week_code))
        write_shared_iphone_bundle(conn)
        return row


@app.post("/api/program/adapt")
async def api_adapt_program(req: ProgramAdaptRequest) -> dict[str, Any]:
    with db_session(DEFAULT_DB_PATH) as conn:
        try:
            return await propose_program_adaptation(
                conn,
                model_key=req.model,
                athlete_note=req.note,
                conversation_id=req.conversation_id,
                report_markdown=req.report_markdown,
                use_rule_fallback=req.use_rule_fallback,
            )
        except RuntimeError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/program/adapt/stream")
async def api_adapt_program_stream(req: ProgramAdaptRequest) -> StreamingResponse:
    return StreamingResponse(
        stream_program_adaptation_sse(
            DEFAULT_DB_PATH,
            model_key=req.model,
            athlete_note=req.note,
            conversation_id=req.conversation_id,
            report_markdown=req.report_markdown,
            use_rule_fallback=req.use_rule_fallback,
        ),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


@app.post("/api/program/apply")
def api_apply_program(req: ProgramApplyRequest) -> dict[str, Any]:
    with db_session(DEFAULT_DB_PATH) as conn:
        res = apply_program_adaptation(conn, req.proposed_weeks, req.summary, req.model_used)
        write_shared_iphone_bundle(conn)
        return res


@app.post("/api/program/undo")
def api_undo_program() -> dict[str, Any]:
    with db_session(DEFAULT_DB_PATH) as conn:
        res = undo_last_program_revision(conn)
        write_shared_iphone_bundle(conn)
        return res


@app.post("/api/sync")
def api_sync(force: bool = False) -> dict[str, Any]:
    with db_session(DEFAULT_DB_PATH) as conn:
        return sync_all_sources(conn, force=force)


@app.post("/api/sync/upload")
async def api_sync_upload(files: list[UploadFile] = File(...)) -> dict[str, Any]:
    INBOX_DIR.mkdir(parents=True, exist_ok=True)
    saved_names: list[str] = []
    for f in files:
        safe_name = Path(f.filename or f"upload-{uuid.uuid4().hex[:6]}.json").name
        dest = INBOX_DIR / safe_name
        with dest.open("wb") as out:
            shutil.copyfileobj(f.file, out)
        saved_names.append(safe_name)

    with db_session(DEFAULT_DB_PATH) as conn:
        result = sync_all_sources(conn, force=False)
    return {"uploaded": saved_names, "sync_result": result}


@app.post("/api/sync/apple-notes")
def api_sync_apple_notes() -> dict[str, Any]:
    with db_session(DEFAULT_DB_PATH) as conn:
        return sync_from_macos_notes(conn)


@app.get("/api/coach/status")
async def api_coach_status() -> dict[str, Any]:
    with db_session(DEFAULT_DB_PATH) as conn:
        status = await get_agy_status(conn)
        status["modes"] = list(COACH_MODES.values())
        status["watch_reminder"] = compute_watch_sync_reminder(conn)
        return status


@app.post("/api/coach/login")
def api_coach_login() -> dict[str, Any]:
    return spawn_agy_login()


@app.get("/api/coach/context")
def api_coach_context() -> dict[str, str]:
    with db_session(DEFAULT_DB_PATH) as conn:
        return {"context_markdown": build_coach_context_pack(conn)}


@app.get("/api/coach/history")
def api_coach_history() -> dict[str, Any]:
    with db_session(DEFAULT_DB_PATH) as conn:
        rows = [
            dict(r)
            for r in conn.execute(
                """
                SELECT id, created_at, model_requested, model_resolved, mode, prompt_question,
                       response_markdown, duration_sec
                FROM coach_conversations
                ORDER BY id DESC
                LIMIT 30
                """
            ).fetchall()
        ]
        return {"conversations": rows}


@app.post("/api/coach/ask")
async def api_coach_ask(req: CoachAskRequest) -> dict[str, Any]:
    with db_session(DEFAULT_DB_PATH) as conn:
        try:
            return await run_coach_query(conn, req.model, req.mode, req.question)
        except RuntimeError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/coach/ask/stream")
async def api_coach_ask_stream(req: CoachAskRequest) -> StreamingResponse:
    return StreamingResponse(
        stream_coach_query_sse(DEFAULT_DB_PATH, req.model, req.mode, req.question),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


@app.get("/api/coach/memory")
def api_get_memory() -> dict[str, Any]:
    with db_session(DEFAULT_DB_PATH) as conn:
        rows = [
            dict(r)
            for r in conn.execute("SELECT * FROM coach_memory WHERE active = 1 ORDER BY id ASC").fetchall()
        ]
        return {"memories": rows}


@app.post("/api/coach/memory")
def api_add_memory(req: MemoryCreateRequest) -> dict[str, Any]:
    with db_session(DEFAULT_DB_PATH) as conn:
        now = utc_now_iso()
        cur = conn.execute(
            "INSERT INTO coach_memory (category, content, created_at, active) VALUES (?, ?, ?, 1)",
            (req.category.strip(), req.content.strip(), now),
        )
        return {"id": cur.lastrowid, "category": req.category, "content": req.content, "created_at": now}


@app.delete("/api/coach/memory/{memory_id}")
def api_delete_memory(memory_id: int) -> dict[str, bool]:
    with db_session(DEFAULT_DB_PATH) as conn:
        conn.execute("UPDATE coach_memory SET active = 0 WHERE id = ?", (memory_id,))
        return {"deleted": True}


@app.get("/api/checkins")
def api_get_checkins() -> dict[str, Any]:
    with db_session(DEFAULT_DB_PATH) as conn:
        rows = [
            dict(r)
            for r in conn.execute(
                "SELECT date, sleep_feeling, forearm_feeling, notes, source, updated_at FROM daily_checkins ORDER BY date DESC LIMIT 90"
            ).fetchall()
        ]
        return {"checkins": rows}


@app.post("/api/checkins")
def api_upsert_checkin(req: DailyCheckinUpsertRequest) -> dict[str, Any]:
    from datetime import date as dt_date

    raw_date = req.date.strip()[:10]
    try:
        day_str = dt_date.fromisoformat(raw_date).isoformat()
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=f"Invalid check-in date: {req.date}") from exc

    with db_session(DEFAULT_DB_PATH) as conn:
        existing = conn.execute(
            "SELECT * FROM daily_checkins WHERE date = ?", (day_str,)
        ).fetchone()

        if req.sleep_feeling is None:
            resolved_sleep = existing["sleep_feeling"] if existing else None
        elif req.sleep_feeling.strip() == "":
            resolved_sleep = None
        else:
            resolved_sleep = normalize_sleep_feeling(req.sleep_feeling)
            if resolved_sleep is None:
                raise HTTPException(status_code=400, detail=f"Invalid sleep_feeling: {req.sleep_feeling}")

        if req.forearm_feeling is None:
            resolved_forearm = existing["forearm_feeling"] if existing else None
        elif req.forearm_feeling.strip() == "":
            resolved_forearm = None
        else:
            resolved_forearm = normalize_forearm_feeling(req.forearm_feeling)
            if resolved_forearm is None:
                raise HTTPException(status_code=400, detail=f"Invalid forearm_feeling: {req.forearm_feeling}")

        resolved_notes = (
            req.notes.strip()
            if req.notes is not None
            else (existing["notes"] if existing and existing["notes"] else "")
        )

        upsert_daily_checkins(
            conn,
            [
                {
                    "date": day_str,
                    "sleep_feeling": resolved_sleep,
                    "forearm_feeling": resolved_forearm,
                    "notes": resolved_notes,
                    "source": "mac_app",
                    "updated_at": utc_now_iso(),
                }
            ],
            allow_null_overwrite=True,
        )
        saved_row = conn.execute(
            "SELECT date, sleep_feeling, forearm_feeling, notes, source, updated_at FROM daily_checkins WHERE date = ?",
            (day_str,),
        ).fetchone()
        battery = compute_daily_battery(conn)
        write_shared_iphone_bundle(conn)
        return {
            "saved": True,
            "checkin": dict(saved_row) if saved_row else None,
            "daily_battery": battery,
        }


@app.post("/api/health/ingest")
def api_health_ingest(payload: dict[str, Any]) -> dict[str, Any]:
    d_rows, w_rows = parse_incremental_health_payload(payload)
    if not d_rows and not w_rows:
        raise HTTPException(status_code=400, detail="Unrecognized health JSON payload.")
    with db_session(DEFAULT_DB_PATH) as conn:
        dc = upsert_daily_health(conn, d_rows)
        wc = upsert_watch_workouts(conn, w_rows)
        _retroactively_backfill_watch_on_sessions(conn)
        set_setting(conn, "last_ingested_at", utc_now_iso())
        write_shared_iphone_bundle(conn)
    return {"health_days_upserted": dc, "workouts_upserted": wc}


@app.get("/api/sync/bundle")
def api_sync_bundle() -> dict[str, Any]:
    with db_session(DEFAULT_DB_PATH) as conn:
        write_shared_iphone_bundle(conn)
        return build_iphone_bundle_payload(conn)


@app.get("/api/sync/status")
def api_sync_status() -> dict[str, Any]:
    with db_session(DEFAULT_DB_PATH) as conn:
        _, display_icloud, icloud_active = ensure_shared_icloud_inbox(conn)
        raw_summary = get_setting(conn, "last_ingested_summary", "[]")
        try:
            parsed_summary = json.loads(raw_summary)
        except json.JSONDecodeError:
            parsed_summary = []
        return {
            "inbox_dir": "data/inbox",
            "icloud_inbox_dir": display_icloud,
            "icloud_active": icloud_active,
            "shared_bundle_path": DEFAULT_ICLOUD_BUNDLE_DISPLAY if icloud_active else "",
            "auto_watch_interval_sec": AUTO_WATCH_INTERVAL_SEC,
            "last_ingested_at": get_setting(conn, "last_ingested_at", ""),
            "last_ingested_summary": parsed_summary,
        }


@app.get("/api/settings")
def api_get_settings() -> dict[str, str]:
    with db_session(DEFAULT_DB_PATH) as conn:
        _, display_icloud, _ = ensure_shared_icloud_inbox(conn)
        return {
            "inbox_dir": "data/inbox",
            "icloud_inbox_dir": display_icloud,
            "model_slug_carbon_high": get_setting(conn, "model_slug_carbon_high", ""),
            "model_slug_neon": get_setting(conn, "model_slug_neon", ""),
        }


@app.post("/api/settings")
def api_update_settings(req: SettingsUpdateRequest) -> dict[str, str]:
    with db_session(DEFAULT_DB_PATH) as conn:
        for field in ("icloud_inbox_dir", "model_slug_carbon_high", "model_slug_neon"):
            val = getattr(req, field)
            if val is not None:
                clean = sanitize_display_path(val) if field == "icloud_inbox_dir" else val.strip()
                set_setting(conn, field, clean)
    return api_get_settings()


@app.get("/api/travel-mode")
def api_get_travel_mode() -> dict[str, Any]:
    with db_session(DEFAULT_DB_PATH) as conn:
        prog = get_program_payload(conn)
        return {
            "travel_mode": prog["travel_mode"],
            "jetlag_status": prog["jetlag_status"],
            "finger_priority": prog["finger_priority"],
            "travel_swaps_by_session": prog["travel_swaps_by_session"],
        }


@app.put("/api/travel-mode")
def api_update_travel_mode(req: TravelModeUpdateRequest) -> dict[str, Any]:
    with db_session(DEFAULT_DB_PATH) as conn:
        save_travel_mode_config(conn, req.model_dump(exclude_none=True))
        write_shared_iphone_bundle(conn)
        prog = get_program_payload(conn)
        return {
            "travel_mode": prog["travel_mode"],
            "jetlag_status": prog["jetlag_status"],
            "finger_priority": prog["finger_priority"],
            "travel_swaps_by_session": prog["travel_swaps_by_session"],
        }


@app.get("/api/holiday")
def api_get_holiday() -> dict[str, Any]:
    with db_session(DEFAULT_DB_PATH) as conn:
        cfg = get_climbing_holiday_config(conn)
        preview = parse_thecrag_url_metadata(cfg.get("thecrag_url", ""), fetch_live=False)
        latest_report = None
        conv_id = cfg.get("last_conversation_id")
        if conv_id:
            row = conn.execute(
                "SELECT id, created_at, model_requested, model_resolved, mode, prompt_question, response_markdown, duration_sec FROM coach_conversations WHERE id = ?",
                (conv_id,),
            ).fetchone()
            if row:
                latest_report = dict(row)
        if not latest_report:
            row = conn.execute(
                "SELECT id, created_at, model_requested, model_resolved, mode, prompt_question, response_markdown, duration_sec FROM coach_conversations WHERE mode = 'climbing_holiday' ORDER BY id DESC LIMIT 1"
            ).fetchone()
            if row:
                latest_report = dict(row)
        return {
            "config": cfg,
            "crag_preview": preview,
            "latest_report": latest_report,
        }


@app.put("/api/holiday")
def api_update_holiday(req: ClimbingHolidayRequest) -> dict[str, Any]:
    with db_session(DEFAULT_DB_PATH) as conn:
        payload = req.model_dump(exclude={"model"})
        cfg = save_climbing_holiday_config(conn, payload)
        write_shared_iphone_bundle(conn)
        preview = parse_thecrag_url_metadata(cfg.get("thecrag_url", ""), fetch_live=False)
        return {"config": cfg, "crag_preview": preview}


@app.post("/api/holiday/preview-plan")
def api_preview_holiday_plan(req: ClimbingHolidayRequest) -> dict[str, Any]:
    with db_session(DEFAULT_DB_PATH) as conn:
        payload = req.model_dump(exclude={"model"})
        cfg = save_climbing_holiday_config(conn, payload) if payload.get("start_date") else get_climbing_holiday_config(conn)
        try:
            return build_holiday_macro_plan_preview(conn, cfg)
        except RuntimeError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/holiday/apply-plan")
def api_apply_holiday_plan(req: HolidayApplyPlanRequest) -> dict[str, Any]:
    with db_session(DEFAULT_DB_PATH) as conn:
        cfg = (
            save_climbing_holiday_config(conn, req.holiday_config)
            if req.holiday_config
            else get_climbing_holiday_config(conn)
        )
        try:
            res = apply_holiday_macro_plan(conn, cfg, proposed_weeks=req.proposed_weeks)
            write_shared_iphone_bundle(conn)
            return res
        except RuntimeError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/holiday/analyze")
async def api_analyze_holiday(req: ClimbingHolidayRequest) -> dict[str, Any]:
    with db_session(DEFAULT_DB_PATH) as conn:
        try:
            payload = req.model_dump(exclude={"model"})
            return await run_climbing_holiday_analysis(conn, req.model, payload, allow_fallback=False)
        except RuntimeError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc


@app.post("/api/holiday/analyze/stream")
async def api_analyze_holiday_stream(req: ClimbingHolidayRequest) -> StreamingResponse:
    payload = req.model_dump(exclude={"model"})
    return StreamingResponse(
        stream_climbing_holiday_sse(DEFAULT_DB_PATH, req.model, payload),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


if FRONTEND_DIST.is_dir():
    assets_dir = FRONTEND_DIST / "assets"
    if assets_dir.is_dir():
        app.mount("/assets", StaticFiles(directory=str(assets_dir)), name="assets")

    @app.get("/{full_path:path}", include_in_schema=False)
    def serve_spa(full_path: str) -> FileResponse:
        if full_path.startswith("api/"):
            raise HTTPException(status_code=404, detail="API route not found")
        dist_root = FRONTEND_DIST.resolve()
        candidate = (dist_root / full_path).resolve()
        if full_path and candidate.is_relative_to(dist_root) and candidate.is_file():
            return FileResponse(candidate)
        return FileResponse(dist_root / "index.html")
