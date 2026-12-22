"""SQLite database initialization, schema migrations, and idempotent upsert helpers."""

from __future__ import annotations

import sqlite3
from contextlib import contextmanager
from datetime import datetime, timezone
from pathlib import Path
from typing import Any, Iterable, Iterator

PROJECT_ROOT = Path(__file__).resolve().parents[2]
DATA_DIR = PROJECT_ROOT / "data"
INBOX_DIR = DATA_DIR / "inbox"
DEFAULT_DB_PATH = DATA_DIR / "coach.db"
SCHEMA_VERSION = "4"


def utc_now_iso() -> str:
    return datetime.now(timezone.utc).isoformat(timespec="seconds")


def get_connection(db_path: Path | str = DEFAULT_DB_PATH) -> sqlite3.Connection:
    path = Path(db_path)
    path.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(path), timeout=30.0, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA busy_timeout=30000;")
    conn.execute("PRAGMA journal_mode=WAL;")
    conn.execute("PRAGMA foreign_keys=ON;")
    return conn


@contextmanager
def db_session(db_path: Path | str = DEFAULT_DB_PATH) -> Iterator[sqlite3.Connection]:
    conn = get_connection(db_path)
    try:
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


SCHEMA_SQL = """
CREATE TABLE IF NOT EXISTS ingested_files (
    file_key TEXT PRIMARY KEY,
    filename TEXT NOT NULL,
    size INTEGER NOT NULL,
    mtime REAL NOT NULL,
    ingested_at TEXT NOT NULL,
    summary TEXT
);

CREATE TABLE IF NOT EXISTS daily_health (
    date TEXT PRIMARY KEY,
    sleep_total_min REAL,
    sleep_deep_min REAL,
    sleep_rem_min REAL,
    sleep_core_min REAL,
    sleep_awake_min REAL,
    sleep_score REAL,
    sleep_source TEXT,
    bedtime_local TEXT,
    wake_local TEXT,
    timezone TEXT,
    hrv_ms REAL,
    hrv_overnight_ms REAL,
    rhr_bpm REAL,
    resp_rate REAL,
    body_mass_kg REAL,
    body_fat_pct REAL,
    lean_mass_kg REAL
);

CREATE TABLE IF NOT EXISTS watch_workouts (
    external_id TEXT PRIMARY KEY,
    date TEXT NOT NULL,
    start_time TEXT NOT NULL,
    activity_type TEXT NOT NULL,
    duration_min REAL,
    active_kcal REAL,
    hr_avg REAL,
    hr_min REAL,
    hr_max REAL,
    temp_c REAL,
    humidity_pct REAL,
    timezone TEXT,
    indoor INTEGER,
    hr_sample_count INTEGER,
    hr_start_delay_min REAL,
    hr_coverage_pct REAL,
    hr_max_gap_min REAL,
    hr_quality TEXT
);

CREATE TABLE IF NOT EXISTS finger_sessions (
    external_id TEXT PRIMARY KEY,
    date TEXT NOT NULL,
    week_code TEXT,
    source TEXT NOT NULL,
    protocol_type TEXT NOT NULL,
    grip_type TEXT,
    edge_mm REAL,
    sets INTEGER,
    reps INTEGER,
    weight_kg REAL,
    hold_sec REAL,
    rest_sec INTEGER,
    rir_left REAL,
    rir_right REAL,
    feeling_strong INTEGER,
    sleep_ok INTEGER,
    watch_sleep_score REAL,
    is_deload INTEGER DEFAULT 0,
    warmup_ok INTEGER DEFAULT 1,
    adherence_status TEXT,
    tendon_left INTEGER DEFAULT 0,
    tendon_right INTEGER DEFAULT 0,
    pain_notes TEXT,
    completed INTEGER DEFAULT 1,
    raw_notes TEXT
);

CREATE TABLE IF NOT EXISTS climbing_sessions (
    external_id TEXT PRIMARY KEY,
    date TEXT NOT NULL,
    week_code TEXT,
    weekday TEXT,
    source TEXT NOT NULL,
    session_type TEXT,
    drill_type TEXT,
    rope_mode TEXT,
    wall_angle TEXT,
    session_ending TEXT,
    category TEXT NOT NULL,
    location_style TEXT,
    duration_min REAL,
    rpe REAL,
    peak_pump REAL,
    feeling_strong INTEGER,
    sleep_ok INTEGER,
    watch_sleep_score REAL,
    is_deload INTEGER DEFAULT 0,
    warmup_ok INTEGER DEFAULT 1,
    technique_cue TEXT,
    sets_count INTEGER,
    rest_min REAL,
    adherence_status TEXT,
    deviation_reason TEXT,
    primary_limiter TEXT,
    arc_minutes REAL,
    green_circuit_max_hold INTEGER,
    grades_summary TEXT,
    sets_json TEXT,
    tendon_left INTEGER DEFAULT 0,
    tendon_right INTEGER DEFAULT 0,
    pain_flag INTEGER DEFAULT 0,
    raw_notes TEXT
);

CREATE TABLE IF NOT EXISTS planned_schedule (
    week_code TEXT PRIMARY KEY,
    date_range TEXT,
    start_date TEXT,
    tuesday_plan TEXT,
    thursday_plan TEXT,
    weekend_plan TEXT
);

CREATE TABLE IF NOT EXISTS program_weeks (
    week_code TEXT PRIMARY KEY,
    date_range TEXT,
    start_date TEXT NOT NULL,
    phase_label TEXT,
    is_deload INTEGER DEFAULT 0,
    week_notes TEXT,
    updated_by TEXT DEFAULT 'seed',
    updated_at TEXT
);

CREATE TABLE IF NOT EXISTS program_sessions (
    id TEXT PRIMARY KEY,
    week_code TEXT NOT NULL,
    weekday TEXT NOT NULL,
    iso_weekday INTEGER NOT NULL,
    date TEXT NOT NULL,
    is_deload INTEGER DEFAULT 0,
    session_type TEXT NOT NULL,
    drill_type TEXT NOT NULL,
    rope_mode TEXT,
    target_dose TEXT,
    prescription_summary TEXT NOT NULL,
    stop_rule TEXT,
    technique_cue TEXT,
    include_finger INTEGER DEFAULT 0,
    finger_prescription TEXT,
    finger_protocol TEXT,
    finger_edge_mm REAL,
    finger_sets INTEGER,
    finger_reps INTEGER,
    finger_weight_kg REAL,
    status TEXT DEFAULT 'planned',
    updated_by TEXT DEFAULT 'seed',
    updated_at TEXT
);

CREATE TABLE IF NOT EXISTS program_revisions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    created_at TEXT NOT NULL,
    model_used TEXT,
    summary TEXT NOT NULL,
    snapshot_json TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS pump_scale (
    level INTEGER PRIMARY KEY,
    meaning TEXT NOT NULL,
    description TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS coach_memory (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    category TEXT NOT NULL,
    content TEXT NOT NULL,
    created_at TEXT NOT NULL,
    active INTEGER DEFAULT 1
);

CREATE TABLE IF NOT EXISTS coach_conversations (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    created_at TEXT NOT NULL,
    model_requested TEXT NOT NULL,
    model_resolved TEXT,
    mode TEXT NOT NULL,
    prompt_question TEXT,
    context_snapshot TEXT,
    response_markdown TEXT NOT NULL,
    duration_sec REAL
);

CREATE TABLE IF NOT EXISTS app_settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS deleted_pwa_sessions (
    external_id TEXT PRIMARY KEY,
    deleted_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS daily_checkins (
    date TEXT PRIMARY KEY,
    sleep_feeling TEXT,
    forearm_feeling TEXT,
    notes TEXT,
    source TEXT DEFAULT 'app',
    updated_at TEXT NOT NULL
);

CREATE INDEX IF NOT EXISTS idx_watch_workouts_date ON watch_workouts(date);
CREATE INDEX IF NOT EXISTS idx_finger_sessions_date ON finger_sessions(date);
CREATE INDEX IF NOT EXISTS idx_climbing_sessions_date ON climbing_sessions(date);
CREATE INDEX IF NOT EXISTS idx_program_sessions_date ON program_sessions(date);
"""


def _ensure_column(conn: sqlite3.Connection, table: str, col: str, col_def: str) -> None:
    cols = {r["name"] for r in conn.execute(f"PRAGMA table_info({table})").fetchall()}
    if col not in cols:
        conn.execute(f"ALTER TABLE {table} ADD COLUMN {col} {col_def}")


def init_db(db_path: Path | str = DEFAULT_DB_PATH) -> None:
    INBOX_DIR.mkdir(parents=True, exist_ok=True)
    with db_session(db_path) as conn:
        conn.executescript(SCHEMA_SQL)
        _ensure_column(conn, "daily_health", "sleep_score", "REAL")

        _ensure_column(conn, "finger_sessions", "feeling_strong", "INTEGER")
        _ensure_column(conn, "finger_sessions", "sleep_ok", "INTEGER")
        _ensure_column(conn, "finger_sessions", "watch_sleep_score", "REAL")
        _ensure_column(conn, "finger_sessions", "is_deload", "INTEGER DEFAULT 0")
        _ensure_column(conn, "finger_sessions", "warmup_ok", "INTEGER DEFAULT 1")
        _ensure_column(conn, "finger_sessions", "adherence_status", "TEXT")

        _ensure_column(conn, "climbing_sessions", "session_type", "TEXT")
        _ensure_column(conn, "climbing_sessions", "drill_type", "TEXT")
        _ensure_column(conn, "climbing_sessions", "rope_mode", "TEXT")
        _ensure_column(conn, "climbing_sessions", "wall_angle", "TEXT")
        _ensure_column(conn, "climbing_sessions", "session_ending", "TEXT")
        _ensure_column(conn, "climbing_sessions", "feeling_strong", "INTEGER")
        _ensure_column(conn, "climbing_sessions", "sleep_ok", "INTEGER")
        _ensure_column(conn, "climbing_sessions", "watch_sleep_score", "REAL")
        _ensure_column(conn, "climbing_sessions", "is_deload", "INTEGER DEFAULT 0")
        _ensure_column(conn, "climbing_sessions", "warmup_ok", "INTEGER DEFAULT 1")
        _ensure_column(conn, "climbing_sessions", "technique_cue", "TEXT")
        _ensure_column(conn, "climbing_sessions", "sets_count", "INTEGER")
        _ensure_column(conn, "climbing_sessions", "rest_min", "REAL")
        _ensure_column(conn, "climbing_sessions", "adherence_status", "TEXT")
        _ensure_column(conn, "climbing_sessions", "deviation_reason", "TEXT")
        _ensure_column(conn, "climbing_sessions", "sets_json", "TEXT")

        _ensure_column(conn, "watch_workouts", "hr_sample_count", "INTEGER")
        _ensure_column(conn, "watch_workouts", "hr_start_delay_min", "REAL")
        _ensure_column(conn, "watch_workouts", "hr_coverage_pct", "REAL")
        _ensure_column(conn, "watch_workouts", "hr_max_gap_min", "REAL")
        _ensure_column(conn, "watch_workouts", "hr_quality", "TEXT")


def get_ingested_file(conn: sqlite3.Connection, file_key: str) -> sqlite3.Row | None:
    return conn.execute(
        "SELECT * FROM ingested_files WHERE file_key = ?", (file_key,)
    ).fetchone()


def mark_ingested_file(
    conn: sqlite3.Connection,
    file_key: str,
    filename: str,
    size: int,
    mtime: float,
    summary: str,
) -> None:
    conn.execute(
        """
        INSERT INTO ingested_files (file_key, filename, size, mtime, ingested_at, summary)
        VALUES (?, ?, ?, ?, ?, ?)
        ON CONFLICT(file_key) DO UPDATE SET
            filename = excluded.filename,
            size = excluded.size,
            mtime = excluded.mtime,
            ingested_at = excluded.ingested_at,
            summary = excluded.summary
        """,
        (file_key, filename, size, mtime, utc_now_iso(), summary),
    )


def upsert_daily_health(conn: sqlite3.Connection, rows: Iterable[dict[str, Any]]) -> int:
    sql = """
    INSERT INTO daily_health (
        date, sleep_total_min, sleep_deep_min, sleep_rem_min, sleep_core_min,
        sleep_awake_min, sleep_score, sleep_source, bedtime_local, wake_local, timezone,
        hrv_ms, hrv_overnight_ms, rhr_bpm, resp_rate,
        body_mass_kg, body_fat_pct, lean_mass_kg
    ) VALUES (
        :date, :sleep_total_min, :sleep_deep_min, :sleep_rem_min, :sleep_core_min,
        :sleep_awake_min, :sleep_score, :sleep_source, :bedtime_local, :wake_local, :timezone,
        :hrv_ms, :hrv_overnight_ms, :rhr_bpm, :resp_rate,
        :body_mass_kg, :body_fat_pct, :lean_mass_kg
    )
    ON CONFLICT(date) DO UPDATE SET
        sleep_total_min = COALESCE(excluded.sleep_total_min, daily_health.sleep_total_min),
        sleep_deep_min = COALESCE(excluded.sleep_deep_min, daily_health.sleep_deep_min),
        sleep_rem_min = COALESCE(excluded.sleep_rem_min, daily_health.sleep_rem_min),
        sleep_core_min = COALESCE(excluded.sleep_core_min, daily_health.sleep_core_min),
        sleep_awake_min = COALESCE(excluded.sleep_awake_min, daily_health.sleep_awake_min),
        sleep_score = CASE
            WHEN excluded.sleep_score IS NOT NULL THEN excluded.sleep_score
            WHEN excluded.sleep_total_min IS NOT NULL THEN NULL
            ELSE daily_health.sleep_score
        END,
        sleep_source = COALESCE(excluded.sleep_source, daily_health.sleep_source),
        bedtime_local = COALESCE(excluded.bedtime_local, daily_health.bedtime_local),
        wake_local = COALESCE(excluded.wake_local, daily_health.wake_local),
        timezone = COALESCE(excluded.timezone, daily_health.timezone),
        hrv_ms = COALESCE(excluded.hrv_ms, daily_health.hrv_ms),
        hrv_overnight_ms = COALESCE(excluded.hrv_overnight_ms, daily_health.hrv_overnight_ms),
        rhr_bpm = COALESCE(excluded.rhr_bpm, daily_health.rhr_bpm),
        resp_rate = COALESCE(excluded.resp_rate, daily_health.resp_rate),
        body_mass_kg = COALESCE(excluded.body_mass_kg, daily_health.body_mass_kg),
        body_fat_pct = COALESCE(excluded.body_fat_pct, daily_health.body_fat_pct),
        lean_mass_kg = COALESCE(excluded.lean_mass_kg, daily_health.lean_mass_kg)
    """
    batch = [{"sleep_score": None, **r} for r in rows]
    if not batch:
        return 0
    conn.executemany(sql, batch)
    return len(batch)


def upsert_watch_workouts(conn: sqlite3.Connection, rows: Iterable[dict[str, Any]]) -> int:
    sql = """
    INSERT INTO watch_workouts (
        external_id, date, start_time, activity_type, duration_min,
        active_kcal, hr_avg, hr_min, hr_max, temp_c, humidity_pct, timezone, indoor,
        hr_sample_count, hr_start_delay_min, hr_coverage_pct, hr_max_gap_min, hr_quality
    ) VALUES (
        :external_id, :date, :start_time, :activity_type, :duration_min,
        :active_kcal, :hr_avg, :hr_min, :hr_max, :temp_c, :humidity_pct, :timezone, :indoor,
        :hr_sample_count, :hr_start_delay_min, :hr_coverage_pct, :hr_max_gap_min, :hr_quality
    )
    ON CONFLICT(external_id) DO UPDATE SET
        date = excluded.date,
        start_time = excluded.start_time,
        activity_type = excluded.activity_type,
        duration_min = excluded.duration_min,
        active_kcal = excluded.active_kcal,
        hr_avg = excluded.hr_avg,
        hr_min = excluded.hr_min,
        hr_max = excluded.hr_max,
        temp_c = excluded.temp_c,
        humidity_pct = excluded.humidity_pct,
        timezone = excluded.timezone,
        indoor = excluded.indoor,
        hr_sample_count = COALESCE(excluded.hr_sample_count, watch_workouts.hr_sample_count),
        hr_start_delay_min = COALESCE(excluded.hr_start_delay_min, watch_workouts.hr_start_delay_min),
        hr_coverage_pct = COALESCE(excluded.hr_coverage_pct, watch_workouts.hr_coverage_pct),
        hr_max_gap_min = COALESCE(excluded.hr_max_gap_min, watch_workouts.hr_max_gap_min),
        hr_quality = COALESCE(excluded.hr_quality, watch_workouts.hr_quality)
    """
    batch = [
        {
            "hr_sample_count": None,
            "hr_start_delay_min": None,
            "hr_coverage_pct": None,
            "hr_max_gap_min": None,
            "hr_quality": None,
            **r,
        }
        for r in rows
    ]
    if not batch:
        return 0
    conn.executemany(sql, batch)
    return len(batch)


def upsert_finger_sessions(conn: sqlite3.Connection, rows: Iterable[dict[str, Any]]) -> int:
    sql = """
    INSERT INTO finger_sessions (
        external_id, date, week_code, source, protocol_type, grip_type,
        edge_mm, sets, reps, weight_kg, hold_sec, rest_sec,
        rir_left, rir_right, feeling_strong, sleep_ok, watch_sleep_score,
        is_deload, warmup_ok, adherence_status,
        tendon_left, tendon_right, pain_notes, completed, raw_notes
    ) VALUES (
        :external_id, :date, :week_code, :source, :protocol_type, :grip_type,
        :edge_mm, :sets, :reps, :weight_kg, :hold_sec, :rest_sec,
        :rir_left, :rir_right, :feeling_strong, :sleep_ok, :watch_sleep_score,
        :is_deload, :warmup_ok, :adherence_status,
        0, 0, NULL, :completed, :raw_notes
    )
    ON CONFLICT(external_id) DO UPDATE SET
        date = excluded.date,
        week_code = excluded.week_code,
        source = excluded.source,
        protocol_type = excluded.protocol_type,
        grip_type = excluded.grip_type,
        edge_mm = excluded.edge_mm,
        sets = excluded.sets,
        reps = excluded.reps,
        weight_kg = excluded.weight_kg,
        hold_sec = excluded.hold_sec,
        rest_sec = excluded.rest_sec,
        rir_left = excluded.rir_left,
        rir_right = excluded.rir_right,
        feeling_strong = COALESCE(excluded.feeling_strong, finger_sessions.feeling_strong),
        sleep_ok = COALESCE(excluded.sleep_ok, finger_sessions.sleep_ok),
        watch_sleep_score = COALESCE(excluded.watch_sleep_score, finger_sessions.watch_sleep_score),
        is_deload = excluded.is_deload,
        warmup_ok = excluded.warmup_ok,
        adherence_status = COALESCE(excluded.adherence_status, finger_sessions.adherence_status),
        tendon_left = 0,
        tendon_right = 0,
        pain_notes = NULL,
        completed = excluded.completed,
        raw_notes = excluded.raw_notes
    """
    batch = [
        {
            "feeling_strong": None,
            "sleep_ok": None,
            "watch_sleep_score": None,
            "is_deload": 0,
            "warmup_ok": 1,
            "adherence_status": None,
            **r,
        }
        for r in rows
    ]
    if not batch:
        return 0
    conn.executemany(sql, batch)
    return len(batch)


def upsert_climbing_sessions(conn: sqlite3.Connection, rows: Iterable[dict[str, Any]]) -> int:
    sql = """
    INSERT INTO climbing_sessions (
        external_id, date, week_code, weekday, source,
        session_type, drill_type, rope_mode, wall_angle, session_ending,
        category, location_style, duration_min, rpe, peak_pump,
        feeling_strong, sleep_ok, watch_sleep_score, is_deload, warmup_ok,
        technique_cue, sets_count, rest_min, adherence_status, deviation_reason,
        primary_limiter, arc_minutes, green_circuit_max_hold, grades_summary, sets_json,
        tendon_left, tendon_right, pain_flag, raw_notes
    ) VALUES (
        :external_id, :date, :week_code, :weekday, :source,
        :session_type, :drill_type, :rope_mode, :wall_angle, :session_ending,
        :category, :location_style, :duration_min, :rpe, :peak_pump,
        :feeling_strong, :sleep_ok, :watch_sleep_score, :is_deload, :warmup_ok,
        :technique_cue, :sets_count, :rest_min, :adherence_status, :deviation_reason,
        :primary_limiter, :arc_minutes, :green_circuit_max_hold, :grades_summary, :sets_json,
        0, 0, 0, :raw_notes
    )
    ON CONFLICT(external_id) DO UPDATE SET
        date = excluded.date,
        week_code = excluded.week_code,
        weekday = excluded.weekday,
        source = excluded.source,
        session_type = excluded.session_type,
        drill_type = excluded.drill_type,
        rope_mode = excluded.rope_mode,
        wall_angle = COALESCE(excluded.wall_angle, climbing_sessions.wall_angle),
        session_ending = COALESCE(excluded.session_ending, climbing_sessions.session_ending),
        category = excluded.category,
        location_style = excluded.location_style,
        duration_min = excluded.duration_min,
        rpe = excluded.rpe,
        peak_pump = excluded.peak_pump,
        feeling_strong = COALESCE(excluded.feeling_strong, climbing_sessions.feeling_strong),
        sleep_ok = COALESCE(excluded.sleep_ok, climbing_sessions.sleep_ok),
        watch_sleep_score = COALESCE(excluded.watch_sleep_score, climbing_sessions.watch_sleep_score),
        is_deload = excluded.is_deload,
        warmup_ok = excluded.warmup_ok,
        technique_cue = COALESCE(excluded.technique_cue, climbing_sessions.technique_cue),
        sets_count = COALESCE(excluded.sets_count, climbing_sessions.sets_count),
        rest_min = COALESCE(excluded.rest_min, climbing_sessions.rest_min),
        adherence_status = COALESCE(excluded.adherence_status, climbing_sessions.adherence_status),
        deviation_reason = COALESCE(excluded.deviation_reason, climbing_sessions.deviation_reason),
        primary_limiter = NULL,
        arc_minutes = excluded.arc_minutes,
        green_circuit_max_hold = excluded.green_circuit_max_hold,
        grades_summary = excluded.grades_summary,
        sets_json = COALESCE(excluded.sets_json, climbing_sessions.sets_json),
        tendon_left = 0,
        tendon_right = 0,
        pain_flag = 0,
        raw_notes = excluded.raw_notes
    """
    batch = [
        {
            "session_type": "Endurance",
            "drill_type": None,
            "rope_mode": None,
            "wall_angle": None,
            "session_ending": None,
            "feeling_strong": None,
            "sleep_ok": None,
            "watch_sleep_score": None,
            "is_deload": 0,
            "warmup_ok": 1,
            "technique_cue": None,
            "sets_count": None,
            "rest_min": None,
            "adherence_status": None,
            "deviation_reason": None,
            "primary_limiter": None,
            "sets_json": None,
            **r,
        }
        for r in rows
    ]
    if not batch:
        return 0
    conn.executemany(sql, batch)
    return len(batch)


def upsert_planned_schedule(conn: sqlite3.Connection, rows: Iterable[dict[str, Any]]) -> int:
    sql = """
    INSERT INTO planned_schedule (
        week_code, date_range, start_date, tuesday_plan, thursday_plan, weekend_plan
    ) VALUES (
        :week_code, :date_range, :start_date, :tuesday_plan, :thursday_plan, :weekend_plan
    )
    ON CONFLICT(week_code) DO UPDATE SET
        date_range = excluded.date_range,
        start_date = excluded.start_date,
        tuesday_plan = excluded.tuesday_plan,
        thursday_plan = excluded.thursday_plan,
        weekend_plan = excluded.weekend_plan
    """
    batch = list(rows)
    if not batch:
        return 0
    conn.executemany(sql, batch)
    return len(batch)


def upsert_program_weeks(conn: sqlite3.Connection, rows: Iterable[dict[str, Any]]) -> int:
    sql = """
    INSERT INTO program_weeks (
        week_code, date_range, start_date, phase_label, is_deload, week_notes, updated_by, updated_at
    ) VALUES (
        :week_code, :date_range, :start_date, :phase_label, :is_deload, :week_notes, :updated_by, :updated_at
    )
    ON CONFLICT(week_code) DO UPDATE SET
        date_range = excluded.date_range,
        start_date = excluded.start_date,
        phase_label = excluded.phase_label,
        is_deload = excluded.is_deload,
        week_notes = excluded.week_notes,
        updated_by = excluded.updated_by,
        updated_at = excluded.updated_at
    """
    now = utc_now_iso()
    batch = [{"updated_by": "seed", "updated_at": now, **r} for r in rows]
    if not batch:
        return 0
    conn.executemany(sql, batch)
    return len(batch)


def upsert_program_sessions(conn: sqlite3.Connection, rows: Iterable[dict[str, Any]]) -> int:
    sql = """
    INSERT INTO program_sessions (
        id, week_code, weekday, iso_weekday, date, is_deload,
        session_type, drill_type, rope_mode, target_dose, prescription_summary,
        stop_rule, technique_cue, include_finger, finger_prescription,
        finger_protocol, finger_edge_mm, finger_sets, finger_reps, finger_weight_kg,
        status, updated_by, updated_at
    ) VALUES (
        :id, :week_code, :weekday, :iso_weekday, :date, :is_deload,
        :session_type, :drill_type, :rope_mode, :target_dose, :prescription_summary,
        :stop_rule, :technique_cue, :include_finger, :finger_prescription,
        :finger_protocol, :finger_edge_mm, :finger_sets, :finger_reps, :finger_weight_kg,
        :status, :updated_by, :updated_at
    )
    ON CONFLICT(id) DO UPDATE SET
        week_code = excluded.week_code,
        weekday = excluded.weekday,
        iso_weekday = excluded.iso_weekday,
        date = excluded.date,
        is_deload = excluded.is_deload,
        session_type = excluded.session_type,
        drill_type = excluded.drill_type,
        rope_mode = excluded.rope_mode,
        target_dose = excluded.target_dose,
        prescription_summary = excluded.prescription_summary,
        stop_rule = excluded.stop_rule,
        technique_cue = excluded.technique_cue,
        include_finger = excluded.include_finger,
        finger_prescription = excluded.finger_prescription,
        finger_protocol = excluded.finger_protocol,
        finger_edge_mm = excluded.finger_edge_mm,
        finger_sets = excluded.finger_sets,
        finger_reps = excluded.finger_reps,
        finger_weight_kg = excluded.finger_weight_kg,
        status = CASE
            WHEN program_sessions.status IN ('completed', 'modified') THEN program_sessions.status
            ELSE excluded.status
        END,
        updated_by = excluded.updated_by,
        updated_at = excluded.updated_at
    """
    now = utc_now_iso()
    batch = [
        {
            "rope_mode": None,
            "target_dose": None,
            "stop_rule": None,
            "technique_cue": None,
            "include_finger": 0,
            "finger_prescription": None,
            "finger_protocol": None,
            "finger_edge_mm": None,
            "finger_sets": None,
            "finger_reps": None,
            "finger_weight_kg": None,
            "status": "planned",
            "updated_by": "seed",
            "updated_at": now,
            **r,
        }
        for r in rows
    ]
    if not batch:
        return 0
    conn.executemany(sql, batch)
    return len(batch)


def upsert_pump_scale(conn: sqlite3.Connection, rows: Iterable[dict[str, Any]]) -> int:
    sql = """
    INSERT INTO pump_scale (level, meaning, description)
    VALUES (:level, :meaning, :description)
    ON CONFLICT(level) DO UPDATE SET
        meaning = excluded.meaning,
        description = excluded.description
    """
    batch = list(rows)
    if not batch:
        return 0
    conn.executemany(sql, batch)
    return len(batch)


def seed_coach_memory_if_empty(conn: sqlite3.Connection, items: list[tuple[str, str]]) -> int:
    existing = {
        (row["category"], row["content"])
        for row in conn.execute("SELECT category, content FROM coach_memory WHERE active = 1").fetchall()
    }
    inserted = 0
    now = utc_now_iso()
    for category, content in items:
        clean = content.strip()
        if not clean or (category, clean) in existing:
            continue
        conn.execute(
            "INSERT INTO coach_memory (category, content, created_at, active) VALUES (?, ?, ?, 1)",
            (category, clean, now),
        )
        existing.add((category, clean))
        inserted += 1
    return inserted


def get_setting(conn: sqlite3.Connection, key: str, default: str = "") -> str:
    row = conn.execute("SELECT value FROM app_settings WHERE key = ?", (key,)).fetchone()
    return row["value"] if row else default


def set_setting(conn: sqlite3.Connection, key: str, value: str) -> None:
    conn.execute(
        """
        INSERT INTO app_settings (key, value) VALUES (?, ?)
        ON CONFLICT(key) DO UPDATE SET value = excluded.value
        """,
        (key, value),
    )


def normalize_sleep_feeling(val: Any) -> str | None:
    """Normalize morning sleep/energy check-in into 'nok', 'ok', 'great', or None."""
    if val is None:
        return None
    if isinstance(val, bool):
        return "ok" if val else "nok"
    if isinstance(val, (int, float)):
        iv = int(round(val))
        if iv <= 0:
            return "nok"
        if iv == 1:
            return "ok"
        return "great"
    s = str(val).strip().lower()
    if not s:
        return None
    if s in ("nok", "poor", "tired", "bad", "0", "false", "no"):
        return "nok"
    if s in ("ok", "rested", "normal", "good", "1", "true", "yes"):
        return "ok"
    if s in ("great", "fresh", "energized", "excellent", "2"):
        return "great"
    return None


def normalize_forearm_feeling(val: Any) -> str | None:
    """Normalize morning forearm/finger feel check-in into 'sore', 'normal', 'fresh', or None."""
    if val is None:
        return None
    s = str(val).strip().lower()
    if not s:
        return None
    if s in ("sore", "fatigued", "tight", "heavy", "tired", "0"):
        return "sore"
    if s in ("normal", "ok", "steady", "1"):
        return "normal"
    if s in ("fresh", "snappy", "strong", "rested", "great", "2"):
        return "fresh"
    return None


def upsert_daily_checkins(
    conn: sqlite3.Connection,
    rows: Iterable[dict[str, Any]],
    allow_null_overwrite: bool = False,
) -> int:
    """Upsert optional 1-tap morning check-in rows (sleep_feeling & forearm_feeling)."""
    from datetime import date as dt_date

    now = utc_now_iso()
    count = 0
    for r in rows:
        raw_date = str(r.get("date") or "").strip()[:10]
        try:
            day_str = dt_date.fromisoformat(raw_date).isoformat()
        except ValueError:
            continue
        sleep_f = normalize_sleep_feeling(r.get("sleep_feeling"))
        forearm_f = normalize_forearm_feeling(r.get("forearm_feeling"))
        notes = str(r.get("notes") or "").strip()
        source = str(r.get("source") or "app").strip() or "app"
        updated_at = str(r.get("updated_at") or "").strip() or now

        if allow_null_overwrite:
            if sleep_f is None and forearm_f is None and not notes:
                conn.execute("DELETE FROM daily_checkins WHERE date = ?", (day_str,))
                count += 1
                continue
            conn.execute(
                """
                INSERT INTO daily_checkins (date, sleep_feeling, forearm_feeling, notes, source, updated_at)
                VALUES (?, ?, ?, ?, ?, ?)
                ON CONFLICT(date) DO UPDATE SET
                    sleep_feeling = excluded.sleep_feeling,
                    forearm_feeling = excluded.forearm_feeling,
                    notes = excluded.notes,
                    source = excluded.source,
                    updated_at = excluded.updated_at
                """,
                (day_str, sleep_f, forearm_f, notes, source, updated_at),
            )
            count += 1
        else:
            if sleep_f is None and forearm_f is None and not notes:
                continue
            conn.execute(
                """
                INSERT INTO daily_checkins (date, sleep_feeling, forearm_feeling, notes, source, updated_at)
                VALUES (?, ?, ?, ?, ?, ?)
                ON CONFLICT(date) DO UPDATE SET
                    sleep_feeling = CASE
                        WHEN excluded.updated_at >= daily_checkins.updated_at
                        THEN COALESCE(excluded.sleep_feeling, daily_checkins.sleep_feeling)
                        ELSE COALESCE(daily_checkins.sleep_feeling, excluded.sleep_feeling)
                    END,
                    forearm_feeling = CASE
                        WHEN excluded.updated_at >= daily_checkins.updated_at
                        THEN COALESCE(excluded.forearm_feeling, daily_checkins.forearm_feeling)
                        ELSE COALESCE(daily_checkins.forearm_feeling, excluded.forearm_feeling)
                    END,
                    notes = CASE
                        WHEN excluded.updated_at >= daily_checkins.updated_at AND excluded.notes != ''
                        THEN excluded.notes
                        ELSE daily_checkins.notes
                    END,
                    source = CASE
                        WHEN excluded.updated_at >= daily_checkins.updated_at THEN excluded.source
                        ELSE daily_checkins.source
                    END,
                    updated_at = MAX(daily_checkins.updated_at, excluded.updated_at)
                """,
                (day_str, sleep_f, forearm_f, notes, source, updated_at),
            )
            count += 1
    return count


def cleanup_template_weeknotes_and_duplicate_memory(conn: sqlite3.Connection) -> dict[str, int]:
    """Remove phantom template weeknotes, stale false-completion plan wording, and duplicate memory rules."""
    import re

    cur_del = conn.execute(
        """
        DELETE FROM climbing_sessions
        WHERE external_id LIKE 'notes-%-weeknote'
          AND raw_notes LIKE '%## 20%'
          AND (raw_notes LIKE '%Flags:%' OR raw_notes LIKE '%Tendon:%' OR raw_notes LIKE '%Limiter:%')
        """
    )
    weeknotes_removed = cur_del.rowcount

    cur_prog = conn.execute(
        """
        UPDATE program_sessions
        SET prescription_summary = 'Planned Tuesday anchor: 3x4 finger pickups at 32.5kg (10mm Half Crimp, 3s hold, 3m rest) plus aerobic volume. Avoid stacking Double Laps onto Tuesday moving forward.'
        WHERE id = 'prog-wk2651-tuesday'
          AND prescription_summary LIKE 'Completed Tuesday anchor: 3x4 finger pickups%'
        """
    )
    program_fixed = cur_prog.rowcount

    rule_re = re.compile(r"\((R\d+[^)]*)\)")
    seen_exact: set[tuple[str, str]] = set()
    seen_rule_codes: set[tuple[str, str]] = set()
    dup_ids: list[int] = []

    for row in conn.execute(
        "SELECT id, category, content FROM coach_memory WHERE active = 1 ORDER BY id ASC"
    ).fetchall():
        cat = str(row["category"] or "").strip().lower()
        content = str(row["content"] or "").strip()
        norm_key = (cat, re.sub(r"\s+", " ", content.lower()))
        m = rule_re.search(content)
        rule_key = (cat, m.group(1).strip().upper()) if (cat == "rule" and m) else None

        if norm_key in seen_exact or (rule_key and rule_key in seen_rule_codes):
            dup_ids.append(int(row["id"]))
        else:
            seen_exact.add(norm_key)
            if rule_key:
                seen_rule_codes.add(rule_key)

    if dup_ids:
        placeholders = ",".join("?" for _ in dup_ids)
        conn.execute(f"UPDATE coach_memory SET active = 0 WHERE id IN ({placeholders})", dup_ids)

    return {
        "weeknotes_removed": weeknotes_removed,
        "program_fixed": program_fixed,
        "memory_deduped": len(dup_ids),
    }
