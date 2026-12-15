"""Parser for gym-log-*.json files exported by the Offline iPhone Gym Logger PWA."""

from __future__ import annotations

import json
import math
import sqlite3
from datetime import date
from pathlib import Path
from typing import Any

from app.knowledge_base import DRILL_BY_ID


def _opt_float(val: Any) -> float | None:
    if val is None or isinstance(val, bool):
        return None
    if isinstance(val, str) and not val.strip():
        return None
    try:
        num = float(val)
    except (TypeError, ValueError):
        return None
    return num if math.isfinite(num) else None


def _opt_int(val: Any) -> int | None:
    num = _opt_float(val)
    return int(round(num)) if num is not None else None


def _format_structured_finger_notes(item: dict[str, Any]) -> str:
    raw = str(item.get("notes") or "").strip()
    if raw.startswith("["):
        return raw
    parts: list[str] = []
    proto = str(item.get("protocol_type") or "").strip()
    if proto:
        parts.append(proto.replace("_", " "))
    edge = _opt_float(item.get("edge_mm"))
    grip = str(item.get("grip_type") or "").strip()
    if edge is not None or grip:
        parts.append(f"{edge:g}mm {grip}".strip() if edge is not None else grip)
    sets = _opt_int(item.get("sets"))
    reps = _opt_int(item.get("reps"))
    wt = _opt_float(item.get("weight_kg"))
    if sets is not None and reps is not None:
        sr = f"{sets}×{reps}"
        if wt is not None:
            sr += f" @ {wt:g}kg"
        parts.append(sr)
    if not parts:
        return raw
    prefix = f"[{' · '.join(parts)}]"
    return f"{prefix} {raw}" if raw else prefix


def _format_structured_climbing_notes(item: dict[str, Any], drill_label: str) -> str:
    raw = str(item.get("notes") or "").strip()
    if raw.startswith("["):
        return raw
    parts: list[str] = []
    if drill_label:
        parts.append(drill_label)
    sets_count = _opt_int(item.get("sets_count"))
    rest_min = _opt_float(item.get("rest_min"))
    arc_minutes = _opt_float(item.get("arc_minutes"))
    if sets_count is not None:
        s_txt = f"{sets_count} sets"
        if rest_min is not None:
            s_txt += f" · {rest_min:g}m rest"
        parts.append(s_txt)
    elif rest_min is not None:
        parts.append(f"{rest_min:g}m rest")
    if arc_minutes is not None:
        parts.append(f"ARC {arc_minutes:g}m")
    wall_angle = str(item.get("wall_angle") or "").strip()
    if wall_angle:
        parts.append(wall_angle)
    ending = str(item.get("session_ending") or "").strip()
    if ending:
        parts.append(f"Ended: {ending}")
    cue = str(item.get("technique_cue") or "").strip()
    if cue:
        parts.append(f"Focus: {cue}")
    dev = str(item.get("deviation_reason") or "").strip()
    if dev:
        parts.append(f"Changed: {dev}")
    if not parts:
        return raw
    prefix = f"[{' · '.join(parts)}]"
    return f"{prefix} {raw}" if raw else prefix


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
            notes = _format_structured_finger_notes(item)
            fs = _opt_int(item.get("feeling_strong"))
            finger_rows.append(
                {
                    "external_id": f"pwa-{entry_id}",
                    "date": sess_date,
                    "week_code": wk_code,
                    "source": "iphone_pwa",
                    "protocol_type": str(item.get("protocol_type") or "pickup_block"),
                    "grip_type": str(item.get("grip_type") or "half crimp"),
                    "edge_mm": _opt_float(item.get("edge_mm")),
                    "sets": _opt_int(item.get("sets")),
                    "reps": _opt_int(item.get("reps")),
                    "weight_kg": _opt_float(item.get("weight_kg")),
                    "hold_sec": _opt_float(item.get("hold_sec")),
                    "rest_sec": _opt_int(item.get("rest_sec")),
                    "rir_left": _opt_float(item.get("rir_left")),
                    "rir_right": _opt_float(item.get("rir_right")),
                    "feeling_strong": fs,
                    "sleep_ok": _parse_sleep_ok(item.get("sleep_ok")),
                    "watch_sleep_score": _opt_float(item.get("watch_sleep_score")),
                    "is_deload": 1 if item.get("is_deload") else 0,
                    "warmup_ok": 1 if item.get("warmup_ok", True) else 0,
                    "adherence_status": item.get("adherence_status") or None,
                    "completed": 1 if item.get("completed", True) else 0,
                    "raw_notes": notes,
                }
            )
        elif entry_type == "climbing":
            stype = str(item.get("session_type") or "Endurance")
            drill_id = item.get("drill_type")
            drill_meta = DRILL_BY_ID.get(str(drill_id)) if drill_id else None
            drill_label = drill_meta["label"] if drill_meta else (str(drill_id) if drill_id else "")
            rope_mode = str(item.get("rope_mode") or "")
            category = str(item.get("category") or "").strip()
            if not category:
                category = f"{stype} · {drill_label or 'Session'}" + (f" ({rope_mode})" if rope_mode else "")

            notes = _format_structured_climbing_notes(item, drill_label)
            fs = _opt_int(item.get("feeling_strong"))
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
                    "duration_min": _opt_float(item.get("duration_min")),
                    "rpe": _opt_float(item.get("rpe")),
                    "peak_pump": _opt_float(item.get("peak_pump")),
                    "feeling_strong": fs,
                    "sleep_ok": _parse_sleep_ok(item.get("sleep_ok")),
                    "watch_sleep_score": _opt_float(item.get("watch_sleep_score")),
                    "is_deload": 1 if item.get("is_deload") else 0,
                    "warmup_ok": 1 if item.get("warmup_ok", True) else 0,
                    "technique_cue": item.get("technique_cue") or None,
                    "sets_count": _opt_int(item.get("sets_count")),
                    "rest_min": _opt_float(item.get("rest_min")),
                    "adherence_status": item.get("adherence_status") or None,
                    "deviation_reason": item.get("deviation_reason") or None,
                    "primary_limiter": None,
                    "arc_minutes": _opt_float(item.get("arc_minutes")),
                    "green_circuit_max_hold": _opt_int(item.get("green_circuit_max_hold")),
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
