"""Sports-science analytics: %BW finger loads, Bevel sleep score & 60d baselines, Feeling Strong, & Program."""

from __future__ import annotations

import json
import math
import re
import sqlite3
from copy import deepcopy
from datetime import date, datetime, timedelta
from typing import Any
from zoneinfo import ZoneInfo

from app.db import get_setting, set_setting

DEFAULT_TRAVEL_MODE_CONFIG: dict[str, Any] = {
    "enabled": False,
    "destination": "",
    "international_arrival_date": None,
    "timezone_shift_hours": 0,
    "equipment": {
        "portable_finger_block": True,
        "boulder_wall": True,
        "moonboard_or_system_board": False,
        "rope_lead_or_tr": False,
        "auto_belay": False,
        "spray_wall": False,
        "pullup_bar_or_hangboard": True,
    },
}

DEFAULT_CLIMBING_HOLIDAY_CONFIG: dict[str, Any] = {
    "thecrag_url": "",
    "location": "",
    "start_date": "",
    "end_date": "",
    "climbing_rhythm": "two_on_one_off",
    "stay_days": None,
    "effective_climbing_days": 5,
    "jetlag_on_arrival": False,
    "target_onsight_grade": "6a+–6b+",
    "target_redpoint_grade": "6c–7a+",
    "route_styles": ["Steep Tufas & Jugs", "Long Sustained Pitches (30m+)"],
    "trip_focus": "balanced",
    "climate_conditions": "mild",
    "has_portable_block": True,
    "extra_notes": "",
    "last_conversation_id": None,
}

VALID_CLIMBING_RHYTHMS = ("two_on_one_off", "every_day_light", "one_on_one_off", "ai_paces")

PE_DRILLS = {
    "double_laps",
    "spray_circuit",
    "routes_2x4",
    "boulder_4x4_bible",
    "boulder_4x4_horst",
    "foot_on_campus",
    "linked_boulder_circuit",
}

HYPERTROPHY_FINGER_PROTOCOLS = {
    "dynamic_finger_curls",
    "density_hangs",
    "repeaters_7_3",
}


def _sanitize_iso_date(val: Any, min_year: int = 2020, max_year: int = 2100) -> str | None:
    """Parse an ISO YYYY-MM-DD date and reject corrupted/intermediate years (e.g. 0026-01-08)."""
    s = str(val or "").strip()
    if not s:
        return None
    try:
        d = date.fromisoformat(s[:10])
    except ValueError:
        return None
    if not (min_year <= d.year <= max_year):
        return None
    return d.isoformat()


def compute_holiday_stay_and_climbing_days(
    start_date: str,
    end_date: str,
    climbing_rhythm: str,
    fallback_days: int = 5,
) -> tuple[int | None, int]:
    """Derive total stay length and estimated climbing days from dates and selected rhythm."""
    s_clean = _sanitize_iso_date(start_date)
    e_clean = _sanitize_iso_date(end_date)
    if s_clean and e_clean:
        try:
            sd = date.fromisoformat(s_clean)
            ed = date.fromisoformat(e_clean)
            if ed >= sd:
                stay_days = max(1, min(60, (ed - sd).days + 1))
                if climbing_rhythm == "every_day_light":
                    eff = stay_days
                elif climbing_rhythm == "one_on_one_off":
                    eff = max(1, math.ceil(stay_days / 2))
                elif climbing_rhythm == "ai_paces":
                    eff = max(1, round(stay_days * 0.68))
                else:
                    eff = max(1, math.ceil(stay_days * 2 / 3))
                return stay_days, min(stay_days, eff)
        except ValueError:
            pass
    return None, max(1, min(30, int(fallback_days or 5)))


FINGER_SUBSTITUTE_DRILLS = {"moonboard", "prepared_limit", "max_bouldering", "lockoff_tension"}


def get_travel_mode_config(conn: sqlite3.Connection) -> dict[str, Any]:
    cfg = deepcopy(DEFAULT_TRAVEL_MODE_CONFIG)
    raw = get_setting(conn, "travel_mode_config", "")
    if raw:
        try:
            loaded = json.loads(raw)
            if isinstance(loaded, dict):
                cfg["enabled"] = bool(loaded.get("enabled", False))
                cfg["destination"] = str(loaded.get("destination") or "")
                cfg["international_arrival_date"] = _sanitize_iso_date(
                    loaded.get("international_arrival_date")
                )
                try:
                    cfg["timezone_shift_hours"] = int(loaded.get("timezone_shift_hours") or 0)
                except (TypeError, ValueError):
                    cfg["timezone_shift_hours"] = 0
                eq = loaded.get("equipment")
                if isinstance(eq, dict):
                    for k in cfg["equipment"]:
                        if k in eq:
                            cfg["equipment"][k] = bool(eq[k])
        except json.JSONDecodeError:
            pass
    return cfg


def save_travel_mode_config(conn: sqlite3.Connection, payload: dict[str, Any]) -> dict[str, Any]:
    cur = get_travel_mode_config(conn)
    if "enabled" in payload:
        cur["enabled"] = bool(payload["enabled"])
    if "destination" in payload:
        cur["destination"] = str(payload.get("destination") or "").strip()
    if "international_arrival_date" in payload:
        cur["international_arrival_date"] = _sanitize_iso_date(
            payload.get("international_arrival_date")
        )
    if "timezone_shift_hours" in payload:
        try:
            cur["timezone_shift_hours"] = max(0, min(14, int(payload.get("timezone_shift_hours") or 0)))
        except (TypeError, ValueError):
            cur["timezone_shift_hours"] = 0
    if isinstance(payload.get("equipment"), dict):
        for k in cur["equipment"]:
            if k in payload["equipment"]:
                cur["equipment"][k] = bool(payload["equipment"][k])
    set_setting(conn, "travel_mode_config", json.dumps(cur))
    return cur


def _format_holiday_goal_memory(cfg: dict[str, Any]) -> str:
    loc = str(cfg.get("location") or "").strip() or "Climbing Holiday"
    s = cfg.get("start_date") or ""
    e = cfg.get("end_date") or ""
    date_part = f"{s} to {e}" if (s and e) else s
    rhythm_labels = {
        "two_on_one_off": "2 days on / 1 rest",
        "every_day_light": "every day light pacing",
        "one_on_one_off": "1 day on / 1 rest",
        "ai_paces": "AI-paced rest days",
    }
    rhythm_txt = rhythm_labels.get(str(cfg.get("climbing_rhythm") or "two_on_one_off"), "2 days on / 1 rest")
    styles = ", ".join(cfg.get("route_styles") or [])
    parts = [f"Target Climbing Holiday: {loc} ({date_part})"]
    if cfg.get("stay_days"):
        parts.append(f"{cfg['stay_days']}d stay · {cfg['effective_climbing_days']}d climbing ({rhythm_txt})")
    if cfg.get("target_onsight_grade") or cfg.get("target_redpoint_grade"):
        parts.append(f"OS {cfg.get('target_onsight_grade') or '?'} / RP {cfg.get('target_redpoint_grade') or '?'}")
    if styles:
        parts.append(f"Target styles: {styles}")
    return " · ".join(parts)


def sync_holiday_goal_memory(conn: sqlite3.Connection, cfg: dict[str, Any]) -> None:
    """Keep coach_memory category='goal' dynamically synced to the active Climbing Holiday."""
    start_clean = _sanitize_iso_date(cfg.get("start_date"))
    conn.execute("UPDATE coach_memory SET active = 0 WHERE category = 'goal'")
    if not start_clean:
        return
    content = _format_holiday_goal_memory(cfg)
    existing = conn.execute(
        "SELECT id FROM coach_memory WHERE category = 'goal' ORDER BY id DESC LIMIT 1"
    ).fetchone()
    if existing:
        conn.execute(
            "UPDATE coach_memory SET content = ?, active = 1 WHERE id = ?",
            (content, existing["id"]),
        )
    else:
        conn.execute(
            "INSERT INTO coach_memory (category, content, created_at, active) VALUES ('goal', ?, ?, 1)",
            (content, datetime.utcnow().replace(microsecond=0).isoformat() + "+00:00"),
        )


def get_climbing_holiday_config(conn: sqlite3.Connection) -> dict[str, Any]:
    cfg = deepcopy(DEFAULT_CLIMBING_HOLIDAY_CONFIG)
    raw = get_setting(conn, "climbing_holiday_config", "")
    if raw:
        try:
            loaded = json.loads(raw)
            if isinstance(loaded, dict):
                for k, default_v in DEFAULT_CLIMBING_HOLIDAY_CONFIG.items():
                    if k in loaded and loaded[k] is not None:
                        if k == "effective_climbing_days":
                            try:
                                cfg[k] = max(1, min(30, int(loaded[k])))
                            except (TypeError, ValueError):
                                cfg[k] = default_v
                        elif k == "stay_days":
                            try:
                                cfg[k] = int(loaded[k]) if loaded[k] else None
                            except (TypeError, ValueError):
                                cfg[k] = None
                        elif k == "climbing_rhythm":
                            val = str(loaded[k]).strip()
                            cfg[k] = val if val in VALID_CLIMBING_RHYTHMS else "two_on_one_off"
                        elif k in ("start_date", "end_date"):
                            cfg[k] = _sanitize_iso_date(loaded[k]) or ""
                        elif k == "route_styles" and isinstance(loaded[k], list):
                            cfg[k] = [str(x).strip() for x in loaded[k] if str(x).strip()]
                        elif k in ("jetlag_on_arrival", "has_portable_block"):
                            cfg[k] = bool(loaded[k])
                        elif k == "last_conversation_id":
                            try:
                                cfg[k] = int(loaded[k]) if loaded[k] else None
                            except (TypeError, ValueError):
                                cfg[k] = None
                        else:
                            cfg[k] = str(loaded[k])
        except json.JSONDecodeError:
            pass
    stay_days, eff_days = compute_holiday_stay_and_climbing_days(
        cfg.get("start_date", ""),
        cfg.get("end_date", ""),
        cfg.get("climbing_rhythm", "two_on_one_off"),
        cfg.get("effective_climbing_days", 5),
    )
    cfg["stay_days"] = stay_days
    cfg["effective_climbing_days"] = eff_days
    return cfg


def save_climbing_holiday_config(conn: sqlite3.Connection, payload: dict[str, Any]) -> dict[str, Any]:
    cur = get_climbing_holiday_config(conn)
    for k in (
        "thecrag_url",
        "location",
        "target_onsight_grade",
        "target_redpoint_grade",
        "trip_focus",
        "climate_conditions",
        "extra_notes",
    ):
        if k in payload and payload[k] is not None:
            cur[k] = str(payload[k]).strip()
    if "start_date" in payload:
        cur["start_date"] = _sanitize_iso_date(payload.get("start_date")) or ""
    if "end_date" in payload:
        cur["end_date"] = _sanitize_iso_date(payload.get("end_date")) or ""
    if "climbing_rhythm" in payload and payload["climbing_rhythm"] is not None:
        r_val = str(payload["climbing_rhythm"]).strip()
        cur["climbing_rhythm"] = r_val if r_val in VALID_CLIMBING_RHYTHMS else "two_on_one_off"
    if cur["trip_focus"] not in ("onsight_volume", "balanced", "redpoint_project"):
        cur["trip_focus"] = "balanced"
    if cur["climate_conditions"] not in ("hot_humid", "mild", "cool_crisp"):
        cur["climate_conditions"] = "mild"
    if "effective_climbing_days" in payload and payload["effective_climbing_days"] is not None:
        try:
            cur["effective_climbing_days"] = max(1, min(30, int(payload["effective_climbing_days"])))
        except (TypeError, ValueError):
            pass
    if "route_styles" in payload and isinstance(payload["route_styles"], list):
        cur["route_styles"] = [str(x).strip() for x in payload["route_styles"] if str(x).strip()]
    if "jetlag_on_arrival" in payload:
        cur["jetlag_on_arrival"] = bool(payload["jetlag_on_arrival"])
    if "has_portable_block" in payload:
        cur["has_portable_block"] = bool(payload["has_portable_block"])
    if "last_conversation_id" in payload:
        try:
            cur["last_conversation_id"] = int(payload["last_conversation_id"]) if payload["last_conversation_id"] else None
        except (TypeError, ValueError):
            cur["last_conversation_id"] = None

    stay_days, eff_days = compute_holiday_stay_and_climbing_days(
        cur.get("start_date", ""),
        cur.get("end_date", ""),
        cur.get("climbing_rhythm", "two_on_one_off"),
        cur.get("effective_climbing_days", 5),
    )
    cur["stay_days"] = stay_days
    cur["effective_climbing_days"] = eff_days
    set_setting(conn, "climbing_holiday_config", json.dumps(cur))
    if "start_date" in payload or "end_date" in payload or "location" in payload or "climbing_rhythm" in payload or "route_styles" in payload:
        sync_holiday_goal_memory(conn, cur)
    return cur


def _tz_offset_hours(tz_str: str | None, on_date: str | None = None) -> float | None:
    if not tz_str:
        return None
    s = str(tz_str).strip()
    m = re.match(r"^([+-])(\d{2}):?(\d{2})$", s)
    if m:
        sign = 1.0 if m.group(1) == "+" else -1.0
        return sign * (int(m.group(2)) + int(m.group(3)) / 60.0)
    try:
        tz = ZoneInfo(s)
        d = date.fromisoformat((on_date or date.today().isoformat())[:10])
        dt = datetime(d.year, d.month, d.day, 12, 0, tzinfo=tz)
        off = dt.utcoffset()
        return off.total_seconds() / 3600.0 if off is not None else None
    except Exception:
        return None


def _conditioning_addon_for_session(ps: dict[str, Any], jetlag_active: bool) -> dict[str, str]:
    stype = str(ps.get("session_type") or "Endurance")
    if ps.get("is_deload") or jetlag_active:
        return {
            "drill_id": "active_recovery_stretching",
            "label": "Hip/Thoracic Flow + Evening Stretch & Nasal Breathing",
            "duration_min": "15–20 min",
            "reason": "Down-regulates stress and restores range of motion during de-load or jet-lag recovery.",
        }
    if stype == "Power Endurance":
        return {
            "drill_id": "climbing_core_tension",
            "label": "Core Tension + Forearm Extensor Reset",
            "duration_min": "12–15 min",
            "reason": "Reinforces steep body tension and balances heavy gripping after pumped route sets.",
        }
    if stype == "Strength":
        return {
            "drill_id": "shoulder_scapular_stability",
            "label": "Scapular Pulls, Rotator Cuff & Push Balance",
            "duration_min": "15 min",
            "reason": "Supports lock-off stability and offsets intense pulling volume.",
        }
    if stype == "Conditioning":
        return {
            "drill_id": str(ps.get("drill_type") or "hip_thoracic_mobility"),
            "label": "Dedicated Mobility & Antagonist Session",
            "duration_min": "20–30 min",
            "reason": "Keeps hips, thoracic spine, elbows, and shoulders resilient between climbing blocks.",
        }
    return {
        "drill_id": "forearm_antagonist_prehab",
        "label": "Forearm Extensors + Hip/Thoracic Mobility",
        "duration_min": "10–15 min",
        "reason": "Pairs smoothly with low-pump ARC to protect elbows and open hips for high steps.",
    }


def _recommend_travel_swaps(
    ps: dict[str, Any],
    travel_cfg: dict[str, Any],
    finger_priority: dict[str, Any],
    jetlag_status: dict[str, Any],
) -> list[dict[str, Any]]:
    eq = travel_cfg.get("equipment") or {}
    has_block = bool(eq.get("portable_finger_block", True))
    has_boulder = bool(eq.get("boulder_wall", True))
    has_board = bool(eq.get("moonboard_or_system_board", False))
    has_rope = bool(eq.get("rope_lead_or_tr", False))
    has_auto = bool(eq.get("auto_belay", False))
    has_spray = bool(eq.get("spray_wall", False))
    has_hang = bool(eq.get("pullup_bar_or_hangboard", True))

    stype = str(ps.get("session_type") or "Endurance")
    drill = str(ps.get("drill_type") or "arc")
    finger_urgent = finger_priority.get("status") in ("due_soon", "overdue")
    swaps: list[dict[str, Any]] = []

    if stype == "Endurance":
        needs_spray_or_auto = drill in ("arc", "continuous_endurance", "moves_300") and not (has_spray or has_auto)
        if needs_spray_or_auto or not travel_cfg.get("enabled"):
            if has_boulder:
                swaps.append({
                    "id": f"{ps['id']}-swap-updown",
                    "label": "Up-Down Easy Boulder Loops (ARC Substitute)",
                    "session_type": "Endurance",
                    "drill_type": "continuous_endurance",
                    "rope_mode": "Boulder",
                    "dose_summary": "Pick 3–4 easy V0–V2 boulders; climb up & downclimb 60–90s on / 30–40s walk-off for 2 × 15–18 min (8m rest), keeping Pump ≤ 3–4/10.",
                    "why_it_fits": "Gives the same forearm aerobic blood-flow stimulus when no Spray Wall or Auto-Belay is available.",
                    "preserves_finger_stimulus": False,
                })
                swaps.append({
                    "id": f"{ps['id']}-swap-traverse",
                    "label": "Perimeter Boulder Traverse Circles",
                    "session_type": "Endurance",
                    "drill_type": "endurance_circles",
                    "rope_mode": "Traverse",
                    "dose_summary": "4–5 × 5 min continuous easy horizontal loops, 2m rest, quiet feet & Pump ≤ 3–4/10.",
                    "why_it_fits": "Works on almost any gym wall with zero partner or auto-belay required.",
                    "preserves_finger_stimulus": False,
                })
            if has_rope:
                swaps.append({
                    "id": f"{ps['id']}-swap-mileage",
                    "label": "Easy Single-Pitch Route Mileage",
                    "session_type": "Endurance",
                    "drill_type": "easy_mileage",
                    "rope_mode": "Lead",
                    "dose_summary": "5–6 relaxed single pitches 3 grades below max with 30s shakeouts, Pump ≤ 4/10.",
                    "why_it_fits": "Maintains outdoor-specific clipping rhythm and pacing at a rope gym.",
                    "preserves_finger_stimulus": False,
                })
        if not has_boulder and not has_rope and not has_auto and not has_spray:
            swaps.append({
                "id": f"{ps['id']}-swap-hotel",
                "label": ("Portable Pickup Block P1 + " if has_block else "") + "25m Hip/Thoracic Yoga & Core Flow",
                "session_type": "Conditioning",
                "drill_type": "hip_thoracic_mobility",
                "rope_mode": "Rest Day / Hotel",
                "dose_summary": (
                    "P1: 3×3 crisp 10mm pickups (RIR 2–3, 3.5m rest) · P3: 20m hip/thoracic flow + evening stretch."
                    if has_block
                    else "20–25m dynamic hip/thoracic flow + 10m forearm extensors & slow nasal breathing."
                ),
                "why_it_fits": "Protects finger strength & mobility when you have no gym access while traveling.",
                "preserves_finger_stimulus": has_block,
            })

    elif stype == "Power Endurance":
        if jetlag_status.get("phase") == "acute":
            swaps.append({
                "id": f"{ps['id']}-swap-jetlag-downshift",
                "label": "Jet-Lag Recovery Downshift (Easy Loops + Stretch)",
                "session_type": "Endurance",
                "drill_type": "easy_mileage" if has_rope else "continuous_endurance",
                "rope_mode": "Lead" if has_rope else ("Boulder" if has_boulder else "Rest Day / Hotel"),
                "dose_summary": "Swap heavy PE during acute jet-lag (Days 1–3) for 30–40 min easy climbing (Pump ≤ 3–4/10) + 15m evening static stretch.",
                "why_it_fits": f"Respects Day {jetlag_status.get('day_index')}/7 of international jet-lag recovery without digging a fatigue hole.",
                "preserves_finger_stimulus": False,
            })
        if has_boulder and (not has_rope or not has_spray or not travel_cfg.get("enabled")):
            swaps.append({
                "id": f"{ps['id']}-swap-4x4",
                "label": "Timed Boulder 4×4 (1-Min Starts)",
                "session_type": "Power Endurance",
                "drill_type": "boulder_4x4_horst",
                "rope_mode": "Boulder",
                "dose_summary": "4 boulders 2–3 V-grades below max; 1-min starts × 4 reps, 4m full rest between boulders (trim to 3 boulders if jet-lagged).",
                "why_it_fits": "Replaces rope Double Laps cleanly at a boulder-only travel gym with zero belay partner needed.",
                "preserves_finger_stimulus": False,
            })
            swaps.append({
                "id": f"{ps['id']}-swap-circuit20",
                "label": "15–20 Move Linked Boulder Circuit",
                "session_type": "Power Endurance",
                "drill_type": "circuit_15_20",
                "rope_mode": "Boulder",
                "dose_summary": "4 × 15–20 linked steep moves (Pump 7–8/10), strict 4m rest between sets.",
                "why_it_fits": "Simulates a sustained sport-route crux section on any steep boulder wall.",
                "preserves_finger_stimulus": False,
            })
        if not has_boulder and not has_rope:
            swaps.append({
                "id": f"{ps['id']}-swap-hotel-pe",
                "label": "Hotel Core Tension + Forearm Antagonists",
                "session_type": "Conditioning",
                "drill_type": "climbing_core_tension",
                "rope_mode": "Floor / Mat",
                "dose_summary": (
                    "Light 7:3 block/hang repeaters (2–3 sets, avoid max pump if jet-lagged) + 15m hollow-body & posterior-chain tension."
                    if (has_block or has_hang)
                    else "15m climbing core tension + 10m forearm extensors & static stretch."
                ),
                "why_it_fits": "Keeps tension & connective tissue active with no climbing wall available.",
                "preserves_finger_stimulus": bool(has_block or has_hang),
            })

    elif stype == "Strength":
        if has_board:
            swaps.append({
                "id": f"{ps['id']}-swap-board",
                "label": "MoonBoard / System Board Strength (Finger Substitute)",
                "session_type": "Strength",
                "drill_type": "moonboard",
                "rope_mode": "MoonBoard",
                "dose_summary": "6–8 crisp tries across 2–3 benchmarks, full 4–5m rests. Stop immediately when snap drops.",
                "why_it_fits": "Counts as a full high-recruitment finger stimulus when you don't have a pickup block.",
                "preserves_finger_stimulus": True,
            })
        if has_boulder:
            swaps.append({
                "id": f"{ps['id']}-swap-limit",
                "label": "Prepared Limit Bouldering (Small-Edge Focus)",
                "session_type": "Strength",
                "drill_type": "prepared_limit",
                "rope_mode": "Boulder",
                "dose_summary": "2–3 hard 4–6 move problems on crisp edges, 8–10 total quality tries, ≥4m rest.",
                "why_it_fits": "Preserves maximum finger recruitment & steep tension on travel boulders.",
                "preserves_finger_stimulus": True,
            })
        if not has_boulder and not has_board:
            swaps.append({
                "id": f"{ps['id']}-swap-hotel-str",
                "label": ("Portable Block Max-Recruitment + " if has_block else "") + "Scapular & Core Stability",
                "session_type": "Conditioning",
                "drill_type": "shoulder_scapular_stability",
                "rope_mode": "Floor / Mat",
                "dose_summary": (
                    "P1: 3×3–4 @ 10mm pickup block (RIR 2, 4m rest) + P3: scapular pulls, cuff & push balance (15m)."
                    if has_block
                    else "3×8–10 scapular pulls/push-ups + core tension to maintain pulling readiness."
                ),
                "why_it_fits": "Safeguards top-end strength and shoulder balance during gym-free travel.",
                "preserves_finger_stimulus": has_block,
            })

    # If finger detraining window is urgent and user lacks a portable block, suggest a board/hang substitute first
    if (ps.get("include_finger") or finger_urgent) and not has_block:
        if has_board and not any(s["drill_type"] == "moonboard" for s in swaps):
            swaps.insert(0, {
                "id": f"{ps['id']}-swap-finger-board",
                "label": "Finger Maintenance via MoonBoard / System Board",
                "session_type": "Strength",
                "drill_type": "moonboard",
                "rope_mode": "MoonBoard",
                "dose_summary": "6 crisp tries on 2 small-edge problems (4–5m rest) while fresh to reset your 7-day finger clock.",
                "why_it_fits": "Protects finger strength without needing a portable pickup block.",
                "preserves_finger_stimulus": True,
            })
        elif has_boulder and not any(s["preserves_finger_stimulus"] for s in swaps):
            swaps.insert(0, {
                "id": f"{ps['id']}-swap-finger-limit",
                "label": "Finger Maintenance via Steep Edge Boulders",
                "session_type": "Strength",
                "drill_type": "prepared_limit",
                "rope_mode": "Boulder",
                "dose_summary": "4–6 crisp tries on positive small-edge problems (4m rest) before any endurance work.",
                "why_it_fits": "Resets your >7-day finger recruitment window when traveling without a pickup block.",
                "preserves_finger_stimulus": True,
            })

    return swaps[:3]


def _build_session_priority_stack(
    ps: dict[str, Any],
    finger_priority: dict[str, Any],
    jetlag_status: dict[str, Any],
    is_next_session: bool,
) -> list[dict[str, Any]]:
    stype = str(ps.get("session_type") or "Endurance")
    urgent_finger = finger_priority.get("status") in ("due_soon", "overdue")
    include_finger = bool(ps.get("include_finger"))
    include_p1_finger = include_finger or (urgent_finger and is_next_session)
    addon = _conditioning_addon_for_session(ps, bool(jetlag_status.get("active")))

    stack: list[dict[str, Any]] = []
    if include_p1_finger:
        detail = (
            str(ps.get("finger_prescription"))
            if ps.get("finger_prescription")
            else "10mm Half-Crimp Pickups 3×3–4 @ RIR 2 (3.5–4m rest), OR substitute 6–8 crisp MoonBoard / limit edge tries."
        )
        if jetlag_status.get("phase") == "acute":
            detail = "Jet-lag cap: keep crisp low volume (2–3×3 @ RIR 2–3, 3.5–4m rest) while fresh."
        stack.append({
            "tier": "P1",
            "role": "Must-Do Anchor",
            "label": "Finger Strength Retention (>7d Guard)" if urgent_finger else "Fresh Finger Anchor",
            "detail": detail,
            "urgent": bool(finger_priority.get("status") == "overdue"),
            "drill_id": "pickup_block",
        })
        stack.append({
            "tier": "P2",
            "role": "Primary Climb",
            "label": f"{stype} · {ps.get('drill_type', '').replace('_', ' ').title()}",
            "detail": str(ps.get("prescription_summary") or ""),
            "urgent": False,
            "drill_id": ps.get("drill_type"),
        })
    else:
        climb_note = str(ps.get("prescription_summary") or "")
        if jetlag_status.get("phase") == "acute" and stype == "Power Endurance":
            climb_note = f"Jet-Lag Day {jetlag_status.get('day_index')}/7: Cap pump & swap heavy Double Laps for easy low-pump climbing. ({climb_note})"
        elif jetlag_status.get("phase") == "realigning" and stype == "Power Endurance":
            climb_note = f"Jet-Lag Day {jetlag_status.get('day_index')}/7: Trim 1 set & keep full 10–12m rests. ({climb_note})"
        stack.append({
            "tier": "P1",
            "role": "Must-Do Anchor",
            "label": f"{stype} Primary Quality Target",
            "detail": climb_note,
            "urgent": False,
            "drill_id": ps.get("drill_type"),
        })
        stack.append({
            "tier": "P2",
            "role": "Technique & Dose Guard",
            "label": str(ps.get("technique_cue") or "Smooth Pacing & Full Rests"),
            "detail": str(ps.get("stop_rule") or "Stop early if form drops rather than shortening rests."),
            "urgent": False,
            "drill_id": None,
        })

    stack.append({
        "tier": "P3",
        "role": "Conditioning / Mobility",
        "label": f"{addon['label']} ({addon['duration_min']})",
        "detail": addon["reason"],
        "urgent": False,
        "drill_id": addon["drill_id"],
    })
    return stack


def compute_training_priorities_and_travel(
    conn: sqlite3.Connection,
    ref_date: str | None = None,
    climbing_sessions: list[dict[str, Any]] | None = None,
    finger_sessions: list[dict[str, Any]] | None = None,
    program_sessions: list[dict[str, Any]] | None = None,
    travel_mode: dict[str, Any] | None = None,
) -> dict[str, Any]:
    ref_iso = (ref_date or date.today().isoformat())[:10]
    ref_d = date.fromisoformat(ref_iso)
    t_cfg = travel_mode if travel_mode is not None else get_travel_mode_config(conn)

    c_rows = climbing_sessions if climbing_sessions is not None else [
        dict(r) for r in conn.execute("SELECT * FROM climbing_sessions ORDER BY date ASC").fetchall()
    ]
    f_rows = finger_sessions if finger_sessions is not None else [
        dict(r) for r in conn.execute("SELECT * FROM finger_sessions ORDER BY date ASC").fetchall()
    ]

    # 1. Jet-Lag 7-Day Window Detection
    # Priority 1: Explicit user arrival date in Traveling Mode is authoritative
    # (never overridden by delayed Watch workouts or old travel log entries).
    arrival_candidates: list[tuple[date, str, float]] = []
    explicit_arr_iso = _sanitize_iso_date(t_cfg.get("international_arrival_date"))
    if explicit_arr_iso:
        ad = date.fromisoformat(explicit_arr_iso)
        if ad <= ref_d:
            arrival_candidates.append((ad, "travel_mode", float(t_cfg.get("timezone_shift_hours") or 6)))
    else:
        # Priority 2: Explicit travel / jet-lag log notes
        jetlag_re = re.compile(r"\bjet[- ]?lag\b", re.IGNORECASE)
        travel_log_dates: list[date] = []
        for c in c_rows:
            cd_str = str(c.get("date") or "")[:10]
            if not cd_str or cd_str > ref_iso:
                continue
            loc = str(c.get("location_style") or "")
            notes = str(c.get("raw_notes") or "")
            if loc == "Recovery / Travel" or jetlag_re.search(notes):
                log_d = date.fromisoformat(cd_str)
                travel_log_dates.append(log_d)
                arrival_candidates.append((log_d, "travel_log", 6.0))

        # Priority 3: >=3h timezone jumps from watch_workouts (only when gap <= 7 days
        # and no travel_log date already covers the window).
        prev_off: float | None = None
        prev_tz: str | None = None
        prev_d: date | None = None
        try:
            tz_rows = conn.execute(
                "SELECT date, timezone FROM watch_workouts WHERE timezone IS NOT NULL ORDER BY start_time ASC"
            ).fetchall()
            for r in tz_rows:
                cur_d_str = str(r["date"])[:10]
                if cur_d_str > ref_iso:
                    continue
                cur_d = date.fromisoformat(cur_d_str)
                tz_name = str(r["timezone"])
                off = _tz_offset_hours(tz_name, cur_d_str)
                if off is not None and prev_off is not None and prev_d is not None and tz_name != prev_tz:
                    shift = abs(off - prev_off)
                    gap_days = (cur_d - prev_d).days
                    covered_by_log = any(prev_d <= ld <= cur_d for ld in travel_log_dates)
                    if shift >= 3.0 and gap_days <= 7 and not covered_by_log:
                        arrival_candidates.append((cur_d, f"watch_tz ({prev_tz}→{tz_name})", shift))
                if off is not None:
                    prev_off = off
                    prev_tz = tz_name
                    prev_d = cur_d
        except sqlite3.OperationalError:
            pass

        # Detect >=3h offset shifts from daily_health.timezone (only when gap <= 7 days
        # and no travel_log date already covers the window).
        prev_h_off: float | None = None
        prev_h_d: date | None = None
        try:
            h_tz_rows = conn.execute(
                "SELECT date, timezone FROM daily_health WHERE timezone IS NOT NULL ORDER BY date ASC"
            ).fetchall()
            for r in h_tz_rows:
                cur_d_str = str(r["date"])[:10]
                if cur_d_str > ref_iso:
                    continue
                cur_d = date.fromisoformat(cur_d_str)
                off = _tz_offset_hours(r["timezone"], cur_d_str)
                if off is not None and prev_h_off is not None and prev_h_d is not None:
                    shift = abs(off - prev_h_off)
                    gap_days = (cur_d - prev_h_d).days
                    covered_by_log = any(prev_h_d <= ld <= cur_d for ld in travel_log_dates)
                    if shift >= 3.0 and gap_days <= 7 and not covered_by_log:
                        arrival_candidates.append((cur_d, "watch_sleep_tz", shift))
                if off is not None:
                    prev_h_off = off
                    prev_h_d = cur_d
        except sqlite3.OperationalError:
            pass

    jetlag_status: dict[str, Any] = {
        "active": False,
        "arrival_date": None,
        "day_index": None,
        "days_remaining": 0,
        "phase": "none",
        "source": None,
        "summary": "No active jet-lag recovery window.",
        "guidance": "Normal circadian readiness rules apply.",
    }
    if arrival_candidates:
        latest_arr, src_label, _shift = max(arrival_candidates, key=lambda x: x[0])
        elapsed = (ref_d - latest_arr).days
        if 0 <= elapsed < 7:
            day_idx = elapsed + 1
            days_rem = 7 - elapsed
            phase = "acute" if day_idx <= 3 else "realigning"
            jetlag_status = {
                "active": True,
                "arrival_date": latest_arr.isoformat(),
                "day_index": day_idx,
                "days_remaining": days_rem,
                "phase": phase,
                "source": src_label,
                "summary": f"Jet-Lag Recovery Day {day_idx}/7 ({days_rem}d remaining · landed {latest_arr.isoformat()})",
                "guidance": (
                    "Days 1–3 (Acute): Avoid deep-pump Double Laps / max 4×4s. Keep P1 crisp low-volume finger pulls (RIR 2–3), easy aerobic movement, and evening static stretching."
                    if phase == "acute"
                    else "Days 4–7 (Realigning): Trim Power Endurance volume by 1 set, enforce full 10–12m rests, and avoid back-to-back high-pump days."
                ),
            }

    # 2. Finger Strength Detraining Guard (>7 Days)
    direct_dates = [
        str(f["date"])[:10]
        for f in f_rows
        if f.get("date")
        and str(f["date"])[:10] <= ref_iso
        and f.get("protocol_type") != "rest_skip"
        and (f.get("completed") is None or int(f.get("completed") or 0) != 0)
    ]
    sub_events = [
        (str(c["date"])[:10], str(c.get("drill_type") or "Strength"))
        for c in c_rows
        if c.get("date")
        and str(c["date"])[:10] <= ref_iso
        and (
            str(c.get("drill_type") or "") in FINGER_SUBSTITUTE_DRILLS
            or (
                str(c.get("session_type") or "") == "Strength"
                and str(c.get("rope_mode") or "") in ("MoonBoard", "Spray Wall", "Boulder")
            )
        )
    ]

    last_direct_date = max(direct_dates) if direct_dates else None
    days_since_direct = (ref_d - date.fromisoformat(last_direct_date)).days if last_direct_date else None

    if sub_events:
        last_sub_date, last_sub_drill = max(sub_events, key=lambda x: x[0])
        days_since_sub = (ref_d - date.fromisoformat(last_sub_date)).days
    else:
        last_sub_date = None
        last_sub_drill = None
        days_since_sub = None

    eff_candidates = [d for d in (days_since_direct, days_since_sub) if d is not None]
    eff_days = min(eff_candidates) if eff_candidates else None

    if eff_days is None:
        fp_status = "overdue"
        fp_headline = "No finger or board stimulus logged yet — schedule P1 Finger Pickups."
        fp_action = "Start with 3×3–4 @ 10mm Half Crimp (RIR 2) while fresh, or a crisp MoonBoard session."
    elif eff_days > 7:
        fp_status = "overdue"
        fp_headline = f"Finger Detraining Alert: {eff_days}d since last finger/board stimulus (>7d limit)."
        fp_action = "Make 10mm Finger Pickups (or MoonBoard / small-edge limit bouldering substitute) Priority 1 on your next session while fresh."
    elif eff_days >= 6:
        fp_status = "due_soon"
        fp_headline = f"7-day finger retention window closing ({eff_days}d since last stimulus)."
        fp_action = "Keep your next Finger Pickup block (or MoonBoard substitute) as Priority 1 so strength stays sharp."
    else:
        fp_status = "on_track"
        src_note = (
            f"direct finger {days_since_direct}d ago"
            if (days_since_direct is not None and days_since_direct == eff_days)
            else f"{(last_sub_drill or 'board').replace('_', ' ')} substitute {days_since_sub}d ago"
        )
        fp_headline = f"Finger strength stimulus fresh ({eff_days}d ago · {src_note})."
        fp_action = "Stay on your planned rotation—avoid doubling up heavy finger days."

    finger_priority = {
        "status": fp_status,
        "last_direct_date": last_direct_date,
        "days_since_direct": days_since_direct,
        "last_substitute_date": last_sub_date,
        "last_substitute_drill": last_sub_drill,
        "days_since_substitute": days_since_sub,
        "effective_days_since": eff_days,
        "headline": fp_headline,
        "action": fp_action,
    }

    # 3. Travel Swaps by Program Session
    travel_swaps_by_session: dict[str, list[dict[str, Any]]] = {}
    if program_sessions:
        for ps in program_sessions:
            sid = str(ps.get("id") or "")
            if sid:
                travel_swaps_by_session[sid] = _recommend_travel_swaps(ps, t_cfg, finger_priority, jetlag_status)

    return {
        "jetlag_status": jetlag_status,
        "finger_priority": finger_priority,
        "travel_mode": t_cfg,
        "travel_swaps_by_session": travel_swaps_by_session,
    }


def _resolve_goal_target(conn: sqlite3.Connection, ref_d: date) -> dict[str, Any]:
    """Resolve upcoming trip/goal target dynamically — Climbing Holiday Mode takes priority."""
    h_cfg = get_climbing_holiday_config(conn)
    h_start = _sanitize_iso_date(h_cfg.get("start_date"))
    if h_start:
        g_date = date.fromisoformat(h_start)
        loc = str(h_cfg.get("location") or "").strip()
        if not loc and h_cfg.get("thecrag_url"):
            slug = str(h_cfg["thecrag_url"]).rstrip("/").split("/")[-1]
            loc = slug.replace("-", " ").replace("_", " ").title()
        h_end = _sanitize_iso_date(h_cfg.get("end_date"))
        span = f"{h_start}–{h_end}" if (h_end and h_end != h_start) else h_start
        label = f"{loc} ({span})" if loc else f"Climbing Holiday ({span})"
        return {
            "goal_date": h_start,
            "days_to_goal": (g_date - ref_d).days,
            "goal_label": label,
            "goal_end_date": h_end or h_start,
            "goal_location": loc or "Climbing Holiday",
            "goal_source": "climbing_holiday",
        }
    row = conn.execute(
        "SELECT start_date, date_range FROM program_weeks WHERE phase_label = 'Goal Performance Trip' ORDER BY start_date DESC LIMIT 1"
    ).fetchone()
    if not row:
        row = conn.execute(
            "SELECT start_date, date_range FROM planned_schedule WHERE LOWER(date_range) LIKE '%trip%' ORDER BY start_date DESC LIMIT 1"
        ).fetchone()
    if row and row["start_date"]:
        try:
            g_date = date.fromisoformat(row["start_date"])
            return {
                "goal_date": row["start_date"],
                "days_to_goal": (g_date - ref_d).days,
                "goal_label": str(row["date_range"] or "Goal Trip"),
                "goal_end_date": row["start_date"],
                "goal_location": str(row["date_range"] or "Goal Trip"),
                "goal_source": "program_weeks",
            }
        except ValueError:
            pass
    return {
        "goal_date": None,
        "days_to_goal": None,
        "goal_label": "Active Training Block",
        "goal_end_date": None,
        "goal_location": None,
        "goal_source": "none",
    }


def _mean(vals: list[float]) -> float | None:
    return sum(vals) / len(vals) if vals else None


def _stdev(vals: list[float]) -> float | None:
    if len(vals) < 2:
        return None
    m = sum(vals) / len(vals)
    var = sum((v - m) ** 2 for v in vals) / (len(vals) - 1)
    return math.sqrt(var)


def _bedtime_minutes(hhmm: str | None) -> float | None:
    if not hhmm or ":" not in hhmm:
        return None
    try:
        h, m = map(int, hhmm.split(":")[:2])
        mins = h * 60 + m
        # Map evening bedtimes (e.g. 22:30 -> -90, 00:30 -> +30) around midnight
        return mins - 1440 if mins >= 12 * 60 else mins
    except ValueError:
        return None


def _circular_clock_diff_min(hhmm_a: str | None, hhmm_b: str | None) -> float | None:
    """Return shortest distance in minutes around a 24h clock between two HH:MM strings."""
    if not hhmm_a or not hhmm_b or ":" not in hhmm_a or ":" not in hhmm_b:
        return None
    try:
        ha, ma = map(int, hhmm_a.split(":")[:2])
        hb, mb = map(int, hhmm_b.split(":")[:2])
        a = (ha * 60 + ma) % 1440
        b = (hb * 60 + mb) % 1440
        return float(min((a - b) % 1440, (b - a) % 1440))
    except ValueError:
        return None


def compute_sleep_score(
    row: dict[str, Any],
    recent_bedtimes: list[float],
) -> float | None:
    """Compute a 0-100 Bevel-style Sleep Score from duration, stages, continuity, and bedtime consistency."""
    total = row.get("sleep_total_min")
    if total is None or total <= 0:
        return None

    # 1. Duration (50% weight, target 465 min = 7h45m)
    dur_score = min(100.0, (total / 465.0) * 100.0)

    # 2. Restorative Deep + REM (25% weight, target 42% of total sleep)
    deep = row.get("sleep_deep_min")
    rem = row.get("sleep_rem_min")
    if deep is not None and rem is not None and total > 0:
        rest_share = (deep + rem) / total
        stage_score = min(100.0, (rest_share / 0.42) * 100.0)
    else:
        stage_score = dur_score * 0.9

    # 3. Continuity / Low Awake time (15% weight)
    awake = row.get("sleep_awake_min")
    if awake is not None and (total + awake) > 0:
        efficiency = total / (total + awake)
        cont_score = max(0.0, min(100.0, ((efficiency - 0.75) / 0.22) * 100.0))
    else:
        cont_score = 88.0

    # 4. Bedtime consistency vs rolling 14-day median/mean (10% weight)
    bt = _bedtime_minutes(row.get("bedtime_local"))
    if bt is not None and len(recent_bedtimes) >= 3:
        avg_bt = sum(recent_bedtimes) / len(recent_bedtimes)
        diff_min = abs(bt - avg_bt)
        cons_score = max(30.0, min(100.0, 100.0 - max(0.0, diff_min - 15.0) * 0.8))
    else:
        cons_score = 85.0

    score = 0.50 * dur_score + 0.25 * stage_score + 0.15 * cont_score + 0.10 * cons_score
    return round(max(10.0, min(100.0, score)), 0)


def current_iso_week_code(today: date | None = None) -> str:
    d = today or date.today()
    iso = d.isocalendar()
    return f"wk{iso.year % 100:02d}{iso.week:02d}"


def build_body_mass_lookup(conn: sqlite3.Connection) -> list[tuple[date, float]]:
    rows = conn.execute(
        "SELECT date, body_mass_kg FROM daily_health WHERE body_mass_kg IS NOT NULL ORDER BY date ASC"
    ).fetchall()
    return [(date.fromisoformat(r["date"]), float(r["body_mass_kg"])) for r in rows]


def nearest_body_mass(lookup: list[tuple[date, float]], target_date_str: str, fallback: float = 70.0) -> float:
    if not lookup:
        return fallback
    try:
        target = date.fromisoformat(target_date_str[:10])
    except ValueError:
        return lookup[-1][1]

    best_val = lookup[-1][1]
    best_diff = 10**9
    for d, mass in lookup:
        diff = abs((d - target).days)
        if diff < best_diff:
            best_diff = diff
            best_val = mass
        elif d > target and diff > best_diff:
            break
    if best_diff <= 45:
        return best_val
    return lookup[-1][1]


def enrich_finger_sessions(conn: sqlite3.Connection) -> list[dict[str, Any]]:
    mass_lookup = build_body_mass_lookup(conn)
    health_lookup = _build_sleep_score_lookup(conn)
    rows = conn.execute(
        "SELECT * FROM finger_sessions ORDER BY date ASC, external_id ASC"
    ).fetchall()

    enriched: list[dict[str, Any]] = []
    for r in rows:
        item = dict(r)
        bw = nearest_body_mass(mass_lookup, item["date"])
        w = item["weight_kg"]
        proto = item["protocol_type"]
        effective_load = None
        pct_bw = None
        if w is not None:
            raw_low = str(item.get("raw_notes") or "").lower()
            if proto in ("pickup_block", "submax_tendon_pulls", "dynamic_finger_curls"):
                effective_load = round(w, 2)
                pct_bw = round((w / bw) * 100.0, 1)
            elif proto == "repeaters_7_3":
                is_block = "[block]" in raw_low or "pickup block" in raw_low or "no-hang" in raw_low
                effective_load = round(w, 2) if is_block else round(bw + w, 2)
                pct_bw = round((effective_load / bw) * 100.0, 1)
            elif proto in ("one_arm_hang", "test", "two_arm_hang", "density_hangs"):
                effective_load = round(bw + w, 2)
                pct_bw = round((effective_load / bw) * 100.0, 1)
            else:
                effective_load = round(w, 2)
                pct_bw = round((w / bw) * 100.0, 1)
        item["body_mass_kg"] = round(bw, 1)
        item["effective_load_kg"] = effective_load
        item["pct_bw"] = pct_bw
        h_day = health_lookup.get(item["date"], {})
        if h_day.get("sleep_score") is not None:
            item["watch_sleep_score"] = h_day["sleep_score"]
        item["watch_sleep_min"] = h_day.get("sleep_total_min")
        item["watch_hrv_ms"] = h_day.get("hrv_effective_ms")
        item["watch_rhr_bpm"] = h_day.get("rhr_bpm")
        item["watch_readiness_score"] = h_day.get("readiness_score")
        enriched.append(item)

    return enriched


def compute_health_readiness_series(conn: sqlite3.Connection, limit: int | None = None) -> dict[str, Any]:
    rows = conn.execute(
        """
        SELECT * FROM daily_health
        WHERE sleep_total_min IS NOT NULL OR hrv_ms IS NOT NULL OR rhr_bpm IS NOT NULL OR body_mass_kg IS NOT NULL
        ORDER BY date ASC
        """
    ).fetchall()
    records = [dict(r) for r in rows]
    if not records:
        return {"series": [], "latest": None, "baselines": {}, "latest_date": None, "days_since_sync": None}

    series: list[dict[str, Any]] = []
    bedtime_hist: list[float] = []

    for idx, rec in enumerate(records):
        window60 = records[max(0, idx - 59) : idx + 1]
        window28 = records[max(0, idx - 27) : idx + 1]
        window7 = records[max(0, idx - 6) : idx + 1]

        sleep_score = rec.get("sleep_score")
        if sleep_score is None:
            sleep_score = compute_sleep_score(rec, bedtime_hist[-14:])
        bt_m = _bedtime_minutes(rec.get("bedtime_local"))
        if bt_m is not None:
            bedtime_hist.append(bt_m)

        hrv_val = rec["hrv_overnight_ms"] if rec["hrv_overnight_ms"] is not None else rec["hrv_ms"]
        hrv_hist60 = [
            (r["hrv_overnight_ms"] if r["hrv_overnight_ms"] is not None else r["hrv_ms"])
            for r in window60
            if (r["hrv_overnight_ms"] is not None or r["hrv_ms"] is not None)
        ]
        rhr_hist60 = [r["rhr_bpm"] for r in window60 if r["rhr_bpm"] is not None]
        resp_hist28 = [r["resp_rate"] for r in window28 if r["resp_rate"] is not None]
        sleep_hist7 = [r["sleep_total_min"] for r in window7 if r["sleep_total_min"] is not None]
        deep_hist60 = [r["sleep_deep_min"] for r in window60 if r["sleep_deep_min"] is not None]

        hrv_m = _mean(hrv_hist60)
        hrv_sd = _stdev(hrv_hist60) or 8.0
        rhr_m = _mean(rhr_hist60)
        rhr_sd = _stdev(rhr_hist60) or 3.0
        resp_m = _mean(resp_hist28)
        resp_sd = _stdev(resp_hist28) or 0.8
        deep_m = _mean(deep_hist60)
        deep_sd = _stdev(deep_hist60) or 15.0

        score_parts: list[tuple[float, float]] = []
        if sleep_score is not None:
            score_parts.append((sleep_score, 0.45))

        if hrv_val is not None and hrv_m is not None:
            z_hrv = max(-2.0, min(2.0, (hrv_val - hrv_m) / max(hrv_sd, 3.0)))
            hrv_score = 72.0 + z_hrv * 14.0
            score_parts.append((max(20.0, min(100.0, hrv_score)), 0.35))

        if rec["rhr_bpm"] is not None and rhr_m is not None:
            z_rhr = max(-2.0, min(2.0, (rhr_m - rec["rhr_bpm"]) / max(rhr_sd, 1.5)))
            rhr_score = 72.0 + z_rhr * 14.0
            score_parts.append((max(20.0, min(100.0, rhr_score)), 0.20))

        readiness = None
        if score_parts:
            total_w = sum(w for _, w in score_parts)
            readiness = sum(v * w for v, w in score_parts) / total_w
            if rec["resp_rate"] is not None and resp_m is not None:
                if rec["resp_rate"] > resp_m + 1.5 * max(resp_sd, 0.5):
                    readiness -= 12.0
            readiness = round(max(10.0, min(100.0, readiness)), 0)

        out = dict(rec)
        out["sleep_score"] = sleep_score
        out["hrv_effective_ms"] = hrv_val
        out["hrv_60d_avg"] = round(hrv_m, 1) if hrv_m is not None else None
        out["hrv_60d_low"] = round(hrv_m - 0.75 * hrv_sd, 1) if hrv_m is not None else None
        out["hrv_60d_high"] = round(hrv_m + 0.75 * hrv_sd, 1) if hrv_m is not None else None
        out["rhr_60d_avg"] = round(rhr_m, 1) if rhr_m is not None else None
        out["rhr_60d_low"] = round(rhr_m - 0.75 * rhr_sd, 1) if rhr_m is not None else None
        out["rhr_60d_high"] = round(rhr_m + 0.75 * rhr_sd, 1) if rhr_m is not None else None
        out["sleep_7d_avg_min"] = round(_mean(sleep_hist7), 1) if sleep_hist7 else None
        out["deep_60d_avg"] = round(deep_m, 1) if deep_m is not None else None
        out["deep_60d_low"] = round(max(15.0, deep_m - 0.75 * deep_sd), 1) if deep_m is not None else None
        out["deep_60d_high"] = round(deep_m + 0.75 * deep_sd, 1) if deep_m is not None else None
        out["readiness_score"] = readiness
        series.append(out)

    sleep_watch_days = [s for s in series if s["sleep_total_min"] is not None]
    watch_days = sleep_watch_days or [s for s in series if s["hrv_effective_ms"] is not None]
    latest = watch_days[-1] if watch_days else series[-1]
    latest_date = latest["date"]
    days_since = (date.today() - date.fromisoformat(latest_date)).days

    tail60 = watch_days[-60:] if watch_days else series[-60:]
    tail7 = watch_days[-7:] if watch_days else series[-7:]
    hrv60_vals = [x["hrv_effective_ms"] for x in tail60 if x["hrv_effective_ms"] is not None]
    rhr60_vals = [x["rhr_bpm"] for x in tail60 if x["rhr_bpm"] is not None]
    slp60_scores = [x["sleep_score"] for x in tail60 if x["sleep_score"] is not None]
    slp60_mins = [x["sleep_total_min"] for x in tail60 if x["sleep_total_min"] is not None]
    deep60_mins = [x["sleep_deep_min"] for x in tail60 if x["sleep_deep_min"] is not None]
    deep7_mins = [x["sleep_deep_min"] for x in tail7 if x["sleep_deep_min"] is not None]
    rem60_mins = [x["sleep_rem_min"] for x in tail60 if x["sleep_rem_min"] is not None]
    rem7_mins = [x["sleep_rem_min"] for x in tail7 if x["sleep_rem_min"] is not None]
    core60_mins = [x["sleep_core_min"] for x in tail60 if x["sleep_core_min"] is not None]
    awake60_mins = [x["sleep_awake_min"] for x in tail60 if x["sleep_awake_min"] is not None]
    resp60_vals = [x["resp_rate"] for x in tail60 if x["resp_rate"] is not None]

    hrv60_m = _mean(hrv60_vals) or 0.0
    hrv60_sd = _stdev(hrv60_vals) or 8.0
    rhr60_m = _mean(rhr60_vals) or 0.0
    rhr60_sd = _stdev(rhr60_vals) or 3.0
    deep60_m = _mean(deep60_mins) or 0.0
    deep60_sd = _stdev(deep60_mins) or 15.0
    rem60_m = _mean(rem60_mins) or 0.0
    rem60_sd = _stdev(rem60_mins) or 20.0
    resp60_m = _mean(resp60_vals) or 0.0
    resp60_sd = _stdev(resp60_vals) or 0.8

    baselines = {
        "sleep_28d_avg_min": round(_mean([x["sleep_total_min"] for x in tail60[-28:] if x["sleep_total_min"] is not None]) or 0, 1),
        "sleep_60d_avg_min": round(_mean(slp60_mins) or 0, 1),
        "sleep_7d_avg_min": round(_mean([x["sleep_total_min"] for x in tail7 if x["sleep_total_min"] is not None]) or 0, 1),
        "sleep_score_60d_avg": round(_mean(slp60_scores) or 0, 0),
        "deep_60d_avg_min": round(deep60_m, 1),
        "deep_60d_low_min": round(max(15.0, deep60_m - 0.75 * deep60_sd), 1),
        "deep_60d_high_min": round(deep60_m + 0.75 * deep60_sd, 1),
        "deep_7d_avg_min": round(_mean(deep7_mins) or 0, 1),
        "rem_60d_avg_min": round(rem60_m, 1),
        "rem_60d_low_min": round(max(30.0, rem60_m - 0.75 * rem60_sd), 1),
        "rem_60d_high_min": round(rem60_m + 0.75 * rem60_sd, 1),
        "rem_7d_avg_min": round(_mean(rem7_mins) or 0, 1),
        "core_60d_avg_min": round(_mean(core60_mins) or 0, 1),
        "awake_60d_avg_min": round(_mean(awake60_mins) or 0, 1),
        "hrv_28d_avg_ms": round(_mean([x["hrv_effective_ms"] for x in tail60[-28:] if x["hrv_effective_ms"] is not None]) or 0, 1),
        "hrv_60d_avg_ms": round(hrv60_m, 1),
        "hrv_60d_low_ms": round(hrv60_m - 0.75 * hrv60_sd, 1),
        "hrv_60d_high_ms": round(hrv60_m + 0.75 * hrv60_sd, 1),
        "hrv_7d_avg_ms": round(_mean([x["hrv_effective_ms"] for x in tail7 if x["hrv_effective_ms"] is not None]) or 0, 1),
        "rhr_28d_avg_bpm": round(_mean([x["rhr_bpm"] for x in tail60[-28:] if x["rhr_bpm"] is not None]) or 0, 1),
        "rhr_60d_avg_bpm": round(rhr60_m, 1),
        "rhr_60d_low_bpm": round(rhr60_m - 0.75 * rhr60_sd, 1),
        "rhr_60d_high_bpm": round(rhr60_m + 0.75 * rhr60_sd, 1),
        "rhr_7d_avg_bpm": round(_mean([x["rhr_bpm"] for x in tail7 if x["rhr_bpm"] is not None]) or 0, 1),
        "resp_28d_avg": round(_mean([x["resp_rate"] for x in tail60[-28:] if x["resp_rate"] is not None]) or 0, 2),
        "resp_60d_avg": round(resp60_m, 2),
        "resp_60d_high": round(resp60_m + resp60_sd, 2),
        "latest_body_mass_kg": next(
            (x["body_mass_kg"] for x in reversed(series) if x["body_mass_kg"] is not None),
            None,
        ),
    }

    sliced = series[-limit:] if limit is not None else series
    return {
        "series": sliced,
        "latest": latest,
        "baselines": baselines,
        "latest_date": latest_date,
        "days_since_sync": days_since,
    }


def _build_sleep_score_lookup(conn: sqlite3.Connection) -> dict[str, dict[str, Any]]:
    health = compute_health_readiness_series(conn, limit=None)
    return {
        row["date"]: {
            "sleep_score": row.get("sleep_score"),
            "sleep_total_min": row.get("sleep_total_min"),
            "hrv_effective_ms": row.get("hrv_effective_ms"),
            "rhr_bpm": row.get("rhr_bpm"),
            "readiness_score": row.get("readiness_score"),
        }
        for row in health["series"]
    }


def compute_watch_sync_reminder(
    conn: sqlite3.Connection, health: dict[str, Any] | None = None
) -> dict[str, Any]:
    """Detect whether logged workouts or elapsed days warrant an Apple Health export.zip drop."""
    health_data = health if health is not None else compute_health_readiness_series(conn, limit=None)
    latest_sleep_row = conn.execute(
        "SELECT MAX(date) AS max_d FROM daily_health WHERE sleep_total_min IS NOT NULL"
    ).fetchone()
    latest_watch_date = (
        latest_sleep_row["max_d"]
        if latest_sleep_row and latest_sleep_row["max_d"]
        else health_data.get("latest_date")
    )
    days_since_sync = (
        (date.today() - date.fromisoformat(latest_watch_date)).days
        if latest_watch_date
        else None
    )

    if latest_watch_date:
        climb_missing_rows = conn.execute(
            "SELECT DISTINCT date FROM climbing_sessions WHERE date > ? ORDER BY date ASC",
            (latest_watch_date,),
        ).fetchall()
        finger_missing_rows = conn.execute(
            "SELECT DISTINCT date FROM finger_sessions WHERE protocol_type != 'rest_skip' AND date > ? ORDER BY date ASC",
            (latest_watch_date,),
        ).fetchall()
    else:
        climb_missing_rows = conn.execute(
            "SELECT DISTINCT date FROM climbing_sessions ORDER BY date ASC"
        ).fetchall()
        finger_missing_rows = conn.execute(
            "SELECT DISTINCT date FROM finger_sessions WHERE protocol_type != 'rest_skip' ORDER BY date ASC"
        ).fetchall()

    unmatched_climbing_count = len(climb_missing_rows)
    unmatched_finger_count = len(finger_missing_rows)
    unmatched_dates = sorted(
        {r["date"] for r in climb_missing_rows} | {r["date"] for r in finger_missing_rows}
    )
    workouts_missing_watch = unmatched_climbing_count + unmatched_finger_count
    needs_update = bool(
        latest_watch_date is None
        or workouts_missing_watch > 0
        or (days_since_sync is not None and days_since_sync >= 7)
    )

    if latest_watch_date is None:
        title = "Import Apple Health export to unlock Watch telemetry"
        reason = "No Apple Health sleep export found yet. Dropping export.zip automatically enriches all your logged workouts."
    elif workouts_missing_watch > 0:
        title = (
            f"Update Apple Watch data ({workouts_missing_watch} logged workout"
            f"{'s' if workouts_missing_watch != 1 else ''} missing Watch telemetry)"
        )
        reason = (
            f"Your Apple Watch data ends on {latest_watch_date} ({days_since_sync}d ago). "
            f"Export Health data whenever ready to automatically fill Sleep Score, HRV, RHR, and Watch HR on your newer workout(s)."
        )
    elif days_since_sync is not None and days_since_sync >= 7:
        title = f"Apple Watch data is {days_since_sync} days old"
        reason = (
            f"Latest Watch export is from {latest_watch_date}. Drop a fresh export.zip anytime to keep recovery baselines current."
        )
    else:
        title = f"Apple Watch data up to date ({latest_watch_date})"
        reason = "All logged workouts are enriched with Watch sleep, HRV, RHR, and workout telemetry."

    return {
        "needs_update": needs_update,
        "latest_watch_date": latest_watch_date,
        "days_since_sync": days_since_sync,
        "workouts_missing_watch": workouts_missing_watch,
        "unmatched_climbing_count": unmatched_climbing_count,
        "unmatched_finger_count": unmatched_finger_count,
        "unmatched_dates": unmatched_dates,
        "title": title,
        "reason": reason,
        "how_to_steps": [
            "Open Apple Health on iPhone -> tap your Profile picture -> Export All Health Data.",
            "Save export.zip into iCloud Drive -> training_tracker -> inbox (or drag and drop it in Sync / Inbox).",
            "Mac auto-ingests export.zip and retroactively fills Sleep Score, HRV, RHR, and Watch HR into all past logs.",
        ],
    }


def _attach_parsed_sets(sessions: list[dict[str, Any]]) -> None:
    """Attach decoded set_logs array from sets_json on climbing session dicts."""
    for s in sessions:
        raw_sets = s.get("sets_json")
        if isinstance(raw_sets, str) and raw_sets.strip():
            try:
                parsed = json.loads(raw_sets)
                s["set_logs"] = parsed if isinstance(parsed, list) else []
            except json.JSONDecodeError:
                s["set_logs"] = []
        elif isinstance(raw_sets, list):
            s["set_logs"] = raw_sets
        else:
            s["set_logs"] = []


def compute_climbing_with_watch(conn: sqlite3.Connection) -> dict[str, Any]:
    sessions = [
        dict(r)
        for r in conn.execute("SELECT * FROM climbing_sessions ORDER BY date ASC, external_id ASC").fetchall()
    ]
    _attach_parsed_sets(sessions)
    workouts = [
        dict(r)
        for r in conn.execute("SELECT * FROM watch_workouts ORDER BY start_time ASC").fetchall()
    ]
    sleep_lookup = _build_sleep_score_lookup(conn)

    climbing_workouts_by_date: dict[str, list[dict[str, Any]]] = {}
    for w in workouts:
        if w["activity_type"] == "Climbing":
            climbing_workouts_by_date.setdefault(w["date"], []).append(w)

    for s in sessions:
        h_day = sleep_lookup.get(s["date"], {})
        if h_day.get("sleep_score") is not None:
            s["watch_sleep_score"] = h_day["sleep_score"]
        s["watch_sleep_min"] = h_day.get("sleep_total_min")
        s["watch_hrv_ms"] = h_day.get("hrv_effective_ms")
        s["watch_rhr_bpm"] = h_day.get("rhr_bpm")
        s["watch_readiness_score"] = h_day.get("readiness_score")

        matched = climbing_workouts_by_date.get(s["date"], [])
        s["watch_segments"] = matched
        if matched:
            total_watch_min = round(sum(w["duration_min"] or 0 for w in matched), 1)
            s["watch_duration_min"] = total_watch_min
            if s["duration_min"] is None and total_watch_min > 0:
                s["duration_min"] = total_watch_min

            reliable_hr_segs = [
                w
                for w in matched
                if w.get("hr_avg") is not None and w.get("hr_quality") not in ("poor", "missing")
            ]
            hrs = [w["hr_avg"] for w in reliable_hr_segs]
            s["watch_hr_avg"] = round(sum(hrs) / len(hrs), 1) if hrs else None
            s["watch_hr_drift"] = (
                round(reliable_hr_segs[-1]["hr_avg"] - reliable_hr_segs[0]["hr_avg"], 1)
                if len(reliable_hr_segs) >= 2 and reliable_hr_segs[-1]["hr_avg"] and reliable_hr_segs[0]["hr_avg"]
                else None
            )

            flagged = [w for w in matched if w.get("hr_quality") in ("partial", "poor", "missing")]
            if any(w.get("hr_quality") == "missing" for w in flagged) and not reliable_hr_segs:
                s["watch_hr_quality"] = "missing"
            elif any(w.get("hr_quality") == "poor" for w in flagged):
                s["watch_hr_quality"] = "poor"
            elif any(w.get("hr_quality") == "partial" for w in flagged):
                s["watch_hr_quality"] = "partial"
            elif reliable_hr_segs:
                s["watch_hr_quality"] = "good"
            else:
                s["watch_hr_quality"] = "missing"

            if flagged:
                worst = max(
                    flagged,
                    key=lambda w: (
                        {"missing": 3, "poor": 2, "partial": 1}.get(str(w.get("hr_quality")), 0),
                        float(w.get("hr_start_delay_min") or 0.0),
                    ),
                )
                wq = worst.get("hr_quality")
                if wq == "missing":
                    s["watch_hr_warning"] = f"Watch recorded no HR on {worst.get('duration_min') or '?'}m segment"
                else:
                    s["watch_hr_warning"] = (
                        f"Watch missed {worst.get('hr_start_delay_min') or 0:.1f}m of HR at start "
                        f"({worst.get('hr_coverage_pct') or 0:.0f}% cov)"
                    )
            else:
                s["watch_hr_warning"] = None
        else:
            s["watch_duration_min"] = None
            s["watch_hr_avg"] = None
            s["watch_hr_drift"] = None
            s["watch_hr_quality"] = None
            s["watch_hr_warning"] = None

    green_circuit = [
        {
            "date": s["date"],
            "week_code": s["week_code"],
            "max_hold": s["green_circuit_max_hold"],
            "rpe": s["rpe"],
            "peak_pump": s["peak_pump"],
        }
        for s in sessions
        if s["green_circuit_max_hold"] is not None
    ]

    return {
        "sessions": sessions,
        "climbing_workouts": [w for w in workouts if w["activity_type"] == "Climbing"],
        "other_workouts_count": sum(1 for w in workouts if w["activity_type"] != "Climbing"),
        "green_circuit_trend": green_circuit,
    }


def get_program_payload(conn: sqlite3.Connection, target_date: str | None = None) -> dict[str, Any]:
    """Return structured dynamic program weeks, nested daily sessions, actual matches, and today's suggestion."""
    ref_date = target_date or date.today().isoformat()
    ref_d = date.fromisoformat(ref_date)
    ref_wk = current_iso_week_code(ref_d)

    weeks = [
        dict(r)
        for r in conn.execute("SELECT * FROM program_weeks ORDER BY start_date ASC").fetchall()
    ]
    prog_sessions = [
        dict(r)
        for r in conn.execute("SELECT * FROM program_sessions ORDER BY date ASC, iso_weekday ASC").fetchall()
    ]
    actual_climb = compute_climbing_with_watch(conn)["sessions"]
    actual_finger = enrich_finger_sessions(conn)
    revisions = [
        dict(r)
        for r in conn.execute(
            "SELECT id, created_at, model_used, summary FROM program_revisions ORDER BY id DESC LIMIT 10"
        ).fetchall()
    ]

    sessions_by_wk: dict[str, list[dict[str, Any]]] = {}
    for ps in prog_sessions:
        sessions_by_wk.setdefault(ps["week_code"], []).append(ps)

    climb_by_wk: dict[str, list[dict[str, Any]]] = {}
    for c in actual_climb:
        climb_by_wk.setdefault(c["week_code"] or "", []).append(c)

    finger_by_wk: dict[str, list[dict[str, Any]]] = {}
    for f in actual_finger:
        finger_by_wk.setdefault(f["week_code"] or "", []).append(f)

    for w in weeks:
        wk = w["week_code"]
        w["sessions"] = sessions_by_wk.get(wk, [])
        w["actual_climbing"] = climb_by_wk.get(wk, [])
        w["actual_finger"] = finger_by_wk.get(wk, [])

    today_exact = [ps for ps in prog_sessions if ps["date"] == ref_date]
    upcoming = [ps for ps in prog_sessions if ps["date"] >= ref_date]
    current_week_obj = next((w for w in weeks if w["week_code"] == ref_wk), None)

    priorities = compute_training_priorities_and_travel(
        conn,
        ref_date=ref_date,
        climbing_sessions=actual_climb,
        finger_sessions=actual_finger,
        program_sessions=prog_sessions,
    )
    next_id = (today_exact[0]["id"] if today_exact else (upcoming[0]["id"] if upcoming else None))
    for ps in prog_sessions:
        jl_active = bool(priorities["jetlag_status"]["active"])
        ps["conditioning_addon"] = _conditioning_addon_for_session(ps, jl_active)
        ps["priority_stack"] = _build_session_priority_stack(
            ps,
            priorities["finger_priority"],
            priorities["jetlag_status"],
            is_next_session=(ps["id"] == next_id),
        )
        ps["travel_swaps"] = priorities["travel_swaps_by_session"].get(ps["id"], [])

    suggestion = {
        "target_date": ref_date,
        "week_code": ref_wk,
        "is_deload_week": bool(current_week_obj["is_deload"]) if current_week_obj else False,
        "exact_match": today_exact[0] if today_exact else None,
        "next_upcoming": upcoming[0] if upcoming else None,
        "this_week_sessions": sessions_by_wk.get(ref_wk, []),
    }

    goal = _resolve_goal_target(conn, ref_d)

    return {
        "current_week_code": ref_wk,
        "days_to_goal": goal["days_to_goal"],
        "goal_date": goal["goal_date"],
        "goal_label": goal["goal_label"],
        "weeks": weeks,
        "today_suggestion": suggestion,
        "revisions": revisions,
        "watch_reminder": compute_watch_sync_reminder(conn),
        "travel_mode": priorities["travel_mode"],
        "jetlag_status": priorities["jetlag_status"],
        "finger_priority": priorities["finger_priority"],
        "travel_swaps_by_session": priorities["travel_swaps_by_session"],
        "climbing_holiday": get_climbing_holiday_config(conn),
        "travel_swaps_by_session": priorities["travel_swaps_by_session"],
    }


def compute_weekly_summary_and_plan(conn: sqlite3.Connection) -> dict[str, Any]:
    climbing_data = compute_climbing_with_watch(conn)
    finger_data = enrich_finger_sessions(conn)
    schedule_rows = [
        dict(r)
        for r in conn.execute("SELECT * FROM planned_schedule ORDER BY start_date ASC").fetchall()
    ]

    by_week: dict[str, dict[str, Any]] = {}

    def ensure_wk(wk: str) -> dict[str, Any]:
        if wk not in by_week:
            by_week[wk] = {
                "week_code": wk,
                "climbing_sessions": [],
                "finger_sessions": [],
                "arc_minutes": 0.0,
                "rpe_values": [],
                "pump_values": [],
                "feeling_values": [],
                "pillars": {"Endurance": 0, "Power Endurance": 0, "Strength": 0, "Conditioning": 0},
                "is_deload": 0,
            }
        return by_week[wk]

    for c in climbing_data["sessions"]:
        wk = c["week_code"] or "unknown"
        bucket = ensure_wk(wk)
        bucket["climbing_sessions"].append(c)
        st = c.get("session_type") or "Endurance"
        if st in bucket["pillars"]:
            bucket["pillars"][st] += 1
        if c.get("is_deload"):
            bucket["is_deload"] = 1
        if c["arc_minutes"]:
            bucket["arc_minutes"] += float(c["arc_minutes"])
        if c["rpe"] is not None:
            bucket["rpe_values"].append(float(c["rpe"]))
        if c["peak_pump"] is not None:
            bucket["pump_values"].append(float(c["peak_pump"]))
        if c.get("feeling_strong") is not None:
            bucket["feeling_values"].append(float(c["feeling_strong"]))

    for f in finger_data:
        wk = f["week_code"] or "unknown"
        bucket = ensure_wk(wk)
        bucket["finger_sessions"].append(f)
        if f.get("is_deload"):
            bucket["is_deload"] = 1
        if f.get("feeling_strong") is not None:
            bucket["feeling_values"].append(float(f["feeling_strong"]))

    weekly_rollups: list[dict[str, Any]] = []
    for wk in sorted(by_week.keys()):
        b = by_week[wk]
        pickups = [f for f in b["finger_sessions"] if f["protocol_type"] == "pickup_block" and f["weight_kg"] is not None]
        weekly_rollups.append(
            {
                "week_code": wk,
                "climbing_count": len(b["climbing_sessions"]),
                "finger_count": len([f for f in b["finger_sessions"] if f["protocol_type"] != "rest_skip"]),
                "arc_minutes": round(b["arc_minutes"], 1),
                "avg_rpe": round(_mean(b["rpe_values"]), 1) if b["rpe_values"] else None,
                "max_pump": max(b["pump_values"]) if b["pump_values"] else None,
                "avg_feeling_strong": round(_mean(b["feeling_values"]), 1) if b["feeling_values"] else None,
                "endurance_count": b["pillars"]["Endurance"],
                "power_endurance_count": b["pillars"]["Power Endurance"],
                "strength_count": b["pillars"]["Strength"],
                "conditioning_count": b["pillars"]["Conditioning"],
                "is_deload": b["is_deload"],
                "peak_pickup_kg": max(f["weight_kg"] for f in pickups) if pickups else None,
                "peak_pickup_pct_bw": max(f["pct_bw"] for f in pickups if f["pct_bw"] is not None) if pickups else None,
            }
        )

    plan_vs_actual: list[dict[str, Any]] = []
    for sch in schedule_rows:
        wk = sch["week_code"]
        b = by_week.get(wk, {"climbing_sessions": [], "finger_sessions": []})
        plan_vs_actual.append(
            {
                **sch,
                "actual_climbing": [
                    {
                        "date": c["date"],
                        "weekday": c["weekday"],
                        "session_type": c.get("session_type"),
                        "drill_type": c.get("drill_type"),
                        "rope_mode": c.get("rope_mode"),
                        "category": c["category"],
                        "rpe": c["rpe"],
                        "peak_pump": c["peak_pump"],
                        "feeling_strong": c.get("feeling_strong"),
                        "sleep_ok": c.get("sleep_ok"),
                        "watch_sleep_score": c.get("watch_sleep_score"),
                        "arc_minutes": c["arc_minutes"],
                        "grades_summary": c.get("grades_summary"),
                        "set_logs": c.get("set_logs", []),
                        "raw_notes": c["raw_notes"],
                    }
                    for c in b["climbing_sessions"]
                ],
                "actual_finger": [
                    {
                        "date": f["date"],
                        "protocol_type": f["protocol_type"],
                        "edge_mm": f["edge_mm"],
                        "weight_kg": f["weight_kg"],
                        "pct_bw": f["pct_bw"],
                        "sets": f["sets"],
                        "reps": f["reps"],
                        "feeling_strong": f.get("feeling_strong"),
                        "sleep_ok": f.get("sleep_ok"),
                        "watch_sleep_score": f.get("watch_sleep_score"),
                    }
                    for f in b["finger_sessions"]
                ],
            }
        )

    cur_wk = current_iso_week_code()
    goal = _resolve_goal_target(conn, date.today())

    return {
        "current_week_code": cur_wk,
        "days_to_goal": goal["days_to_goal"],
        "goal_date": goal["goal_date"],
        "goal_label": goal["goal_label"],
        "weekly_rollups": weekly_rollups,
        "plan_vs_actual": plan_vs_actual,
    }


def _dedupe_workouts_by_date(
    climbing_sessions: list[dict[str, Any]],
    finger_sessions: list[dict[str, Any]],
) -> dict[str, dict[str, Any]]:
    """Collapse same-day partial/structured climbing & finger rows into one summary per date."""
    grouped_climb: dict[str, list[dict[str, Any]]] = {}
    for s in climbing_sessions:
        grouped_climb.setdefault(s["date"], []).append(s)

    grouped_finger: dict[str, list[dict[str, Any]]] = {}
    for f in finger_sessions:
        if f.get("protocol_type") != "rest_skip":
            grouped_finger.setdefault(f["date"], []).append(f)

    by_date: dict[str, dict[str, Any]] = {}
    all_dates = sorted(set(grouped_climb.keys()) | set(grouped_finger.keys()))
    for d in all_dates:
        c_rows = grouped_climb.get(d, [])
        f_rows = grouped_finger.get(d, [])

        session_type = next((r.get("session_type") for r in reversed(c_rows) if r.get("session_type")), None)
        drill_type = next((r.get("drill_type") for r in reversed(c_rows) if r.get("drill_type")), None)
        rope_mode = next((r.get("rope_mode") for r in reversed(c_rows) if r.get("rope_mode")), None)
        rpes = [float(r["rpe"]) for r in c_rows if r.get("rpe") is not None]
        pumps = [float(r["peak_pump"]) for r in c_rows if r.get("peak_pump") is not None]
        c_feels = [int(r["feeling_strong"]) for r in c_rows if r.get("feeling_strong") is not None]
        f_feels = [int(r["feeling_strong"]) for r in f_rows if r.get("feeling_strong") is not None]
        hr_avgs = [float(r["watch_hr_avg"]) for r in c_rows if r.get("watch_hr_avg") is not None]
        hr_drifts = [float(r["watch_hr_drift"]) for r in c_rows if r.get("watch_hr_drift") is not None]
        sleep_oks = [r["sleep_ok"] for r in c_rows + f_rows if r.get("sleep_ok") is not None]

        finger_summary = None
        if f_rows:
            f0 = f_rows[-1]
            if f0.get("weight_kg") is not None:
                sr = f"{f0.get('sets') or '-'}x{f0.get('reps') or '-'}"
                finger_summary = f"{f0['protocol_type'].replace('_', ' ')} {sr} @ {f0['weight_kg']}kg"
            else:
                finger_summary = f0["protocol_type"].replace("_", " ")

        all_feels = c_feels + f_feels
        by_date[d] = {
            "date": d,
            "session_type": session_type,
            "drill_type": drill_type,
            "rope_mode": rope_mode,
            "feeling_strong": min(all_feels) if all_feels else None,
            "sleep_ok": sleep_oks[-1] if sleep_oks else None,
            "rpe": max(rpes) if rpes else None,
            "peak_pump": max(pumps) if pumps else None,
            "watch_hr_avg": hr_avgs[-1] if hr_avgs else None,
            "watch_hr_drift": hr_drifts[-1] if hr_drifts else None,
            "finger_summary": finger_summary,
            "finger_rows": f_rows,
        }
    return by_date


def compute_recovery_insights(
    health: dict[str, Any],
    climbing_data: dict[str, Any],
    finger_sessions: list[dict[str, Any]],
) -> dict[str, Any]:
    """Synthesize sleep architecture, 60d autonomic baselines, and local forearm fatigue into specific readiness guidance."""
    series = health.get("series") or []
    baselines = health.get("baselines") or {}
    watch_days = [
        s
        for s in series
        if s.get("sleep_total_min") is not None or s.get("hrv_effective_ms") is not None
    ]
    if not watch_days:
        return {
            "has_data": False,
            "latest_date": None,
            "verdict_level": "amber",
            "verdict_badge": "No Watch Data",
            "headline": "Import Apple Health export to unlock Sleep & Recovery Diagnostics.",
            "summary": "Drop export.zip into Sync / Inbox to analyze sleep stages, HRV/RHR 60-day bands, and climbing readiness.",
            "mismatch_alert": None,
            "systemic": {"score": 0, "status": "Unknown", "detail": "No Watch telemetry available."},
            "local": {"score": 0, "status": "Unknown", "detail": "No recent workout strain analyzed."},
            "signals": [],
            "recent_nights": [],
        }

    workouts_by_date = _dedupe_workouts_by_date(
        climbing_data.get("sessions") or [], finger_sessions or []
    )
    latest = watch_days[-1]
    prev1 = watch_days[-2] if len(watch_days) >= 2 else None
    last7 = watch_days[-7:]
    last10 = watch_days[-10:]
    last14 = watch_days[-14:]

    latest_date = latest["date"]
    anchor_d = max(
        [date.fromisoformat(latest_date)]
        + [date.fromisoformat(d) for d in workouts_by_date.keys()]
    )

    # 1. Deep sleep analysis
    deep_vals_with_dates = [
        (r["date"], float(r["sleep_deep_min"]))
        for r in watch_days
        if r.get("sleep_deep_min") is not None
    ]
    latest_deep = latest.get("sleep_deep_min")
    total_min = latest.get("sleep_total_min") or 0.0
    deep_pct = round((latest_deep / total_min) * 100.0, 1) if latest_deep is not None and total_min > 0 else None
    deep_avg60 = baselines.get("deep_60d_avg_min") or 55.0
    deep_low60 = baselines.get("deep_60d_low_min") or 40.0
    deep_high60 = baselines.get("deep_60d_high_min") or 75.0
    deep_7d = baselines.get("deep_7d_avg_min")
    prev_deep = prev1.get("sleep_deep_min") if prev1 else None
    deep_3d_max = max((v for _, v in deep_vals_with_dates[-3:]), default=None)

    deep_pct_vs_prev = (
        round(((latest_deep - prev_deep) / prev_deep) * 100.0, 0)
        if latest_deep is not None and prev_deep and prev_deep > 0
        else None
    )
    deep_pct_vs_avg = (
        round(((latest_deep - deep_avg60) / deep_avg60) * 100.0, 0)
        if latest_deep is not None and deep_avg60 > 0
        else None
    )

    if latest_deep is None:
        deep_status = "caution"
        deep_value = "—"
        deep_delta = "No stage data"
        deep_detail = "Latest sleep record has no Watch sleep stage breakdown (Deep/REM)."
    else:
        deep_value = f"{latest_deep:.0f} min"
        parts = []
        if deep_pct is not None:
            parts.append(f"{deep_pct}% of sleep")
        if deep_pct_vs_prev is not None:
            sign = "+" if deep_pct_vs_prev > 0 else ""
            parts.append(f"{sign}{deep_pct_vs_prev:.0f}% vs prior night")
        deep_delta = " · ".join(parts) if parts else "vs 60d norm"

        sharp_drop = (deep_pct_vs_prev is not None and deep_pct_vs_prev <= -40) or (
            deep_3d_max is not None and deep_3d_max > 0 and latest_deep <= 0.55 * deep_3d_max
        )
        if latest_deep < deep_low60 or (sharp_drop and latest_deep < deep_avg60):
            deep_status = "alert"
            drop_note = (
                f" (dropped from {prev_deep:.0f}m on {prev1['date']}"
                + (
                    f" and {deep_vals_with_dates[-3][1]:.0f}m on {deep_vals_with_dates[-3][0]})"
                    if len(deep_vals_with_dates) >= 3
                    else ")"
                )
                if prev_deep and prev1
                else ""
            )
            deep_detail = (
                f"Physical tissue repair stage is suppressed vs your 60d norm ({deep_low60:.0f}–{deep_high60:.0f}m){drop_note}."
            )
        elif latest_deep < 0.85 * deep_avg60:
            deep_status = "caution"
            deep_detail = (
                f"Slightly below your 60d average ({deep_avg60:.0f}m; 7d avg {deep_7d:.0f}m). Prioritize calm early wind-down."
                if deep_7d
                else f"Slightly below your 60d average ({deep_avg60:.0f}m)."
            )
        else:
            deep_status = "good"
            deep_detail = (
                f"Solid restorative Deep sleep inside/above your 60d range ({deep_low60:.0f}–{deep_high60:.0f}m); 7d avg {deep_7d:.0f}m."
                if deep_7d
                else f"Solid restorative Deep sleep vs 60d norm ({deep_low60:.0f}–{deep_high60:.0f}m)."
            )

    # 2. Duration, REM & Sleep Score
    latest_score = latest.get("sleep_score")
    latest_hrs = round(total_min / 60.0, 2) if total_min else None
    latest_rem = latest.get("sleep_rem_min")
    rem_pct = round((latest_rem / total_min) * 100.0, 1) if latest_rem is not None and total_min > 0 else None
    latest_awake = latest.get("sleep_awake_min")
    sleep_60d_avg_min = baselines.get("sleep_60d_avg_min") or baselines.get("sleep_28d_avg_min") or 420.0
    sleep_7d_avg_min = baselines.get("sleep_7d_avg_min")
    rem_avg60 = baselines.get("rem_60d_avg_min") or 110.0

    last3_sleep = [r["sleep_total_min"] for r in watch_days[-3:] if r.get("sleep_total_min") is not None]
    balance_3d_min = sum(m - sleep_60d_avg_min for m in last3_sleep) if last3_sleep else 0.0
    trough_nights_7d = [r for r in last7 if r.get("sleep_total_min") is not None and r["sleep_total_min"] < 270]

    rem_status = "good"
    if latest_hrs is None or latest_hrs < 5.5 or (latest_score is not None and latest_score < 65):
        rem_status = "alert"
    elif (latest_hrs < 6.5) or (latest_rem is not None and latest_rem < 0.75 * rem_avg60) or trough_nights_7d:
        rem_status = "caution"

    rem_value = (
        f"{latest_hrs:.1f}h · {int(latest_score)}/100"
        if latest_hrs is not None and latest_score is not None
        else (f"{latest_hrs:.1f}h" if latest_hrs is not None else "—")
    )
    rem_delta_parts = []
    if latest_rem is not None:
        rem_delta_parts.append(f"REM {latest_rem:.0f}m" + (f" ({rem_pct:.0f}%)" if rem_pct else ""))
    if latest_awake is not None:
        rem_delta_parts.append(f"Awake {latest_awake:.0f}m")
    rem_delta = " · ".join(rem_delta_parts) if rem_delta_parts else "No REM data"
    bal_sign = "+" if balance_3d_min >= 0 else ""
    trough_txt = (
        f" Note: {len(trough_nights_7d)} severe <4.5h night in past 7d ({trough_nights_7d[0]['date']})."
        if trough_nights_7d
        else ""
    )
    rem_detail = (
        f"7d sleep avg {(sleep_7d_avg_min / 60.0):.1f}h vs 60d {(sleep_60d_avg_min / 60.0):.1f}h; "
        f"3-night sleep balance {bal_sign}{(balance_3d_min / 60.0):.1f}h.{trough_txt}"
        if sleep_7d_avg_min
        else f"60d sleep avg {(sleep_60d_avg_min / 60.0):.1f}h.{trough_txt}"
    )

    # 3. HRV level + consecutive drop streak
    hrv_series = [
        (r["date"], float(r["hrv_effective_ms"]))
        for r in watch_days
        if r.get("hrv_effective_ms") is not None
    ]
    latest_hrv = hrv_series[-1][1] if hrv_series else None
    hrv_avg60 = baselines.get("hrv_60d_avg_ms") or 45.0
    hrv_low60 = baselines.get("hrv_60d_low_ms") or 35.0
    hrv_high60 = baselines.get("hrv_60d_high_ms") or 55.0

    hrv_drop_streak = 0
    for i in range(len(hrv_series) - 1, 0, -1):
        if hrv_series[i][1] < hrv_series[i - 1][1] - 0.3:
            hrv_drop_streak += 1
        else:
            break

    hrv_rise_streak = 0
    for i in range(len(hrv_series) - 1, 0, -1):
        if hrv_series[i][1] > hrv_series[i - 1][1] + 0.3:
            hrv_rise_streak += 1
        else:
            break

    streak_len = max(hrv_drop_streak, hrv_rise_streak)
    seq_vals = [f"{v:.1f}" for _, v in hrv_series[-(streak_len + 1) :]] if streak_len >= 1 else []
    seq_str = " → ".join(seq_vals)

    if latest_hrv is None:
        hrv_status = "caution"
        hrv_value = "—"
        hrv_delta = "No HRV"
        hrv_detail = "No overnight HRV readings found."
    else:
        hrv_value = f"{latest_hrv:.1f} ms"
        pct_vs_60 = round(((latest_hrv - hrv_avg60) / hrv_avg60) * 100.0, 0) if hrv_avg60 > 0 else 0.0
        pct_str = f"{'+' if pct_vs_60 > 0 else ''}{pct_vs_60:.0f}% vs 60d avg"
        if hrv_drop_streak >= 2:
            hrv_delta = f"{hrv_drop_streak}d downward trend · {pct_str}"
        elif hrv_rise_streak >= 2:
            hrv_delta = f"{hrv_rise_streak}d rebound · {pct_str}"
        else:
            hrv_delta = f"Norm {hrv_low60:.1f}–{hrv_high60:.1f} ms · {pct_str}"

        if latest_hrv < hrv_low60:
            hrv_status = "alert"
            hrv_detail = f"Below 60d lower floor ({hrv_low60:.1f} ms)" + (f" after sliding {seq_str} ms." if seq_str else ".")
        elif hrv_drop_streak >= 2:
            hrv_status = "caution"
            hrv_detail = (
                f"Inside 60d band ({hrv_low60:.1f}–{hrv_high60:.1f} ms), but trending down {hrv_drop_streak} straight days ({seq_str} ms)."
            )
        elif latest_hrv < hrv_avg60 - 0.4 * max(1.0, (hrv_high60 - hrv_low60)):
            hrv_status = "caution"
            hrv_detail = f"Near lower end of 60d normal band ({hrv_low60:.1f}–{hrv_high60:.1f} ms)."
        else:
            hrv_status = "good"
            hrv_detail = (
                f"Solidly inside 60d band ({hrv_low60:.1f}–{hrv_high60:.1f} ms)"
                + (f", rebounding ({seq_str} ms)." if hrv_rise_streak >= 2 else ".")
            )

    # 4. Resting HR & Respiratory rate
    latest_rhr = latest.get("rhr_bpm")
    rhr_avg60 = baselines.get("rhr_60d_avg_bpm") or 66.0
    rhr_low60 = baselines.get("rhr_60d_low_bpm") or 63.0
    rhr_high60 = baselines.get("rhr_60d_high_bpm") or 70.0
    latest_resp = latest.get("resp_rate")
    resp_avg = baselines.get("resp_28d_avg") or baselines.get("resp_60d_avg") or 17.0
    resp_high = baselines.get("resp_60d_high") or (resp_avg + 0.8)

    if latest_rhr is None and latest_resp is None:
        rhr_status = "caution"
        rhr_value = "—"
        rhr_delta = "No RHR"
        rhr_detail = "No overnight Resting HR or respiratory readings."
    else:
        rhr_diff = round(latest_rhr - rhr_avg60, 1) if latest_rhr is not None else None
        rhr_value = f"{latest_rhr:.0f} bpm" if latest_rhr is not None else "—"
        delta_bits = []
        if rhr_diff is not None:
            delta_bits.append(f"{'+' if rhr_diff > 0 else ''}{rhr_diff:.1f} bpm vs 60d")
        if latest_resp is not None:
            delta_bits.append(f"Resp {latest_resp:.1f}/m")
        rhr_delta = " · ".join(delta_bits)

        rhr_spiked = latest_rhr is not None and latest_rhr > rhr_high60 + 1.0
        rhr_warm = latest_rhr is not None and latest_rhr > rhr_high60
        resp_elev = latest_resp is not None and latest_resp > resp_high + 0.3

        if rhr_spiked or (rhr_warm and resp_elev):
            rhr_status = "alert"
            rhr_detail = f"Resting HR elevated above your 60d upper band ({rhr_low60:.1f}–{rhr_high60:.1f} bpm) — sign of incomplete recovery or illness stress."
        elif rhr_warm or resp_elev:
            rhr_status = "caution"
            rhr_detail = f"Slightly above your 60d baseline (RHR norm {rhr_low60:.1f}–{rhr_high60:.1f} bpm, Resp norm {resp_avg:.1f} br/min)."
        else:
            rhr_status = "good"
            rhr_detail = f"Calm autonomic baseline inside 60d RHR band ({rhr_low60:.1f}–{rhr_high60:.1f} bpm) and normal breathing ({resp_avg:.1f} br/min)."

    # 5. Circadian timing & travel / schedule recovery
    bedtimes_10 = [r.get("bedtime_local") for r in last10 if r.get("bedtime_local")]
    bedtimes_4 = [r.get("bedtime_local") for r in watch_days[-4:] if r.get("bedtime_local")]
    max_shift_10 = 0.0
    for i in range(len(bedtimes_10)):
        for j in range(i + 1, len(bedtimes_10)):
            diff = _circular_clock_diff_min(bedtimes_10[i], bedtimes_10[j]) or 0.0
            if diff > max_shift_10:
                max_shift_10 = diff

    max_shift_4 = 0.0
    for i in range(len(bedtimes_4)):
        for j in range(i + 1, len(bedtimes_4)):
            diff = _circular_clock_diff_min(bedtimes_4[i], bedtimes_4[j]) or 0.0
            if diff > max_shift_4:
                max_shift_4 = diff

    disrupted_10 = [
        r
        for r in last10
        if (r.get("sleep_total_min") is not None and r["sleep_total_min"] < 240)
        or (r.get("sleep_deep_min") == 0 and r.get("sleep_total_min"))
    ]
    latest_bt = latest.get("bedtime_local") or "—"
    latest_wk = latest.get("wake_local") or "—"

    if max_shift_4 >= 120:
        circ_status = "caution"
        circ_value = f"±{round(max_shift_4 / 60.0, 1)}h shift"
        circ_delta = f"Bed {latest_bt} · Wake {latest_wk}"
        circ_detail = "Sleep timing shifted over 2h in the last 4 nights, which frequently fragments Deep sleep."
    elif max_shift_10 >= 150 or disrupted_10:
        circ_status = "good" if max_shift_4 <= 90 else "caution"
        circ_value = "Re-anchored" if max_shift_4 <= 90 else f"±{round(max_shift_4 / 60.0, 1)}h"
        circ_delta = f"Bed {latest_bt} · Wake {latest_wk}"
        disrupted_note = (
            f"Recovered from {disrupted_10[-1]['date']} sleep disruption; "
            if disrupted_10
            else ""
        )
        circ_detail = f"{disrupted_note}Recent 4 nights settled within ±{int(round(max_shift_4))} min ({latest_bt}–{latest_wk})."
    else:
        circ_status = "good"
        circ_value = f"{latest_bt} → {latest_wk}"
        circ_delta = f"±{int(round(max_shift_4))}m 4d spread"
        circ_detail = "Consistent sleep-wake window supporting steady circadian recovery."

    # 6. Local Forearm Fatigue & Watch ARC HR Efficiency
    recent_dates_sorted = sorted(workouts_by_date.keys())
    recent_7d_cutoff = date.fromordinal(anchor_d.toordinal() - 6).isoformat()
    rated_sessions = [
        workouts_by_date[d]
        for d in recent_dates_sorted[-6:]
        if workouts_by_date[d].get("feeling_strong") is not None
    ][-3:]
    low_feel_count = sum(1 for s in rated_sessions if s["feeling_strong"] <= 2)
    avg_recent_feel = round(_mean([float(s["feeling_strong"]) for s in rated_sessions]), 1) if rated_sessions else None

    pe_7d_dates = [
        d
        for d in recent_dates_sorted
        if d >= recent_7d_cutoff
        and (
            workouts_by_date[d].get("session_type") == "Power Endurance"
            or workouts_by_date[d].get("drill_type") in PE_DRILLS
        )
    ]
    heavy_blowout_dates = [
        d
        for d in recent_dates_sorted
        if (workouts_by_date[d].get("rpe") or 0) >= 9
        or (workouts_by_date[d].get("peak_pump") or 0) >= 9
    ]
    last_heavy_date = heavy_blowout_dates[-1] if heavy_blowout_dates else None
    days_since_heavy = (
        (anchor_d - date.fromisoformat(last_heavy_date)).days if last_heavy_date else None
    )

    arc_hr_sessions = [
        s
        for s in (climbing_data.get("sessions") or [])
        if s.get("session_type") == "Endurance" and s.get("watch_hr_avg") is not None
    ]
    typical_arc_hr = (
        round(_mean([float(s["watch_hr_avg"]) for s in arc_hr_sessions[-4:]]), 1)
        if arc_hr_sessions
        else None
    )
    recent_7d_has_watch_hr = any(
        workouts_by_date[d].get("watch_hr_avg") is not None
        for d in recent_dates_sorted
        if d >= recent_7d_cutoff
    )

    # Local readiness calculation (0..100)
    local_score = 86.0
    if avg_recent_feel is not None:
        if avg_recent_feel <= 2.0:
            local_score -= 28.0
        elif avg_recent_feel <= 2.7:
            local_score -= 18.0
        elif avg_recent_feel < 3.5:
            local_score -= 8.0
    if days_since_heavy is not None:
        if days_since_heavy <= 2:
            local_score -= 22.0
        elif days_since_heavy == 3:
            local_score -= 12.0
        elif days_since_heavy == 4:
            local_score -= 6.0
    if len(pe_7d_dates) >= 3:
        local_score -= 16.0
    elif len(pe_7d_dates) == 2:
        local_score -= 8.0

    local_score = int(round(max(15.0, min(100.0, local_score))))
    if local_score >= 78:
        local_status_label = "Fresh"
    elif local_score >= 62:
        local_status_label = "Normal"
    elif local_score >= 45:
        local_status_label = "Fatigued"
    else:
        local_status_label = "High Local Fatigue"

    if local_score < 50:
        forearm_status = "alert"
    elif local_score < 72:
        forearm_status = "caution"
    else:
        forearm_status = "good"

    forearm_value = f"Strong {avg_recent_feel}/5" if avg_recent_feel is not None else local_status_label
    forearm_delta_parts = []
    if len(pe_7d_dates) > 0:
        forearm_delta_parts.append(f"{len(pe_7d_dates)} PE day(s) in 7d")
    if days_since_heavy is not None and days_since_heavy <= 5:
        hs = workouts_by_date[last_heavy_date]
        forearm_delta_parts.append(
            f"RPE {hs.get('rpe') or '?'}/Pump {hs.get('peak_pump') or '?'} ({days_since_heavy}d ago)"
        )
    elif typical_arc_hr is not None:
        forearm_delta_parts.append(f"ARC HR ~{typical_arc_hr:.0f} bpm")
    forearm_delta = " · ".join(forearm_delta_parts) if forearm_delta_parts else "Balanced weekly strain"

    hr_bench_note = (
        f" Watch ARC HR benchmark ~{typical_arc_hr:.0f} bpm"
        + ("" if recent_7d_has_watch_hr else " (wear Watch on next session to check HR drift).")
        if typical_arc_hr is not None
        else ""
    )
    if rated_sessions and low_feel_count >= 2:
        forearm_detail = (
            f"Feeling Strong is suppressed ({'/5, '.join(str(s['feeling_strong']) for s in rated_sessions)}/5 across last {len(rated_sessions)} rated sessions); "
            f"{len(pe_7d_dates)} PE session(s) in 7 days.{hr_bench_note}"
        )
    elif days_since_heavy is not None and days_since_heavy <= 2:
        forearm_detail = f"High forearm strain only {days_since_heavy} day(s) ago ({last_heavy_date}). Keep next climb low-pump.{hr_bench_note}"
    else:
        forearm_detail = f"Forearm fatigue looks manageable relative to recent climbing load.{hr_bench_note}"

    # Systemic Watch score
    base_readiness = float(latest.get("readiness_score") or latest_score or 75.0)
    sys_score = base_readiness
    if deep_status == "alert":
        sys_score -= 12.0
    elif deep_status == "caution":
        sys_score -= 5.0
    if hrv_drop_streak >= 3:
        sys_score -= 10.0
    elif hrv_drop_streak == 2:
        sys_score -= 5.0
    if trough_nights_7d:
        sys_score -= 5.0
    sys_score = int(round(max(20.0, min(100.0, sys_score))))

    if sys_score >= 82:
        sys_status_label = "Optimal"
    elif sys_score >= 68:
        sys_status_label = "Solid"
    elif sys_score >= 54:
        sys_status_label = "Dipping"
    else:
        sys_status_label = "Strained"

    # Mismatch detection: good overnight score masking forearm fatigue or Deep-sleep drop
    mismatch_alert = None
    if latest_score is not None and latest_score >= 85 and local_score <= 55:
        mismatch_reasons = []
        if low_feel_count >= 2:
            mismatch_reasons.append(f"Feeling Strong stuck at ≤2/5 for {low_feel_count} recent sessions")
        if days_since_heavy is not None and days_since_heavy <= 3:
            mismatch_reasons.append(f"heavy RPE/Pump blowout {days_since_heavy}d ago ({last_heavy_date})")
        if len(pe_7d_dates) >= 3:
            mismatch_reasons.append(f"{len(pe_7d_dates)} Power Endurance sessions stacked in 7 days")
        if deep_status == "alert" and latest_deep is not None:
            mismatch_reasons.append(f"Deep sleep dropped to {latest_deep:.0f}m")
        reason_txt = "; ".join(mismatch_reasons) if mismatch_reasons else "recent forearm overload"
        mismatch_alert = (
            f"Overnight Watch Sleep Score looks high ({int(latest_score)}/100 on {latest_date}), "
            f"but local forearm & physical repair are lagging ({reason_txt}). "
            "Treat today as a controlled endurance/technique day rather than pushing maximal pump."
        )
    elif latest_score is not None and latest_score >= 85 and (deep_status == "alert" or hrv_drop_streak >= 3):
        mismatch_alert = (
            f"Headline Sleep Score is {int(latest_score)}/100, yet underlying repair shows strain "
            f"(Deep {latest_deep:.0f}m" + (f", HRV trending down {hrv_drop_streak}d" if hrv_drop_streak >= 2 else "") + ")."
        )

    # Verdict
    if sys_score < 55 or local_score < 45 or (hrv_status == "alert" and deep_status == "alert"):
        verdict_level = "red"
        verdict_badge = "Modified / Cap Load"
        headline = "Local forearm fatigue or suppressed repair — cap climbing pump & volume today."
    elif mismatch_alert or deep_status == "alert" or hrv_status in ("alert", "caution") or local_score < 68:
        verdict_level = "amber"
        verdict_badge = "Mixed Readiness — Modify Intensity"
        if deep_status == "alert" and hrv_drop_streak >= 2 and local_score < 60:
            headline = f"Watch Sleep Score is high, but Deep sleep ({latest_deep:.0f}m), {hrv_drop_streak}d HRV slide & forearm fatigue call for caps."
        elif deep_status == "alert" and latest_deep is not None:
            headline = f"Total sleep duration is strong, but Deep repair dipped to {latest_deep:.0f}m — favor technique & low pump."
        else:
            headline = "Systemic recovery is mostly steady, but subtle strain signals favor controlled load today."
    else:
        verdict_level = "green"
        verdict_badge = "Green Light — Ready for Quality"
        headline = "Sleep architecture, HRV, RHR, and forearm freshness support quality training today."

    summary_parts = []
    if latest_hrs is not None and latest_score is not None:
        deep_bit = f", Deep {latest_deep:.0f}m" if latest_deep is not None else ""
        rem_bit = f", REM {latest_rem:.0f}m" if latest_rem is not None else ""
        summary_parts.append(
            f"On {latest_date}, total sleep was {latest_hrs:.2f}h (Score {int(latest_score)}/100{deep_bit}{rem_bit})"
        )
    if latest_hrv is not None and latest_rhr is not None:
        trend_bit = f" ({hrv_drop_streak}d downward slope)" if hrv_drop_streak >= 2 else ""
        summary_parts.append(
            f"HRV is {latest_hrv:.1f} ms{trend_bit} vs {hrv_low60:.1f}–{hrv_high60:.1f} ms norm and RHR is {latest_rhr:.0f} bpm"
        )
    if rated_sessions:
        summary_parts.append(
            f"Recent Feeling Strong averages {avg_recent_feel}/5 across the last {len(rated_sessions)} rated sessions"
        )
    summary = "; ".join(summary_parts) + ("." if summary_parts else "")

    signals = [
        {
            "id": "deep_sleep",
            "title": "Deep Sleep (Tissue Repair)",
            "status": deep_status,
            "value": deep_value,
            "baseline": f"60d: {deep_low60:.0f}–{deep_high60:.0f}m (avg {deep_avg60:.0f}m)",
            "delta": deep_delta,
            "detail": deep_detail,
        },
        {
            "id": "rem_duration",
            "title": "Sleep Duration & REM",
            "status": rem_status,
            "value": rem_value,
            "baseline": f"60d avg: {(sleep_60d_avg_min / 60.0):.1f}h · REM {rem_avg60:.0f}m",
            "delta": rem_delta,
            "detail": rem_detail,
        },
        {
            "id": "hrv_trend",
            "title": "Overnight HRV & Slope",
            "status": hrv_status,
            "value": hrv_value,
            "baseline": f"60d: {hrv_low60:.1f}–{hrv_high60:.1f} ms (avg {hrv_avg60:.1f})",
            "delta": hrv_delta,
            "detail": hrv_detail,
        },
        {
            "id": "rhr_resp",
            "title": "Resting HR & Breathing",
            "status": rhr_status,
            "value": rhr_value,
            "baseline": f"60d: {rhr_low60:.1f}–{rhr_high60:.1f} bpm · Resp {resp_avg:.1f}",
            "delta": rhr_delta,
            "detail": rhr_detail,
        },
        {
            "id": "circadian_consistency",
            "title": "Circadian & Schedule Stability",
            "status": circ_status,
            "value": circ_value,
            "baseline": "Target: <90m bedtime drift",
            "delta": circ_delta,
            "detail": circ_detail,
        },
        {
            "id": "forearm_hr_efficiency",
            "title": "Forearm Strain & Watch HR",
            "status": forearm_status,
            "value": forearm_value,
            "baseline": f"Local Score: {local_score}/100 ({local_status_label})",
            "delta": forearm_delta,
            "detail": forearm_detail,
        },
    ]

    # Night-by-night table (newest first, up to 14 nights)
    recent_nights: list[dict[str, Any]] = []
    start_idx = max(0, len(watch_days) - 14)
    for idx in range(len(watch_days) - 1, start_idx - 1, -1):
        row = watch_days[idx]
        prev_row = watch_days[idx - 1] if idx > 0 else None
        tot = float(row.get("sleep_total_min") or 0.0)
        d_min = row.get("sleep_deep_min")
        r_min = row.get("sleep_rem_min")
        c_min = row.get("sleep_core_min")
        a_min = row.get("sleep_awake_min")

        cur_hrv = row.get("hrv_effective_ms")
        prev_hrv = prev_row.get("hrv_effective_ms") if prev_row else None
        hrv_delta_prev = (
            round(float(cur_hrv) - float(prev_hrv), 1)
            if cur_hrv is not None and prev_hrv is not None
            else None
        )
        if cur_hrv is None:
            row_hrv_status = "caution"
        elif float(cur_hrv) < hrv_low60:
            row_hrv_status = "low"
        elif hrv_delta_prev is not None and hrv_delta_prev <= -4.0:
            row_hrv_status = "caution"
        else:
            row_hrv_status = "good"

        cur_rhr = row.get("rhr_bpm")
        if cur_rhr is None:
            row_rhr_status = "good"
        elif float(cur_rhr) > rhr_high60:
            row_rhr_status = "high"
        else:
            row_rhr_status = "good"

        w_day = workouts_by_date.get(row["date"])
        workout_obj = None
        if w_day:
            workout_obj = {
                "session_type": w_day.get("session_type"),
                "drill_type": w_day.get("drill_type"),
                "rope_mode": w_day.get("rope_mode"),
                "feeling_strong": w_day.get("feeling_strong"),
                "rpe": w_day.get("rpe"),
                "peak_pump": w_day.get("peak_pump"),
                "watch_hr_avg": w_day.get("watch_hr_avg"),
                "finger_summary": w_day.get("finger_summary"),
            }

        recent_nights.append(
            {
                "date": row["date"],
                "sleep_score": row.get("sleep_score"),
                "sleep_total_min": row.get("sleep_total_min"),
                "sleep_deep_min": d_min,
                "sleep_rem_min": r_min,
                "sleep_core_min": c_min,
                "sleep_awake_min": a_min,
                "deep_pct": round((d_min / tot) * 100.0, 1) if d_min is not None and tot > 0 else None,
                "rem_pct": round((r_min / tot) * 100.0, 1) if r_min is not None and tot > 0 else None,
                "core_pct": round((c_min / tot) * 100.0, 1) if c_min is not None and tot > 0 else None,
                "bedtime_local": row.get("bedtime_local"),
                "wake_local": row.get("wake_local"),
                "hrv_ms": cur_hrv,
                "hrv_delta_prev": hrv_delta_prev,
                "hrv_status": row_hrv_status,
                "rhr_bpm": cur_rhr,
                "rhr_status": row_rhr_status,
                "resp_rate": row.get("resp_rate"),
                "workout": workout_obj,
            }
        )

    return {
        "has_data": True,
        "latest_date": latest_date,
        "verdict_level": verdict_level,
        "verdict_badge": verdict_badge,
        "headline": headline,
        "summary": summary,
        "mismatch_alert": mismatch_alert,
        "systemic": {
            "score": sys_score,
            "status": sys_status_label,
            "detail": f"Watch Score {int(latest_score) if latest_score is not None else '—'}/100 · Deep {latest_deep:.0f}m" if latest_deep is not None else f"Watch Score {int(latest_score) if latest_score is not None else '—'}/100",
        },
        "local": {
            "score": local_score,
            "status": local_status_label,
            "detail": forearm_delta,
        },
        "signals": signals,
        "recent_nights": recent_nights,
    }


def _clamp(val: float, lo: float, hi: float) -> float:
    return max(lo, min(hi, val))


def _battery_zone(score: int) -> tuple[str, str, str]:
    if score >= 80:
        return "peak", "Peak Charge", "green"
    if score >= 60:
        return "ready", "Ready to Train", "emerald"
    if score >= 40:
        return "moderate", "Moderate — Cap Volume", "amber"
    return "recharge", "Low Battery — Recharge", "red"


def _bottleneck_battery_score(s: float, f: float, n: float) -> int:
    weighted = 0.35 * s + 0.35 * f + 0.30 * n
    weakest = min(s, f, n)
    return int(round(_clamp(0.65 * weighted + 0.35 * weakest, 10.0, 100.0)))


def _evaluate_watch_verification(
    has_watch: bool,
    watch_sys_raw: float | None,
    sleep_feeling: str | None,
    forearm_feeling: str | None,
) -> tuple[str, str, str]:
    """Classify 4-quadrant agreement between Apple Watch metrics and subjective daily check-in."""
    has_subj = sleep_feeling is not None or forearm_feeling is not None
    if has_watch and watch_sys_raw is not None and has_subj:
        watch_good = watch_sys_raw >= 70.0
        subj_neg = sleep_feeling == "nok" or forearm_feeling == "sore"
        subj_pos = sleep_feeling in ("ok", "great") or (sleep_feeling is None and forearm_feeling == "fresh")
        if watch_good and subj_neg:
            return (
                "masked_fatigue",
                "Watch High vs. Felt Tired/Sore",
                "Watch biomarkers look solid, yet your check-in flags fatigue (possible HRV masking or light sleep). Cap volume and avoid grinding.",
            )
        if watch_good and subj_pos:
            return (
                "aligned_ready",
                "Verified Ready (Watch + Feel Agree)",
                "Both Apple Watch overnight metrics and your subjective check-in confirm strong systemic readiness.",
            )
        if (not watch_good) and subj_pos and not subj_neg:
            return (
                "watch_dip_feel_good",
                "Watch Dip, Feel Rested — Warmup Check",
                "Watch flagged suppressed overnight metrics while you feel rested. Warm up normally and judge intensity on your final RIR-2 warmup pull.",
            )
        if (not watch_good) and subj_neg:
            return (
                "aligned_strained",
                "Confirmed Strain (Watch + Feel Agree)",
                "Both Apple Watch metrics and your morning check-in confirm incomplete recovery. Prioritize rest or light easy climbing.",
            )
    if has_watch:
        return (
            "watch_only",
            "Watch Data Only (Add 1-Tap Check-In)",
            "Using Apple Watch overnight metrics. Tap today's Sleep check-in to cross-check for HRV masking or light-sleep blind spots.",
        )
    if has_subj:
        return (
            "subjective_only",
            "Check-In Only (Watch Sync Pending)",
            "Using your subjective check-in and 24–72h workout decay until your next Apple Health export.zip drop.",
        )
    return (
        "unverified",
        "Estimated from Load Curve",
        "No Watch export or check-in for this day yet. Estimated from your 24–72h climbing and finger recovery curves.",
    )


def _build_battery_plan_match(
    s: int,
    f: int,
    n: int,
    battery_score: int,
    today_suggestion: dict[str, Any] | None,
) -> dict[str, Any]:
    """Compare today's or next planned session against the specific sub-tank it stresses."""
    next_ps = None
    if today_suggestion:
        next_ps = today_suggestion.get("exact_match") or today_suggestion.get("next_upcoming")
    if not next_ps:
        if battery_score >= 70:
            return {
                "status": "green",
                "session_label": "Open Day",
                "advice": "All three tanks support quality climbing or finger strength today.",
            }
        if battery_score >= 45:
            return {
                "status": "modify",
                "session_label": "Open Day",
                "advice": "Moderate charge — keep climbing relaxed (low pump) and leave 2+ reps in reserve on edges.",
            }
        return {
            "status": "swap",
            "session_label": "Open Day",
            "advice": "Low charge — rest, walk, or do gentle mobility today so your tanks refill.",
        }

    stype = str(next_ps.get("session_type") or "Endurance")
    inc_finger = bool(next_ps.get("include_finger"))
    label = f"{next_ps.get('weekday', '')} ({next_ps.get('date', '')[5:]}) · {stype}"
    if inc_finger:
        label += " + Finger"

    if stype == "Conditioning":
        return {
            "status": "green",
            "session_label": label,
            "advice": "Conditioning, mobility, and antagonist work supports recovery and joint health at any battery level.",
        }

    if stype == "Power Endurance":
        if f < 45 or battery_score < 45:
            return {
                "status": "swap",
                "session_label": label,
                "advice": f"Forearm tank is depleted ({f}%). Swap high-pump sets for easy low-pump ARC (Pump ≤ 3/10) or rest.",
            }
        if f < 65 or s < 58 or battery_score < 62:
            return {
                "status": "modify",
                "session_label": label,
                "advice": f"Forearm tank is moderate ({f}%). Trim 1 set, keep full 10–12 min rests, and stop before Pump 9/10.",
            }
        return {
            "status": "green",
            "session_label": label,
            "advice": f"Forearm ({f}%) and Systemic ({s}%) tanks support full Power Endurance quality today.",
        }

    if stype == "Strength" or inc_finger:
        if n < 45 or battery_score < 42:
            return {
                "status": "swap",
                "session_label": label,
                "advice": f"Finger & Power tank is low ({n}%). Skip heavy edge pulls or steep limit moves and favor light recovery.",
            }
        if n < 65 or s < 58:
            return {
                "status": "modify",
                "session_label": label,
                "advice": f"Finger tank is partial ({n}%). Reduce pickup load ~5%, extend rests to 3.5–4 min, and stop at crisp RIR 2–3.",
            }
        if stype == "Endurance" and inc_finger and f < 55:
            return {
                "status": "modify",
                "session_label": label,
                "advice": f"Fingers are ready ({n}%) for pickups, but Forearms are tired ({f}%): cap ARC at 1×20 min easy (Pump ≤ 3/10).",
            }
        return {
            "status": "green",
            "session_label": label,
            "advice": f"Finger & Power tank ({n}%) supports crisp recruitment and planned load today.",
        }

    # Endurance
    if s < 42 or battery_score < 38:
        return {
            "status": "swap",
            "session_label": label,
            "advice": f"Systemic charge is low ({s}%). Prioritize sleep and full rest today.",
        }
    if f < 55:
        return {
            "status": "modify",
            "session_label": label,
            "advice": f"Forearms are still recovering ({f}%). Keep climbing strictly easy (big holds, Pump ≤ 3/10, 1×20–24 min).",
        }
    return {
        "status": "green",
        "session_label": label,
        "advice": f"Endurance fits today's tanks well (Systemic {s}%, Forearm {f}%) — focus on quiet feet and relaxed breathing.",
    }


def _count_failed_sets(
    session: dict[str, Any],
    is_pe: bool = False,
    rpe: float = 0.0,
    pump: float = 0.0,
) -> int:
    """Count failed/incomplete/exhausted sets; 'hung'/'took' counts only on high-strain PE sessions."""
    always_fail_terms = ("fell", "fail", "3/4", "2/4", "1/4", "0/4", "too tired", "exhaust")
    pe_fail_terms = ("hung", "took")
    allow_pe_terms = is_pe and (rpe >= 8.0 or pump >= 8.0)
    fail_terms = always_fail_terms + pe_fail_terms if allow_pe_terms else always_fail_terms
    raw_sets = session.get("set_logs") or session.get("sets_json")
    sets_list: list[Any] = []
    if isinstance(raw_sets, list):
        sets_list = raw_sets
    elif isinstance(raw_sets, str) and raw_sets.strip().startswith("["):
        try:
            parsed = json.loads(raw_sets)
            if isinstance(parsed, list):
                sets_list = parsed
        except json.JSONDecodeError:
            sets_list = []
    count = 0
    if sets_list:
        for s in sets_list:
            if not isinstance(s, dict):
                continue
            blob = f"{s.get('outcome') or ''} {s.get('comment') or ''} {s.get('grade') or ''}".lower()
            if any(t in blob for t in fail_terms):
                count += 1
    else:
        blob = f"{session.get('grades_summary') or ''} {session.get('raw_notes') or ''}".lower()
        for t in ("fell early", "fell lap", "too tired", "failed"):
            count += blob.count(t)
    return min(10, count)


def compute_daily_battery(
    conn: sqlite3.Connection,
    health: dict[str, Any] | None = None,
    climbing: dict[str, Any] | None = None,
    finger: list[dict[str, Any]] | None = None,
    today_suggestion: dict[str, Any] | None = None,
    target_date: str | None = None,
) -> dict[str, Any]:
    """Compute the 3-system Daily Climbing Battery (0-100%) and 4-quadrant Watch-vs-Check-In verification."""
    from datetime import timedelta

    health_data = health if health is not None else compute_health_readiness_series(conn, limit=None)
    climbing_data = climbing if climbing is not None else compute_climbing_with_watch(conn)
    finger_data = finger if finger is not None else enrich_finger_sessions(conn)

    today_iso = target_date or date.today().isoformat()
    today_d = date.fromisoformat(today_iso)
    max_timeline_iso = (today_d + timedelta(days=30)).isoformat()

    health_by_date: dict[str, dict[str, Any]] = {
        r["date"]: r for r in (health_data.get("series") or [])
    }
    watch_dates_set = {
        r["date"]
        for r in (health_data.get("series") or [])
        if r.get("sleep_total_min") is not None or r.get("hrv_effective_ms") is not None
    }

    climb_by_date: dict[str, list[dict[str, Any]]] = {}
    for c in climbing_data.get("sessions") or []:
        if c.get("date"):
            climb_by_date.setdefault(c["date"], []).append(c)

    finger_by_date: dict[str, list[dict[str, Any]]] = {}
    for f in finger_data or []:
        if f.get("date") and f.get("protocol_type") != "rest_skip":
            finger_by_date.setdefault(f["date"], []).append(f)

    checkins_by_date: dict[str, dict[str, Any]] = {}
    try:
        for r in conn.execute("SELECT * FROM daily_checkins ORDER BY date ASC").fetchall():
            checkins_by_date[r["date"]] = dict(r)
    except sqlite3.OperationalError:
        pass

    arc_hr_sessions = [
        float(s["watch_hr_avg"])
        for s in (climbing_data.get("sessions") or [])
        if s.get("session_type") == "Endurance" and s.get("watch_hr_avg") is not None
    ]
    typical_arc_hr = _mean(arc_hr_sessions[-4:]) if arc_hr_sessions else None

    active_dates = (
        set(watch_dates_set)
        | set(climb_by_date.keys())
        | set(finger_by_date.keys())
        | set(checkins_by_date.keys())
    )
    filtered_dates = sorted(d for d in active_dates if d <= max_timeline_iso)
    if today_iso not in filtered_dates:
        filtered_dates.append(today_iso)
        filtered_dates.sort()

    # Track rolling history during forward simulation
    forearm_fatigue = 8.0
    finger_fatigue = 6.0
    prev_date_obj: date | None = None
    prev_evening_battery: int | None = None
    prev_sys_exertion_drain = 0.0
    prev_overload_label: str | None = None

    recent_watch_sys: list[float] = []
    recent_hrv_vals: list[float] = []
    recent_deep_vals: list[float] = []
    recent_sleep_mins: list[float] = []
    recent_bedtimes: list[str] = []

    srpe_events: list[tuple[date, float]] = []
    pe_dates_hist: list[date] = []
    rated_feel_events: list[tuple[date, int]] = []
    proto_pct_hist: dict[str, list[tuple[date, float]]] = {}

    day_points: list[dict[str, Any]] = []
    by_date: dict[str, dict[str, Any]] = {}

    latest_watch_date = health_data.get("latest_date")

    for d_str in filtered_dates:
        d_obj = date.fromisoformat(d_str)
        dt_days = (d_obj - prev_date_obj).days if prev_date_obj is not None else 1
        dt_days = max(1, dt_days)

        w_row = health_by_date.get(d_str)
        has_watch = d_str in watch_dates_set and w_row is not None
        ck_row = checkins_by_date.get(d_str)
        c_rows = climb_by_date.get(d_str, [])
        f_rows = finger_by_date.get(d_str, [])

        # Resolve subjective morning check-in (explicit check-in takes priority over workout sleep_ok)
        sleep_feeling: str | None = ck_row.get("sleep_feeling") if ck_row else None
        forearm_feeling: str | None = ck_row.get("forearm_feeling") if ck_row else None
        checkin_source: str | None = "morning_checkin" if (sleep_feeling or forearm_feeling) else None
        if sleep_feeling is None:
            workout_sleep_oks = [r.get("sleep_ok") for r in c_rows + f_rows if r.get("sleep_ok") is not None]
            if workout_sleep_oks:
                sleep_feeling = "ok" if workout_sleep_oks[-1] else "nok"
                checkin_source = checkin_source or "workout_log"

        # 1. Systemic & Sleep Tank (S)
        watch_sys_raw: float | None = None
        if has_watch and w_row is not None:
            confidence = "exact_watch"
            base = float(w_row.get("readiness_score") or w_row.get("sleep_score") or 75.0)
            sys_val = base

            deep_min = w_row.get("sleep_deep_min")
            deep_avg = w_row.get("deep_60d_avg") or (_mean(recent_deep_vals[-60:]) if recent_deep_vals else None)
            deep_low = w_row.get("deep_60d_low")
            prev_deep = recent_deep_vals[-1] if recent_deep_vals else None
            if deep_min is not None and deep_avg is not None:
                sharp_drop = prev_deep is not None and prev_deep > 0 and deep_min <= 0.58 * prev_deep
                if (deep_low is not None and deep_min < deep_low) or (sharp_drop and deep_min < deep_avg):
                    sys_val -= 12.0
                elif deep_min < 0.85 * deep_avg:
                    sys_val -= 5.0
                elif deep_min >= 1.05 * deep_avg:
                    sys_val += 3.0

            cur_hrv = w_row.get("hrv_effective_ms")
            if cur_hrv is not None:
                hrv_seq = recent_hrv_vals[-4:] + [float(cur_hrv)]
                drop_streak = 0
                for i in range(len(hrv_seq) - 1, 0, -1):
                    if hrv_seq[i] < hrv_seq[i - 1] - 0.3:
                        drop_streak += 1
                    else:
                        break
                rise_streak = 0
                for i in range(len(hrv_seq) - 1, 0, -1):
                    if hrv_seq[i] > hrv_seq[i - 1] + 0.3:
                        rise_streak += 1
                    else:
                        break
                hrv_low = w_row.get("hrv_60d_low")
                if drop_streak >= 3:
                    sys_val -= 10.0
                elif drop_streak == 2:
                    sys_val -= 5.0
                elif rise_streak >= 2 and (hrv_low is None or float(cur_hrv) >= float(hrv_low)):
                    sys_val += 3.0

            # Multi-night sleep debt & circadian shift
            cur_slp = w_row.get("sleep_total_min")
            if cur_slp is not None:
                slp_win = recent_sleep_mins[-3:] + [float(cur_slp)]
                slp_baseline = float(w_row.get("sleep_7d_avg_min") or 420.0)
                debt_3d = sum(m - max(405.0, min(465.0, slp_baseline)) for m in slp_win[-3:])
                if debt_3d < -150.0 or any(m < 270.0 for m in slp_win[-4:]):
                    sys_val -= 6.0

            cur_bt = w_row.get("bedtime_local")
            if cur_bt and recent_bedtimes:
                shifts = [
                    _circular_clock_diff_min(cur_bt, prev_bt) or 0.0
                    for prev_bt in recent_bedtimes[-3:]
                ]
                if max(shifts, default=0.0) >= 120.0:
                    sys_val -= 5.0

            watch_sys_raw = _clamp(sys_val, 15.0, 100.0)

            # Subjective cross-check adjustment (catches HRV masking & light-sleep blind spots)
            if sleep_feeling == "nok":
                sys_val -= 9.0 if watch_sys_raw >= 72.0 else 4.0
            elif sleep_feeling == "great":
                sys_val += 3.0

            s_score = int(round(_clamp(sys_val, 15.0, 100.0)))
            recent_watch_sys.append(watch_sys_raw)
            if cur_hrv is not None:
                recent_hrv_vals.append(float(cur_hrv))
            if deep_min is not None:
                recent_deep_vals.append(float(deep_min))
            if cur_slp is not None:
                recent_sleep_mins.append(float(cur_slp))
            if cur_bt:
                recent_bedtimes.append(str(cur_bt))
        else:
            confidence = "estimated"
            rolling_w = _mean(recent_watch_sys[-7:]) if recent_watch_sys else 78.0
            sys_val = 0.65 * rolling_w + 0.35 * 78.0
            if sleep_feeling == "great":
                sys_val += 8.0
            elif sleep_feeling == "nok":
                sys_val -= 16.0
            s_score = int(round(_clamp(sys_val, 20.0, 96.0)))

        # 2. Overnight decay into morning of date d (extended recovery curve on deep overreach)
        sleep_repair_mult = 1.08 if s_score >= 82 else (1.0 if s_score >= 60 else 0.84)
        tau_f = 2.55 if forearm_fatigue > 65.0 else (2.35 if forearm_fatigue > 45.0 else 2.0)
        tau_n = 2.35 if finger_fatigue > 65.0 else 2.15
        forearm_fatigue *= math.exp(-dt_days * sleep_repair_mult / tau_f)
        finger_fatigue *= math.exp(-dt_days * sleep_repair_mult / tau_n)

        # Residual CNS carryover from an overloaded session yesterday
        cns_carryover = (
            round(0.22 * prev_sys_exertion_drain)
            if (dt_days == 1 and prev_sys_exertion_drain >= 14.0)
            else 0
        )
        s_morning = int(round(_clamp(s_score - cns_carryover, 18.0, 100.0)))

        # Rolling ACWR (7d acute / 28d chronic weekly avg)
        cut_7 = d_obj - timedelta(days=6)
        cut_28 = d_obj - timedelta(days=27)
        srpe_events_28 = [(ed, ev) for ed, ev in srpe_events if cut_28 <= ed < d_obj]
        acute_7 = sum(ev for ed, ev in srpe_events_28 if ed >= cut_7)
        chronic_28 = sum(ev for _, ev in srpe_events_28) / 4.0
        acwr = round(acute_7 / max(120.0, chronic_28), 2) if len(srpe_events_28) >= 1 else 0.0
        acwr_pen = min(12.0, (acwr - 1.30) * 20.0) if (len(srpe_events_28) >= 4 and acwr > 1.30) else 0.0

        # Lingering low Feeling Strong penalty from recent workouts (decays after 3+ rest days)
        cut_5 = d_obj - timedelta(days=5)
        recent_rated = [(ed, fv) for ed, fv in rated_feel_events if cut_5 <= ed < d_obj]
        low_feel_recent = sum(1 for _, fv in recent_rated if fv <= 2)
        days_since_rated = (d_obj - recent_rated[-1][0]).days if recent_rated else 99
        if low_feel_recent >= 2 and days_since_rated <= 2:
            feel_pen_f = 12.0
            feel_pen_n = 7.0
        else:
            feel_pen_f = 0.0
            feel_pen_n = 0.0

        fc_mod_f = -12.0 if forearm_feeling == "sore" else (5.0 if forearm_feeling == "fresh" else 0.0)
        fc_mod_n = -9.0 if forearm_feeling == "sore" else (4.0 if forearm_feeling == "fresh" else 0.0)

        f_morning = int(round(_clamp(100.0 - forearm_fatigue - acwr_pen - feel_pen_f + fc_mod_f, 8.0, 100.0)))
        n_morning = int(round(_clamp(100.0 - finger_fatigue - 0.5 * acwr_pen - feel_pen_n + fc_mod_n, 10.0, 100.0)))
        morning_battery = _bottleneck_battery_score(s_morning, f_morning, n_morning)

        overnight_recharge = (
            max(0, morning_battery - prev_evening_battery)
            if prev_evening_battery is not None
            else 0
        )

        # 3. Same-day workout drain impulses (applied after morning snapshot)
        day_f_drain = 0.0
        day_n_drain = 0.0
        day_has_workout = bool(c_rows or f_rows)
        day_pe_seen = False
        hard_climb_count = 0
        hard_finger_count = 0
        has_high_rir_finger = False
        has_volume_or_str = False
        day_failed_sets = 0

        recent_3d_pe = sum(1 for pd in pe_dates_hist if 1 <= (d_obj - pd).days <= 3)

        for c in c_rows:
            stype = str(c.get("session_type") or "Endurance")
            if stype == "Conditioning":
                dur_c = _clamp(float(c.get("duration_min") or 20.0), 10.0, 90.0)
                rpe_c = _clamp(float(c.get("rpe") or 3.0), 1.0, 4.0)
                srpe_events.append((d_obj, dur_c * rpe_c * 0.35))
                day_f_drain += 2.0
                day_n_drain += 1.0
                continue
            hard_climb_count += 1
            drill = str(c.get("drill_type") or "")
            ending = str(c.get("session_ending") or "")
            wall_angle = str(c.get("wall_angle") or "").lower()
            steep_mult = 1.20 if ("steep" in wall_angle or "overhang" in wall_angle or "30" in wall_angle) else 1.0
            sets_cnt = float(c.get("sets_count") or 0)
            dur_raw = _clamp(float(c.get("duration_min") or c.get("arc_minutes") or (45.0 if stype == "Strength" else 65.0)), 15.0, 180.0)
            rpe = _clamp(float(c.get("rpe") or (5.5 if stype == "Endurance" else 7.5)), 2.0, 10.0)
            pump = _clamp(
                float(
                    c.get("peak_pump")
                    or (3.5 if stype == "Endurance" else (7.5 if stype == "Power Endurance" else 4.5))
                ),
                1.0,
                10.0,
            )
            is_pe = stype == "Power Endurance" or drill in PE_DRILLS
            failed_sets = _count_failed_sets(c, is_pe=is_pe, rpe=rpe, pump=pump)
            day_failed_sets += failed_sets
            eff_dur = max(dur_raw, min(150.0, sets_cnt * 15.0)) if (is_pe and sets_cnt > 0) else dur_raw
            srpe = eff_dur * rpe
            srpe_events.append((d_obj, srpe))

            pump_mult = 0.65 + 0.08 * pump + (0.28 if pump >= 8.0 else 0.0) + (0.20 if pump >= 9.5 else 0.0)
            if is_pe:
                pillar_f = 1.22
                day_pe_seen = True
            elif stype == "Strength":
                pillar_f = 0.85
                has_volume_or_str = True
            else:
                pillar_f = 0.72 if pump <= 4.5 else 0.96
                if srpe >= 300.0 or eff_dur >= 60.0:
                    has_volume_or_str = True

            exhausted = ending == "Fell / Exhausted" or rpe >= 9.5 or pump >= 9.5
            if exhausted or failed_sets >= 2:
                fail_pen_f = 10.0 + min(8.0, failed_sets * 2.5)
                fail_pen_n = 6.0 + min(6.0, failed_sets * 1.5)
            elif failed_sets == 1:
                fail_pen_f = 4.0
                fail_pen_n = 2.5
            else:
                fail_pen_f = 0.0
                fail_pen_n = 0.0

            hr_avg = c.get("watch_hr_avg")
            hr_pen = (
                4.0
                if (
                    stype == "Endurance"
                    and c.get("watch_hr_quality") in (None, "good")
                    and typical_arc_hr is not None
                    and hr_avg is not None
                    and float(hr_avg) >= typical_arc_hr + 8.0
                )
                else 0.0
            )
            pe_stack_mult = 1.25 if (is_pe and recent_3d_pe >= 1) else 1.0
            c_f_imp = _clamp((18.0 * (srpe / 600.0) * pump_mult * pillar_f + fail_pen_f + hr_pen) * pe_stack_mult, 6.0, 62.0)

            if stype == "Strength":
                c_n_imp = _clamp(20.0 * (rpe / 8.0) * steep_mult + fail_pen_n * 0.5, 12.0, 32.0)
            elif is_pe:
                c_n_imp = _clamp(13.5 * (rpe / 8.0) * steep_mult + fail_pen_n, 8.0, 26.0)
            else:
                c_n_imp = _clamp(5.0 + 8.0 * (srpe / 600.0) * steep_mult, 4.5, 18.0)

            if c.get("feeling_strong") is not None:
                fv = int(c["feeling_strong"])
                rated_feel_events.append((d_obj, fv))
                if fv <= 2:
                    c_f_imp += 6.0
                    c_n_imp += 4.0

            day_f_drain += c_f_imp
            day_n_drain += c_n_imp

        if day_pe_seen:
            pe_dates_hist.append(d_obj)

        for f in f_rows:
            proto = str(f.get("protocol_type") or "pickup_block")
            if proto == "submax_tendon_pulls":
                srpe_events.append((d_obj, 25.0))
                day_f_drain += 2.0
                day_n_drain += 4.0
                continue
            hard_finger_count += 1
            pct = f.get("pct_bw")
            hist = [pv for pd, pv in proto_pct_hist.get(proto, []) if (d_obj - pd).days <= 60]
            ref_pct = max(hist) if hist else (44.0 if proto in ("pickup_block", "dynamic_finger_curls") else 100.0)
            if pct is not None:
                proto_pct_hist.setdefault(proto, []).append((d_obj, float(pct)))

            rel = _clamp((float(pct) / ref_pct) if (pct is not None and ref_pct > 0) else 0.85, 0.55, 1.15)
            sets_v = float(f.get("sets") or 3)
            reps_v = float(f.get("reps") or 4)
            vol = _clamp((sets_v * reps_v) / 12.0, 0.35, 1.6)
            rirs = [float(x) for x in (f.get("rir_left"), f.get("rir_right")) if x is not None]
            min_rir = min(rirs) if rirs else 1.5
            if min_rir <= 1.0:
                has_high_rir_finger = True
            if min_rir <= 0.5:
                rir_mult = 1.42
            elif min_rir <= 1.0:
                rir_mult = 1.22
            elif min_rir <= 2.0:
                rir_mult = 0.92
            else:
                rir_mult = 0.68

            edge = f.get("edge_mm")
            edge_mult = 1.12 if (edge is not None and float(edge) <= 8.0 and float(edge) > 0) else (1.0 if (edge is None or float(edge) <= 12.0) else 0.88)
            base_imp = 21.0 * (rel ** 1.5) * vol * rir_mult * edge_mult
            if proto in HYPERTROPHY_FINGER_PROTOCOLS:
                f_f_imp = _clamp(0.85 * base_imp, 8.0, 28.0)
                f_n_imp = _clamp(0.60 * base_imp, 6.0, 22.0)
            else:
                f_n_imp = _clamp(base_imp, 6.0, 38.0)
                f_f_imp = _clamp(0.32 * f_n_imp, 3.0, 12.0)
            if f.get("feeling_strong") is not None:
                fv = int(f["feeling_strong"])
                rated_feel_events.append((d_obj, fv))
                if fv <= 2:
                    f_n_imp += 4.0

            srpe_events.append((d_obj, 90.0 * rel))
            day_f_drain += f_f_imp
            day_n_drain += f_n_imp

        # 4. Non-linear same-day compound stacking penalty
        compound_overload = False
        overload_label: str | None = None
        if hard_finger_count >= 1 and hard_climb_count >= 2:
            compound_overload = True
            day_f_drain = day_f_drain * 1.32 + 8.0
            day_n_drain = day_n_drain * 1.25 + 6.0
            overload_label = "Triple Stack Overload (Finger + Volume + Climbing PE)"
        elif hard_climb_count >= 2 and (has_volume_or_str or day_pe_seen):
            compound_overload = True
            day_f_drain = day_f_drain * 1.25 + 6.0
            day_n_drain = day_n_drain * 1.20 + 5.0
            overload_label = "Stacked Climbing Overload (Multi-Block Session)"
        elif hard_finger_count >= 1 and has_high_rir_finger and (day_pe_seen or day_failed_sets >= 2):
            compound_overload = True
            day_f_drain = day_f_drain * 1.20 + 5.0
            day_n_drain = day_n_drain * 1.18 + 5.0
            overload_label = "High-Load Finger (RIR≤1) + Power Endurance Overload"

        # 5. Same-day systemic / CNS exertion drain
        day_total_strain = day_f_drain + 0.8 * day_n_drain
        if not day_has_workout:
            sys_exertion_drain = 0.0
        elif day_total_strain <= 48.0 and not compound_overload:
            sys_exertion_drain = _clamp((day_total_strain - 18.0) * 0.25, 0.0, 7.0)
        else:
            sys_exertion_drain = _clamp(
                7.0
                + max(0.0, day_total_strain - 48.0) * 0.35
                + (6.0 if compound_overload else 0.0)
                + (4.0 if day_failed_sets >= 2 else 0.0),
                8.0,
                32.0,
            )

        forearm_fatigue = min(100.0, forearm_fatigue + day_f_drain)
        finger_fatigue = min(100.0, finger_fatigue + day_n_drain)

        f_evening = int(round(_clamp(100.0 - forearm_fatigue - acwr_pen - feel_pen_f + fc_mod_f, 8.0, 100.0)))
        n_evening = int(round(_clamp(100.0 - finger_fatigue - 0.5 * acwr_pen - feel_pen_n + fc_mod_n, 10.0, 100.0)))
        s_evening = int(round(_clamp(s_morning - sys_exertion_drain, 18.0, 100.0)))
        evening_battery = _bottleneck_battery_score(s_evening, f_evening, n_evening)
        workout_drain = max(0, morning_battery - evening_battery) if day_has_workout else 0

        ver_status, ver_label, ver_detail = _evaluate_watch_verification(
            has_watch, watch_sys_raw, sleep_feeling, forearm_feeling
        )

        # Historical days display morning readiness; today reflects workout drain if already trained today
        display_score = evening_battery if (d_str == today_iso and day_has_workout) else morning_battery
        display_s = s_evening if (d_str == today_iso and day_has_workout) else s_morning
        display_f = f_evening if (d_str == today_iso and day_has_workout) else f_morning
        display_n = n_evening if (d_str == today_iso and day_has_workout) else n_morning
        zone, zone_label, zone_color = _battery_zone(display_score)

        limiting_key, limiting_label, limiting_val = min(
            [
                ("systemic", "Autonomic & Sleep", display_s),
                ("forearm", "Forearm & Pump", display_f),
                ("finger", "Finger & Power", display_n),
            ],
            key=lambda item: item[2],
        )

        active_overload_note = overload_label if (d_str == today_iso and day_has_workout) else (
            f"Recovering from yesterday: {prev_overload_label}" if (dt_days == 1 and cns_carryover > 0 and prev_overload_label) else overload_label
        )

        pt = {
            "date": d_str,
            "score": display_score,
            "morning_score": morning_battery,
            "evening_score": evening_battery,
            "overnight_recharge_pct": overnight_recharge,
            "workout_drain_pct": workout_drain,
            "systemic": display_s,
            "forearm": display_f,
            "finger": display_n,
            "compound_overload": compound_overload,
            "overload_label": active_overload_note,
            "sys_exertion_drain": round(sys_exertion_drain, 1),
            "cns_carryover": cns_carryover,
            "zone": zone,
            "zone_label": zone_label,
            "zone_color": zone_color,
            "limiting_tank": limiting_key,
            "limiting_label": limiting_label,
            "limiting_score": limiting_val,
            "confidence": confidence,
            "acwr": acwr,
            "has_workout": day_has_workout,
            "watch_sys_raw": round(watch_sys_raw, 1) if watch_sys_raw is not None else None,
            "checkin_sleep": sleep_feeling,
            "checkin_forearm": forearm_feeling,
            "checkin_source": checkin_source,
            "verification_status": ver_status,
            "verification_label": ver_label,
            "verification_detail": ver_detail,
        }
        day_points.append(pt)
        by_date[d_str] = pt

        prev_date_obj = d_obj
        prev_evening_battery = evening_battery
        prev_sys_exertion_drain = sys_exertion_drain
        prev_overload_label = overload_label

    today_pt = by_date.get(today_iso) or day_points[-1]
    days_since_watch = (
        (date.fromisoformat(today_iso) - date.fromisoformat(latest_watch_date)).days
        if latest_watch_date
        else None
    )

    plan_match = _build_battery_plan_match(
        today_pt["systemic"],
        today_pt["forearm"],
        today_pt["finger"],
        today_pt["score"],
        today_suggestion,
    )

    # Latest day that had both Watch data and subjective check-in (for verification card)
    latest_verified = next(
        (
            p
            for p in reversed(day_points)
            if p["verification_status"]
            in ("aligned_ready", "masked_fatigue", "watch_dip_feel_good", "aligned_strained")
        ),
        None,
    )

    recent_checkins = [
        {
            "date": ck["date"],
            "sleep_feeling": ck.get("sleep_feeling"),
            "forearm_feeling": ck.get("forearm_feeling"),
            "verification_status": by_date.get(ck["date"], {}).get("verification_status"),
            "verification_label": by_date.get(ck["date"], {}).get("verification_label"),
        }
        for ck in sorted(checkins_by_date.values(), key=lambda x: x["date"], reverse=True)[:10]
    ]

    # Rolling 14d alignment stats for Watch vs. Subjective verification
    verified_counts: dict[str, int] = {
        "aligned_ready": 0,
        "masked_fatigue": 0,
        "watch_dip_feel_good": 0,
        "aligned_strained": 0,
    }
    for p in day_points[-30:]:
        st = p["verification_status"]
        if st in verified_counts:
            verified_counts[st] += 1

    today_checkin = checkins_by_date.get(today_iso)
    today_payload = {
        **today_pt,
        "latest_watch_date": latest_watch_date,
        "days_since_watch": days_since_watch,
        "tanks": [
            {
                "id": "systemic",
                "label": "Autonomic & Sleep",
                "score": today_pt["systemic"],
                "recovery_window": "~12–24h",
                "detail": (
                    "Exact Watch sleep stages, HRV slope & RHR"
                    if today_pt["confidence"] == "exact_watch"
                    else f"Estimated from 60d Watch baseline ({days_since_watch}d ago) + check-in"
                    if days_since_watch is not None
                    else "Estimated from check-in & baseline"
                )
                + (
                    f" · CNS exertion −{round(today_pt['sys_exertion_drain'])}%"
                    if (today_pt["has_workout"] and (today_pt.get("sys_exertion_drain") or 0) >= 8)
                    else (
                        f" · Residual CNS load −{today_pt['cns_carryover']}%"
                        if (today_pt.get("cns_carryover") or 0) > 0
                        else ""
                    )
                ),
            },
            {
                "id": "forearm",
                "label": "Forearm & Pump",
                "score": today_pt["forearm"],
                "recovery_window": "~36–72h",
                "detail": (
                    f"ACWR load ratio {today_pt['acwr']:.2f}"
                    + (f" · Workout drain −{today_pt['workout_drain_pct']}%" if today_pt["workout_drain_pct"] > 0 else "")
                    + (f" · {today_pt['overload_label']}" if today_pt.get("overload_label") else "")
                ),
            },
            {
                "id": "finger",
                "label": "Finger & Power",
                "score": today_pt["finger"],
                "recovery_window": "~36–72h",
                "detail": "Weighted by %BW load, RIR proximity, edge depth & steep strength days",
            },
        ],
        "plan_match": plan_match,
        "checkin_today": {
            "date": today_iso,
            "sleep_feeling": today_checkin.get("sleep_feeling") if today_checkin else None,
            "forearm_feeling": today_checkin.get("forearm_feeling") if today_checkin else None,
        },
        "latest_verified": latest_verified,
        "verified_counts_30d": verified_counts,
    }

    return {
        "today": today_payload,
        "series": day_points,
        "recent_days": day_points[-14:],
        "by_date": by_date,
        "recent_checkins": recent_checkins,
        "methodology_short": (
            "Weakest-link 3-system model (0.65×weighted + 0.35×min): Autonomic & Sleep (Watch stages/HRV/RHR + check-in), "
            "Forearm & Pump (duration×RPE×pump decay), and Finger & Power (%BW×volume×RIR decay)."
        ),
    }


def get_dashboard_payload(conn: sqlite3.Connection) -> dict[str, Any]:
    # Return full health series so Bevel-style 30D / 3M / 6M / 1Y / Max switching is instant
    health = compute_health_readiness_series(conn, limit=None)
    finger = enrich_finger_sessions(conn)
    climbing = compute_climbing_with_watch(conn)
    weekly = compute_weekly_summary_and_plan(conn)
    program = get_program_payload(conn)
    pump_scale = [dict(r) for r in conn.execute("SELECT * FROM pump_scale ORDER BY level ASC").fetchall()]
    memories = [
        dict(r)
        for r in conn.execute("SELECT * FROM coach_memory WHERE active = 1 ORDER BY id ASC").fetchall()
    ]
    recovery_insights = compute_recovery_insights(health, climbing, finger)
    priorities = compute_training_priorities_and_travel(
        conn,
        climbing_sessions=climbing["sessions"],
        finger_sessions=finger,
        program_sessions=program.get("today_suggestion", {}).get("this_week_sessions", []),
    )
    daily_battery = compute_daily_battery(
        conn,
        health=health,
        climbing=climbing,
        finger=finger,
        today_suggestion=program["today_suggestion"],
    )
    if priorities["jetlag_status"]["active"]:
        jl = priorities["jetlag_status"]
        bt_today = daily_battery["today"]
        if bt_today["confidence"] != "exact_watch" or (bt_today.get("watch_sys_raw") or 0) >= 72:
            jl_pen = 8 if jl["phase"] == "acute" else 4
            bt_today["systemic"] = int(max(15, bt_today["systemic"] - jl_pen))
            bt_today["score"] = _bottleneck_battery_score(
                bt_today["systemic"], bt_today["forearm"], bt_today["finger"]
            )
            zone, z_lbl, z_col = _battery_zone(bt_today["score"])
            bt_today["zone"] = zone
            bt_today["zone_label"] = z_lbl
            bt_today["zone_color"] = z_col
        bt_today["plan_match"]["advice"] = f"{jl['summary']}: {jl['guidance']}"
    bat_by_date = daily_battery["by_date"]
    for h_row in health["series"]:
        bp = bat_by_date.get(h_row["date"])
        if bp:
            h_row["battery_score"] = bp["score"]
            h_row["battery_systemic"] = bp["systemic"]
            h_row["battery_forearm"] = bp["forearm"]
            h_row["battery_finger"] = bp["finger"]
            h_row["battery_zone"] = bp["zone"]
            h_row["checkin_sleep"] = bp["checkin_sleep"]
            h_row["checkin_forearm"] = bp["checkin_forearm"]
            h_row["verification_status"] = bp["verification_status"]
            h_row["verification_label"] = bp["verification_label"]
    for n_row in recovery_insights.get("recent_nights") or []:
        bp = bat_by_date.get(n_row["date"])
        if bp:
            n_row["battery_score"] = bp["score"]
            n_row["checkin_sleep"] = bp["checkin_sleep"]
            n_row["checkin_forearm"] = bp["checkin_forearm"]
            n_row["verification_status"] = bp["verification_status"]
            n_row["verification_label"] = bp["verification_label"]

    pickups_10 = [f for f in finger if f["protocol_type"] == "pickup_block" and f["edge_mm"] == 10 and f["weight_kg"] is not None]
    pickups_8 = [f for f in finger if f["protocol_type"] == "pickup_block" and f["edge_mm"] == 8 and f["weight_kg"] is not None]
    one_arm = [f for f in finger if f["protocol_type"] == "one_arm_hang" and f["weight_kg"] is not None]

    recent_feel = [
        x["feeling_strong"]
        for x in (climbing["sessions"][-12:] + finger[-8:])
        if x.get("feeling_strong") is not None
    ]
    avg_feeling_strong = round(_mean(recent_feel), 1) if recent_feel else None

    pillar_counts = {
        "Endurance": sum(1 for s in climbing["sessions"] if s.get("session_type") == "Endurance"),
        "Power Endurance": sum(1 for s in climbing["sessions"] if s.get("session_type") == "Power Endurance"),
        "Strength": sum(1 for s in climbing["sessions"] if s.get("session_type") == "Strength"),
        "Conditioning": sum(1 for s in climbing["sessions"] if s.get("session_type") == "Conditioning"),
    }

    watch_reminder = compute_watch_sync_reminder(conn, health)
    alerts: list[dict[str, str]] = []

    if priorities["jetlag_status"]["active"]:
        jl = priorities["jetlag_status"]
        alerts.append(
            {
                "level": "warning" if jl["phase"] == "acute" else "info",
                "title": jl["summary"],
                "detail": jl["guidance"],
            }
        )
    if priorities["finger_priority"]["status"] in ("overdue", "due_soon"):
        fp = priorities["finger_priority"]
        alerts.append(
            {
                "level": "warning" if fp["status"] == "overdue" else "info",
                "title": fp["headline"],
                "detail": fp["action"],
            }
        )

    cur_wk = weekly["current_week_code"]
    cur_plan = next((p for p in weekly["plan_vs_actual"] if p["week_code"] == cur_wk), None)
    cur_prog_sessions = program["today_suggestion"]["this_week_sessions"]
    planned_endurance_only = bool(cur_prog_sessions) and all(ps.get("session_type") == "Endurance" for ps in cur_prog_sessions)
    if cur_plan and cur_plan["actual_climbing"] and planned_endurance_only:
        has_pe_or_doubles = any(
            c.get("session_type") == "Power Endurance" or "double lap" in (c.get("raw_notes") or "").lower()
            for c in cur_plan["actual_climbing"]
        )
        if has_pe_or_doubles:
            alerts.append(
                {
                    "level": "warning",
                    "title": f"{cur_wk} Load Higher Than Planned — Consider AI Program Adaptation",
                    "detail": "Your program scheduled Endurance-only recovery/mileage this week, while logged sessions included Power Endurance / double laps. Open My Program → Adapt with AI to recalibrate next week.",
                }
            )

    return {
        "kpis": {
            "current_week_code": weekly["current_week_code"],
            "days_to_goal": weekly["days_to_goal"],
            "goal_date": weekly["goal_date"],
            "goal_label": weekly["goal_label"],
            "latest_body_mass_kg": health["baselines"].get("latest_body_mass_kg"),
            "avg_feeling_strong": avg_feeling_strong,
            "pillar_counts": pillar_counts,
            "latest_10mm_pickup": pickups_10[-1] if pickups_10 else None,
            "best_10mm_pickup": max(pickups_10, key=lambda x: x["weight_kg"]) if pickups_10 else None,
            "best_8mm_pickup": max(pickups_8, key=lambda x: x["weight_kg"]) if pickups_8 else None,
            "best_one_arm": max(one_arm, key=lambda x: x["effective_load_kg"] or 0) if one_arm else None,
            "total_finger_sessions": len([f for f in finger if f["protocol_type"] != "rest_skip"]),
            "total_climbing_sessions": len(climbing["sessions"]),
            "total_watch_climbing_workouts": len(climbing["climbing_workouts"]),
        },
        "alerts": alerts,
        "watch_reminder": watch_reminder,
        "travel_mode": priorities["travel_mode"],
        "jetlag_status": priorities["jetlag_status"],
        "finger_priority": priorities["finger_priority"],
        "travel_swaps_by_session": priorities["travel_swaps_by_session"],
        "climbing_holiday": get_climbing_holiday_config(conn),
        "health": health,
        "recovery_insights": recovery_insights,
        "daily_battery": {
            "today": daily_battery["today"],
            "recent_days": daily_battery["recent_days"],
            "recent_checkins": daily_battery["recent_checkins"],
            "methodology_short": daily_battery["methodology_short"],
        },
        "weekly": weekly,
        "today_suggestion": program["today_suggestion"],
        "recent_climbing": climbing["sessions"][-10:][::-1],
        "recent_finger": finger[-10:][::-1],
        "pump_scale": pump_scale,
        "memories": memories,
    }
