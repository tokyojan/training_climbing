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
            or workouts_by_date[d].get("drill_type") == "double_laps"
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
        "recovery_insights": recovery_insights,
        "weekly": weekly,
        "today_suggestion": program["today_suggestion"],
        "recent_climbing": climbing["sessions"][-10:][::-1],
        "recent_finger": finger[-10:][::-1],
        "pump_scale": pump_scale,
        "memories": memories,
    }
