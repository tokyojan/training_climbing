"""Multi-model AI Coach & Dynamic Program Adapter via Antigravity CLI (`agy`)."""

from __future__ import annotations

import asyncio
import html
import json
import os
import re
import shutil
import sqlite3
import subprocess
import tempfile
import time
import urllib.error
import urllib.parse
import urllib.request
from collections.abc import AsyncIterator
from datetime import date, timedelta
from pathlib import Path
from typing import Any

from app.analytics import (
    compute_climbing_with_watch,
    compute_daily_battery,
    compute_health_readiness_series,
    compute_training_priorities_and_travel,
    compute_weekly_summary_and_plan,
    enrich_finger_sessions,
    get_climbing_holiday_config,
    get_program_payload,
    save_climbing_holiday_config,
)
from app.db import (
    db_session,
    get_setting,
    upsert_program_sessions,
    upsert_program_weeks,
    utc_now_iso,
)
from app.knowledge_base import CLIMBING_METHOD_CATALOG
from app.parsers.climbing_notes import format_week_date_range, resolve_week_start_date

DEFAULT_CLI_TIMEOUT_SEC = 420.0
_QUOTA_CACHE: dict[str, Any] = {"ts": 0.0, "lines": []}

MODEL_OPTIONS: dict[str, dict[str, Any]] = {
    "carbon_high": {
        "id": "carbon_high",
        "label": "Gemini 4 Carbon",
        "description": "Deepest coaching reasoning & multi-week periodization (~2–3.5 min).",
        "cli_model": "gemini-4-carbon-high",
        "effort": "high",
    },
    "neon": {
        "id": "neon",
        "label": "Gemini 4 Neon",
        "description": "Fast, sharp Gemini 4 model for quick debriefs & plan updates (~15–35s).",
        "cli_model": "gemini-4-neon-high",
        "effort": "high",
    },
}

COACH_MODES: dict[str, dict[str, str]] = {
    "weekly_review": {
        "id": "weekly_review",
        "label": "Weekly Review & Next Week Plan",
        "prompt": (
            "Review my latest logged week(s) vs. my Training Program, Feeling Strong (1–5) trend, Sleep OK/NOK, Pump, RPE, and Watch sleep/HRV baselines. "
            "Give me: (1) Key observations connecting sleep/travel/HR drift to climbing performance, "
            "(2) Specific adjustments across Endurance, Power Endurance, and Strength for next week, and "
            "(3) Calibrated pickup-block weight/RIR targets."
        ),
    },
    "adapt_program": {
        "id": "adapt_program",
        "label": "Adapt Dynamic Program",
        "prompt": (
            "Analyze my plan match, Feeling Strong (1–5) scores, Sleep OK/NOK, and recent progress toward my active training goal. "
            "Recommend concrete updates to my upcoming program weeks (session types, methods, rope modes, de-load timing, and finger pickup loads)."
        ),
    },
    "session_debrief": {
        "id": "session_debrief",
        "label": "Latest Session Debrief",
        "prompt": (
            "Analyze my most recent climbing and finger training sessions in detail. Explain why my Feeling Strong score, pump, RPE, "
            "or execution felt the way it did relative to prior weeks and recent workload, and recommend one concrete adjustment for the next session."
        ),
    },
    "finger_strength": {
        "id": "finger_strength",
        "label": "Finger Strength & %BW Progression",
        "prompt": (
            "Audit my finger training progression (keeping 10mm pickup, 8mm pickup, 22mm 1-arm hang, and 20mm open hand separate) "
            "using %BW, RIR, Feeling Strong (1–5), and warmup quality. Recommend safe load/volume milestones for upcoming weeks."
        ),
    },
}


def find_agy_binary() -> str | None:
    candidates = [
        shutil.which("agy"),
        "/opt/homebrew/bin/agy",
        os.path.expanduser("~/.local/bin/agy"),
        "/usr/local/bin/agy",
        os.path.expanduser("~/.gemini/antigravity/bin/agy"),
    ]
    for cand in candidates:
        if cand and os.path.isfile(cand) and os.access(cand, os.X_OK):
            return cand
    return None


async def _run_cmd(args: list[str], timeout: float = 15.0) -> tuple[int, str, str]:
    proc = await asyncio.create_subprocess_exec(
        *args,
        stdin=asyncio.subprocess.DEVNULL,
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.PIPE,
        cwd=tempfile.gettempdir(),
        limit=8 * 1024 * 1024,
    )
    try:
        out_b, err_b = await asyncio.wait_for(proc.communicate(), timeout=timeout)
    except asyncio.TimeoutError:
        proc.kill()
        await proc.wait()
        return 124, "", "Command timed out"
    return proc.returncode or 0, out_b.decode("utf-8", errors="replace"), err_b.decode("utf-8", errors="replace")


async def _get_quota_summary(agy_bin: str) -> list[str]:
    now = time.monotonic()
    if now - _QUOTA_CACHE["ts"] < 60.0 and _QUOTA_CACHE["lines"]:
        return list(_QUOTA_CACHE["lines"])
    rc, out, _ = await _run_cmd([agy_bin, "usage"], timeout=6.0)
    lines = [
        ln.split("\r")[-1].strip()
        for ln in out.splitlines()
        if "Limit Remaining" in ln
    ]
    if rc == 0 and lines:
        _QUOTA_CACHE["ts"] = now
        _QUOTA_CACHE["lines"] = lines
    return lines


async def get_agy_status(conn: sqlite3.Connection) -> dict[str, Any]:
    agy_bin = find_agy_binary()
    if not agy_bin:
        return {
            "agy_found": False,
            "agy_path": None,
            "authenticated": False,
            "available_models_raw": "",
            "quota_lines": [],
            "models": list(MODEL_OPTIONS.values()),
            "setup_commands": [
                "brew install --cask antigravity-cli",
                "agy login",
            ],
            "message": "Antigravity CLI (`agy`) not found in PATH.",
        }

    rc_auth, out_auth, err_auth = await _run_cmd([agy_bin, "login", "--status"], timeout=8.0)
    quota_lines = await _get_quota_summary(agy_bin) if rc_auth == 0 else []

    resolved = []
    for key, cfg in MODEL_OPTIONS.items():
        item = dict(cfg)
        override = get_setting(conn, f"model_slug_{key}", "")
        if override:
            item["cli_model"] = override
        resolved.append(item)

    auth_text = (out_auth or err_auth).strip()
    return {
        "agy_found": True,
        "agy_path": agy_bin,
        "authenticated": rc_auth == 0,
        "auth_detail": auth_text,
        "available_models_raw": "",
        "quota_lines": quota_lines,
        "models": resolved,
        "setup_commands": ["agy login"] if rc_auth != 0 else [],
        "message": auth_text if rc_auth == 0 else "Click 'Sign In to Activate AI Coach' to sign in with Google.",
    }


def spawn_agy_login() -> dict[str, Any]:
    """Launch `agy login` in the background so macOS opens the Google Sign-In browser tab."""
    agy_bin = find_agy_binary()
    if not agy_bin:
        return {"started": False, "message": "agy CLI binary not found."}
    subprocess.Popen(
        [agy_bin, "login"],
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        start_new_session=True,
    )
    return {
        "started": True,
        "message": "Opened Google Sign-In in your browser. Complete login there—this page will update automatically.",
    }


def build_coach_context_pack(conn: sqlite3.Connection, compact: bool = False) -> str:
    """Build a dense, verified Markdown Context Pack incorporating White Paper rules, Sleep Score, & Feeling Strong."""
    health = compute_health_readiness_series(conn, limit=60 if compact else 90)
    finger = enrich_finger_sessions(conn)
    climbing = compute_climbing_with_watch(conn)
    weekly = compute_weekly_summary_and_plan(conn)
    program = get_program_payload(conn)
    battery = compute_daily_battery(
        conn,
        climbing=climbing,
        finger=finger,
        today_suggestion=program["today_suggestion"],
    )
    memories = [
        dict(r)
        for r in conn.execute("SELECT category, content FROM coach_memory WHERE active = 1 ORDER BY id ASC").fetchall()
    ]

    lines: list[str] = []
    lines.append("# ATHLETE CONTEXT PACK")
    lines.append(f"- Current ISO Week: `{weekly['current_week_code']}`")
    if weekly.get("goal_date"):
        lines.append(
            f"- Target Goal: {weekly['goal_label']} (`{weekly['goal_date']}`, **{weekly['days_to_goal']} days away**)"
        )
    if health["baselines"].get("latest_body_mass_kg"):
        lines.append(f"- Latest Body Mass: **{health['baselines']['latest_body_mass_kg']} kg**")
    lines.append("- Feeling Strong Scale: 1 = Terrible, 2 = Low, 3 = Normal, 4 = Strong, 5 = Top shape")

    bt = battery["today"]
    conf_lbl = "Watch + Logs" if bt["confidence"] == "exact_watch" else f"Live Estimate (Watch {bt['days_since_watch']}d ago)" if bt["days_since_watch"] is not None else "Live Estimate"
    lines.append("\n## DAILY CLIMBING BATTERY & WATCH-VS-FEEL VERIFICATION")
    lines.append(
        f"- Today (`{bt['date']}`): **Battery {bt['score']}%** ({bt['zone_label']}) | Mode: {conf_lbl} | "
        f"Morning={bt['morning_score']}%, Recharge=+{bt['overnight_recharge_pct']}%, WorkoutDrain=-{bt['workout_drain_pct']}%"
    )
    lines.append(
        f"- 3 Sub-Tanks: Autonomic & Sleep = **{bt['systemic']}%**, Forearm & Pump = **{bt['forearm']}%**, "
        f"Finger & Power = **{bt['finger']}%** | Limiting Tank: **{bt['limiting_label']}** | 7d/28d ACWR: **{bt['acwr']:.2f}**"
    )
    lines.append(f"- Watch vs. Feel Check: **{bt['verification_label']}** — {bt['verification_detail']}")
    if bt.get("latest_verified") and bt["latest_verified"]["date"] != bt["date"]:
        lv = bt["latest_verified"]
        lines.append(
            f"- Latest Verified Day (`{lv['date']}`): {lv['verification_label']} "
            f"(WatchSys={lv['watch_sys_raw']}, SleepCheckIn={lv['checkin_sleep']}, ForearmCheckIn={lv['checkin_forearm'] or '-'})"
        )
    lines.append(f"- Today's Plan Match ({bt['plan_match']['session_label']}): [{bt['plan_match']['status'].upper()}] {bt['plan_match']['advice']}")
    recent_cks = battery.get("recent_checkins") or []
    if recent_cks:
        ck_str = ", ".join(
            f"{c['date']}(sleep={c['sleep_feeling'] or '-'},arm={c['forearm_feeling'] or '-'},ver={c['verification_status'] or '-'})"
            for c in recent_cks[:7]
        )
        lines.append(f"- Recent 1-Tap Morning Check-Ins: {ck_str}")

    priorities = compute_training_priorities_and_travel(
        conn,
        climbing_sessions=climbing["sessions"],
        finger_sessions=finger,
        program_sessions=program.get("today_suggestion", {}).get("this_week_sessions", []),
    )
    from app.analytics import get_climbing_holiday_config

    h_cfg = get_climbing_holiday_config(conn)
    if h_cfg.get("start_date") or h_cfg.get("location"):
        r_styles = ", ".join(h_cfg.get("route_styles") or []) or "Mixed sport climbing"
        lines.append("\n## ACTIVE CLIMBING HOLIDAY TARGET")
        lines.append(
            f"- Destination: **{h_cfg.get('location') or 'TBD'}** | Dates: `{h_cfg.get('start_date') or 'TBD'}` to `{h_cfg.get('end_date') or 'TBD'}`"
            + (f" ({h_cfg['stay_days']}d stay · ~{h_cfg['effective_climbing_days']}d climbing, rhythm={h_cfg.get('climbing_rhythm')})" if h_cfg.get("stay_days") else "")
        )
        lines.append(
            f"- Targets: OS **{h_cfg.get('target_onsight_grade') or 'TBD'}** / RP **{h_cfg.get('target_redpoint_grade') or 'TBD'}** | "
            f"Focus: **{h_cfg.get('trip_focus', 'balanced')}** | Climate: **{h_cfg.get('climate_conditions', 'mild')}**"
        )
        lines.append(f"- Styles Climber Wants to Climb (Training Target): {r_styles}")
        if h_cfg.get("thecrag_url"):
            lines.append(f"- theCrag Reference: {h_cfg['thecrag_url']}")
    jl = priorities["jetlag_status"]
    fp = priorities["finger_priority"]
    tm = priorities["travel_mode"]
    lines.append("\n## TRAVEL, JET-LAG & FINGER DETRAINING PRIORITY STATUS")
    lines.append(f"- Jet-Lag 7-Day Window: **{jl['summary']}** — {jl['guidance']}")
    lines.append(
        f"- Finger Strength Retention (>7d Guard): **{fp['headline']}** "
        f"(direct={fp['days_since_direct']}d, substitute={fp['days_since_substitute']}d) — {fp['action']}"
    )
    if tm.get("enabled"):
        eq = tm.get("equipment") or {}
        avail = [k.replace("_", " ") for k, v in eq.items() if v]
        missing = [k.replace("_", " ") for k, v in eq.items() if not v]
        lines.append(
            f"- Traveling Mode: **ON** (dest={tm.get('destination') or 'unspecified'}, "
            f"available={', '.join(avail) or 'none'}, unavailable={', '.join(missing) or 'none'})"
        )
    else:
        lines.append("- Traveling Mode: OFF (standard home gym setup assumed)")

    lines.append("\n## 1. ATHLETE BOUNDARIES, 6-PATHWAY PRINCIPLES & MEMORY")
    for m in memories:
        lines.append(f"- [{m['category']}] {m['content']}")

    lines.append("\n## 2. TRAINING PLAN (INTENDED TARGETS ONLY — MAY NOT HAVE BEEN FOLLOWED)")
    cur_wk = weekly["current_week_code"]
    recent_and_upcoming = [pw for pw in program["weeks"] if pw["week_code"] >= cur_wk]
    prior_weeks = [pw for pw in program["weeks"] if pw["week_code"] < cur_wk][-(1 if compact else 2) :]
    if compact:
        recent_and_upcoming = recent_and_upcoming[:3]
    for pw in prior_weeks + recent_and_upcoming:
        marker = " <-- CURRENT WEEK" if pw["week_code"] == cur_wk else ""
        deload_tag = " [DE-LOAD]" if pw["is_deload"] else ""
        lines.append(f"\n### {pw['week_code']} ({pw['date_range']} · {pw['phase_label']}){deload_tag}{marker}")
        for ps in pw.get("sessions", []):
            f_str = f" + Planned Finger: {ps['finger_prescription']}" if ps["include_finger"] and ps["finger_prescription"] else ""
            lines.append(
                f"- [id={ps['id']}] {ps['weekday']} ({ps['date']}, iso_day={ps['iso_weekday']}) [plan_status={ps['status']} — verify in Actual Logs below]: "
                f"{ps['session_type']} → {ps['drill_type']} ({ps['rope_mode'] or 'General'}) | {ps['prescription_summary']}{f_str}"
            )

    actual_finger = [f for f in finger if f.get("protocol_type") != "rest_skip"]
    finger_slice = actual_finger[-10:] if compact else actual_finger[-20:]
    lines.append(f"\n## 3. ACTUAL LOGGED FINGER SESSIONS (SOURCE OF TRUTH — ONLY THESE HAPPENED; LAST {len(finger_slice)})")
    if actual_finger:
        last_f = actual_finger[-1]
        days_since_f = (date.today() - date.fromisoformat(last_f["date"])).days
        lines.append(
            f"- Last actual logged finger session: **{last_f['date']}** ({last_f['week_code']}, {days_since_f} days ago). "
            "Any date without a row below had NO finger training."
        )
    else:
        lines.append("- No actual finger sessions logged yet.")
    for f in finger_slice:
        load_str = (
            f"{f['weight_kg']}kg ({f['pct_bw']}% BW, eff={f['effective_load_kg']}kg)"
            if f["weight_kg"] is not None
            else "no load"
        )
        dl = " [DE-LOAD]" if f.get("is_deload") else ""
        f_slp = f" Sleep={'OK' if f.get('sleep_ok') == 1 else ('NOK' if f.get('sleep_ok') == 0 else '?')}" if f.get("sleep_ok") is not None else ""
        f_ws = f" WatchSleep={f['watch_sleep_score']}/100" if f.get("watch_sleep_score") else ""
        f_hrv = f" HRV={f['watch_hrv_ms']}ms" if f.get("watch_hrv_ms") else ""
        lines.append(
            f"- {f['week_code']} ({f['date']}){dl}: {f['protocol_type']} {f['edge_mm'] or '?'}mm {f['grip_type'] or ''} | "
            f"{f['sets'] or '-'}x{f['reps'] or '-'} @ {load_str} | hold={f['hold_sec']}s rest={f['rest_sec']}s | "
            f"RIR L:{f['rir_left']} R:{f['rir_right']} | FeelingStrong={f.get('feeling_strong')}/5{f_slp}{f_ws}{f_hrv}"
        )

    climb_slice = climbing["sessions"][-8:] if compact else climbing["sessions"][-15:]
    lines.append(f"\n## 4. ACTUAL LOGGED CLIMBING SESSIONS (SOURCE OF TRUTH — ONLY THESE HAPPENED; LAST {len(climb_slice)})")
    note_max = 180 if compact else 340
    for c in climb_slice:
        watch_info = ""
        if c["watch_segments"]:
            seg_parts = []
            for w in c["watch_segments"]:
                q = w.get("hr_quality")
                cov = w.get("hr_coverage_pct")
                delay = w.get("hr_start_delay_min")
                q_tag = ""
                if q == "missing":
                    q_tag = " [HR_QUALITY=missing]"
                elif q == "poor":
                    q_tag = f" [HR_QUALITY=poor: +{delay or 0:.1f}m start delay, {cov or 0:.0f}% cov — unreliable]"
                elif q == "partial":
                    q_tag = f" [HR_QUALITY=partial: +{delay or 0:.1f}m start delay, {cov or 0:.0f}% cov]"
                seg_parts.append(f"{w['duration_min']}m avgHR={w['hr_avg']}{q_tag}")
            segs = ", ".join(seg_parts)
            drift = f" drift={c['watch_hr_drift']:+.1f}bpm" if c["watch_hr_drift"] is not None else ""
            watch_info = f" | Watch=[{segs}{drift}]"
        gc = f" | CircuitBenchmarkMaxHold=#{c['green_circuit_max_hold']}" if c["green_circuit_max_hold"] else ""
        dl = " [DE-LOAD]" if c.get("is_deload") else ""
        slp_s = f" WatchSleep={c.get('watch_sleep_score')}/100" if c.get("watch_sleep_score") else ""
        whrv = f" HRV={c['watch_hrv_ms']}ms" if c.get("watch_hrv_ms") else ""
        wrhr = f" RHR={c['watch_rhr_bpm']}" if c.get("watch_rhr_bpm") else ""
        slp_ok = f" Sleep={'OK' if c.get('sleep_ok') == 1 else ('NOK' if c.get('sleep_ok') == 0 else '?')}" if c.get("sleep_ok") is not None else ""
        angle = f" Angle={c['wall_angle']}" if c.get("wall_angle") else ""
        ending = f" Ended={c['session_ending']}" if c.get("session_ending") else ""
        dose_sr = (
            f" Sets={c['sets_count']}xRest={c['rest_min']}m"
            if c.get("sets_count") is not None and c.get("rest_min") is not None
            else (f" Sets={c['sets_count']}" if c.get("sets_count") is not None else "")
        )
        set_bits = ""
        if c.get("set_logs"):
            formatted_sets = [
                f"S{s.get('set_num')}:{s.get('grade') or '-'}{('(' + s.get('outcome') + ')') if s.get('outcome') else ''}"
                + (f"[Hold#{s['max_hold']}]" if s.get("max_hold") is not None else "")
                for s in c["set_logs"][:6]
            ]
            set_bits = f" SetDetail=[{'; '.join(formatted_sets)}]"
        lines.append(
            f"- {c['date']} ({c['week_code']} {c['weekday']}){dl}: {c.get('session_type')} / {c.get('drill_type')} ({c.get('rope_mode')}) | "
            f"FeelStrong={c.get('feeling_strong')}/5{slp_ok}{slp_s}{whrv}{wrhr} RPE={c['rpe']} Pump={c['peak_pump']}{angle}{dose_sr}{ending} Grades=[{c['grades_summary']}]{set_bits}{gc}{watch_info}\n"
            f"  Summary: {c['raw_notes'][:note_max]}"
        )

    lines.append("\n## 5. APPLE WATCH SE 2 SLEEP SCORE & 60-DAY BASELINES")
    if health["latest_date"]:
        lines.append(
            f"- Watch Data Freshness: Latest Watch record is `{health['latest_date']}` "
            f"({health['days_since_sync']} days before today). Treat Watch data as reference baseline up to `{health['latest_date']}`."
        )
        b = health["baselines"]
        lines.append(
            f"- 60d Baselines: SleepScore={b['sleep_score_60d_avg']}/100, Sleep={b['sleep_28d_avg_min']} min ({round((b['sleep_28d_avg_min'] or 0)/60, 2)}h), "
            f"HRV={b['hrv_60d_avg_ms']} ms (range {b['hrv_60d_low_ms']}–{b['hrv_60d_high_ms']}), "
            f"RHR={b['rhr_60d_avg_bpm']} bpm (range {b['rhr_60d_low_bpm']}–{b['rhr_60d_high_bpm']}), RespRate={b['resp_28d_avg']} br/min"
        )
        for d in health["series"][-(7 if compact else 10) :]:
            slp_h = round(d["sleep_total_min"] / 60.0, 2) if d["sleep_total_min"] else None
            lines.append(
                f"  - {d['date']}: SleepScore={d['sleep_score']}/100 ({slp_h}h, Deep={d['sleep_deep_min']}m REM={d['sleep_rem_min']}m) | "
                f"HRV={d['hrv_effective_ms']}ms | RHR={d['rhr_bpm']} | Mass={d['body_mass_kg']}kg | Readiness={d['readiness_score']}"
            )

    return "\n".join(lines)


def _sse(data: dict[str, Any]) -> str:
    return f"data: {json.dumps(data)}\n\n"


def _extract_cli_json_response(raw: str) -> str:
    txt = raw.strip()
    try:
        parsed = json.loads(txt)
        if isinstance(parsed, dict):
            for field in ("response", "text", "content", "output", "result"):
                if isinstance(parsed.get(field), str) and parsed[field].strip():
                    return parsed[field].strip()
    except json.JSONDecodeError:
        pass
    return txt


def _build_coach_prompt(mode: str, question: str, context_pack: str) -> str:
    return (
        "You are an elite sport climbing & finger-strength coach.\n"
        "IMPORTANT EXECUTION RULE: Do NOT invoke any tools, shell commands, or file reads. "
        "All verified athlete logs, Feeling Strong (1–5) ratings, Apple Watch SE 2 telemetry, training plan, and 6-Pathway evidence rules are inline below.\n"
        "CRITICAL RULE — PLAN vs. ACTUAL LOGGING (SOURCE OF TRUTH): The 'TRAINING PLAN' section only shows what was PLANNED. "
        "The athlete may skip, modify, or replace any planned session. NEVER claim or assume the athlete did finger pickups, ARC, or any workout just because it appears in the Training Plan. "
        "ONLY sessions listed under 'ACTUAL LOGGED FINGER SESSIONS' and 'ACTUAL LOGGED CLIMBING SESSIONS' actually happened. "
        "If no row exists in 'ACTUAL LOGGED FINGER SESSIONS' for a date, the athlete did NOT perform finger training on that date.\n"
        "WATCH HR QUALITY RULE: If a Watch workout segment is marked HR_QUALITY=poor or missing (delayed HR sensor lock at start of workout), "
        "do NOT treat its HR average or drift as valid physiological data — explicitly note the missing start heartbeats instead.\n"
        "Use clear, simple English (avoid technical jargon). Do not give clinical injury diagnoses or weight-loss prescriptions.\n"
        "Be specific, quantitative (cite exact dates, wk codes, %BW, Feeling Strong, Sleep Score, Pump, RPE, HR drift), and actionable.\n\n"
        f"## ATHLETE REQUEST ({mode})\n{question}\n\n"
        "---\n\n"
        f"{context_pack}"
    )


def _resolve_source_report(
    conn: sqlite3.Connection,
    conversation_id: int | None = None,
    report_markdown: str = "",
) -> dict[str, Any] | None:
    if conversation_id is not None:
        row = conn.execute(
            "SELECT id, created_at, model_requested, mode, prompt_question, response_markdown "
            "FROM coach_conversations WHERE id = ?",
            (conversation_id,),
        ).fetchone()
        if row is not None:
            return dict(row)
        if not report_markdown.strip():
            raise RuntimeError(f"Saved coach report #{conversation_id} was not found.")
    if report_markdown.strip():
        return {
            "id": conversation_id,
            "created_at": utc_now_iso(),
            "model_requested": "AI Coach Report",
            "mode": "report",
            "prompt_question": "",
            "response_markdown": report_markdown.strip(),
        }
    return None


_WEEKDAY_TO_ISO = {
    "monday": 1,
    "mon": 1,
    "tuesday": 2,
    "tue": 2,
    "wednesday": 3,
    "wed": 3,
    "thursday": 4,
    "thu": 4,
    "friday": 5,
    "fri": 5,
    "saturday": 6,
    "sat": 6,
    "sunday": 7,
    "sun": 7,
    "weekend": 6,
}

_ISO_TO_WEEKDAY = {
    1: "Monday",
    2: "Tuesday",
    3: "Wednesday",
    4: "Thursday",
    5: "Friday",
    6: "Saturday",
    7: "Sunday",
}


def _is_valid_iso_date(val: Any) -> bool:
    if not isinstance(val, str) or not re.fullmatch(r"\d{4}-\d{2}-\d{2}", val.strip()):
        return False
    try:
        date.fromisoformat(val.strip())
        return True
    except ValueError:
        return False


def _canonicalize_session_type_and_drill(
    raw_type: Any, raw_drill: Any
) -> tuple[str, str]:
    type_lookup = {k.lower(): k for k in CLIMBING_METHOD_CATALOG}
    drill_to_type: dict[str, str] = {}
    drill_by_key: dict[str, str] = {}
    for stype, items in CLIMBING_METHOD_CATALOG.items():
        for item in items:
            did = item["id"]
            drill_to_type[did.lower()] = stype
            drill_by_key[did.lower()] = did
            drill_by_key[item["label"].lower()] = did

    drill_key = str(raw_drill or "").strip().lower()
    canonical_drill = drill_by_key.get(drill_key)
    if not canonical_drill and drill_key:
        for known_key, canonical_id in drill_by_key.items():
            if drill_key in known_key or known_key in drill_key:
                canonical_drill = canonical_id
                break

    stype_key = str(raw_type or "").strip().lower()
    canonical_type = type_lookup.get(stype_key)
    if not canonical_type and canonical_drill:
        canonical_type = drill_to_type.get(canonical_drill.lower())
    if not canonical_type:
        if "power" in stype_key:
            canonical_type = "Power Endurance"
        elif "strength" in stype_key or "boulder" in stype_key:
            canonical_type = "Strength"
        elif any(k in stype_key for k in ("condition", "mobil", "yoga", "stretch", "antagon", "prehab")):
            canonical_type = "Conditioning"
        else:
            canonical_type = "Endurance"

    if not canonical_drill:
        default_items = CLIMBING_METHOD_CATALOG.get(canonical_type) or []
        canonical_drill = default_items[0]["id"] if default_items else (str(raw_drill or "arc").strip() or "arc")

    return canonical_type, canonical_drill


def _normalize_proposed_weeks(
    conn: sqlite3.Connection, raw_weeks: list[dict[str, Any]]
) -> list[dict[str, Any]]:
    normalized_weeks: list[dict[str, Any]] = []

    for pw in raw_weeks:
        if not isinstance(pw, dict):
            continue
        wk_code = str(pw.get("week_code") or "").strip()
        if not wk_code:
            continue

        existing_wk_row = conn.execute(
            "SELECT * FROM program_weeks WHERE week_code = ?", (wk_code,)
        ).fetchone()
        existing_wk = dict(existing_wk_row) if existing_wk_row else None
        existing_sessions = [
            dict(r)
            for r in conn.execute(
                "SELECT * FROM program_sessions WHERE week_code = ? ORDER BY date ASC, iso_weekday ASC",
                (wk_code,),
            ).fetchall()
        ]
        used_existing_ids: set[str] = set()

        start_date_str = str(pw.get("start_date") or "").strip()
        if not _is_valid_iso_date(start_date_str):
            try:
                start_date_str = resolve_week_start_date(
                    wk_code, None, (existing_wk or {}).get("start_date")
                )
            except ValueError:
                today = date.today()
                start_date_str = (today - timedelta(days=today.weekday())).isoformat()
        date_range = str(pw.get("date_range") or "").strip() or (existing_wk or {}).get("date_range") or wk_code
        phase_label = str(pw.get("phase_label") or "").strip() or (existing_wk or {}).get("phase_label") or "Training Block"
        wk_deload = int(pw.get("is_deload", (existing_wk or {}).get("is_deload", 0)) or 0)
        week_notes = pw.get("week_notes")
        if week_notes is None:
            week_notes = (existing_wk or {}).get("week_notes", "")

        normalized_sessions: list[dict[str, Any]] = []
        week_changed = False

        for ps in pw.get("sessions") or []:
            if not isinstance(ps, dict):
                continue
            raw_id = str(ps.get("id") or "").strip()
            raw_date = str(ps.get("date") or "").strip()
            raw_weekday = str(ps.get("weekday") or "").strip()
            raw_weekday_low = raw_weekday.lower()

            matched_es: dict[str, Any] | None = None
            # 1. Exact id match
            if raw_id:
                matched_es = next(
                    (e for e in existing_sessions if e["id"] == raw_id and e["id"] not in used_existing_ids),
                    None,
                )
            # 2. Exact YYYY-MM-DD date match
            if matched_es is None and _is_valid_iso_date(raw_date):
                matched_es = next(
                    (e for e in existing_sessions if e["date"] == raw_date and e["id"] not in used_existing_ids),
                    None,
                )
            # 3. Case-insensitive weekday or weekend match
            if matched_es is None and raw_weekday_low:
                matched_es = next(
                    (
                        e
                        for e in existing_sessions
                        if e["id"] not in used_existing_ids
                        and (e.get("weekday") or "").strip().lower() == raw_weekday_low
                    ),
                    None,
                )
            if matched_es is None and raw_weekday_low in {"saturday", "sunday", "weekend"}:
                matched_es = next(
                    (
                        e
                        for e in existing_sessions
                        if e["id"] not in used_existing_ids and int(e.get("iso_weekday") or 0) in (6, 7)
                    ),
                    None,
                )

            canonical_type, canonical_drill = _canonicalize_session_type_and_drill(
                ps.get("session_type"), ps.get("drill_type")
            )

            iso_day = _WEEKDAY_TO_ISO.get(raw_weekday_low)
            if iso_day is None and ps.get("iso_weekday") is not None:
                try:
                    cand = int(ps["iso_weekday"])
                    if 1 <= cand <= 7:
                        iso_day = cand
                except (TypeError, ValueError):
                    pass
            if iso_day is None and matched_es is not None:
                iso_day = int(matched_es.get("iso_weekday") or 2)
            if iso_day is None:
                iso_day = 6

            weekday_label = raw_weekday if raw_weekday and raw_weekday_low != "weekend" else _ISO_TO_WEEKDAY.get(iso_day, "Saturday")

            if matched_es is not None:
                used_existing_ids.add(matched_es["id"])
                sess_id = matched_es["id"]
                if iso_day == int(matched_es.get("iso_weekday") or iso_day):
                    sess_date = matched_es["date"]
                elif _is_valid_iso_date(raw_date):
                    sess_date = raw_date
                elif _is_valid_iso_date(start_date_str):
                    sess_date = (date.fromisoformat(start_date_str) + timedelta(days=iso_day - 1)).isoformat()
                else:
                    sess_date = matched_es["date"]

                preserved_status = (
                    matched_es["status"]
                    if matched_es.get("status") in ("completed", "modified")
                    else (ps.get("status") or "planned")
                )

                rope_mode = ps.get("rope_mode") if ps.get("rope_mode") is not None else matched_es.get("rope_mode")
                prescription_summary = str(ps.get("prescription_summary") or matched_es.get("prescription_summary") or "").strip()
                include_finger = int(ps.get("include_finger", matched_es.get("include_finger", 0)) or 0)
                finger_prescription = ps.get("finger_prescription")
                if finger_prescription is None and include_finger:
                    finger_prescription = matched_es.get("finger_prescription")
                sess_deload = int(ps.get("is_deload", wk_deload) or 0)

                is_diff = any(
                    [
                        canonical_type != (matched_es.get("session_type") or ""),
                        canonical_drill != (matched_es.get("drill_type") or ""),
                        (rope_mode or "") != (matched_es.get("rope_mode") or ""),
                        prescription_summary != (matched_es.get("prescription_summary") or ""),
                        include_finger != int(matched_es.get("include_finger") or 0),
                        (finger_prescription or "") != (matched_es.get("finger_prescription") or ""),
                        sess_deload != int(matched_es.get("is_deload") or 0),
                    ]
                )
                change_type = "updated" if is_diff else "unchanged"
                previous_summary = matched_es.get("prescription_summary")
                if is_diff:
                    week_changed = True
            else:
                slug = re.sub(r"[^a-z0-9]+", "-", weekday_label.lower()).strip("-") or "session"
                sess_id = raw_id or f"prog-{wk_code}-{slug}"
                if _is_valid_iso_date(raw_date):
                    sess_date = raw_date
                elif _is_valid_iso_date(start_date_str):
                    sess_date = (date.fromisoformat(start_date_str) + timedelta(days=iso_day - 1)).isoformat()
                else:
                    sess_date = start_date_str
                preserved_status = ps.get("status") or "planned"
                rope_mode = ps.get("rope_mode")
                prescription_summary = str(ps.get("prescription_summary") or "").strip()
                include_finger = int(ps.get("include_finger", 0) or 0)
                finger_prescription = ps.get("finger_prescription")
                sess_deload = int(ps.get("is_deload", wk_deload) or 0)
                change_type = "new"
                previous_summary = None
                week_changed = True

            normalized_sessions.append(
                {
                    **ps,
                    "id": sess_id,
                    "week_code": wk_code,
                    "weekday": weekday_label,
                    "iso_weekday": iso_day,
                    "date": sess_date,
                    "is_deload": sess_deload,
                    "session_type": canonical_type,
                    "drill_type": canonical_drill,
                    "rope_mode": rope_mode,
                    "target_dose": ps.get("target_dose") or prescription_summary,
                    "prescription_summary": prescription_summary,
                    "stop_rule": ps.get("stop_rule"),
                    "technique_cue": ps.get("technique_cue"),
                    "include_finger": include_finger,
                    "finger_prescription": finger_prescription,
                    "finger_protocol": ps.get("finger_protocol") or ("pickup_block" if include_finger else None),
                    "finger_edge_mm": ps.get("finger_edge_mm") or (10.0 if include_finger else None),
                    "finger_sets": ps.get("finger_sets"),
                    "finger_reps": ps.get("finger_reps"),
                    "finger_weight_kg": ps.get("finger_weight_kg"),
                    "status": preserved_status,
                    "change_type": change_type,
                    "previous_summary": previous_summary,
                }
            )

        if existing_wk is None or wk_deload != int(existing_wk.get("is_deload") or 0):
            week_changed = True

        normalized_weeks.append(
            {
                "week_code": wk_code,
                "date_range": date_range,
                "start_date": start_date_str,
                "phase_label": phase_label,
                "is_deload": wk_deload,
                "week_notes": week_notes,
                "sessions": normalized_sessions,
                "changed": bool(pw.get("changed", week_changed)),
            }
        )

    return normalized_weeks


def _build_adaptation_prompt(
    context_pack: str,
    cur_wk: str,
    athlete_note: str,
    source_report: dict[str, Any] | None = None,
) -> str:
    valid_drills = {
        stype: [d["id"] for d in items] for stype, items in CLIMBING_METHOD_CATALOG.items()
    }
    if source_report:
        report_excerpt = (source_report.get("response_markdown") or "").strip()[:12000]
        report_header = (
            f"## SOURCE AI COACH ANALYSIS REPORT "
            f"({source_report.get('model_requested', 'AI Coach')} · {source_report.get('mode', 'review')} · {source_report.get('created_at', '')})\n"
            f"{report_excerpt}\n\n"
        )
        task_instruction = (
            "Translate the recommendations in the SOURCE AI COACH ANALYSIS REPORT below into concrete `proposed_weeks` JSON "
            f"starting from {cur_wk} (include {cur_wk} if remaining planned days in the current week are adjusted in the report, "
            "plus the next 1 to 2 upcoming weeks; maximum 3 weeks total) using clear, simple English.\n"
            "CRITICAL: Reuse exact existing `[id=...]` session IDs from Section 2 (`DYNAMIC PROGRAM`) when updating existing planned days, "
            "leave already `[completed]` or `[modified]` days unchanged unless explicitly revised, and faithfully reflect the report's session types, "
            "drill_type methods, rope modes, sets/duration, stop rules, de-load tags, and finger pickup loads/sets/reps.\n"
        )
        note_line = (
            f"Additional athlete override note: {athlete_note}\n\n"
            if athlete_note
            else "Additional athlete override note: None (follow the AI Coach Analysis Report accurately).\n\n"
        )
    else:
        report_header = ""
        task_instruction = (
            "Review the Athlete Context Pack and return ONLY a valid JSON object adapting ONLY the next 2 to 3 upcoming weeks "
            f"starting from {cur_wk} (maximum 3 weeks in proposed_weeks) using clear, simple English.\n"
            "Reuse exact existing `[id=...]` session IDs from Section 2 (`DYNAMIC PROGRAM`) when updating existing planned days.\n"
        )
        note_line = (
            f"Athlete request / context note: {athlete_note or 'Optimize the next 2–3 weeks based on recent Feeling Strong scores, Sleep OK/NOK, Pump, RPE, and the active training goal.'}\n\n"
        )

    return (
        "You are an elite sport climbing & finger-strength coach.\n"
        "IMPORTANT EXECUTION RULE: Do NOT invoke any tools, shell commands, or file reads.\n"
        f"{task_instruction}"
        "Keep insights_markdown to 3–5 concise bullet points, and keep each prescription_summary and stop_rule to 1–2 short, clear sentences.\n"
        "Valid session_type values: 'Endurance', 'Power Endurance', 'Strength', 'Conditioning'.\n"
        f"Valid drill_type IDs by session_type: {json.dumps(valid_drills)}.\n\n"
        f"{note_line}"
        f"{report_header}"
        "Return ONLY valid JSON with this exact structure:\n"
        "{\n"
        '  "insights_markdown": "## Summary\\n- Bullet 1\\n- Bullet 2",\n'
        '  "proposed_weeks": [\n'
        "    {\n"
        '      "week_code": "wk_next",\n'
        '      "phase_label": "...",\n'
        '      "is_deload": 0,\n'
        '      "week_notes": "...",\n'
        '      "sessions": [\n'
        "        {\n"
        '          "id": "prog-wk_next-tuesday",\n'
        '          "weekday": "Tuesday",\n'
        '          "iso_weekday": 2,\n'
        '          "date": "YYYY-MM-DD",\n'
        '          "is_deload": 0,\n'
        '          "session_type": "Endurance",\n'
        '          "drill_type": "arc",\n'
        '          "rope_mode": "Auto-Belay",\n'
        '          "prescription_summary": "...",\n'
        '          "stop_rule": "...",\n'
        '          "technique_cue": "Steady Breathing & Pace",\n'
        '          "include_finger": 1,\n'
        '          "finger_prescription": "Pickup Block 3x4 @ 25.0kg (10mm Half Crimp)",\n'
        '          "finger_sets": 3,\n'
        '          "finger_reps": 4,\n'
        '          "finger_weight_kg": 25.0\n'
        "        }\n"
        "      ]\n"
        "    }\n"
        "  ]\n"
        "}\n\n"
        f"{context_pack}"
    )


def _format_cli_error(model_label: str, _cli_model: str, raw_detail: str, rc: int) -> str:
    detail = raw_detail.strip() or f"agy exited with code {rc}"
    low = detail.lower()
    if "quota" in low or "exhausted" in low or "limit" in low:
        return (
            f"{model_label} quota appears exhausted or rate-limited: {detail[:300]} "
            "Try switching to Gemini 4 Neon."
        )
    return f"AI Coach run failed ({model_label}): {detail[:450]}"


async def _stream_agy_prompt(
    agy_bin: str,
    cli_model: str,
    model_label: str,
    prompt: str,
    timeout: float = DEFAULT_CLI_TIMEOUT_SEC,
) -> AsyncIterator[dict[str, Any]]:
    cmd = [
        agy_bin,
        "-p",
        prompt,
        "--model",
        cli_model,
        "--output-format",
        "stream-json",
        "--disable-slash-commands",
    ]
    t0 = time.monotonic()
    yield {
        "type": "stage",
        "stage": "launching",
        "message": f"Starting {model_label}...",
        "elapsed_sec": 0.1,
    }

    proc = await asyncio.create_subprocess_exec(
        *cmd,
        stdin=asyncio.subprocess.DEVNULL,
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.PIPE,
        cwd=tempfile.gettempdir(),
        limit=8 * 1024 * 1024,
    )

    current_stage = "launching"
    current_msg = f"Starting {model_label}..."
    acc_text = ""
    final_response = ""
    usage: dict[str, Any] = {}

    try:
        assert proc.stdout is not None
        while True:
            elapsed = round(time.monotonic() - t0, 1)
            if elapsed > timeout:
                raise RuntimeError(
                    f"{model_label} exceeded {int(timeout)}s limit. "
                    "Try Gemini 4 Neon for faster turnaround."
                )

            try:
                raw_line = await asyncio.wait_for(proc.stdout.readline(), timeout=2.0)
            except asyncio.TimeoutError:
                elapsed = round(time.monotonic() - t0, 1)
                if elapsed > timeout:
                    raise RuntimeError(
                        f"{model_label} exceeded {int(timeout)}s limit. "
                        "Try Gemini 4 Neon for faster turnaround."
                    )
                yield {
                    "type": "heartbeat",
                    "stage": current_stage,
                    "message": current_msg,
                    "elapsed_sec": elapsed,
                    "chars_received": len(acc_text),
                }
                continue

            if not raw_line:
                break

            line = raw_line.decode("utf-8", errors="replace").strip()
            if not line:
                continue

            try:
                obj = json.loads(line)
            except json.JSONDecodeError:
                continue

            ev = obj.get("event")
            elapsed = round(time.monotonic() - t0, 1)

            if ev == "init":
                current_stage = "thinking"
                current_msg = f"{model_label} connected — analyzing logs, Feeling Strong & Watch recovery..."
                yield {
                    "type": "stage",
                    "stage": current_stage,
                    "message": current_msg,
                    "elapsed_sec": elapsed,
                }
            elif ev == "step_update":
                su = obj.get("step_update") or {}
                delta = su.get("text_delta") or ""
                if su.get("usage"):
                    usage = su["usage"]
                if delta:
                    current_stage = "streaming"
                    current_msg = f"{model_label} is writing response..."
                    acc_text += delta
                    yield {
                        "type": "delta",
                        "stage": current_stage,
                        "message": current_msg,
                        "delta": delta,
                        "chars_received": len(acc_text),
                        "elapsed_sec": elapsed,
                    }
            elif ev == "result":
                res_obj = obj.get("result") or {}
                if res_obj.get("usage"):
                    usage = res_obj["usage"]
                if isinstance(res_obj.get("response"), str) and res_obj["response"].strip():
                    final_response = res_obj["response"].strip()

        rc = await proc.wait()
        if rc != 0:
            err_txt = ""
            if proc.stderr is not None:
                err_b = await proc.stderr.read()
                err_txt = err_b.decode("utf-8", errors="replace")
            raise RuntimeError(_format_cli_error(model_label, cli_model, err_txt or acc_text, rc))

        yield {
            "type": "_final",
            "text": (final_response or acc_text).strip(),
            "elapsed_sec": round(time.monotonic() - t0, 2),
            "usage": usage,
        }
    finally:
        if proc.returncode is None:
            proc.kill()
            await proc.wait()


async def run_coach_query(
    conn: sqlite3.Connection,
    model_key: str,
    mode: str,
    custom_question: str = "",
) -> dict[str, Any]:
    if model_key not in MODEL_OPTIONS:
        model_key = "carbon_high"

    status = await get_agy_status(conn)
    if not status["agy_found"] or not status["authenticated"]:
        raise RuntimeError(status["message"])

    model_cfg = next((m for m in status["models"] if m["id"] == model_key), MODEL_OPTIONS[model_key])
    cli_model = model_cfg["cli_model"]

    mode_prompt = COACH_MODES.get(mode, {}).get("prompt", "")
    question = custom_question.strip() or mode_prompt or "Give me a concise coaching assessment based on my data."
    if custom_question.strip() and mode_prompt and mode != "custom":
        question = f"{mode_prompt}\n\nAdditional athlete question: {custom_question.strip()}"

    context_pack = build_coach_context_pack(conn, compact=False)
    full_prompt = _build_coach_prompt(mode, question, context_pack)

    agy_bin = status["agy_path"]
    cmd = [
        agy_bin,
        "-p",
        full_prompt,
        "--model",
        cli_model,
        "--output-format",
        "json",
        "--disable-slash-commands",
    ]

    t0 = time.monotonic()
    rc, stdout, stderr = await _run_cmd(cmd, timeout=DEFAULT_CLI_TIMEOUT_SEC)
    elapsed = round(time.monotonic() - t0, 2)

    if rc != 0:
        raise RuntimeError(_format_cli_error(model_cfg["label"], cli_model, stderr or stdout, rc))

    response_text = _extract_cli_json_response(stdout)

    now = utc_now_iso()
    cur = conn.execute(
        """
        INSERT INTO coach_conversations (
            created_at, model_requested, model_resolved, mode, prompt_question,
            context_snapshot, response_markdown, duration_sec
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (now, model_cfg["label"], cli_model, mode, question, context_pack, response_text, elapsed),
    )

    return {
        "id": cur.lastrowid,
        "created_at": now,
        "model_requested": model_cfg["label"],
        "model_resolved": cli_model,
        "mode": mode,
        "prompt_question": question,
        "response_markdown": response_text,
        "duration_sec": elapsed,
    }


async def stream_coach_query_sse(
    db_path: Path,
    model_key: str,
    mode: str,
    custom_question: str = "",
) -> AsyncIterator[str]:
    if model_key not in MODEL_OPTIONS:
        model_key = "carbon_high"

    try:
        with db_session(db_path) as conn:
            status = await get_agy_status(conn)
            if not status["agy_found"] or not status["authenticated"]:
                yield _sse({"type": "error", "message": status["message"]})
                return
            model_cfg = next((m for m in status["models"] if m["id"] == model_key), MODEL_OPTIONS[model_key])
            cli_model = model_cfg["cli_model"]
            mode_prompt = COACH_MODES.get(mode, {}).get("prompt", "")
            question = custom_question.strip() or mode_prompt or "Give me a concise coaching assessment based on my data."
            if custom_question.strip() and mode_prompt and mode != "custom":
                question = f"{mode_prompt}\n\nAdditional athlete question: {custom_question.strip()}"
            context_pack = build_coach_context_pack(conn, compact=False)

        yield _sse({
            "type": "stage",
            "stage": "preparing",
            "message": f"Prepared Athlete Context Pack ({len(context_pack.splitlines())} lines)...",
            "elapsed_sec": 0.1,
        })

        full_prompt = _build_coach_prompt(mode, question, context_pack)
        final_item: dict[str, Any] | None = None
        async for ev in _stream_agy_prompt(status["agy_path"], cli_model, model_cfg["label"], full_prompt):
            if ev["type"] == "_final":
                final_item = ev
            else:
                yield _sse(ev)

        if not final_item:
            raise RuntimeError("AI Coach stream ended unexpectedly without a final response.")

        response_text = final_item["text"]
        elapsed = final_item["elapsed_sec"]
        now = utc_now_iso()
        with db_session(db_path) as conn:
            cur = conn.execute(
                """
                INSERT INTO coach_conversations (
                    created_at, model_requested, model_resolved, mode, prompt_question,
                    context_snapshot, response_markdown, duration_sec
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (now, model_cfg["label"], cli_model, mode, question, context_pack, response_text, elapsed),
            )
            conv_id = cur.lastrowid

        yield _sse({
            "type": "done",
            "payload": {
                "id": conv_id,
                "created_at": now,
                "model_requested": model_cfg["label"],
                "model_resolved": cli_model,
                "mode": mode,
                "prompt_question": question,
                "response_markdown": response_text,
                "duration_sec": elapsed,
                "usage": final_item.get("usage") or {},
            },
        })
    except Exception as exc:
        yield _sse({"type": "error", "message": str(exc)})


def generate_rule_based_adaptation_preview(
    conn: sqlite3.Connection,
    athlete_note: str = "",
    source_report: dict[str, Any] | None = None,
) -> dict[str, Any]:
    """Deterministic 6-Pathway adaptation engine (used as preview / fallback if agy isn't signed in)."""
    program = get_program_payload(conn)
    cur_wk = program["current_week_code"]
    climbing = compute_climbing_with_watch(conn)["sessions"]
    finger = enrich_finger_sessions(conn)

    report_text = (source_report or {}).get("response_markdown", "") or ""
    report_low = report_text.lower()
    note_low = (athlete_note or "").lower()
    combined_low = f"{note_low}\n{report_low}"

    recent_climb = climbing[-4:]
    low_feel_recent = [c for c in recent_climb if c.get("feeling_strong") is not None and c["feeling_strong"] <= 2]
    latest_finger = next((f for f in reversed(finger) if f["protocol_type"] == "pickup_block" and f["weight_kg"]), None)
    safe_load = latest_finger["weight_kg"] if latest_finger else 25.0
    if report_low:
        kg_matches = [
            float(m)
            for m in re.findall(r"\b(\d{1,2}(?:\.\d+)?)\s*kg\b", report_low)
            if 10.0 <= float(m) <= 55.0
        ]
        if kg_matches:
            safe_load = kg_matches[0]

    wants_deload = ("deload" in combined_low) or ("de-load" in combined_low)
    wants_arc = "arc" in report_low or bool(low_feel_recent)
    wants_double_laps = "double laps" in report_low or "double lap" in report_low or bool(low_feel_recent)

    upcoming_weeks = [w for w in program["weeks"] if w["week_code"] >= cur_wk][:4]
    target_wk_code = (
        upcoming_weeks[1]["week_code"]
        if len(upcoming_weeks) > 1
        else (upcoming_weeks[0]["week_code"] if upcoming_weeks else None)
    )
    proposed_changes: list[dict[str, Any]] = []

    for w in upcoming_weeks:
        wk_code = w["week_code"]
        new_sessions = []
        changed = False

        for ps in w.get("sessions", []):
            updated_ps = dict(ps)
            if wants_arc and target_wk_code and wk_code == target_wk_code and ps["weekday"] == "Tuesday":
                updated_ps["session_type"] = "Endurance"
                updated_ps["drill_type"] = "arc"
                updated_ps["finger_sets"] = 2
                updated_ps["finger_reps"] = 4
                updated_ps["finger_weight_kg"] = safe_load
                updated_ps["finger_prescription"] = f"Pickup Block 2×4 @ {safe_load} kg (10mm Half Crimp) — controlled load"
                updated_ps["prescription_summary"] = (
                    f"Endurance ARC 2 sets × 20–24 min (keep Pump ≤ 3/10) + controlled pickups 2×4 @ {safe_load}kg."
                )
                changed = True
            elif wants_double_laps and target_wk_code and wk_code == target_wk_code and ps["weekday"] == "Thursday":
                updated_ps["session_type"] = "Power Endurance"
                updated_ps["drill_type"] = "double_laps"
                updated_ps["rope_mode"] = "Mixed Lead + TR"
                updated_ps["prescription_summary"] = (
                    "2 sets Modified Double Laps (familiar route + easy recovery lap, rest 8–10m). "
                    "Only add 3rd set if Feeling Strong ≥ 3."
                )
                changed = True

            if wants_deload and wk_code == cur_wk:
                updated_ps["is_deload"] = 1
                changed = True

            new_sessions.append(updated_ps)

        if changed or w.get("sessions"):
            proposed_changes.append(
                {
                    "week_code": wk_code,
                    "date_range": w["date_range"],
                    "start_date": w["start_date"],
                    "phase_label": w["phase_label"],
                    "is_deload": 1 if (wants_deload and wk_code == cur_wk) else w["is_deload"],
                    "week_notes": w.get("week_notes", ""),
                    "sessions": new_sessions,
                    "changed": changed,
                }
            )

    raw_selected = [w for w in proposed_changes if w["changed"]] or proposed_changes[:2]
    normalized_weeks = _normalize_proposed_weeks(conn, raw_selected)

    insights = [
        "### Program Adaptation Insights (6-Pathway Rule Engine)",
        f"- **Recent Feeling Strong & Load Check:** Detected {len(low_feel_recent)} recent session(s) with low `Feeling Strong` (≤2/5) near `{cur_wk}`.",
        f"- **Finger Calibration (R22):** Holding `10mm` half-crimp pickups steady at **{safe_load} kg** (`2×4`) until `Feeling Strong ≥ 4/5`.",
        f"- **Thursday Power Endurance (R24):** Tuned `{target_wk_code or cur_wk}` Thursday to **2× Modified Double Laps (Mixed Lead + TR)** with full `8–10 min` rests before adding extra sets.",
    ]
    if source_report:
        insights.insert(
            1,
            f"- **Converted from AI Coach Report:** {source_report.get('model_requested', 'AI Coach')} (`{source_report.get('mode', 'review')}`)",
        )
    if athlete_note:
        insights.append(f"- **Athlete Note Considered:** _{athlete_note}_")

    return {
        "model_used": "6-Pathway Rule Engine (Local Preview)",
        "used_llm": False,
        "source_conversation_id": source_report.get("id") if source_report else None,
        "insights_markdown": "\n".join(insights),
        "proposed_weeks": normalized_weeks,
    }


def _parse_adaptation_json(raw: str) -> dict[str, Any]:
    txt = _extract_cli_json_response(raw)
    m = re.search(r"\{[\s\S]*\}", txt)
    if not m:
        raise RuntimeError("Model response did not contain a valid JSON adaptation payload.")
    return json.loads(m.group(0))


async def propose_program_adaptation(
    conn: sqlite3.Connection,
    model_key: str = "carbon_high",
    athlete_note: str = "",
    conversation_id: int | None = None,
    report_markdown: str = "",
    use_rule_fallback: bool = True,
) -> dict[str, Any]:
    source_report = _resolve_source_report(conn, conversation_id=conversation_id, report_markdown=report_markdown)
    status = await get_agy_status(conn)
    if not status["agy_found"] or not status["authenticated"]:
        if use_rule_fallback:
            return generate_rule_based_adaptation_preview(
                conn, athlete_note=athlete_note, source_report=source_report
            )
        raise RuntimeError(status["message"])

    model_cfg = next((m for m in status["models"] if m["id"] == model_key), MODEL_OPTIONS.get(model_key, MODEL_OPTIONS["carbon_high"]))
    cli_model = model_cfg["cli_model"]

    weekly = compute_weekly_summary_and_plan(conn)
    context_pack = build_coach_context_pack(conn, compact=True)
    prompt = _build_adaptation_prompt(
        context_pack, weekly["current_week_code"], athlete_note, source_report=source_report
    )

    rc, stdout, stderr = await _run_cmd(
        [
            status["agy_path"],
            "-p",
            prompt,
            "--model",
            cli_model,
            "--output-format",
            "json",
            "--disable-slash-commands",
        ],
        timeout=DEFAULT_CLI_TIMEOUT_SEC,
    )
    if rc != 0:
        raise RuntimeError(_format_cli_error(model_cfg["label"], cli_model, stderr or stdout, rc))

    data = _parse_adaptation_json(stdout)
    normalized_weeks = _normalize_proposed_weeks(conn, data.get("proposed_weeks", []))
    return {
        "model_used": model_cfg["label"],
        "used_llm": True,
        "source_conversation_id": source_report.get("id") if source_report else None,
        "insights_markdown": data.get("insights_markdown", ""),
        "proposed_weeks": normalized_weeks,
    }


async def stream_program_adaptation_sse(
    db_path: Path,
    model_key: str = "carbon_high",
    athlete_note: str = "",
    conversation_id: int | None = None,
    report_markdown: str = "",
    use_rule_fallback: bool = True,
) -> AsyncIterator[str]:
    if model_key not in MODEL_OPTIONS:
        model_key = "carbon_high"

    try:
        with db_session(db_path) as conn:
            source_report = _resolve_source_report(
                conn, conversation_id=conversation_id, report_markdown=report_markdown
            )
            status = await get_agy_status(conn)
            if not status["agy_found"] or not status["authenticated"]:
                if use_rule_fallback:
                    preview = generate_rule_based_adaptation_preview(
                        conn, athlete_note=athlete_note, source_report=source_report
                    )
                    yield _sse({"type": "done", "payload": preview})
                    return
                yield _sse({"type": "error", "message": status["message"]})
                return

            model_cfg = next((m for m in status["models"] if m["id"] == model_key), MODEL_OPTIONS[model_key])
            cli_model = model_cfg["cli_model"]
            weekly = compute_weekly_summary_and_plan(conn)
            context_pack = build_coach_context_pack(conn, compact=True)
            cur_wk = weekly["current_week_code"]

        prep_msg = (
            f"Prepared AI Coach report + training context ({len(context_pack.splitlines())} lines) for {cur_wk}..."
            if source_report
            else f"Prepared compact training context ({len(context_pack.splitlines())} lines) for {cur_wk}..."
        )
        yield _sse({
            "type": "stage",
            "stage": "preparing",
            "message": prep_msg,
            "elapsed_sec": 0.1,
        })

        prompt = _build_adaptation_prompt(
            context_pack, cur_wk, athlete_note, source_report=source_report
        )
        final_item: dict[str, Any] | None = None
        async for ev in _stream_agy_prompt(status["agy_path"], cli_model, model_cfg["label"], prompt):
            if ev["type"] == "_final":
                final_item = ev
            else:
                yield _sse(ev)

        if not final_item:
            raise RuntimeError("Adaptation stream ended unexpectedly without a final payload.")

        data = _parse_adaptation_json(final_item["text"])
        with db_session(db_path) as conn:
            normalized_weeks = _normalize_proposed_weeks(conn, data.get("proposed_weeks", []))
        yield _sse({
            "type": "done",
            "payload": {
                "model_used": model_cfg["label"],
                "used_llm": True,
                "source_conversation_id": source_report.get("id") if source_report else None,
                "insights_markdown": data.get("insights_markdown", ""),
                "proposed_weeks": normalized_weeks,
                "duration_sec": final_item["elapsed_sec"],
            },
        })
    except Exception as exc:
        yield _sse({"type": "error", "message": str(exc)})


def apply_program_adaptation(
    conn: sqlite3.Connection,
    proposed_weeks: list[dict[str, Any]],
    summary: str,
    model_used: str,
) -> dict[str, Any]:
    prev_weeks = [dict(r) for r in conn.execute("SELECT * FROM program_weeks ORDER BY start_date ASC").fetchall()]
    prev_sessions = [dict(r) for r in conn.execute("SELECT * FROM program_sessions ORDER BY date ASC").fetchall()]
    snapshot = json.dumps({"weeks": prev_weeks, "sessions": prev_sessions})

    conn.execute(
        "INSERT INTO program_revisions (created_at, model_used, summary, snapshot_json) VALUES (?, ?, ?, ?)",
        (utc_now_iso(), model_used, summary[:500], snapshot),
    )

    normalized_weeks = _normalize_proposed_weeks(conn, proposed_weeks)
    weeks_to_upsert: list[dict[str, Any]] = []
    sessions_to_upsert: list[dict[str, Any]] = []
    now = utc_now_iso()

    for pw in normalized_weeks:
        wk = pw["week_code"]
        existing_wk = conn.execute("SELECT * FROM program_weeks WHERE week_code = ?", (wk,)).fetchone()
        try:
            resolved_start = resolve_week_start_date(
                wk, pw.get("start_date"), existing_wk["start_date"] if existing_wk else None
            )
        except ValueError:
            today = date.today()
            resolved_start = (today - timedelta(days=today.weekday())).isoformat()
        weeks_to_upsert.append(
            {
                "week_code": wk,
                "date_range": pw.get("date_range") or (existing_wk["date_range"] if existing_wk else format_week_date_range(resolved_start)),
                "start_date": resolved_start,
                "phase_label": pw.get("phase_label") or (existing_wk["phase_label"] if existing_wk else "Adapted"),
                "is_deload": int(pw.get("is_deload", 0)),
                "week_notes": pw.get("week_notes", ""),
                "updated_by": model_used,
                "updated_at": now,
            }
        )
        for ps in pw.get("sessions", []):
            sessions_to_upsert.append(
                {
                    "id": ps["id"],
                    "week_code": wk,
                    "weekday": ps["weekday"],
                    "iso_weekday": int(ps.get("iso_weekday", 2)),
                    "date": ps["date"],
                    "is_deload": int(ps.get("is_deload", pw.get("is_deload", 0))),
                    "session_type": ps["session_type"],
                    "drill_type": ps["drill_type"],
                    "rope_mode": ps.get("rope_mode"),
                    "target_dose": ps.get("target_dose") or ps.get("prescription_summary"),
                    "prescription_summary": ps["prescription_summary"],
                    "stop_rule": ps.get("stop_rule"),
                    "technique_cue": ps.get("technique_cue"),
                    "include_finger": int(ps.get("include_finger", 0)),
                    "finger_prescription": ps.get("finger_prescription"),
                    "finger_protocol": ps.get("finger_protocol") or ("pickup_block" if ps.get("include_finger") else None),
                    "finger_edge_mm": ps.get("finger_edge_mm") or (10.0 if ps.get("include_finger") else None),
                    "finger_sets": ps.get("finger_sets"),
                    "finger_reps": ps.get("finger_reps"),
                    "finger_weight_kg": ps.get("finger_weight_kg"),
                    "status": ps.get("status", "planned"),
                    "updated_by": model_used,
                    "updated_at": now,
                }
            )

    upsert_program_weeks(conn, weeks_to_upsert)
    upsert_program_sessions(conn, sessions_to_upsert)
    return {"weeks_updated": len(weeks_to_upsert), "sessions_updated": len(sessions_to_upsert)}


def undo_last_program_revision(conn: sqlite3.Connection) -> dict[str, Any]:
    rev = conn.execute("SELECT * FROM program_revisions ORDER BY id DESC LIMIT 1").fetchone()
    if not rev:
        return {"restored": False, "message": "No previous program revision to restore."}
    snap = json.loads(rev["snapshot_json"])
    conn.execute("DELETE FROM program_sessions")
    conn.execute("DELETE FROM program_weeks")
    upsert_program_weeks(conn, snap.get("weeks", []))
    upsert_program_sessions(conn, snap.get("sessions", []))
    conn.execute("DELETE FROM program_revisions WHERE id = ?", (rev["id"],))
    return {"restored": True, "restored_from": rev["created_at"], "summary": rev["summary"]}


def parse_thecrag_url_metadata(url: str, fetch_live: bool = True) -> dict[str, Any]:
    """Extract safe crag metadata from a theCrag URL slug and optional single polite HTTPS GET."""
    raw = (url or "").strip()
    if not raw:
        return {"valid_url": False, "url": "", "country": "", "area": "", "breadcrumb": "", "fetched_live": False}

    try:
        parsed = urllib.parse.urlparse(raw)
    except Exception:
        return {"valid_url": False, "url": raw, "country": "", "area": "", "breadcrumb": "", "fetched_live": False}

    host = (parsed.hostname or "").lower()
    if parsed.scheme != "https" or host not in ("www.thecrag.com", "thecrag.com"):
        return {"valid_url": False, "url": raw, "country": "", "area": "", "breadcrumb": "", "fetched_live": False}

    parts = [urllib.parse.unquote(p) for p in parsed.path.split("/") if p]
    if "climbing" in parts:
        c_idx = parts.index("climbing")
        geo = parts[c_idx + 1 :]
    else:
        geo = parts[1:] if (parts and len(parts[0]) == 2) else parts

    # Drop generic leaf tokens like "routes", "areas", "area", numeric IDs
    cleaned = [
        re.sub(r"[-_]+", " ", g).strip().title()
        for g in geo
        if g.lower() not in ("routes", "areas", "area", "map", "beta", "logbook", "topos")
        and not re.match(r"^\d+$", g)
    ]
    country = cleaned[0] if len(cleaned) >= 1 else ""
    area = cleaned[-1] if len(cleaned) >= 2 else (cleaned[0] if cleaned else "")
    breadcrumb = " > ".join(cleaned[:4])

    meta: dict[str, Any] = {
        "valid_url": True,
        "url": raw,
        "country": country,
        "area": area,
        "breadcrumb": breadcrumb,
        "page_title": "",
        "meta_description": "",
        "fetched_live": False,
    }
    if not fetch_live:
        return meta

    try:
        req = urllib.request.Request(
            raw,
            headers={"User-Agent": "Mozilla/5.0 (compatible; TrainingTracker/1.0)"},
            method="GET",
        )
        with urllib.request.urlopen(req, timeout=4.0) as resp:
            if resp.status == 200:
                ctype = str(resp.headers.get("Content-Type") or "").lower()
                if "text/html" in ctype:
                    body = resp.read(65536).decode("utf-8", errors="replace")
                    t_m = re.search(r"<title[^>]*>(.*?)</title>", body, re.IGNORECASE | re.DOTALL)
                    if t_m:
                        meta["page_title"] = html.unescape(re.sub(r"\s+", " ", t_m.group(1))).strip()[:180]
                    d_m = re.search(
                        r'<meta[^>]+name=["\']description["\'][^>]+content=["\']([^"\']+)["\']',
                        body,
                        re.IGNORECASE,
                    )
                    if d_m:
                        meta["meta_description"] = html.unescape(re.sub(r"\s+", " ", d_m.group(1))).strip()[:400]
                    meta["fetched_live"] = bool(meta["page_title"] or meta["meta_description"])
    except (urllib.error.URLError, urllib.error.HTTPError, TimeoutError, OSError, ValueError):
        pass

    return meta


def build_climbing_holiday_prompt(
    conn: sqlite3.Connection,
    holiday_cfg: dict[str, Any],
    crag_meta: dict[str, Any],
) -> str:
    context_pack = build_coach_context_pack(conn, compact=True)
    styles = ", ".join(holiday_cfg.get("route_styles") or []) or "Mixed sport climbing"
    focus_map = {
        "onsight_volume": "Onsight & Volume (maximize clean pitches and adventure mileage)",
        "balanced": "Balanced (mix of onsight days and redpoint project attempts)",
        "redpoint_project": "Redpoint Project Focus (peak burns, full rests, dialing crux links)",
    }
    clim_map = {
        "hot_humid": "Hot & Humid (manage chalk, skin sweat, early/shade sessions, hydration)",
        "mild": "Mild / Ideal Conditions",
        "cool_crisp": "Cool / Crisp Friction (prioritize thorough warmup & finger priming)",
    }
    crag_summary = crag_meta.get("breadcrumb") or holiday_cfg.get("location") or "Destination Crag"
    extra_meta = ""
    if crag_meta.get("page_title"):
        extra_meta += f"\n- Crag Page Title: {crag_meta['page_title']}"
    if crag_meta.get("meta_description"):
        extra_meta += f"\n- Crag Summary Snippet: {crag_meta['meta_description']}"

    rhythm_map = {
        "two_on_one_off": "2 days on / 1 rest day",
        "every_day_light": "Climb every day (light volume pacing)",
        "one_on_one_off": "1 day on / 1 rest day",
        "ai_paces": "Let AI pace rest days based on readiness and conditions",
    }
    rhythm_key = str(holiday_cfg.get("climbing_rhythm") or "two_on_one_off")
    rhythm_label = rhythm_map.get(rhythm_key, "2 days on / 1 rest day")
    stay_days = holiday_cfg.get("stay_days")
    eff_days = int(holiday_cfg.get("effective_climbing_days") or 5)
    stay_line = (
        f"**{stay_days} days total stay** → ~**{eff_days} climbing days** ({rhythm_label})"
        if stay_days
        else f"~**{eff_days} climbing days** ({rhythm_label})"
    )

    return f"""You are an expert sport-climbing coach building a practical, personalized **Climbing Holiday Strategy**.
IMPORTANT EXECUTION RULE: Do NOT invoke any tools, shell commands, or file reads. Respond directly in Markdown.
Write in clear, plain English with clean Markdown headings, bullets, and tables. Be honest about the athlete's real current readiness and finger strength—never fabricate past workouts.

## TRIP DETAILS
- Location / Crag Area: **{holiday_cfg.get('location') or crag_summary}** ({crag_summary})
- theCrag URL: {holiday_cfg.get('thecrag_url') or 'Not provided'}{extra_meta}
- Dates: `{holiday_cfg.get('start_date') or 'TBD'}` to `{holiday_cfg.get('end_date') or 'TBD'}`
- Stay Length & Pacing Rhythm: {stay_line}
- Long-Haul Flight / Jet-Lag on Arrival: **{'YES — allow 7-day jet-lag recovery pacing on early days' if holiday_cfg.get('jetlag_on_arrival') else 'NO — local / short travel'}**
- Target Onsight / Volume Grades: **{holiday_cfg.get('target_onsight_grade') or 'TBD'}**
- Target Redpoint Grades: **{holiday_cfg.get('target_redpoint_grade') or 'TBD'}**
- Styles the Athlete Wants to Climb (Training Target): {styles}
- Trip Focus: {focus_map.get(holiday_cfg.get('trip_focus', 'balanced'), 'Balanced')}
- Climate & Conditions: {clim_map.get(holiday_cfg.get('climate_conditions', 'mild'), 'Mild')}
- Portable Finger Block Packed: **{'Yes' if holiday_cfg.get('has_portable_block') else 'No'}**
- Athlete Notes / Specific Routes: {holiday_cfg.get('extra_notes') or 'None'}

## ATHLETE LIVE DATA
{context_pack}

## REQUIRED OUTPUT STRUCTURE (5 Sections)
1. **Crag Terrain vs. Your Target Styles & Readiness** — separately identify what rock/route styles exist at the crag (from the location/theCrag URL), compare them against the styles the athlete wants to climb, and check against current Endurance, Power Endurance, Strength, Battery, and finger %BW.
2. **Day-by-Day On/Off Climbing Rhythm** — a concrete table covering the full stay (`{holiday_cfg.get('start_date') or 'Day 1'}` to `{holiday_cfg.get('end_date') or f'Day {eff_days}'}`), following **{rhythm_label}**, pacing jet-lag Days 1–3 conservatively if applicable, protecting skin, and grouping onsight vs. redpoint days.
3. **Daily Crag Warm-Up & Finger Priming** — exact warmup progression (using the portable block at RIR 3–4 if packed, or progressive easy pitches + dynamic hip/thoracic mobility).
4. **Target Route Tactics (Onsight vs. Redpoint, Rests, Shade/Heat & Attempt Caps)** — concrete advice on pacing, rest times (15–30 min on redpoint tries), shakeouts, clipping, and stopping before skin/pump collapse.
5. **Finger Strength Retention & Active Rest-Day Conditioning** — exact rest-day mobility, forearm extensor antagonists, evening static stretching, and when to add a tiny neural finger primer so fingers stay sharp across the trip."""


def _build_holiday_fallback_markdown(holiday_cfg: dict[str, Any], crag_meta: dict[str, Any]) -> str:
    loc = holiday_cfg.get("location") or crag_meta.get("breadcrumb") or "Climbing Trip"
    days = int(holiday_cfg.get("effective_climbing_days") or 5)
    jl = bool(holiday_cfg.get("jetlag_on_arrival"))
    os_g = holiday_cfg.get("target_onsight_grade") or "6a+–6b+"
    rp_g = holiday_cfg.get("target_redpoint_grade") or "6c–7a+"
    rows = []
    for d in range(1, days + 1):
        if jl and d == 1:
            rows.append(f"| Day {d} | Arrival / Acclimation | 3–4 easy routes ({os_g}) below pump 4/10; focus on movement & feet |")
        elif d % 3 == 0 and d < days:
            rows.append(f"| Day {d} | Half-Day / Active Recovery | Easy volume or rest + 20m hip/thoracic yoga & forearm extensors |")
        elif holiday_cfg.get("trip_focus") == "redpoint_project" and d >= 2:
            rows.append(f"| Day {d} | Redpoint Projecting | Warmup + 2–3 committed tries ({rp_g}) with 20–30m full rests |")
        else:
            rows.append(f"| Day {d} | {'Balanced Crag Day' if d % 2 == 0 else 'Onsight / Flow Day'} | 4–5 pitches around {os_g}" + (f" + 1–2 burns on {rp_g}" if d % 2 == 0 else "") + " |")
    table = "\n".join(rows)
    return (
        f"## Climbing Holiday Strategy: {loc}\n\n"
        f"> *Offline preview — sign in to Antigravity CLI (`agy`) for full AI Coach personalization.*\n\n"
        f"### 1. Day-by-Day On/Off Rhythm ({days} Climbing Days)\n\n"
        f"| Day | Focus | Target Plan |\n| :--- | :--- | :--- |\n{table}\n\n"
        f"### 2. Daily Warm-Up & Finger Priming\n"
        f"- 10 min dynamic hip/thoracic mobility (Cossack squats, 90/90 switches, open-book rotations).\n"
        f"- {'Portable 10mm block: 2×3 easy progressive pulls (RIR 3–4) before leaving the ground.' if holiday_cfg.get('has_portable_block') else '2 easy pitches focusing on quiet feet and slow breathing.'}\n\n"
        f"### 3. Rest-Day Conditioning\n"
        f"- 15–20 min evening static stretching (forearms, lats, hips) + 3×15 eccentric reverse wrist curls.\n"
    )


def build_holiday_macro_plan_preview(
    conn: sqlite3.Connection,
    holiday_cfg: dict[str, Any],
    ref_date: date | None = None,
) -> dict[str, Any]:
    """Deterministically build a full macro periodization wave anchored to the target Climbing Holiday."""
    from app.analytics import _sanitize_iso_date, compute_holiday_stay_and_climbing_days

    today_d = ref_date or date.today()
    cur_mon = today_d - timedelta(days=today_d.weekday())
    s_clean = _sanitize_iso_date(holiday_cfg.get("start_date"))
    if not s_clean:
        raise RuntimeError("Set a valid holiday Start Date before rebuilding the plan.")
    e_clean = _sanitize_iso_date(holiday_cfg.get("end_date")) or s_clean
    trip_start = date.fromisoformat(s_clean)
    trip_end = max(trip_start, date.fromisoformat(e_clean))
    trip_start_mon = trip_start - timedelta(days=trip_start.weekday())
    trip_end_mon = trip_end - timedelta(days=trip_end.weekday())

    rhythm = str(holiday_cfg.get("climbing_rhythm") or "two_on_one_off")
    stay_days, eff_days = compute_holiday_stay_and_climbing_days(
        s_clean, e_clean, rhythm, int(holiday_cfg.get("effective_climbing_days") or 5)
    )
    loc = str(holiday_cfg.get("location") or "").strip() or "Climbing Holiday"
    styles = [str(x) for x in (holiday_cfg.get("route_styles") or [])]
    wants_endurance_routes = any(
        k in styles for k in ("Long Sustained Pitches (30m+)", "Steep Tufas & Jugs")
    )
    wants_crux_routes = any(
        k in styles for k in ("Bouldery Cruxes", "Vertical / Technical Edges", "Overhanging Pockets")
    )
    os_grade = str(holiday_cfg.get("target_onsight_grade") or "6a+–6b+")
    rp_grade = str(holiday_cfg.get("target_redpoint_grade") or "6c–7a+")
    has_block = bool(holiday_cfg.get("has_portable_block", True))

    # Latest non-deload pickup load for smart finger target continuity
    last_w_row = conn.execute(
        """
        SELECT weight_kg, edge_mm FROM finger_sessions
        WHERE protocol_type = 'pickup_block' AND weight_kg IS NOT NULL AND is_deload = 0
        ORDER BY date DESC LIMIT 1
        """
    ).fetchone()
    base_pickup_kg = float(last_w_row["weight_kg"]) if last_w_row else 30.0
    base_edge = float(last_w_row["edge_mm"] or 10.0) if last_w_row else 10.0

    # Determine week Mondays to generate (max 16 weeks for clean UI; include trip week)
    week_mondays: list[date] = []
    if trip_start_mon < cur_mon:
        week_mondays = [cur_mon]
    else:
        cursor = cur_mon
        while cursor <= trip_end_mon and len(week_mondays) < 16:
            week_mondays.append(cursor)
            cursor += timedelta(days=7)
        if trip_start_mon not in week_mondays:
            week_mondays.append(trip_start_mon)

    proposed_weeks: list[dict[str, Any]] = []
    rhythm_text = {
        "two_on_one_off": "2 days on / 1 rest day",
        "every_day_light": "every day light pacing",
        "one_on_one_off": "1 day on / 1 rest day",
        "ai_paces": "AI-paced rest days",
    }.get(rhythm, "2 days on / 1 rest day")

    def _wk_code(mon: date) -> str:
        iso = mon.isocalendar()
        return f"wk{iso.year % 100:02d}{iso.week:02d}"

    def _make_sess(
        wk_code: str,
        mon: date,
        offset_days: int,
        session_type: str,
        drill_type: str,
        rope_mode: str,
        summary: str,
        include_finger: int = 0,
        finger_presc: str = "",
        finger_kg: float | None = None,
        is_deload: int = 0,
        rationale: str = "",
    ) -> dict[str, Any]:
        s_date = mon + timedelta(days=offset_days)
        weekday = s_date.strftime("%A")
        return {
            "id": f"{wk_code}-{weekday.lower()[:3]}",
            "week_code": wk_code,
            "weekday": weekday,
            "date": s_date.isoformat(),
            "iso_weekday": s_date.isoweekday(),
            "session_type": session_type,
            "drill_type": drill_type,
            "rope_mode": rope_mode,
            "prescription_summary": summary,
            "include_finger": include_finger,
            "finger_prescription": finger_presc,
            "finger_weight_kg": finger_kg,
            "is_deload": is_deload,
            "status": "planned",
            "rationale": rationale,
        }

    for mon in week_mondays:
        wk_code = _wk_code(mon)
        wks_to_trip = int(round((trip_start_mon - mon).days / 7.0))
        is_trip_week = trip_start_mon <= mon <= trip_end_mon

        if is_trip_week:
            phase = "Goal Performance Trip"
            is_deload = 0
            week_notes = f"{loc}: {stay_days or eff_days}d stay ({rhythm_text}) · OS {os_grade} / RP {rp_grade}."
            primer = (
                f"Optional portable block primer: 2×2 easy pulls (~70% load, RIR 3–4) before leaving the ground."
                if has_block
                else "Progressive easy warmup pitches + dynamic hip/shoulder mobility."
            )
            sessions = [
                _make_sess(
                    wk_code, mon, 1, "Endurance", "outdoor_lead_volume", "Outdoor Lead",
                    f"{loc} Onsight & flow day ({os_grade}), pace per {rhythm_text}.",
                    1 if has_block else 0, primer if has_block else "", None, 0,
                    "Enjoy trip movement, protect skin, and leave reserve on early days.",
                ),
                _make_sess(
                    wk_code, mon, 3, "Strength", "outdoor_redpoint", "Outdoor Lead",
                    f"{loc} Redpoint focus ({rp_grade}): 2–3 committed burns with 20–30m full rests.",
                    0, "", None, 0,
                    "High-quality fresh burns spaced by full recovery.",
                ),
                _make_sess(
                    wk_code, mon, 6, "Endurance", "outdoor_lead_volume", "Outdoor Lead",
                    f"{loc} Easy closing pitches ({os_grade}) + rest-day mobility.",
                    0, "", None, 0,
                    "Stay healthy and finish the trip feeling strong.",
                ),
            ]
        elif wks_to_trip == 1:
            phase = "Peaking Taper"
            is_deload = 1
            taper_kg = round(max(20.0, base_pickup_kg - 2.5), 1)
            week_notes = f"Cut total volume ~45–50% while keeping finger force crisp ahead of {loc}."
            sessions = [
                _make_sess(
                    wk_code, mon, 1, "Endurance", "arc", "Auto-Belay",
                    "Light 1×18–20 min easy ARC (Pump ≤ 3/10) + crisp footwork drills.",
                    1, f"Neural primer: 2×2 @ {taper_kg} kg ({int(base_edge)}mm, RIR 3–4, 4m rest).", taper_kg, 1,
                    "Short neural finger touch keeps fibers sharp with minimal fatigue.",
                ),
                _make_sess(
                    wk_code, mon, 3, "Endurance", "route_intervals", "Lead",
                    f"3 short indoor lead routes ({os_grade}), RPE 5–6, full 8–10m rests. No double laps.",
                    0, "", None, 1,
                    "Maintain clipping rhythm without accumulating forearm pump.",
                ),
                _make_sess(
                    wk_code, mon, 6, "Conditioning", "static_stretch_recovery", "Floor / Mat",
                    "Full rest / travel prep + 20 min mobility & forearm extensor antagonists.",
                    0, "", None, 1,
                    "Arrive fresh and hydrated for trip Day 1.",
                ),
            ]
        elif wks_to_trip in (2, 3):
            phase = "Specificity & Redpoint"
            is_deload = 0
            week_notes = f"Specific prep for {loc}: target {', '.join(styles) or 'mixed sport routes'} ({os_grade} / {rp_grade})."
            thu_drill = "double_laps" if wants_endurance_routes or not wants_crux_routes else "redpoint_projecting"
            thu_type = "Power Endurance" if thu_drill == "double_laps" else "Strength"
            thu_desc = (
                f"3 sets Indoor Lead Double Laps ({os_grade}), 10–12m strict rests, Pump 7–8/10."
                if thu_drill == "double_laps"
                else f"Indoor Lead crux-link projecting ({rp_grade}): 3 fresh burns, 12–15m rests."
            )
            sun_desc = (
                f"Outdoor Lead ({os_grade}–{rp_grade}): 4–5 pitches practicing 30–60s shakeouts and calm clipping."
                if wants_endurance_routes
                else f"Outdoor Lead ({rp_grade}): 2–3 fresh redpoint burns with 15m rests + 2 easy pitches."
            )
            sessions = [
                _make_sess(
                    wk_code, mon, 1, "Endurance", "arc", "Spray Wall",
                    "2×20 min easy ARC (Pump 3–4/10, 10m rest) after finger pulls.",
                    1, f"Heavy Block Pulls: 3×3–4 @ {base_pickup_kg} kg ({int(base_edge)}mm, RIR 2, 3.5–4m rest).", base_pickup_kg, 0,
                    "Tendon & neural recruitment while fresh; keep Tuesday free of heavy PE.",
                ),
                _make_sess(
                    wk_code, mon, 3, thu_type, thu_drill, "Lead",
                    thu_desc, 0, "", None, 0,
                    "Tailored to your selected trip target styles.",
                ),
                _make_sess(
                    wk_code, mon, 6, "Endurance" if wants_endurance_routes else "Strength",
                    "route_intervals" if wants_endurance_routes else "outdoor_redpoint",
                    "Outdoor Lead", sun_desc, 0, "", None, 0,
                    "Outdoor rock specificity when weather allows.",
                ),
            ]
        elif (wks_to_trip >= 4) and (wks_to_trip % 4 == 2):
            phase = "De-load & Recovery"
            is_deload = 1
            deload_kg = round(max(20.0, base_pickup_kg - 2.5), 1)
            week_notes = "Scheduled recovery week (~40% lower volume) to absorb recent build load."
            sessions = [
                _make_sess(
                    wk_code, mon, 1, "Endurance", "arc", "Auto-Belay",
                    "1×20 min very easy ARC (Pump 2–3/10) + relaxed movement.",
                    1, f"Light Block Pulls: 2×3 @ {deload_kg} kg ({int(base_edge)}mm, RIR 3, 3.5m rest).", deload_kg, 1,
                    "Keep fingers recruited while clearing forearm fatigue.",
                ),
                _make_sess(
                    wk_code, mon, 3, "Endurance", "easy_mileage", "Lead",
                    f"3–4 easy lead routes ({os_grade}), RPE 5–6, zero double laps.",
                    0, "", None, 1,
                    "Protect recovery ahead of the next build block.",
                ),
                _make_sess(
                    wk_code, mon, 6, "Conditioning", "hip_thoracic_mobility", "Floor / Mat",
                    "25 min mobility + antagonist extensors (or light outdoor crag day ≤ RPE 6).",
                    0, "", None, 1,
                    "Reset tissue readiness and joint comfort.",
                ),
            ]
        else:
            use_hypertrophy = wks_to_trip >= 6
            phase = "Base & Forearm Hypertrophy" if use_hypertrophy else "Build & Power Endurance"
            is_deload = 0
            week_notes = (
                "Base block: build forearm flexor muscle capacity (dynamic curls / 7:3 repeaters) + aerobic mileage."
                if use_hypertrophy
                else "Build block: convert muscle into crisp neural finger force and lead route fitness."
            )
            f_presc = (
                "Forearm Muscle: Dynamic Finger Curls 3×10 (3s eccentric, 2m rest, 1–2 RIR) OR 7s:3s Repeaters 4×6."
                if use_hypertrophy
                else f"Heavy Block Pulls: 3×4 @ {base_pickup_kg} kg ({int(base_edge)}mm, RIR 2, 3.5–4m rest)."
            )
            sessions = [
                _make_sess(
                    wk_code, mon, 1, "Endurance", "arc", "Spray Wall",
                    "2×20 min low-pump ARC (Pump ≤ 3–4/10, 10m rest).",
                    1, f_presc, None if use_hypertrophy else base_pickup_kg, 0,
                    "Separate pure finger stimulus from Thursday Power Endurance.",
                ),
                _make_sess(
                    wk_code, mon, 3, "Power Endurance", "double_laps", "Lead",
                    f"3 sets Indoor Lead Double Laps ({os_grade}), 10m strict rest, clean clipping.",
                    0, "", None, 0,
                    "Build route-linking capacity on lead terrain.",
                ),
                _make_sess(
                    wk_code, mon, 6, "Strength" if wants_crux_routes else "Endurance",
                    "outdoor_redpoint" if wants_crux_routes else "outdoor_lead_volume",
                    "Outdoor Lead",
                    f"Outdoor Lead ({os_grade}–{rp_grade}) + antagonist conditioning.",
                    0, "", None, 0,
                    "Maintain outdoor movement fluency.",
                ),
            ]

        proposed_weeks.append(
            {
                "week_code": wk_code,
                "date_range": format_week_date_range(mon.isoformat()),
                "start_date": mon.isoformat(),
                "phase_label": phase,
                "is_deload": is_deload,
                "week_notes": week_notes,
                "sessions": sessions,
            }
        )

    insights = [
        f"### Macro Plan Rebuilt Around **{loc}** (`{s_clean}` → `{e_clean}`)",
        f"- **Stay & Rhythm:** {stay_days or eff_days} days total stay → ~{eff_days} climbing days ({rhythm_text}).",
        f"- **Target Styles (Training Focus):** {', '.join(styles) or 'Mixed sport climbing'} · OS `{os_grade}` / RP `{rp_grade}`.",
        f"- **Generated Wave:** {len(proposed_weeks)} week(s) (`{proposed_weeks[0]['week_code']}` → `{proposed_weeks[-1]['week_code']}`), including automatic taper and goal trip week(s).",
        "- Applying this plan saves a full backup snapshot so you can **Undo** anytime. Past weeks and already-completed sessions are preserved.",
    ]
    return {
        "model_used": "Macro Holiday Periodization Engine",
        "used_llm": False,
        "insights_markdown": "\n".join(insights),
        "proposed_weeks": proposed_weeks,
    }


def apply_holiday_macro_plan(
    conn: sqlite3.Connection,
    holiday_cfg: dict[str, Any],
    proposed_weeks: list[dict[str, Any]] | None = None,
    ref_date: date | None = None,
) -> dict[str, Any]:
    """Replace stale future program weeks with a holiday-anchored wave (full Undo snapshot saved)."""
    from app.analytics import sync_holiday_goal_memory

    today_d = ref_date or date.today()
    cur_mon_iso = (today_d - timedelta(days=today_d.weekday())).isoformat()

    prev_weeks = [dict(r) for r in conn.execute("SELECT * FROM program_weeks ORDER BY start_date ASC").fetchall()]
    prev_sessions = [dict(r) for r in conn.execute("SELECT * FROM program_sessions ORDER BY date ASC").fetchall()]
    snapshot = json.dumps({"weeks": prev_weeks, "sessions": prev_sessions})
    loc = str(holiday_cfg.get("location") or "Climbing Holiday")
    summary = f"Rebuilt macro plan around {loc} ({holiday_cfg.get('start_date')}–{holiday_cfg.get('end_date') or holiday_cfg.get('start_date')})"

    conn.execute(
        "INSERT INTO program_revisions (created_at, model_used, summary, snapshot_json) VALUES (?, ?, ?, ?)",
        (utc_now_iso(), "Macro Holiday Periodization Engine", summary[:500], snapshot),
    )

    if not proposed_weeks:
        preview = build_holiday_macro_plan_preview(conn, holiday_cfg, ref_date=today_d)
        proposed_weeks = preview["proposed_weeks"]

    # Preserve completed/modified sessions in current & future weeks
    preserved_rows = conn.execute(
        "SELECT * FROM program_sessions WHERE date >= ? AND status IN ('completed', 'modified')",
        (cur_mon_iso,),
    ).fetchall()
    preserved_by_date = {str(r["date"]): dict(r) for r in preserved_rows}

    # Remove stale unlogged future sessions & future weeks (including old Goal Performance Trip weeks)
    conn.execute(
        "DELETE FROM program_sessions WHERE date >= ? AND status NOT IN ('completed', 'modified')",
        (cur_mon_iso,),
    )
    conn.execute("DELETE FROM program_weeks WHERE start_date >= ?", (cur_mon_iso,))

    weeks_to_upsert: list[dict[str, Any]] = []
    sessions_to_upsert: list[dict[str, Any]] = []
    now = utc_now_iso()
    for pw in proposed_weeks:
        wk = str(pw["week_code"]).lower()
        w_start = str(pw["start_date"])[:10]
        weeks_to_upsert.append(
            {
                "week_code": wk,
                "date_range": pw.get("date_range") or format_week_date_range(w_start),
                "start_date": w_start,
                "phase_label": pw.get("phase_label") or "Build",
                "is_deload": int(pw.get("is_deload", 0)),
                "week_notes": pw.get("week_notes") or "",
                "source": "holiday_rebuilt",
                "updated_at": now,
            }
        )
        for ps in pw.get("sessions", []):
            s_date = str(ps["date"])[:10]
            if s_date in preserved_by_date:
                continue
            sessions_to_upsert.append(
                {
                    "id": str(ps.get("id") or f"{wk}-{str(ps.get('weekday', 'mon')).lower()[:3]}"),
                    "week_code": wk,
                    "weekday": ps.get("weekday") or date.fromisoformat(s_date).strftime("%A"),
                    "date": s_date,
                    "iso_weekday": int(ps.get("iso_weekday") or date.fromisoformat(s_date).isoweekday()),
                    "session_type": ps.get("session_type") or "Endurance",
                    "drill_type": ps.get("drill_type") or "arc",
                    "rope_mode": ps.get("rope_mode") or "General",
                    "prescription_summary": ps.get("prescription_summary") or "",
                    "include_finger": int(ps.get("include_finger", 0)),
                    "finger_prescription": ps.get("finger_prescription") or "",
                    "finger_weight_kg": ps.get("finger_weight_kg"),
                    "is_deload": int(ps.get("is_deload", 0)),
                    "status": "planned",
                    "rationale": ps.get("rationale") or "",
                    "updated_at": now,
                }
            )

    upsert_program_weeks(conn, weeks_to_upsert)
    upsert_program_sessions(conn, sessions_to_upsert)
    sync_holiday_goal_memory(conn, holiday_cfg)
    return {
        "applied_weeks": len(weeks_to_upsert),
        "applied_sessions": len(sessions_to_upsert),
        "preserved_logged_sessions": len(preserved_by_date),
        "summary": summary,
    }


async def run_climbing_holiday_analysis(
    conn: sqlite3.Connection,
    model_key: str,
    holiday_payload: dict[str, Any],
    allow_fallback: bool = False,
) -> dict[str, Any]:
    if model_key not in MODEL_OPTIONS:
        model_key = "carbon_high"
    saved_cfg = save_climbing_holiday_config(conn, holiday_payload)
    crag_meta = parse_thecrag_url_metadata(saved_cfg.get("thecrag_url", ""), fetch_live=True)
    status = await get_agy_status(conn)
    model_cfg = next((m for m in status["models"] if m["id"] == model_key), MODEL_OPTIONS[model_key])
    cli_model = model_cfg["cli_model"]
    prompt = build_climbing_holiday_prompt(conn, saved_cfg, crag_meta)

    t0 = time.monotonic()
    if not status["agy_found"] or not status["authenticated"]:
        if allow_fallback:
            response_text = _build_holiday_fallback_markdown(saved_cfg, crag_meta)
        else:
            raise RuntimeError(status["message"])
    else:
        rc, stdout, stderr = await _run_cmd(
            [
                status["agy_path"],
                "-p",
                prompt,
                "--model",
                cli_model,
                "--output-format",
                "json",
                "--disable-slash-commands",
            ],
            timeout=DEFAULT_CLI_TIMEOUT_SEC,
        )
        if rc != 0:
            raise RuntimeError(_format_cli_error(model_cfg["label"], cli_model, stderr or stdout, rc))
        response_text = _extract_cli_json_response(stdout)

    elapsed = round(time.monotonic() - t0, 2)
    now = utc_now_iso()
    question_label = f"Climbing Holiday Strategy: {saved_cfg.get('location') or crag_meta.get('breadcrumb') or 'Crag Trip'}"
    cur = conn.execute(
        """
        INSERT INTO coach_conversations
          (created_at, model_requested, model_resolved, mode, prompt_question, context_snapshot, response_markdown, duration_sec)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (now, model_cfg["label"], cli_model, "climbing_holiday", question_label, json.dumps(saved_cfg), response_text, elapsed),
    )
    conv_id = int(cur.lastrowid)
    save_climbing_holiday_config(conn, {"last_conversation_id": conv_id})
    return {
        "id": conv_id,
        "created_at": now,
        "model_requested": model_cfg["label"],
        "model_resolved": cli_model,
        "mode": "climbing_holiday",
        "prompt_question": question_label,
        "response_markdown": response_text,
        "duration_sec": elapsed,
        "crag_preview": crag_meta,
    }


async def stream_climbing_holiday_sse(
    db_path: Path,
    model_key: str,
    holiday_payload: dict[str, Any],
) -> AsyncIterator[str]:
    """Stream Climbing Holiday AI analysis progress and tokens over Server-Sent Events."""
    if model_key not in MODEL_OPTIONS:
        model_key = "carbon_high"
    try:
        with db_session(db_path) as conn:
            saved_cfg = save_climbing_holiday_config(conn, holiday_payload)
            status = await get_agy_status(conn)
            model_cfg = next((m for m in status["models"] if m["id"] == model_key), MODEL_OPTIONS[model_key])
            cli_model = model_cfg["cli_model"]

        yield _sse({
            "type": "stage",
            "stage": "preparing",
            "message": "Reading theCrag area metadata and your current climbing readiness...",
            "elapsed_sec": 0.1,
        })
        crag_meta = await asyncio.to_thread(
            parse_thecrag_url_metadata, saved_cfg.get("thecrag_url", ""), True
        )
        with db_session(db_path) as conn:
            prompt = build_climbing_holiday_prompt(conn, saved_cfg, crag_meta)

        if not status["agy_found"] or not status["authenticated"]:
            raise RuntimeError(status["message"])

        final_item: dict[str, Any] | None = None
        async for ev in _stream_agy_prompt(status["agy_path"], cli_model, model_cfg["label"], prompt):
            if ev["type"] == "_final":
                final_item = ev
            else:
                yield _sse(ev)

        if not final_item:
            raise RuntimeError("Holiday analysis ended unexpectedly without a final report.")

        now = utc_now_iso()
        question_label = f"Climbing Holiday Strategy: {saved_cfg.get('location') or crag_meta.get('breadcrumb') or 'Crag Trip'}"
        with db_session(db_path) as conn:
            cur = conn.execute(
                """
                INSERT INTO coach_conversations
                  (created_at, model_requested, model_resolved, mode, prompt_question, context_snapshot, response_markdown, duration_sec)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    now,
                    model_cfg["label"],
                    cli_model,
                    "climbing_holiday",
                    question_label,
                    json.dumps(saved_cfg),
                    final_item["text"],
                    final_item["elapsed_sec"],
                ),
            )
            conv_id = int(cur.lastrowid)
            save_climbing_holiday_config(conn, {"last_conversation_id": conv_id})

        yield _sse({
            "type": "done",
            "payload": {
                "id": conv_id,
                "created_at": now,
                "model_requested": model_cfg["label"],
                "model_resolved": cli_model,
                "mode": "climbing_holiday",
                "prompt_question": question_label,
                "response_markdown": final_item["text"],
                "duration_sec": final_item["elapsed_sec"],
                "crag_preview": crag_meta,
            },
        })
    except Exception as exc:
        yield _sse({"type": "error", "message": str(exc)})
