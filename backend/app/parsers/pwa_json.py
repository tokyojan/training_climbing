"""Parser for gym-log-*.json files exported by the Offline iPhone Gym Logger PWA."""

from __future__ import annotations

import json
import math
import sqlite3
from datetime import date
from pathlib import Path
from typing import Any

from app.db import normalize_forearm_feeling, normalize_sleep_feeling, utc_now_iso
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


def _normalize_set_logs(raw_sets: Any) -> list[dict[str, Any]]:
    """Normalize per-set structured logs from phone or web climbing payloads."""
    if isinstance(raw_sets, str) and raw_sets.strip():
        try:
            raw_sets = json.loads(raw_sets)
        except json.JSONDecodeError:
            return []
    if not isinstance(raw_sets, list):
        return []
    normalized: list[dict[str, Any]] = []
    for idx, s in enumerate(raw_sets, start=1):
        if not isinstance(s, dict):
            continue
        grade = str(s.get("grade") or "").strip()
        sec_grade = str(s.get("secondary_grade") or "").strip()
        outcome = str(s.get("outcome") or "").strip()
        comment = str(s.get("comment") or "").strip()
        dur = _opt_float(s.get("duration_min"))
        hold = _opt_int(s.get("max_hold"))
        moves = _opt_int(s.get("moves"))
        tries = _opt_int(s.get("tries"))
        if not any([grade, sec_grade, outcome, comment, dur is not None, hold is not None, moves is not None, tries is not None]):
            continue
        item: dict[str, Any] = {
            "set_num": _opt_int(s.get("set_num")) or idx,
            "grade": grade,
            "outcome": outcome,
            "comment": comment,
        }
        if sec_grade:
            item["secondary_grade"] = sec_grade
        if dur is not None:
            item["duration_min"] = dur
        if hold is not None:
            item["max_hold"] = hold
        if moves is not None:
            item["moves"] = moves
        if tries is not None:
            item["tries"] = tries
        normalized.append(item)
    return normalized


def _format_set_line(s: dict[str, Any]) -> str:
    bits: list[str] = []
    if s.get("grade"):
        g = f"{s['grade']} + {s['secondary_grade']}" if s.get("secondary_grade") else s["grade"]
        bits.append(g)
    if s.get("duration_min") is not None:
        bits.append(f"{s['duration_min']:g}m")
    if s.get("max_hold") is not None:
        bits.append(f"Hold #{s['max_hold']}")
    if s.get("moves") is not None:
        bits.append(f"{s['moves']} moves")
    if s.get("tries") is not None:
        bits.append(f"{s['tries']} tries")
    if s.get("outcome"):
        bits.append(f"({s['outcome']})")
    head = f"S{s['set_num']}: {' '.join(bits)}".strip() if bits else f"S{s['set_num']}"
    return f"{head} — {s['comment']}" if s.get("comment") else head


def _derive_grades_summary(set_logs: list[dict[str, Any]]) -> str:
    parts: list[str] = []
    for s in set_logs:
        g = s.get("grade") or ""
        if s.get("secondary_grade"):
            g = f"{g} / {s['secondary_grade']}" if g else s["secondary_grade"]
        out = s.get("outcome") or ""
        if g and out:
            parts.append(f"S{s['set_num']}: {g} ({out})")
        elif g:
            parts.append(f"S{s['set_num']}: {g}")
        elif out:
            parts.append(f"S{s['set_num']}: {out}")
    return " · ".join(parts)


def _format_structured_climbing_notes(
    item: dict[str, Any],
    drill_label: str,
    set_logs: list[dict[str, Any]],
    sets_count: int | None,
    arc_minutes: float | None,
) -> str:
    raw = str(item.get("notes") or "").strip()
    if raw.startswith("[") and not set_logs:
        return raw
    parts: list[str] = []
    if drill_label:
        parts.append(drill_label)
    loc = str(item.get("location_style") or "").strip()
    if loc and loc not in parts:
        parts.append(loc)
    rest_min = _opt_float(item.get("rest_min"))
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
    prefix = f"[{' · '.join(parts)}]" if parts else ""
    set_str = " | ".join(_format_set_line(s) for s in set_logs) if set_logs else ""
    body_parts = [p for p in [prefix, set_str, raw] if p]
    return "\n".join(body_parts) if (prefix and set_str) else " ".join(body_parts)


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


def _resolve_pwa_external_id(entry_id: str) -> str:
    clean = str(entry_id or "").strip()
    if clean.startswith(("pwa-", "notes-", "finger-", "web-")):
        return clean
    return f"pwa-{clean}"


def parse_pwa_payload(payload: dict[str, Any] | list[dict[str, Any]]) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """Convert exported PWA JSON payload into (finger_rows, climbing_rows)."""
    entries: list[dict[str, Any]]
    if isinstance(payload, list):
        entries = payload
    elif isinstance(payload, dict) and (
        "entries" in payload
        or "deleted_ids" in payload
        or "deleted_entries" in payload
        or "daily_checkins" in payload
    ):
        raw_entries = payload.get("entries")
        entries = raw_entries if isinstance(raw_entries, list) else []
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
            impl = str(item.get("implement") or "").strip().lower()
            if impl == "block" and "[block]" not in notes.lower():
                notes = f"[block] {notes}".strip()
            elif impl == "hangboard" and "[hangboard]" not in notes.lower():
                notes = f"[hangboard] {notes}".strip()
            fs = _opt_int(item.get("feeling_strong"))
            finger_rows.append(
                {
                    "external_id": _resolve_pwa_external_id(entry_id),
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

            set_logs = _normalize_set_logs(item.get("set_logs") or item.get("sets_json"))
            sets_count = _opt_int(item.get("sets_count")) or (len(set_logs) if set_logs else None)
            arc_minutes = _opt_float(item.get("arc_minutes"))
            if arc_minutes is None and str(drill_id or "") in ("arc", "endurance_circles", "continuous_endurance"):
                set_durs = [s["duration_min"] for s in set_logs if s.get("duration_min") is not None]
                if set_durs:
                    arc_minutes = round(sum(set_durs), 1)
            max_hold = _opt_int(item.get("green_circuit_max_hold"))
            if max_hold is None:
                set_holds = [s["max_hold"] for s in set_logs if s.get("max_hold") is not None]
                if set_holds:
                    max_hold = max(set_holds)
            grades_summary = str(item.get("grades_summary") or "").strip()
            if not grades_summary and set_logs:
                grades_summary = _derive_grades_summary(set_logs)

            notes = _format_structured_climbing_notes(item, drill_label, set_logs, sets_count, arc_minutes)
            fs = _opt_int(item.get("feeling_strong"))
            climbing_rows.append(
                {
                    "external_id": _resolve_pwa_external_id(entry_id),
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
                    "sets_count": sets_count,
                    "rest_min": _opt_float(item.get("rest_min")),
                    "adherence_status": item.get("adherence_status") or None,
                    "deviation_reason": item.get("deviation_reason") or None,
                    "primary_limiter": None,
                    "arc_minutes": arc_minutes,
                    "green_circuit_max_hold": max_hold,
                    "grades_summary": grades_summary,
                    "sets_json": json.dumps(set_logs, ensure_ascii=False) if set_logs else None,
                    "raw_notes": notes,
                }
            )

    return finger_rows, climbing_rows


def _extract_raw_pwa_entries(payload: Any) -> list[dict[str, Any]]:
    if isinstance(payload, list):
        return [x for x in payload if isinstance(x, dict)]
    if isinstance(payload, dict):
        if isinstance(payload.get("entries"), list):
            return [x for x in payload["entries"] if isinstance(x, dict)]
        if "type" in payload:
            return [payload]
    return []


def extract_pwa_deletions(payload: Any) -> list[dict[str, str]]:
    """Normalize tombstone deletion records from a PWA payload or direct deletion list."""
    raw_items: list[Any] = []
    if isinstance(payload, list):
        raw_items = payload
    elif isinstance(payload, dict):
        if isinstance(payload.get("deleted_entries"), list):
            raw_items.extend(payload["deleted_entries"])
        if isinstance(payload.get("deleted_ids"), list):
            raw_items.extend(payload["deleted_ids"])

    now_iso = utc_now_iso()
    by_ext: dict[str, dict[str, str]] = {}
    for item in raw_items:
        if isinstance(item, str):
            raw_id = item.strip()
            del_at = now_iso
        elif isinstance(item, dict):
            raw_id = str(item.get("id") or item.get("external_id") or "").strip()
            del_at = str(item.get("deleted_at") or "").strip() or now_iso
        else:
            continue
        if not raw_id:
            continue
        ext_id = raw_id if raw_id.startswith("pwa-") else f"pwa-{raw_id}"
        raw_short = raw_id[4:] if raw_id.startswith("pwa-") else raw_id
        prev = by_ext.get(ext_id)
        if prev is None or del_at > prev["deleted_at"]:
            by_ext[ext_id] = {
                "external_id": ext_id,
                "raw_short": raw_short,
                "deleted_at": del_at,
            }
    return list(by_ext.values())


def _reconcile_program_sessions_for_dates(conn: sqlite3.Connection, dates: set[str]) -> None:
    """Recompute planned/completed/modified status on program dates affected by deletions."""
    for sess_date in sorted(dates):
        if not sess_date:
            continue
        c_rows = conn.execute(
            "SELECT adherence_status FROM climbing_sessions WHERE date = ?", (sess_date,)
        ).fetchall()
        f_rows = conn.execute(
            "SELECT adherence_status FROM finger_sessions WHERE date = ?", (sess_date,)
        ).fetchall()
        remaining = [*c_rows, *f_rows]
        if not remaining:
            conn.execute(
                "UPDATE program_sessions SET status = 'planned' WHERE date = ? AND status IN ('completed', 'modified')",
                (sess_date,),
            )
        elif any(str(r["adherence_status"] or "") in ("modified", "changed") for r in remaining):
            conn.execute(
                "UPDATE program_sessions SET status = 'modified' WHERE date = ? AND status IN ('planned', 'completed')",
                (sess_date,),
            )
        else:
            conn.execute(
                "UPDATE program_sessions SET status = 'completed' WHERE date = ? AND status IN ('planned', 'modified')",
                (sess_date,),
            )


def apply_pwa_deletions(conn: sqlite3.Connection, payload: Any) -> dict[str, int]:
    """Record PWA deletion tombstones, delete matching DB rows, and reconcile program dates."""
    deletions = extract_pwa_deletions(payload)
    if not deletions:
        return {"finger_deleted": 0, "climbing_deleted": 0}

    affected_dates: set[str] = set()
    finger_deleted = 0
    climbing_deleted = 0

    for d in deletions:
        ext_id = d["external_id"]
        raw_short = d["raw_short"]
        conn.execute(
            """
            INSERT INTO deleted_pwa_sessions (external_id, deleted_at)
            VALUES (?, ?)
            ON CONFLICT(external_id) DO UPDATE SET
                deleted_at = CASE
                    WHEN excluded.deleted_at > deleted_pwa_sessions.deleted_at THEN excluded.deleted_at
                    ELSE deleted_pwa_sessions.deleted_at
                END
            """,
            (ext_id, d["deleted_at"]),
        )
        for row in conn.execute(
            "SELECT date FROM finger_sessions WHERE external_id IN (?, ?) AND source = 'iphone_pwa'",
            (ext_id, raw_short),
        ).fetchall():
            affected_dates.add(str(row["date"]))
        for row in conn.execute(
            "SELECT date FROM climbing_sessions WHERE external_id IN (?, ?) AND source = 'iphone_pwa'",
            (ext_id, raw_short),
        ).fetchall():
            affected_dates.add(str(row["date"]))

        cur_f = conn.execute(
            "DELETE FROM finger_sessions WHERE external_id IN (?, ?) AND source = 'iphone_pwa'",
            (ext_id, raw_short),
        )
        cur_c = conn.execute(
            "DELETE FROM climbing_sessions WHERE external_id IN (?, ?) AND source = 'iphone_pwa'",
            (ext_id, raw_short),
        )
        finger_deleted += cur_f.rowcount
        climbing_deleted += cur_c.rowcount

    _reconcile_program_sessions_for_dates(conn, affected_dates)
    return {"finger_deleted": finger_deleted, "climbing_deleted": climbing_deleted}


def filter_out_tombstoned_pwa_rows(
    conn: sqlite3.Connection,
    finger_rows: list[dict[str, Any]],
    climbing_rows: list[dict[str, Any]],
    entries: list[dict[str, Any]],
) -> tuple[list[dict[str, Any]], list[dict[str, Any]], list[dict[str, Any]]]:
    """Skip tombstoned entries unless a newer updated_at/created_at resurrects the ID."""
    tombstones = {
        r["external_id"]: r["deleted_at"]
        for r in conn.execute("SELECT external_id, deleted_at FROM deleted_pwa_sessions").fetchall()
    }
    if not tombstones:
        return finger_rows, climbing_rows, entries

    entry_ts: dict[str, str] = {}
    for item in entries:
        raw_id = str(item.get("id") or "").strip()
        if not raw_id:
            continue
        ext_id = raw_id if raw_id.startswith("pwa-") else f"pwa-{raw_id}"
        ts = str(item.get("updated_at") or item.get("created_at") or "").strip()
        entry_ts[ext_id] = ts

    resurrected: set[str] = set()
    blocked: set[str] = set()
    for ext_id, deleted_at in tombstones.items():
        if ext_id in entry_ts:
            ts = entry_ts[ext_id]
            if ts and ts > deleted_at:
                resurrected.add(ext_id)
            else:
                blocked.add(ext_id)

    for ext_id in resurrected:
        conn.execute("DELETE FROM deleted_pwa_sessions WHERE external_id = ?", (ext_id,))

    filtered_f = [r for r in finger_rows if r["external_id"] not in blocked]
    filtered_c = [r for r in climbing_rows if r["external_id"] not in blocked]
    filtered_entries = [
        item
        for item in entries
        if _resolve_pwa_external_id(str(item.get("id") or "")) not in blocked
    ]
    return filtered_f, filtered_c, filtered_entries


def mark_matching_program_sessions(conn: sqlite3.Connection, entries: list[dict[str, Any]]) -> None:
    """Update program_sessions status when single or multi-block climbing/finger sessions are logged."""
    by_date: dict[str, list[dict[str, Any]]] = {}
    for item in entries:
        sess_date = str(item.get("date") or "")[:10]
        if sess_date:
            by_date.setdefault(sess_date, []).append(item)

    for sess_date, day_entries in by_date.items():
        prog_rows = conn.execute(
            "SELECT id, session_type, include_finger, status FROM program_sessions WHERE date = ?",
            (sess_date,),
        ).fetchall()
        climb_entries = [e for e in day_entries if str(e.get("type") or "") == "climbing"]
        finger_entries = [e for e in day_entries if str(e.get("type") or "") == "finger"]
        has_explicit_modified = any(
            str(e.get("adherence_status") or "planned").strip().lower() in ("modified", "changed")
            for e in day_entries
        )

        for pr in prog_rows:
            cur_status = str(pr["status"] or "planned")
            planned_stype = str(pr["session_type"] or "").strip().lower()
            inc_finger = int(pr["include_finger"] or 0)

            if climb_entries:
                matched_pillar = any(
                    str(e.get("session_type") or "").strip().lower() == planned_stype
                    for e in climb_entries
                )
                extra_hard_blocks = len(
                    [e for e in climb_entries if str(e.get("session_type") or "").lower() != "conditioning"]
                ) > 1
                if has_explicit_modified or not matched_pillar or extra_hard_blocks:
                    if cur_status in ("planned", "completed"):
                        conn.execute(
                            "UPDATE program_sessions SET status = 'modified' WHERE id = ?",
                            (pr["id"],),
                        )
                elif cur_status == "planned":
                    conn.execute(
                        "UPDATE program_sessions SET status = 'completed' WHERE id = ?",
                        (pr["id"],),
                    )
            elif finger_entries:
                if has_explicit_modified:
                    if cur_status in ("planned", "completed"):
                        conn.execute(
                            "UPDATE program_sessions SET status = 'modified' WHERE id = ?",
                            (pr["id"],),
                        )
                elif inc_finger == 1 and cur_status == "planned":
                    conn.execute(
                        "UPDATE program_sessions SET status = 'completed' WHERE id = ?",
                        (pr["id"],),
                    )


def parse_daily_checkins_payload(payload: Any) -> list[dict[str, Any]]:
    """Extract normalized daily morning check-in rows from PWA JSON exports or standalone payloads."""
    raw_items: list[Any] = []
    if isinstance(payload, list):
        raw_items = [x for x in payload if isinstance(x, dict) and ("sleep_feeling" in x or "forearm_feeling" in x)]
    elif isinstance(payload, dict):
        if isinstance(payload.get("daily_checkins"), list):
            raw_items = payload["daily_checkins"]
        elif payload.get("schema") == "climblog-checkin-v1" and payload.get("date"):
            raw_items = [payload]

    out: list[dict[str, Any]] = []
    now_iso = utc_now_iso()
    for item in raw_items:
        if not isinstance(item, dict):
            continue
        raw_date = str(item.get("date") or "").strip()[:10]
        if not raw_date:
            continue
        sleep_f = normalize_sleep_feeling(item.get("sleep_feeling"))
        forearm_f = normalize_forearm_feeling(item.get("forearm_feeling"))
        notes = str(item.get("notes") or "").strip()
        if sleep_f is None and forearm_f is None and not notes:
            continue
        out.append(
            {
                "date": raw_date,
                "sleep_feeling": sleep_f,
                "forearm_feeling": forearm_f,
                "notes": notes,
                "source": str(item.get("source") or "iphone_pwa").strip() or "iphone_pwa",
                "updated_at": str(item.get("updated_at") or "").strip() or now_iso,
            }
        )
    return out


def parse_pwa_json_file(path: Path | str) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    data = json.loads(Path(path).read_text(encoding="utf-8"))
    return parse_pwa_payload(data)
