"""Multi-model AI Coach & Dynamic Program Adapter via Antigravity CLI (`agy`)."""

from __future__ import annotations

import asyncio
import json
import os
import re
import shutil
import sqlite3
import subprocess
import time
from typing import Any

from app.analytics import (
    compute_climbing_with_watch,
    compute_health_readiness_series,
    compute_weekly_summary_and_plan,
    enrich_finger_sessions,
    get_program_payload,
)
from app.db import (
    get_setting,
    upsert_program_sessions,
    upsert_program_weeks,
    utc_now_iso,
)
from app.knowledge_base import CLIMBING_METHOD_CATALOG

MODEL_OPTIONS: dict[str, dict[str, Any]] = {
    "carbon_high": {
        "id": "carbon_high",
        "label": "Gemini 4 Carbon (High)",
        "description": "Deep coaching reasoning, multi-week pattern analysis & periodization.",
        "cli_model": "gemini-4-carbon-high",
        "effort": "high",
    },
    "neon": {
        "id": "neon",
        "label": "Neon",
        "description": "Fast, balanced Gemini 4 model for quick debriefs & Q&A.",
        "cli_model": "gemini-4-neon-high",
        "effort": "high",
    },
    "opus": {
        "id": "opus",
        "label": "Opus",
        "description": "Partner Claude Opus model from your subscription for a second opinion.",
        "cli_model": "claude-opus-5-5-high",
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
        stdout=asyncio.subprocess.PIPE,
        stderr=asyncio.subprocess.PIPE,
    )
    try:
        out_b, err_b = await asyncio.wait_for(proc.communicate(), timeout=timeout)
    except asyncio.TimeoutError:
        proc.kill()
        await proc.wait()
        return 124, "", "Command timed out"
    return proc.returncode or 0, out_b.decode("utf-8", errors="replace"), err_b.decode("utf-8", errors="replace")


async def get_agy_status(conn: sqlite3.Connection) -> dict[str, Any]:
    agy_bin = find_agy_binary()
    if not agy_bin:
        return {
            "agy_found": False,
            "agy_path": None,
            "authenticated": False,
            "available_models_raw": "",
            "models": list(MODEL_OPTIONS.values()),
            "setup_commands": [
                "brew install --cask antigravity-cli",
                "agy login",
            ],
            "message": "Antigravity CLI (`agy`) not found in PATH.",
        }

    rc_auth, out_auth, err_auth = await _run_cmd([agy_bin, "login", "--status"], timeout=8.0)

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


def build_coach_context_pack(conn: sqlite3.Connection) -> str:
    """Build a dense, verified Markdown Context Pack incorporating White Paper rules, Sleep Score, & Feeling Strong."""
    health = compute_health_readiness_series(conn, limit=90)
    finger = enrich_finger_sessions(conn)
    climbing = compute_climbing_with_watch(conn)
    weekly = compute_weekly_summary_and_plan(conn)
    program = get_program_payload(conn)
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

    lines.append("\n## 1. ATHLETE BOUNDARIES, 6-PATHWAY PRINCIPLES & MEMORY")
    for m in memories:
        lines.append(f"- [{m['category']}] {m['content']}")

    lines.append("\n## 2. DYNAMIC PROGRAM (RECENT & UPCOMING WEEKS)")
    cur_wk = weekly["current_week_code"]
    recent_and_upcoming = [pw for pw in program["weeks"] if pw["week_code"] >= cur_wk]
    prior_weeks = [pw for pw in program["weeks"] if pw["week_code"] < cur_wk][-2:]
    for pw in prior_weeks + recent_and_upcoming:
        marker = " <-- CURRENT WEEK" if pw["week_code"] == cur_wk else ""
        deload_tag = " [DE-LOAD]" if pw["is_deload"] else ""
        lines.append(f"\n### {pw['week_code']} ({pw['date_range']} · {pw['phase_label']}){deload_tag}{marker}")
        for ps in pw.get("sessions", []):
            f_str = f" + Finger: {ps['finger_prescription']}" if ps["include_finger"] and ps["finger_prescription"] else ""
            lines.append(
                f"- {ps['weekday']} ({ps['date']}) [{ps['status']}]: {ps['session_type']} → {ps['drill_type']} "
                f"({ps['rope_mode'] or 'General'}) | {ps['prescription_summary']}{f_str}"
            )
        for ac in pw.get("actual_climbing", []):
            slp = f" SleepOK={'OK' if ac.get('sleep_ok') == 1 else ('NOK' if ac.get('sleep_ok') == 0 else '?')}"
            lines.append(
                f"  * Logged Climb ({ac['date']} {ac['weekday']}): {ac.get('session_type')}/{ac.get('drill_type')} ({ac.get('rope_mode')}) | "
                f"FeelStrong={ac.get('feeling_strong')}/5{slp} RPE={ac['rpe']} Pump={ac['peak_pump']} | Notes: {ac['raw_notes'][:280]}"
            )
        for af in pw.get("actual_finger", []):
            lines.append(
                f"  * Logged Finger ({af['date']}): {af['protocol_type']} {af['edge_mm']}mm @ {af['weight_kg']}kg ({af['pct_bw']}% BW) | FeelStrong={af.get('feeling_strong')}/5"
            )

    lines.append("\n## 3. FINGER STRENGTH PROGRESSION (LAST 20 SESSIONS)")
    for f in finger[-20:]:
        load_str = (
            f"{f['weight_kg']}kg ({f['pct_bw']}% BW, eff={f['effective_load_kg']}kg)"
            if f["weight_kg"] is not None
            else "no load"
        )
        dl = " [DE-LOAD]" if f.get("is_deload") else ""
        lines.append(
            f"- {f['week_code']} ({f['date']}){dl}: {f['protocol_type']} {f['edge_mm'] or '?'}mm {f['grip_type'] or ''} | "
            f"{f['sets'] or '-'}x{f['reps'] or '-'} @ {load_str} | hold={f['hold_sec']}s rest={f['rest_sec']}s | "
            f"RIR L:{f['rir_left']} R:{f['rir_right']} | FeelingStrong={f.get('feeling_strong')}/5"
        )

    lines.append("\n## 4. RECENT CLIMBING & WATCH TELEMETRY (LAST 15 SESSIONS)")
    for c in climbing["sessions"][-15:]:
        watch_info = ""
        if c["watch_segments"]:
            segs = ", ".join(f"{w['duration_min']}m avgHR={w['hr_avg']}" for w in c["watch_segments"])
            drift = f" drift={c['watch_hr_drift']:+.1f}bpm" if c["watch_hr_drift"] is not None else ""
            watch_info = f" | Watch=[{segs}{drift}]"
        gc = f" | CircuitBenchmarkMaxHold=#{c['green_circuit_max_hold']}" if c["green_circuit_max_hold"] else ""
        dl = " [DE-LOAD]" if c.get("is_deload") else ""
        slp_s = f" WatchSleep={c.get('watch_sleep_score')}/100" if c.get("watch_sleep_score") else ""
        lines.append(
            f"- {c['date']} ({c['week_code']} {c['weekday']}){dl}: {c.get('session_type')} / {c.get('drill_type')} ({c.get('rope_mode')}) | "
            f"FeelStrong={c.get('feeling_strong')}/5{slp_s} RPE={c['rpe']} Pump={c['peak_pump']} Grades=[{c['grades_summary']}]{gc}{watch_info}\n"
            f"  Summary: {c['raw_notes'][:340]}"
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
        for d in health["series"][-10:]:
            slp_h = round(d["sleep_total_min"] / 60.0, 2) if d["sleep_total_min"] else None
            lines.append(
                f"  - {d['date']}: SleepScore={d['sleep_score']}/100 ({slp_h}h, Deep={d['sleep_deep_min']}m REM={d['sleep_rem_min']}m) | "
                f"HRV={d['hrv_effective_ms']}ms | RHR={d['rhr_bpm']} | Mass={d['body_mass_kg']}kg | Readiness={d['readiness_score']}"
            )

    return "\n".join(lines)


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
    effort = model_cfg.get("effort", "high")

    mode_prompt = COACH_MODES.get(mode, {}).get("prompt", "")
    question = custom_question.strip() or mode_prompt or "Give me a concise coaching assessment based on my data."
    if custom_question.strip() and mode_prompt and mode != "custom":
        question = f"{mode_prompt}\n\nAdditional athlete question: {custom_question.strip()}"

    context_pack = build_coach_context_pack(conn)

    full_prompt = (
        "You are an elite sport climbing & finger-strength coach.\n"
        "IMPORTANT EXECUTION RULE: Do NOT invoke any tools, shell commands, or file reads. "
        "All verified athlete logs, Feeling Strong (1–5) ratings, Apple Watch SE 2 telemetry, dynamic training program, and 6-Pathway evidence rules are inline below.\n"
        "Use clear, simple English (avoid technical jargon). Do not give clinical injury diagnoses or weight-loss prescriptions.\n"
        "Be specific, quantitative (cite exact dates, wk codes, %BW, Feeling Strong, Sleep Score, Pump, RPE, HR drift), and actionable.\n\n"
        f"## ATHLETE REQUEST ({mode})\n{question}\n\n"
        "---\n\n"
        f"{context_pack}"
    )

    agy_bin = status["agy_path"]
    cmd = [
        agy_bin,
        "-p",
        full_prompt,
        "--model",
        cli_model,
        "--effort",
        effort,
        "--output-format",
        "json",
    ]

    t0 = time.monotonic()
    rc, stdout, stderr = await _run_cmd(cmd, timeout=180.0)
    elapsed = round(time.monotonic() - t0, 2)

    if rc != 0:
        detail = (stderr or stdout or f"agy exited with code {rc}").strip()
        raise RuntimeError(f"AI Coach run failed ({model_cfg['label']} / {cli_model}): {detail[:500]}")

    response_text = stdout.strip()
    try:
        parsed = json.loads(response_text)
        if isinstance(parsed, dict):
            for field in ("response", "text", "content", "output", "result"):
                if isinstance(parsed.get(field), str) and parsed[field].strip():
                    response_text = parsed[field].strip()
                    break
    except json.JSONDecodeError:
        pass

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


def generate_rule_based_adaptation_preview(conn: sqlite3.Connection, athlete_note: str = "") -> dict[str, Any]:
    """Deterministic 6-Pathway adaptation engine (used as preview / fallback if agy isn't signed in)."""
    program = get_program_payload(conn)
    cur_wk = program["current_week_code"]
    climbing = compute_climbing_with_watch(conn)["sessions"]
    finger = enrich_finger_sessions(conn)

    recent_climb = climbing[-4:]
    low_feel_recent = [c for c in recent_climb if c.get("feeling_strong") is not None and c["feeling_strong"] <= 2]
    latest_finger = next((f for f in reversed(finger) if f["protocol_type"] == "pickup_block" and f["weight_kg"]), None)
    safe_load = latest_finger["weight_kg"] if latest_finger else 25.0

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
            if low_feel_recent and target_wk_code and wk_code == target_wk_code and ps["weekday"] == "Tuesday":
                updated_ps["finger_sets"] = 2
                updated_ps["finger_reps"] = 4
                updated_ps["finger_weight_kg"] = safe_load
                updated_ps["finger_prescription"] = f"Pickup Block 2×4 @ {safe_load} kg (10mm Half Crimp) — controlled load"
                updated_ps["prescription_summary"] = (
                    f"Endurance ARC 2 sets × 20–24 min (keep Pump ≤ 3/10) + controlled pickups 2×4 @ {safe_load}kg. "
                    f"Adapted from higher volume due to low Feeling Strong in {cur_wk}."
                )
                changed = True
            elif low_feel_recent and target_wk_code and wk_code == target_wk_code and ps["weekday"] == "Thursday":
                updated_ps["session_type"] = "Power Endurance"
                updated_ps["drill_type"] = "routes_2x4"
                updated_ps["rope_mode"] = "Mixed Lead + TR"
                updated_ps["prescription_summary"] = (
                    "2 sets Modified Double Laps (familiar route + easy recovery lap, rest 8–10m). "
                    "Only add 3rd set if Feeling Strong ≥ 3."
                )
                changed = True

            if athlete_note and "deload" in athlete_note.lower() and wk_code == cur_wk:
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
                    "is_deload": 1 if (athlete_note and "deload" in athlete_note.lower() and wk_code == cur_wk) else w["is_deload"],
                    "week_notes": w.get("week_notes", ""),
                    "sessions": new_sessions,
                    "changed": changed,
                }
            )

    insights = [
        "### Program Adaptation Insights (6-Pathway Rule Engine)",
        f"- **Recent Feeling Strong & Load Check:** Detected {len(low_feel_recent)} recent session(s) with low `Feeling Strong` (≤2/5) near `{cur_wk}`.",
        f"- **Finger Calibration (R22):** Holding `10mm` half-crimp pickups steady at **{safe_load} kg** (`2×4`) until `Feeling Strong ≥ 4/5`.",
        f"- **Thursday Power Endurance (R24):** Tuned `{target_wk_code or cur_wk}` Thursday to **2× Modified Double Laps (Mixed Lead + TR)** with full `8–10 min` rests before adding extra sets.",
    ]
    if athlete_note:
        insights.append(f"- **Athlete Note Considered:** _{athlete_note}_")

    return {
        "model_used": "6-Pathway Rule Engine (Local Preview)",
        "used_llm": False,
        "insights_markdown": "\n".join(insights),
        "proposed_weeks": [w for w in proposed_changes if w["changed"]] or proposed_changes[:2],
    }


async def propose_program_adaptation(
    conn: sqlite3.Connection,
    model_key: str = "carbon_high",
    athlete_note: str = "",
    use_rule_fallback: bool = True,
) -> dict[str, Any]:
    status = await get_agy_status(conn)
    if not status["agy_found"] or not status["authenticated"]:
        if use_rule_fallback:
            return generate_rule_based_adaptation_preview(conn, athlete_note=athlete_note)
        raise RuntimeError(status["message"])

    model_cfg = next((m for m in status["models"] if m["id"] == model_key), MODEL_OPTIONS.get(model_key, MODEL_OPTIONS["carbon_high"]))
    cli_model = model_cfg["cli_model"]
    effort = model_cfg.get("effort", "high")

    context_pack = build_coach_context_pack(conn)
    valid_drills = {
        stype: [d["id"] for d in items] for stype, items in CLIMBING_METHOD_CATALOG.items()
    }

    prompt = (
        "You are an elite sport climbing & finger-strength coach.\n"
        "IMPORTANT EXECUTION RULE: Do NOT invoke any tools, shell commands, or file reads.\n"
        "Review the Athlete Context Pack and return a JSON object adapting the upcoming weeks of the dynamic training program using clear, simple English.\n"
        "Valid session_type values: 'Endurance', 'Power Endurance', 'Strength'.\n"
        f"Valid drill_type IDs by session_type: {json.dumps(valid_drills)}.\n\n"
        f"Athlete request / context note: {athlete_note or 'Optimize upcoming weeks based on recent Feeling Strong scores, Pump, RPE, and the active training goal.'}\n\n"
        "Return ONLY valid JSON with this exact structure:\n"
        "{\n"
        '  "insights_markdown": "## Summary...\\n- Bullet 1...",\n'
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

    rc, stdout, stderr = await _run_cmd(
        [status["agy_path"], "-p", prompt, "--model", cli_model, "--effort", effort, "--output-format", "json"],
        timeout=180.0,
    )
    if rc != 0:
        raise RuntimeError(f"Program adaptation failed ({model_cfg['label']}): {(stderr or stdout)[:400]}")

    raw = stdout.strip()
    try:
        outer = json.loads(raw)
        if isinstance(outer, dict):
            for k in ("response", "text", "content", "output", "result"):
                if isinstance(outer.get(k), str):
                    raw = outer[k].strip()
                    break
    except json.JSONDecodeError:
        pass

    m = re.search(r"\{[\s\S]*\}", raw)
    if not m:
        raise RuntimeError("Model response did not contain a valid JSON adaptation payload.")
    data = json.loads(m.group(0))
    return {
        "model_used": f"{model_cfg['label']} ({cli_model})",
        "used_llm": True,
        "insights_markdown": data.get("insights_markdown", ""),
        "proposed_weeks": data.get("proposed_weeks", []),
    }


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

    weeks_to_upsert: list[dict[str, Any]] = []
    sessions_to_upsert: list[dict[str, Any]] = []
    now = utc_now_iso()

    for pw in proposed_weeks:
        wk = pw["week_code"]
        existing_wk = conn.execute("SELECT * FROM program_weeks WHERE week_code = ?", (wk,)).fetchone()
        weeks_to_upsert.append(
            {
                "week_code": wk,
                "date_range": pw.get("date_range") or (existing_wk["date_range"] if existing_wk else wk),
                "start_date": pw.get("start_date") or (existing_wk["start_date"] if existing_wk else "2026-12-14"),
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
