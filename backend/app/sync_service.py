"""Unified file & Apple Notes ingestion service with schema v3 full-history backfill."""

from __future__ import annotations

import json
import logging
import re
import sqlite3
import subprocess
import zipfile
from pathlib import Path
from typing import Any

from app.db import (
    INBOX_DIR,
    PROJECT_ROOT,
    SCHEMA_VERSION,
    cleanup_template_weeknotes_and_duplicate_memory,
    get_ingested_file,
    get_setting,
    mark_ingested_file,
    seed_coach_memory_if_empty,
    set_setting,
    upsert_climbing_sessions,
    upsert_daily_checkins,
    upsert_daily_health,
    upsert_finger_sessions,
    upsert_planned_schedule,
    upsert_program_sessions,
    upsert_program_weeks,
    upsert_pump_scale,
    upsert_watch_workouts,
    utc_now_iso,
)
from app.knowledge_base import TRAINING_PRINCIPLES
from app.parsers.apple_health import (
    ingest_health_xml,
    ingest_health_zip,
    parse_incremental_health_json,
    parse_incremental_health_payload,
)
from app.parsers.climbing_notes import parse_climbing_note_text, schedule_rows_to_program
from app.parsers.finger_notes import parse_finger_note_text
from app.parsers.pwa_json import (
    apply_pwa_deletions,
    filter_out_tombstoned_pwa_rows,
    mark_matching_program_sessions,
    parse_daily_checkins_payload,
    parse_pwa_payload,
)
from app.parsers.textclipping import extract_text_from_file, pull_apple_note_macos

logger = logging.getLogger(__name__)

DEFAULT_ICLOUD_ROOT_REL = Path("Library/Mobile Documents/com~apple~CloudDocs")
DEFAULT_ICLOUD_TRACKER_REL = DEFAULT_ICLOUD_ROOT_REL / "training_tracker"
DEFAULT_ICLOUD_INBOX_DISPLAY = "~/Library/Mobile Documents/com~apple~CloudDocs/training_tracker/inbox"
DEFAULT_ICLOUD_BUNDLE_DISPLAY = "~/Library/Mobile Documents/com~apple~CloudDocs/training_tracker/iphone-sync-bundle.json"


def sanitize_display_path(raw_path: str) -> str:
    """Replace user home directory prefix with '~' so local usernames are never exposed."""
    s = (raw_path or "").strip()
    if not s:
        return ""
    home_str = str(Path.home())
    if s.startswith(home_str):
        return "~" + s[len(home_str) :]
    return s


def ensure_shared_icloud_inbox(conn: sqlite3.Connection) -> tuple[Path | None, str, bool]:
    """Ensure the shared iCloud Drive inbox folder is configured and exists when iCloud Drive is available."""
    configured = sanitize_display_path(get_setting(conn, "icloud_inbox_dir", ""))
    if configured:
        resolved = Path(configured).expanduser()
        try:
            is_dir = resolved.is_dir()
            if not is_dir and resolved.parent.parent.is_dir():
                resolved.mkdir(parents=True, exist_ok=True)
                is_dir = resolved.is_dir()
            return (resolved if is_dir else None), configured, is_dir
        except OSError:
            return None, configured, False

    try:
        icloud_root = Path.home() / DEFAULT_ICLOUD_ROOT_REL
        if icloud_root.is_dir():
            default_inbox = Path.home() / DEFAULT_ICLOUD_TRACKER_REL / "inbox"
            default_inbox.mkdir(parents=True, exist_ok=True)
            set_setting(conn, "icloud_inbox_dir", DEFAULT_ICLOUD_INBOX_DISPLAY)
            return default_inbox, DEFAULT_ICLOUD_INBOX_DISPLAY, True
    except OSError:
        pass
    return None, "", False


def build_iphone_bundle_payload(conn: sqlite3.Connection) -> dict[str, Any]:
    """Build combined program + recent Apple Watch health + check-ins + battery + travel + holiday bundle for iPhone sync."""
    from app.analytics import (
        compute_climbing_with_watch,
        compute_daily_battery,
        compute_health_readiness_series,
        enrich_finger_sessions,
        get_climbing_holiday_config,
        get_program_payload,
        get_travel_mode_config,
    )

    prog = get_program_payload(conn)
    health = compute_health_readiness_series(conn, limit=45)
    battery = compute_daily_battery(conn)
    travel_mode = get_travel_mode_config(conn)
    holiday_cfg = get_climbing_holiday_config(conn)
    climbing = compute_climbing_with_watch(conn)
    finger = enrich_finger_sessions(conn)
    compact_days = [
        {
            "date": r["date"],
            "sleep_total_min": r.get("sleep_total_min"),
            "sleep_deep_min": r.get("sleep_deep_min"),
            "sleep_rem_min": r.get("sleep_rem_min"),
            "sleep_core_min": r.get("sleep_core_min"),
            "sleep_awake_min": r.get("sleep_awake_min"),
            "sleep_score": r.get("sleep_score"),
            "sleep_source": r.get("sleep_source"),
            "hrv_ms": r.get("hrv_ms"),
            "hrv_overnight_ms": r.get("hrv_overnight_ms"),
            "hrv_effective_ms": r.get("hrv_effective_ms"),
            "rhr_bpm": r.get("rhr_bpm"),
            "resp_rate": r.get("resp_rate"),
            "body_mass_kg": r.get("body_mass_kg"),
        }
        for r in health.get("series", [])
    ]
    checkin_rows = [
        dict(r)
        for r in conn.execute(
            "SELECT date, sleep_feeling, forearm_feeling, notes, source, updated_at FROM daily_checkins ORDER BY date DESC LIMIT 45"
        ).fetchall()
    ][::-1]
    compact_battery = {
        "today": battery.get("today"),
        "recent_days": battery.get("recent_days", [])[-14:],
        "methodology_short": battery.get("methodology_short"),
    }
    return {
        "schema": "climblog-bundle-v1",
        "exported_at": utc_now_iso(),
        "weeks": prog.get("weeks", []),
        "daily_health": compact_days,
        "daily_checkins": checkin_rows,
        "daily_battery": compact_battery,
        "travel_mode": travel_mode,
        "climbing_holiday": holiday_cfg,
        "recent_climbing": (climbing.get("sessions") or [])[-20:][::-1],
        "recent_finger": [f for f in (finger or []) if f.get("protocol_type") != "rest_skip"][-20:][::-1],
    }


def write_shared_iphone_bundle(conn: sqlite3.Connection) -> bool:
    """Write combined program + recent Apple Watch health bundle to shared iCloud Drive root."""
    try:
        resolved_inbox, _, is_active = ensure_shared_icloud_inbox(conn)
        if not is_active or not resolved_inbox:
            return False
        shared_dir = resolved_inbox.parent if resolved_inbox.name == "inbox" else resolved_inbox
        bundle_path = shared_dir / "iphone-sync-bundle.json"
        payload = build_iphone_bundle_payload(conn)
        bundle_path.write_text(json.dumps(payload, indent=2), encoding="utf-8")
        return True
    except OSError:
        return False


def _is_workout_pwa_json(parsed_json: Any) -> bool:
    if isinstance(parsed_json, dict):
        if "entries" in parsed_json or "deleted_ids" in parsed_json or "deleted_entries" in parsed_json:
            return True
        if parsed_json.get("type") in ("finger", "climbing"):
            return True
    elif isinstance(parsed_json, list):
        return any(isinstance(x, dict) and x.get("type") in ("finger", "climbing") for x in parsed_json)
    return False


def _has_daily_checkins_json(parsed_json: Any) -> bool:
    if isinstance(parsed_json, dict):
        if isinstance(parsed_json.get("daily_checkins"), list):
            return True
        if parsed_json.get("schema") == "climblog-checkin-v1":
            return True
    elif isinstance(parsed_json, list):
        return any(isinstance(x, dict) and ("sleep_feeling" in x or "forearm_feeling" in x) for x in parsed_json)
    return False


def _is_program_bundle_only(parsed_json: Any) -> bool:
    if not isinstance(parsed_json, dict):
        return False
    if parsed_json.get("schema") in ("climblog-bundle-v1", "climblog-plan-v1"):
        return True
    if "weeks" in parsed_json and "entries" not in parsed_json and "daily_health" not in parsed_json and "days" not in parsed_json:
        return True
    return False


def _try_parse_json_lenient(raw_txt: str) -> Any | None:
    txt = raw_txt.strip()
    while txt.startswith("{{") and txt.endswith("}}"):
        txt = txt[1:-1].strip()
    if not txt or txt[0] not in ("{", "["):
        return None
    txt = re.sub(r'"([A-Za-z0-9_]+)"\s*:\s*(?=[,}])', r'"\1": null', txt)
    try:
        return json.loads(txt)
    except json.JSONDecodeError:
        return None


def _is_health_json(parsed_json: Any) -> bool:
    if not isinstance(parsed_json, dict):
        return False
    if parsed_json.get("schema") == "climblog-health-v1":
        return True
    if any(k in parsed_json for k in ("daily_health", "days", "data")):
        return True
    if parsed_json.get("date") and any(
        k in parsed_json for k in ("sleep_total_min", "sleep_hours", "sleep_score", "hrv_ms", "hrv_overnight_ms", "rhr_bpm", "body_mass_kg")
    ):
        return True
    return False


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
        from app.analytics import get_climbing_holiday_config

        holiday_cfg = get_climbing_holiday_config(conn)
        mem_items = parsed.memory_items + TRAINING_PRINCIPLES
        if holiday_cfg.get("start_date"):
            mem_items = [(c, txt) for c, txt in mem_items if c != "goal"]
        seed_coach_memory_if_empty(conn, mem_items)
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

    cleanup_template_weeknotes_and_duplicate_memory(conn)
    if ver == "3":
        # v4 adds Watch HR start-delay/coverage quality columns & cleans template weeknotes;
        # re-scan zip exports once without re-ingesting old Apple Notes.
        set_setting(conn, "schema_version", SCHEMA_VERSION)
        return False, True

    conn.execute("UPDATE finger_sessions SET tendon_left = 0, tendon_right = 0, pain_notes = NULL")
    conn.execute("UPDATE climbing_sessions SET tendon_left = 0, tendon_right = 0, pain_flag = 0, primary_limiter = NULL")
    seed_coach_memory_if_empty(conn, TRAINING_PRINCIPLES)
    set_setting(conn, "schema_version", SCHEMA_VERSION)
    # Full backfill of pre-2024-06 health data once so 1Y and Max Bevel charts have full history
    return True, True


def _trigger_icloud_stub_downloads(folder: Path) -> None:
    """Trigger macOS iCloud Drive download for undownloaded .*.icloud placeholder files."""
    if not Path("/usr/bin/brctl").exists() or not folder.is_dir():
        return
    try:
        for p in folder.iterdir():
            if p.name.startswith(".") and p.name.endswith(".icloud") and len(p.name) > 8:
                target = folder / p.name[1:-7]
                try:
                    subprocess.run(["/usr/bin/brctl", "download", str(target)], timeout=2, check=False, capture_output=True)
                except Exception:
                    pass
    except OSError:
        pass


def _retroactively_backfill_watch_on_sessions(conn: sqlite3.Connection) -> int:
    """Retroactively populate watch_sleep_score & Watch workout durations on past sessions."""
    from app.analytics import _build_sleep_score_lookup

    lookup = _build_sleep_score_lookup(conn)
    updated = 0
    for day_str, info in lookup.items():
        score = info.get("sleep_score")
        if score is None:
            continue
        cur1 = conn.execute(
            """
            UPDATE climbing_sessions
            SET watch_sleep_score = ?
            WHERE date = ? AND (watch_sleep_score IS NULL OR watch_sleep_score != ?)
            """,
            (score, day_str, score),
        )
        cur2 = conn.execute(
            """
            UPDATE finger_sessions
            SET watch_sleep_score = ?
            WHERE date = ? AND (watch_sleep_score IS NULL OR watch_sleep_score != ?)
            """,
            (score, day_str, score),
        )
        updated += cur1.rowcount + cur2.rowcount

    dur_rows = conn.execute(
        """
        SELECT date, ROUND(SUM(duration_min), 1) AS total_min
        FROM watch_workouts
        WHERE activity_type = 'Climbing' AND duration_min IS NOT NULL
        GROUP BY date
        """
    ).fetchall()
    for dr in dur_rows:
        if dr["total_min"] and dr["total_min"] > 0:
            cur3 = conn.execute(
                """
                UPDATE climbing_sessions
                SET duration_min = ?
                WHERE date = ? AND duration_min IS NULL
                """,
                (float(dr["total_min"]), dr["date"]),
            )
            updated += cur3.rowcount
    return updated


def sync_all_sources(
    conn: sqlite3.Connection,
    project_root: Path = PROJECT_ROOT,
    inbox_dir: Path = INBOX_DIR,
    force: bool = False,
) -> dict[str, Any]:
    """Scan project root legacy files, data/inbox/, and optional iCloud Drive folder."""
    refresh_notes, refresh_health_zip = _ensure_v3_migration(conn)

    candidate_dirs = [inbox_dir]
    if inbox_dir == INBOX_DIR:
        resolved_icloud, _, icloud_ok = ensure_shared_icloud_inbox(conn)
        if icloud_ok and resolved_icloud:
            _trigger_icloud_stub_downloads(resolved_icloud)
            candidate_dirs.append(resolved_icloud)
    else:
        extra_dir_str = get_setting(conn, "icloud_inbox_dir", "").strip()
        if extra_dir_str:
            extra_path = Path(extra_dir_str).expanduser()
            try:
                if extra_path.is_dir():
                    candidate_dirs.append(extra_path)
            except OSError:
                pass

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

    def sort_key(p: Path) -> tuple[int, float, str]:
        nm = p.name.lower()
        if "climbing" in nm:
            return (0, 0.0, nm)
        if "finger" in nm:
            return (1, 0.0, nm)
        if nm.endswith(".json"):
            try:
                mtime = p.stat().st_mtime
            except OSError:
                mtime = 0.0
            return (2, mtime, nm)
        return (3, 0.0, nm)

    files_to_check.sort(key=sort_key)

    totals: dict[str, Any] = {
        "files_processed": 0,
        "files_skipped": 0,
        "climbing_upserted": 0,
        "finger_upserted": 0,
        "climbing_deleted": 0,
        "finger_deleted": 0,
        "checkins_upserted": 0,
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
            if suffix == ".json" or (suffix == ".txt" and p.read_text(encoding="utf-8", errors="ignore").lstrip().startswith(("{", "["))):
                raw_txt = p.read_text(encoding="utf-8", errors="ignore")
                parsed_json = _try_parse_json_lenient(raw_txt)
                if parsed_json is None:
                    raise ValueError(f"Invalid JSON syntax in {p.name}")
                if _is_program_bundle_only(parsed_json):
                    summary = "skipped shared phone bundle"
                else:
                    summary_parts: list[str] = []
                    if _is_workout_pwa_json(parsed_json):
                        del_res = apply_pwa_deletions(conn, parsed_json)
                        f_rows, c_rows = parse_pwa_payload(parsed_json)
                        raw_entries = parsed_json.get("entries") if isinstance(parsed_json, dict) and "entries" in parsed_json else (
                            parsed_json if isinstance(parsed_json, list) else (
                                [parsed_json] if isinstance(parsed_json, dict) and "type" in parsed_json else []
                            )
                        )
                        entries = [x for x in (raw_entries or []) if isinstance(x, dict)]
                        f_rows, c_rows, active_entries = filter_out_tombstoned_pwa_rows(
                            conn, f_rows, c_rows, entries
                        )
                        fc = upsert_finger_sessions(conn, f_rows)
                        cc = upsert_climbing_sessions(conn, c_rows)
                        mark_matching_program_sessions(conn, active_entries)
                        totals["finger_upserted"] += fc
                        totals["climbing_upserted"] += cc
                        totals["finger_deleted"] += del_res["finger_deleted"]
                        totals["climbing_deleted"] += del_res["climbing_deleted"]
                        msg = f"pwa_finger={fc}, pwa_climbing={cc}"
                        if del_res["finger_deleted"] or del_res["climbing_deleted"]:
                            msg += f", deleted_f={del_res['finger_deleted']}, deleted_c={del_res['climbing_deleted']}"
                        summary_parts.append(msg)
                    if _is_health_json(parsed_json):
                        d_rows, w_rows = parse_incremental_health_payload(parsed_json)
                        dc = upsert_daily_health(conn, d_rows)
                        wc = upsert_watch_workouts(conn, w_rows)
                        totals["health_days_upserted"] += dc
                        totals["workouts_upserted"] += wc
                        if dc > 0 or wc > 0 or not summary_parts:
                            summary_parts.append(f"health_days={dc}, workouts={wc}")
                    if _has_daily_checkins_json(parsed_json):
                        ck_rows = parse_daily_checkins_payload(parsed_json)
                        ck_cnt = upsert_daily_checkins(conn, ck_rows, allow_null_overwrite=False)
                        totals["checkins_upserted"] += ck_cnt
                        if ck_cnt > 0 or not summary_parts:
                            summary_parts.append(f"checkins={ck_cnt}")
                    summary = "; ".join(summary_parts) if summary_parts else "ignored unrecognized json"

            elif suffix in (".textclipping", ".txt", ".md"):
                txt = extract_text_from_file(p)
                if txt.strip().startswith("Save to iCloud Drive"):
                    summary = "skipped share sheet helper text"
                else:
                    c = _ingest_text_note(conn, txt, p.name, climbing_finger_days)
                    totals["climbing_upserted"] += c["climbing"]
                    totals["finger_upserted"] += c["finger"]
                    totals["schedule_upserted"] += c["schedule"]
                    summary = f"climbing={c['climbing']}, finger={c['finger']}, schedule={c['schedule']}"

            elif suffix == ".zip":
                try:
                    d_rows, w_rows = ingest_health_zip(p)
                except (zipfile.BadZipFile, EOFError) as exc:
                    logger.info("Deferring %s until copy/download completes: %s", p.name, exc)
                    continue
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
    _retroactively_backfill_watch_on_sessions(conn)
    if totals["files_processed"] > 0:
        set_setting(conn, "last_ingested_at", utc_now_iso())
        set_setting(conn, "last_ingested_summary", json.dumps(totals["details"][-5:]))
        if inbox_dir == INBOX_DIR:
            write_shared_iphone_bundle(conn)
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
