"""Parser for gym-log-*.json files exported by the Offline iPhone Gym Logger PWA."""

from __future__ import annotations

import json
import sqlite3
from datetime import date
from pathlib import Path
from typing import Any

from app.knowledge_base import DRILL_BY_ID


def _iso_week_code(date_str: str) -> str:
    d = date.fromisoformat(date_str[:10])
    iso = d.isocalendar()
    return f"wk{iso.year % 100:02d}{iso.week:02d}"


def _weekday_name(date_str: str) -> str:
    return date.fromisoformat(date_str[:10]).strftime("%A")


def _parse_sleep_ok(val: Any) -> int | None:
    if val is None:
        return None
    if isinstance(val, bool):
        return 1 if val else 0
    if isinstance(val, (int, float)):
        return 1 if val >= 1 else 0
    s = str(val).strip().lower()
    if s in ("ok", "true", "yes", "1", "rested"):
        return 1
    if s in ("nok", "false", "no", "0", "tired"):
        return 0
    return None


def parse_pwa_payload(payload: dict[str, Any] | list[dict[str, Any]]) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """Convert exported PWA JSON payload into (finger_rows, climbing_rows)."""
    entries: list[dict[str, Any]]
    if isinstance(payload, list):
        entries = payload
    elif isinstance(payload, dict) and "entries" in payload:
        entries = payload["entries"]
    elif isinstance(payload, dict) and "type" in payload:
        entries = [payload]
    else:
        raise ValueError("Unrecognized PWA JSON format: expected {entries: [...]} or a single entry object.")

    finger_rows: list[dict[str, Any]] = []
    climbing_rows: list[dict[str, Any]] = []

    for item in entries:
        entry_id = str(item.get("id") or "")
        entry_type = item.get("type")
        sess_date = str(item.get("date") or "")[:10]
        if not entry_id or not sess_date:
            continue
        wk_code = str(item.get("week_code") or _iso_week_code(sess_date)).lower()

        if entry_type == "finger":
            notes = str(item.get("notes") or "").strip()
            fs = item.get("feeling_strong")
            finger_rows.append(
                {
                    "external_id": f"pwa-{entry_id}",
                    "date": sess_date,
                    "week_code": wk_code,
                    "source": "iphone_pwa",
                    "protocol_type": str(item.get("protocol_type") or "pickup_block"),
                    "grip_type": str(item.get("grip_type") or "half crimp"),
                    "edge_mm": float(item["edge_mm"]) if item.get("edge_mm") is not None else None,
                    "sets": int(item["sets"]) if item.get("sets") is not None else None,
                    "reps": int(item["reps"]) if item.get("reps") is not None else None,
                    "weight_kg": float(item["weight_kg"]) if item.get("weight_kg") is not None else None,
                    "hold_sec": float(item["hold_sec"]) if item.get("hold_sec") is not None else None,
                    "rest_sec": int(item["rest_sec"]) if item.get("rest_sec") is not None else None,
                    "rir_left": float(item["rir_left"]) if item.get("rir_left") is not None else None,
                    "rir_right": float(item["rir_right"]) if item.get("rir_right") is not None else None,
                    "feeling_strong": int(fs) if fs is not None else None,
                    "sleep_ok": _parse_sleep_ok(item.get("sleep_ok")),
                    "watch_sleep_score": float(item["watch_sleep_score"]) if item.get("watch_sleep_score") is not None else None,
                    "is_deload": 1 if item.get("is_deload") else 0,
                    "warmup_ok": 1 if item.get("warmup_ok", True) else 0,
                    "adherence_status": item.get("adherence_status") or None,
                    "completed": 1 if item.get("completed", True) else 0,
                    "raw_notes": notes,
                }
            )
        elif entry_type == "climbing":
            notes = str(item.get("notes") or "").strip()
            stype = str(item.get("session_type") or "Endurance")
            drill_id = item.get("drill_type")
            drill_meta = DRILL_BY_ID.get(str(drill_id)) if drill_id else None
            drill_label = drill_meta["label"] if drill_meta else (str(drill_id) if drill_id else "")
            rope_mode = str(item.get("rope_mode") or "")
            category = str(item.get("category") or "").strip()
            if not category:
                category = f"{stype} · {drill_label or 'Session'}" + (f" ({rope_mode})" if rope_mode else "")

            fs = item.get("feeling_strong")
            climbing_rows.append(
                {
                    "external_id": f"pwa-{entry_id}",
                    "date": sess_date,
                    "week_code": wk_code,
                    "weekday": _weekday_name(sess_date),
                    "source": "iphone_pwa",
                    "session_type": stype,
                    "drill_type": str(drill_id) if drill_id else None,
                    "rope_mode": rope_mode or None,
                    "wall_angle": item.get("wall_angle") or None,
                    "session_ending": item.get("session_ending") or None,
                    "category": category,
                    "location_style": str(item.get("location_style") or rope_mode or ""),
                    "duration_min": float(item["duration_min"]) if item.get("duration_min") is not None else None,
                    "rpe": float(item["rpe"]) if item.get("rpe") is not None else None,
                    "peak_pump": float(item["peak_pump"]) if item.get("peak_pump") is not None else None,
                    "feeling_strong": int(fs) if fs is not None else None,
                    "sleep_ok": _parse_sleep_ok(item.get("sleep_ok")),
                    "watch_sleep_score": float(item["watch_sleep_score"]) if item.get("watch_sleep_score") is not None else None,
                    "is_deload": 1 if item.get("is_deload") else 0,
                    "warmup_ok": 1 if item.get("warmup_ok", True) else 0,
                    "technique_cue": item.get("technique_cue") or None,
                    "sets_count": int(item["sets_count"]) if item.get("sets_count") is not None else None,
                    "rest_min": float(item["rest_min"]) if item.get("rest_min") is not None else None,
                    "adherence_status": item.get("adherence_status") or None,
                    "deviation_reason": item.get("deviation_reason") or None,
                    "primary_limiter": None,
                    "arc_minutes": float(item["arc_minutes"]) if item.get("arc_minutes") is not None else None,
                    "green_circuit_max_hold": (
                        int(item["green_circuit_max_hold"]) if item.get("green_circuit_max_hold") is not None else None
                    ),
                    "grades_summary": str(item.get("grades_summary") or ""),
                    "raw_notes": notes,
                }
            )

    return finger_rows, climbing_rows


def mark_matching_program_sessions(conn: sqlite3.Connection, entries: list[dict[str, Any]]) -> None:
    """Update program_sessions status when a climbing/finger session is logged for that date."""
    for item in entries:
        sess_date = str(item.get("date") or "")[:10]
        if not sess_date:
            continue
        adherence = str(item.get("adherence_status") or "planned")
        new_status = "modified" if adherence in ("modified", "changed") else "completed"
        if new_status == "modified":
            conn.execute(
                "UPDATE program_sessions SET status = 'modified' WHERE date = ? AND status IN ('planned', 'completed')",
                (sess_date,),
            )
        else:
            conn.execute(
                "UPDATE program_sessions SET status = 'completed' WHERE date = ? AND status = 'planned'",
                (sess_date,),
            )


def parse_pwa_json_file(path: Path | str) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    data = json.loads(Path(path).read_text(encoding="utf-8"))
    return parse_pwa_payload(data)
