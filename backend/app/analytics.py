"""Sports-science analytics: %BW finger loads, Bevel sleep score & 60d baselines, Feeling Strong, & Program."""

from __future__ import annotations

import json
import math
import sqlite3
from datetime import date, datetime
from typing import Any

def _resolve_goal_target(conn: sqlite3.Connection, ref_d: date) -> dict[str, Any]:
    """Resolve optional upcoming trip/goal target dynamically from local program or schedule tables."""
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
            }
        except ValueError:
            pass
    return {
        "goal_date": None,
        "days_to_goal": None,
        "goal_label": "Active Training Block",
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
            if proto == "pickup_block":
                effective_load = round(w, 2)
                pct_bw = round((w / bw) * 100.0, 1)
            elif proto in ("one_arm_hang", "test", "two_arm_hang"):
                effective_load = round(bw + w, 2)
                pct_bw = round((effective_load / bw) * 100.0, 1)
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

        hrv_m = _mean(hrv_hist60)
        hrv_sd = _stdev(hrv_hist60) or 8.0
        rhr_m = _mean(rhr_hist60)
        rhr_sd = _stdev(rhr_hist60) or 3.0
        resp_m = _mean(resp_hist28)
        resp_sd = _stdev(resp_hist28) or 0.8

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

    hrv60_m = _mean(hrv60_vals) or 0.0
    hrv60_sd = _stdev(hrv60_vals) or 8.0
    rhr60_m = _mean(rhr60_vals) or 0.0
    rhr60_sd = _stdev(rhr60_vals) or 3.0

    baselines = {
        "sleep_28d_avg_min": round(_mean([x["sleep_total_min"] for x in tail60[-28:] if x["sleep_total_min"] is not None]) or 0, 1),
        "sleep_7d_avg_min": round(_mean([x["sleep_total_min"] for x in tail7 if x["sleep_total_min"] is not None]) or 0, 1),
        "sleep_score_60d_avg": round(_mean(slp60_scores) or 0, 0),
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
            hrs = [w["hr_avg"] for w in matched if w["hr_avg"] is not None]
            s["watch_hr_avg"] = round(sum(hrs) / len(hrs), 1) if hrs else None
            s["watch_hr_drift"] = (
                round(matched[-1]["hr_avg"] - matched[0]["hr_avg"], 1)
                if len(matched) >= 2 and matched[-1]["hr_avg"] and matched[0]["hr_avg"]
                else None
            )
        else:
            s["watch_duration_min"] = None
            s["watch_hr_avg"] = None
            s["watch_hr_drift"] = None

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
                "pillars": {"Endurance": 0, "Power Endurance": 0, "Strength": 0},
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
    }

    watch_reminder = compute_watch_sync_reminder(conn, health)
    alerts: list[dict[str, str]] = []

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
        "health": health,
        "weekly": weekly,
        "today_suggestion": program["today_suggestion"],
        "recent_climbing": climbing["sessions"][-10:][::-1],
        "recent_finger": finger[-10:][::-1],
        "pump_scale": pump_scale,
        "memories": memories,
    }
