"""Parser for Apple Note 'Training for climbing' + structured schedule converter."""

from __future__ import annotations

import re
from dataclasses import dataclass
from datetime import date, timedelta
from typing import Any

WEEKDAY_TO_ISO = {
    "monday": 1,
    "tuesday": 2,
    "wednesday": 3,
    "thursday": 4,
    "friday": 5,
    "saturday": 6,
    "sunday": 7,
}

WEEK_HEADER_RE = re.compile(r"^wk(\d{4})\s*$", re.IGNORECASE)
WEEKDAY_HEADER_RE = re.compile(
    r"^(Monday|Tuesday|Wednesday|Thursday|Friday|Saturday|Sunday):\s*(.*)$",
    re.IGNORECASE,
)
RPE_RE = re.compile(
    r"(?:RPE\s*[:=]?\s*(\d+(?:\.\d+)?)(?:\s*[-–]\s*(\d+(?:\.\d+)?))?(?:\s*/\s*10)?)|(?:(\d+(?:\.\d+)?)\s*/\s*10\s*RPE)",
    re.IGNORECASE,
)
PUMP_RE = re.compile(
    r"(?:pump[^\n\d]{0,16}(\d+(?:\.\d+)?)(?:\s*/\s*10)?)|(?:(\d+(?:\.\d+)?)\s*/\s*10\s*pump)",
    re.IGNORECASE,
)
ARC_SINGLE_RE = re.compile(r"(\d+)\s*[×x]\s*(\d+)\s*min", re.IGNORECASE)
GREEN_HOLD_RE = re.compile(
    r"(?:Rep\s*\d+\s*:\s*(?:failed|completed)\s+at\s+#(\d+)|failed\s+on\s+move\s+(\d+))",
    re.IGNORECASE,
)
GRADE_RE = re.compile(r"\b(5\.\d{1,2}[a-dX]?(?:/\d{1,2}[a-d])?|V\d{1,2}(?:/V?\d{1,2})?|[67][abc]\+?)\b")


def week_code_to_date(week_code: str, iso_weekday: int = 1, day_offset: int = 0) -> str:
    """Convert 'wk2650' + ISO weekday (1..7) to YYYY-MM-DD."""
    m = re.match(r"^wk(\d{2})(\d{2})$", week_code.strip(), re.IGNORECASE)
    if not m:
        raise ValueError(f"Invalid week_code: {week_code}")
    year = 2000 + int(m.group(1))
    week = int(m.group(2))
    d = date.fromisocalendar(year, week, iso_weekday)
    if day_offset:
        d = d + timedelta(days=day_offset)
    return d.isoformat()


def format_week_date_range(start_date_iso: str) -> str:
    """Format a Monday ISO date into a compact human-readable week range."""
    mon = date.fromisoformat(start_date_iso[:10])
    sun = mon + timedelta(days=6)
    if mon.month == sun.month:
        return f"{mon.strftime('%b')} {mon.day}–{sun.day}"
    return f"{mon.strftime('%b')} {mon.day}–{sun.strftime('%b')} {sun.day}"


def resolve_week_start_date(
    week_code: str,
    explicit_start_date: str | None = None,
    existing_start_date: str | None = None,
) -> str:
    """Resolve week start date from explicit input, existing row, or ISO week code."""
    if explicit_start_date and explicit_start_date.strip():
        return date.fromisoformat(explicit_start_date.strip()[:10]).isoformat()
    if existing_start_date and existing_start_date.strip():
        return existing_start_date.strip()[:10]
    return week_code_to_date(week_code, iso_weekday=1)


def _next_iso_week(prev_wk: str) -> str:
    m = re.match(r"^wk(\d{2})(\d{2})$", prev_wk, re.IGNORECASE)
    if not m:
        return prev_wk
    d = date.fromisocalendar(2000 + int(m.group(1)), int(m.group(2)), 1) + timedelta(days=7)
    iso = d.isocalendar()
    return f"wk{iso.year % 100:02d}{iso.week:02d}"


def _classify_session_v2(text: str) -> tuple[str, str, str, str, str]:
    """Return (session_type, drill_type, rope_mode, category_label, location_style)."""
    low = text.lower()
    first_line = low.splitlines()[0] if low.splitlines() else ""

    if "outdoor" in low or "crag" in low or re.search(r"\b\w+\s+trip\b", first_line):
        loc = "Outdoor Lead"
        if "easy" in low or "low in energy" in low:
            return "Endurance", "easy_mileage", "Outdoor Lead", "Endurance · Outdoor Mileage", loc
        return "Strength", "crux_projecting", "Outdoor Lead", "Strength · Outdoor Project", loc

    if "moon-board" in low or "moonboard" in low or "boulder" in low:
        is_moon = "moon" in low
        drill = "moonboard" if is_moon else "prepared_limit"
        mode = "MoonBoard" if is_moon else "Boulder"
        return "Strength", drill, mode, f"Strength · {mode}", mode

    if "circuit" in low:
        return "Power Endurance", "spray_circuit", "Spray Wall", "Power Endurance · Spray Circuit", "Spray Wall"

    if "double lap" in low or "double-lap" in low or "power endurance" in low:
        if "top rope" in low or "top-rope" in low:
            rope = "Top Rope"
        elif "in top-rope" in low and "in lead" in low:
            rope = "Mixed Lead + TR"
        else:
            rope = "Lead"
        drill = "routes_2x4" if ("5.12a" in low and "5.10b" in low) else "double_laps"
        return "Power Endurance", drill, rope, f"Power Endurance · Double Laps ({rope})", f"Indoor {rope}"

    if "arc" in low:
        mode = "Spray Wall" if "spray" in low else ("Auto-Belay" if "auto" in low else "Indoor Wall")
        return "Endurance", "arc", mode, f"Endurance · ARC ({mode})", mode

    if "de-load" in low or "deload" in low or "holiday" in low or "rest week" in low or "sick" in low or "tpe-ams" in low:
        return "Endurance", "easy_mileage", "Recovery / Travel", "Endurance · Recovery / Deload", "Recovery / Travel"

    if "red point" in low or "redpoint" in low or "5.11c" in low or "5.11b" in low:
        if "no double laps" in low or "fresh" in low or "easy" in low:
            return "Endurance", "easy_mileage", "Lead", "Endurance · Easy Lead", "Indoor Lead"
        return "Power Endurance", "single_laps", "Lead", "Power Endurance · Single Laps (Lead)", "Indoor Lead"

    if "lead" in low:
        return "Endurance", "easy_mileage", "Lead", "Endurance · Indoor Lead", "Indoor Lead"

    return "Endurance", "easy_mileage", "Indoor", "Endurance · General", "General"


def _infer_feeling_strong(text: str) -> int | None:
    low = text.lower()
    if any(k in low for k in ("puking", "very fatigued", "totally wiped out", "abort", "sick")):
        return 1
    if any(k in low for k in ("struggling", "slept very little", "didn’t feel good", "didn't feel good", "very low in energy", "compromised", "clunky", "very tired", "sore arms")):
        return 2
    if any(k in low for k in ("very strong and smooth", "felt really good", "surprisingly strong")):
        return 5
    if any(k in low for k in ("felt strong", "very smooth", "better than", "fresh")):
        return 4
    return None


def _extract_rpe(text: str) -> float | None:
    vals = []
    for m in RPE_RE.finditer(text):
        if m.group(1):
            a = float(m.group(1))
            if m.group(2):
                b = float(m.group(2))
                vals.append((a + b) / 2.0)
            else:
                vals.append(a)
        elif m.group(3):
            vals.append(float(m.group(3)))
    return round(max(vals), 1) if vals else None


def _extract_peak_pump(text: str) -> float | None:
    vals = []
    for m in PUMP_RE.finditer(text):
        v = m.group(1) or m.group(2)
        if v:
            val = float(v)
            if 1 <= val <= 10:
                vals.append(val)
    return max(vals) if vals else None


def _extract_arc_minutes(text: str) -> float | None:
    if "arc" not in text.lower():
        return None
    total = 0.0
    for line in text.splitlines():
        if "arc" not in line.lower():
            continue
        matched = False
        for m in ARC_SINGLE_RE.finditer(line):
            sets = int(m.group(1))
            mins = int(m.group(2))
            total += sets * mins
            matched = True
        if matched and "cut the second rep to 20 minutes" in text.lower() and total == 50:
            total = 45.0
    return total if total > 0 else None


def _extract_green_max_hold(text: str) -> int | None:
    if "circuit" not in text.lower():
        return None
    holds = []
    for m in GREEN_HOLD_RE.finditer(text):
        val = m.group(1) or m.group(2)
        if val:
            holds.append(int(val))
    return max(holds) if holds else None


def _extract_grades(text: str) -> str:
    seen: list[str] = []
    for m in GRADE_RE.finditer(text):
        g = m.group(1)
        if g not in seen:
            seen.append(g)
    return ", ".join(seen)


def _infer_limiter(text: str) -> str | None:
    low = text.lower()
    if "bad rests" in low or "medium to bad rests" in low:
        return "medium-rests"
    if "skin" in low and ("temperature" in low or "overheated" in low or "no power and skin" in low):
        return "skin/heat"
    if "sick" in low or "fatigued" in low or "low in energy" in low or "jet-lag" in low or "slept very little" in low:
        return "systemic-fatigue"
    if "pumped" in low or "pump" in low:
        return "pump"
    if "beta" in low or "crux" in low or "footwork" in low:
        return "moves/beta"
    return None


@dataclass
class ParsedClimbingNote:
    sessions: list[dict[str, Any]]
    schedule: list[dict[str, Any]]
    pump_scale: list[dict[str, Any]]
    memory_items: list[tuple[str, str]]
    climbing_finger_days: dict[str, str]


def parse_climbing_note_text(text: str, source_name: str = "apple_notes") -> ParsedClimbingNote:
    """Parse 'Training for climbing' text into sessions, schedule, pump scale, and memory."""
    lines = [ln.rstrip() for ln in text.splitlines()]

    log_start = 0
    sched_start = len(lines)
    pump_start = len(lines)

    for idx, ln in enumerate(lines):
        s = ln.strip()
        if log_start == 0 and WEEK_HEADER_RE.match(s):
            log_start = idx
        elif s.startswith("TRAINING SCHEDULE"):
            sched_start = idx
        elif s == "PUMP SCALE":
            pump_start = idx

    # 1. Boundaries
    memory_items: list[tuple[str, str]] = []
    in_boundaries = False
    for ln in lines[:log_start]:
        s = ln.strip()
        if s.lower().startswith("boundaries"):
            in_boundaries = True
            continue
        if s.lower().startswith("resources"):
            in_boundaries = False
            continue
        if in_boundaries and s:
            memory_items.append(("boundary", s))

    # 2. Weekly Logs
    sessions: list[dict[str, Any]] = []
    climbing_finger_days: dict[str, str] = {}

    log_lines = lines[log_start:sched_start]
    current_wk: str | None = None
    last_iso_weekday = 0
    week_offset_days = 0
    week_preamble: list[str] = []
    week_is_deload = 0
    current_day_name: str | None = None
    current_day_iso: int | None = None
    current_day_lines: list[str] = []

    def flush_day() -> None:
        nonlocal current_day_name, current_day_iso, current_day_lines
        if current_wk is None or current_day_name is None or current_day_iso is None:
            return
        body = "\n".join(current_day_lines).strip()
        if not body:
            current_day_name = None
            current_day_iso = None
            current_day_lines = []
            return
        sess_date = week_code_to_date(current_wk, current_day_iso, day_offset=week_offset_days)
        stype, drill, rope_mode, category, loc_style = _classify_session_v2(body)
        arc_mins = _extract_arc_minutes(body)
        dur = arc_mins if drill == "arc" and arc_mins else None
        low = body.lower()

        if "finger" in low and current_wk not in climbing_finger_days:
            climbing_finger_days[current_wk] = sess_date

        ext_id = f"notes-{current_wk.lower()}-{current_day_name.lower()}-{sess_date}"
        sessions.append(
            {
                "external_id": ext_id,
                "date": sess_date,
                "week_code": current_wk.lower(),
                "weekday": current_day_name.capitalize(),
                "source": source_name,
                "session_type": stype,
                "drill_type": drill,
                "rope_mode": rope_mode,
                "category": category,
                "location_style": loc_style,
                "duration_min": dur,
                "rpe": _extract_rpe(body),
                "peak_pump": _extract_peak_pump(body),
                "feeling_strong": _infer_feeling_strong(body),
                "is_deload": 1 if (week_is_deload or "deload" in low or "de-load" in low) else 0,
                "warmup_ok": 0 if "wasn’t properly warm" in low or "wasn't properly warm" in low else 1,
                "primary_limiter": _infer_limiter(body),
                "arc_minutes": arc_mins,
                "green_circuit_max_hold": _extract_green_max_hold(body),
                "grades_summary": _extract_grades(body),
                "raw_notes": body,
            }
        )
        current_day_name = None
        current_day_iso = None
        current_day_lines = []

    def flush_week() -> None:
        nonlocal week_preamble, week_is_deload
        flush_day()
        if current_wk is not None:
            pre = "\n".join(ln for ln in week_preamble if ln.strip()).strip()
            has_days = any(s["week_code"] == current_wk.lower() for s in sessions)
            if pre and not has_days:
                is_template_example = "## 20" in pre and (
                    "Flags:" in pre or "Tendon:" in pre or "Limiter:" in pre
                )
                if is_template_example:
                    week_preamble = []
                    week_is_deload = 0
                    return
                sess_date = week_code_to_date(current_wk, 1)
                stype, drill, rope_mode, category, loc_style = _classify_session_v2(pre)
                sessions.append(
                    {
                        "external_id": f"notes-{current_wk.lower()}-weeknote",
                        "date": sess_date,
                        "week_code": current_wk.lower(),
                        "weekday": "WeekNote",
                        "source": source_name,
                        "session_type": stype,
                        "drill_type": drill,
                        "rope_mode": rope_mode,
                        "category": category,
                        "location_style": loc_style,
                        "duration_min": None,
                        "rpe": _extract_rpe(pre),
                        "peak_pump": _extract_peak_pump(pre),
                        "feeling_strong": _infer_feeling_strong(pre),
                        "is_deload": 1,
                        "warmup_ok": 1,
                        "primary_limiter": _infer_limiter(pre),
                        "arc_minutes": _extract_arc_minutes(pre),
                        "green_circuit_max_hold": None,
                        "grades_summary": _extract_grades(pre),
                        "raw_notes": pre,
                    }
                )
        week_preamble = []
        week_is_deload = 0

    for ln in log_lines:
        s = ln.strip()
        wm = WEEK_HEADER_RE.match(s)
        if wm:
            flush_week()
            current_wk = f"wk{wm.group(1)}"
            last_iso_weekday = 0
            week_offset_days = 0
            week_is_deload = 0
            continue

        dm = WEEKDAY_HEADER_RE.match(s)
        if dm and current_wk is not None:
            flush_day()
            day_name = dm.group(1).lower()
            iso_wd = WEEKDAY_TO_ISO[day_name]
            if last_iso_weekday > 0 and iso_wd <= last_iso_weekday:
                week_offset_days += 7
            last_iso_weekday = iso_wd
            current_day_name = day_name
            current_day_iso = iso_wd
            trailing = dm.group(2).strip()
            current_day_lines = [trailing] if trailing else []
            continue

        if current_day_name is not None:
            current_day_lines.append(ln.strip())
        elif current_wk is not None and s:
            week_preamble.append(s)
            if "de-load" in s.lower() or "deload" in s.lower() or "rest week" in s.lower():
                week_is_deload = 1

    flush_week()

    # 3. Parse TRAINING SCHEDULE
    schedule: list[dict[str, Any]] = []
    if sched_start < pump_start:
        sched_lines = [ln.strip() for ln in lines[sched_start + 1 : pump_start] if ln.strip()]
        try:
            idx_after_header = sched_lines.index("Weekend / Other") + 1
        except ValueError:
            idx_after_header = 0
        body_lines = sched_lines[idx_after_header:]
        for i in range(0, len(body_lines) - 3, 4):
            header = body_lines[i]
            tue = body_lines[i + 1]
            thu = body_lines[i + 2]
            wknd = body_lines[i + 3]
            m_wk = re.search(r"Wk\s*(\d{4})", header, re.IGNORECASE)
            if m_wk:
                wk_code = f"wk{m_wk.group(1)}"
                start_d = week_code_to_date(wk_code, 1)
                date_range = header.split("·")[0].strip()
            elif "trip" in header.lower() or re.match(r"^[A-Z][a-z]{2}\s+\d{1,2}\b", header):
                wk_code = _next_iso_week(schedule[-1]["week_code"]) if schedule else "wk2703"
                start_d = week_code_to_date(wk_code, 1)
                date_range = header
                memory_items.append(("goal", f"Goal Week: {header} ({wk_code}, starts {start_d})"))
            else:
                continue
            schedule.append(
                {
                    "week_code": wk_code,
                    "date_range": date_range,
                    "start_date": start_d,
                    "tuesday_plan": tue,
                    "thursday_plan": thu,
                    "weekend_plan": wknd,
                }
            )

    # 4. Parse PUMP SCALE
    pump_scale: list[dict[str, Any]] = []
    if pump_start < len(lines):
        pump_lines = [ln.strip() for ln in lines[pump_start + 1 :] if ln.strip()]
        try:
            idx_after_hdr = pump_lines.index("What it feels like") + 1
        except ValueError:
            idx_after_hdr = 0
        p_body = pump_lines[idx_after_hdr:]
        for i in range(0, len(p_body) - 2, 3):
            if p_body[i].isdigit():
                pump_scale.append(
                    {
                        "level": int(p_body[i]),
                        "meaning": p_body[i + 1],
                        "description": p_body[i + 2],
                    }
                )

    return ParsedClimbingNote(
        sessions=sessions,
        schedule=schedule,
        pump_scale=pump_scale,
        memory_items=memory_items,
        climbing_finger_days=climbing_finger_days,
    )


def _classify_plan_slot(text: str, default_weekday: str) -> tuple[str, str, str, int, str | None, int | None, int | None]:
    """Return (session_type, drill_type, rope_mode, include_finger, finger_rx, f_sets, f_reps)."""
    low = text.lower()
    include_finger = 1 if ("pickup" in low and "no formal pickup" not in low and "no loaded pickup" not in low) else 0
    f_sets = f_reps = None
    m_sr = re.search(r"pickups?\s*(\d+)(?:\s*[-–]\s*(\d+))?\s*[×x]\s*(\d+)", low)
    if m_sr:
        f_sets = int(m_sr.group(2) or m_sr.group(1))
        f_reps = int(m_sr.group(3))
    finger_rx = f"Pickup Block {f_sets}×{f_reps} @ 10mm Half Crimp" if (include_finger and f_sets and f_reps) else (
        "Pickup Block warm-up / controlled load" if "pickup" in low else None
    )

    if "moonboard" in low:
        return "Strength", "moonboard", "MoonBoard", include_finger, finger_rx, f_sets, f_reps
    if "arc" in low:
        return "Endurance", "arc", "Auto-Belay", include_finger, finger_rx, f_sets, f_reps
    if "double-lap" in low or "double lap" in low or "benchmark" in low:
        return "Power Endurance", "double_laps", "Lead", include_finger, finger_rx, f_sets, f_reps
    if "redpoint" in low or "project" in low or "serious attempt" in low:
        mode = "Outdoor Lead" if ("outdoor" in low or default_weekday in ("Saturday", "Sunday")) else "Lead"
        return "Strength", "crux_projecting", mode, include_finger, finger_rx, f_sets, f_reps
    if "moderate single" in low or "easy" in low or "taper" in low or "deload" in low or "no scheduled" in low or "rest" in low:
        mode = "Outdoor Lead" if "outdoor" in low else "Lead"
        return "Endurance", "easy_mileage", mode, include_finger, finger_rx, f_sets, f_reps
    if "trip" in low or "conditions and recovery" in low:
        return "Strength", "crux_projecting", "Outdoor Lead", 0, None, None, None
    return "Endurance", "easy_mileage", "Lead", include_finger, finger_rx, f_sets, f_reps


def schedule_rows_to_program(
    schedule_rows: list[dict[str, Any]],
    default_finger_kg: float | None = None,
) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """Convert parsed schedule table rows into structured program_weeks & program_sessions."""
    prog_weeks: list[dict[str, Any]] = []
    prog_sessions: list[dict[str, Any]] = []

    for row in schedule_rows:
        wk = row["week_code"]
        combined_text = f"{row['tuesday_plan']} {row['thursday_plan']} {row['weekend_plan']}".lower()
        is_deload = 1 if any(k in combined_text for k in ("deload", "mini-deload", "taper", "holiday")) else 0

        if is_deload and "taper" in combined_text:
            phase = "Peaking Taper"
        elif is_deload:
            phase = "De-load / Recovery"
        elif "moonboard" in combined_text:
            phase = "Max Recruitment (MoonBoard + PE)"
        elif "trip" in row["date_range"].lower():
            phase = "Goal Performance Trip"
        elif "redpoint" in combined_text:
            phase = "Specificity & Redpoint"
        else:
            phase = "Aerobic Base & Power Endurance"

        prog_weeks.append(
            {
                "week_code": wk,
                "date_range": row["date_range"],
                "start_date": row["start_date"],
                "phase_label": phase,
                "is_deload": is_deload,
                "week_notes": "",
            }
        )

        slots = [
            ("Tuesday", 2, row["tuesday_plan"], "Steady Breathing & Pacing"),
            ("Thursday", 4, row["thursday_plan"], "Find the Rest / Relax Arms"),
            ("Saturday" if "sat:" in row["weekend_plan"].lower() else "Sunday", 6 if "sat:" in row["weekend_plan"].lower() else 7, row["weekend_plan"], "Route Reading & Rest Map"),
        ]

        for wd_name, iso_wd, plan_text, cue in slots:
            sess_date = week_code_to_date(wk, iso_wd)
            stype, drill, rope_mode, inc_f, f_rx, f_sets, f_reps = _classify_plan_slot(plan_text, wd_name)
            prog_sessions.append(
                {
                    "id": f"prog-{wk}-{wd_name.lower()}",
                    "week_code": wk,
                    "weekday": wd_name,
                    "iso_weekday": iso_wd,
                    "date": sess_date,
                    "is_deload": is_deload,
                    "session_type": stype,
                    "drill_type": drill,
                    "rope_mode": rope_mode,
                    "target_dose": plan_text,
                    "prescription_summary": plan_text,
                    "stop_rule": "Stop when movement quality drops; never shorten prescribed rests.",
                    "technique_cue": cue,
                    "include_finger": inc_f,
                    "finger_prescription": f_rx,
                    "finger_protocol": "pickup_block" if inc_f else None,
                    "finger_edge_mm": 10.0 if inc_f else None,
                    "finger_sets": f_sets,
                    "finger_reps": f_reps,
                    "finger_weight_kg": default_finger_kg if inc_f else None,
                    "status": "planned",
                }
            )

    return prog_weeks, prog_sessions
