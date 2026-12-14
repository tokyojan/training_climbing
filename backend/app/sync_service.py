"""Unified file & Apple Notes ingestion service with schema v3 full-history backfill."""

from __future__ import annotations

import json
import logging
import sqlite3
from pathlib import Path
from typing import Any

from app.db import (
    INBOX_DIR,
    PROJECT_ROOT,
    SCHEMA_VERSION,
    get_ingested_file,
    get_setting,
    mark_ingested_file,
    seed_coach_memory_if_empty,
    set_setting,
    upsert_climbing_sessions,
    upsert_daily_health,
    upsert_finger_sessions,
    upsert_planned_schedule,
    upsert_program_sessions,
    upsert_program_weeks,
    upsert_pump_scale,
    upsert_watch_workouts,
)
from app.knowledge_base import TRAINING_PRINCIPLES
from app.parsers.apple_health import (
    ingest_health_xml,
    ingest_health_zip,
    parse_incremental_health_json,
)
from app.parsers.climbing_notes import parse_climbing_note_text, schedule_rows_to_program
from app.parsers.finger_notes import parse_finger_note_text
from app.parsers.pwa_json import mark_matching_program_sessions, parse_pwa_payload
from app.parsers.textclipping import extract_text_from_file, pull_apple_note_macos

logger = logging.getLogger(__name__)


def _backfill_program_finger_weights(conn: sqlite3.Connection) -> None:
    row = conn.execute(
        """
        SELECT weight_kg FROM finger_sessions
        WHERE protocol_type = 'pickup_block' AND weight_kg IS NOT NULL AND is_deload = 0
        ORDER BY date DESC LIMIT 1
        """
    ).fetchone()
    if row and row["weight_kg"] is not None:
        conn.execute(
            "UPDATE program_sessions SET finger_weight_kg = ? WHERE include_finger = 1 AND finger_weight_kg IS NULL",
            (float(row["weight_kg"]),),
        )


def _ingest_text_note(
    conn: sqlite3.Connection,
    text: str,
    filename: str,
    climbing_finger_days: dict[str, str],
) -> dict[str, int]:
    low_name = filename.lower()
    low_head = text[:400].lower()
    counts = {"climbing": 0, "finger": 0, "schedule": 0, "pump_scale": 0}

    is_finger = "finger" in low_name or ("finger training" in low_head and "training for climbing" not in low_head)
    is_climbing = "climbing" in low_name or "training for climbing" in low_head or "training schedule" in text.lower()

    if is_climbing:
        parsed = parse_climbing_note_text(text, source_name="apple_notes")
        counts["climbing"] += upsert_climbing_sessions(conn, parsed.sessions)
        counts["schedule"] += upsert_planned_schedule(conn, parsed.schedule)
        counts["pump_scale"] += upsert_pump_scale(conn, parsed.pump_scale)
        seed_coach_memory_if_empty(conn, parsed.memory_items + TRAINING_PRINCIPLES)
        climbing_finger_days.update(parsed.climbing_finger_days)

        existing_prog_cnt = conn.execute("SELECT COUNT(*) FROM program_weeks").fetchone()[0]
        if existing_prog_cnt == 0 and parsed.schedule:
            p_weeks, p_sessions = schedule_rows_to_program(parsed.schedule)
            upsert_program_weeks(conn, p_weeks)
            upsert_program_sessions(conn, p_sessions)

    if is_finger:
        f_rows = parse_finger_note_text(text, climbing_finger_days=climbing_finger_days, source_name="apple_notes")
        counts["finger"] += upsert_finger_sessions(conn, f_rows)
        _backfill_program_finger_weights(conn)

    return counts


def _ensure_v3_migration(conn: sqlite3.Connection) -> tuple[bool, bool]:
    """Return (refresh_notes, refresh_health_zip) if schema upgraded."""
    ver = get_setting(conn, "schema_version", "")
    if ver == SCHEMA_VERSION:
        return False, False

    conn.execute("UPDATE finger_sessions SET tendon_left = 0, tendon_right = 0, pain_notes = NULL")
    conn.execute("UPDATE climbing_sessions SET tendon_left = 0, tendon_right = 0, pain_flag = 0, primary_limiter = NULL")
    seed_coach_memory_if_empty(conn, TRAINING_PRINCIPLES)
    set_setting(conn, "schema_version", SCHEMA_VERSION)
    # In v3 we backfill pre-2024-06 health data once so 1Y and Max Bevel charts have full history
    return True, True


def sync_all_sources(
    conn: sqlite3.Connection,
    project_root: Path = PROJECT_ROOT,
    inbox_dir: Path = INBOX_DIR,
    force: bool = False,
) -> dict[str, Any]:
    """Scan project root legacy files, data/inbox/, and optional iCloud Drive folder."""
    refresh_notes, refresh_health_zip = _ensure_v3_migration(conn)

    candidate_dirs = [inbox_dir]
    extra_dir_str = get_setting(conn, "icloud_inbox_dir", "").strip()
    if extra_dir_str:
        extra_path = Path(extra_dir_str).expanduser()
        if extra_path.is_dir():
            candidate_dirs.append(extra_path)

    files_to_check: list[Path] = []
    for root_file in [
        project_root / "Training for climbing.textClipping",
        project_root / "Finger training.textClipping",
        project_root / "health-data.zip",
    ]:
        if root_file.is_file():
            files_to_check.append(root_file)

    for d in candidate_dirs:
        if d.is_dir():
            for p in sorted(d.iterdir()):
                if p.is_file() and not p.name.startswith("."):
                    files_to_check.append(p)

    def sort_key(p: Path) -> tuple[int, str]:
        nm = p.name.lower()
        if "climbing" in nm:
            return (0, nm)
        if "finger" in nm:
            return (1, nm)
        if nm.endswith(".json"):
            return (2, nm)
        return (3, nm)

    files_to_check.sort(key=sort_key)

    totals: dict[str, Any] = {
        "files_processed": 0,
        "files_skipped": 0,
        "climbing_upserted": 0,
        "finger_upserted": 0,
        "health_days_upserted": 0,
        "workouts_upserted": 0,
        "schedule_upserted": 0,
        "errors": [],
        "details": [],
    }
    climbing_finger_days: dict[str, str] = {}

    for p in files_to_check:
        stat = p.stat()
        file_key = str(p.resolve())
        suffix = p.suffix.lower()

        is_note_or_json = suffix in (".textclipping", ".txt", ".md", ".json")
        should_refresh = force or (refresh_notes and is_note_or_json) or (refresh_health_zip and suffix == ".zip")
        prev = None if should_refresh else get_ingested_file(conn, file_key)
        if prev and prev["size"] == stat.st_size and abs(prev["mtime"] - stat.st_mtime) < 1e-6:
            totals["files_skipped"] += 1
            continue

        try:
            summary = ""
            if suffix in (".textclipping", ".txt", ".md"):
                txt = extract_text_from_file(p)
                c = _ingest_text_note(conn, txt, p.name, climbing_finger_days)
                totals["climbing_upserted"] += c["climbing"]
                totals["finger_upserted"] += c["finger"]
                totals["schedule_upserted"] += c["schedule"]
                summary = f"climbing={c['climbing']}, finger={c['finger']}, schedule={c['schedule']}"

            elif suffix == ".json":
                raw_txt = p.read_text(encoding="utf-8")
                parsed_json = json.loads(raw_txt)
                if '"entries"' in raw_txt or '"type": "finger"' in raw_txt or '"type": "climbing"' in raw_txt:
                    f_rows, c_rows = parse_pwa_payload(parsed_json)
                    fc = upsert_finger_sessions(conn, f_rows)
                    cc = upsert_climbing_sessions(conn, c_rows)
                    entries = parsed_json["entries"] if isinstance(parsed_json, dict) and "entries" in parsed_json else (
                        parsed_json if isinstance(parsed_json, list) else [parsed_json]
                    )
                    mark_matching_program_sessions(conn, entries)
                    totals["finger_upserted"] += fc
                    totals["climbing_upserted"] += cc
                    summary = f"pwa_finger={fc}, pwa_climbing={cc}"
                else:
                    d_rows, w_rows = parse_incremental_health_json(p)
                    dc = upsert_daily_health(conn, d_rows)
                    wc = upsert_watch_workouts(conn, w_rows)
                    totals["health_days_upserted"] += dc
                    totals["workouts_upserted"] += wc
                    summary = f"health_days={dc}, workouts={wc}"

            elif suffix == ".zip":
                d_rows, w_rows = ingest_health_zip(p)
                dc = upsert_daily_health(conn, d_rows)
                wc = upsert_watch_workouts(conn, w_rows)
                totals["health_days_upserted"] += dc
                totals["workouts_upserted"] += wc
                summary = f"health_days={dc}, workouts={wc}"

            elif suffix == ".xml":
                d_rows, w_rows = ingest_health_xml(p)
                dc = upsert_daily_health(conn, d_rows)
                wc = upsert_watch_workouts(conn, w_rows)
                totals["health_days_upserted"] += dc
                totals["workouts_upserted"] += wc
                summary = f"health_days={dc}, workouts={wc}"

            else:
                continue

            mark_ingested_file(conn, file_key, p.name, stat.st_size, stat.st_mtime, summary)
            totals["files_processed"] += 1
            totals["details"].append({"file": p.name, "summary": summary})

        except Exception as exc:
            logger.exception("Failed ingesting %s", p)
            totals["errors"].append(f"{p.name}: {exc}")

    _backfill_program_finger_weights(conn)
    return totals


def sync_from_macos_notes(conn: sqlite3.Connection) -> dict[str, Any]:
    """Pull 'Training for climbing' and 'Finger training' directly from macOS Notes.app."""
    climbing_finger_days: dict[str, str] = {}
    res = {"pulled": [], "climbing_upserted": 0, "finger_upserted": 0, "schedule_upserted": 0}

    climb_txt = pull_apple_note_macos("Training for climbing")
    if climb_txt:
        c = _ingest_text_note(conn, climb_txt, "Training for climbing", climbing_finger_days)
        res["pulled"].append("Training for climbing")
        res["climbing_upserted"] += c["climbing"]
        res["schedule_upserted"] += c["schedule"]

    finger_txt = pull_apple_note_macos("Finger training")
    if finger_txt:
        c = _ingest_text_note(conn, finger_txt, "Finger training", climbing_finger_days)
        res["pulled"].append("Finger training")
        res["finger_upserted"] += c["finger"]

    return res
