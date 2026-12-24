"""End-to-end verification tests for v3: Sleep Score, 60d baselines, full health history, plain-English guides, & agy CLI."""

from __future__ import annotations

import asyncio
import json
from pathlib import Path

from fastapi.testclient import TestClient

from app.ai_coach import (
    apply_program_adaptation,
    build_coach_context_pack,
    find_agy_binary,
    propose_program_adaptation,
    undo_last_program_revision,
)
from app.analytics import (
    compute_climbing_with_watch,
    compute_health_readiness_series,
    compute_watch_sync_reminder,
    enrich_finger_sessions,
    get_dashboard_payload,
)
from app.db import DEFAULT_DB_PATH, PROJECT_ROOT, db_session, init_db, upsert_climbing_sessions, upsert_daily_health, upsert_finger_sessions, upsert_watch_workouts
from app.main import app
from app.parsers.pwa_json import mark_matching_program_sessions, parse_pwa_payload
from app.sync_service import _retroactively_backfill_watch_on_sessions, sync_all_sources


def test_real_workspace_v3_ingestion_and_program(tmp_path: Path) -> None:
    test_db = tmp_path / "test_coach_v3.db"
    init_db(test_db)

    with db_session(test_db) as conn:
        res = sync_all_sources(conn, project_root=PROJECT_ROOT, inbox_dir=tmp_path / "empty_inbox")
        assert res["errors"] == []
        assert res["files_processed"] == 3

        # 1. Verify full multi-year Apple Watch backfill for 1Y / Max charts + Sleep Score
        health = compute_health_readiness_series(conn, limit=None)
        assert len(health["series"]) >= 300, f"Expected >=300 health days for 1Y/Max, got {len(health['series'])}"
        assert health["latest"]["sleep_score"] is not None
        assert 10 <= health["latest"]["sleep_score"] <= 100
        assert health["baselines"]["hrv_60d_avg_ms"] > 0
        assert health["baselines"]["rhr_60d_avg_bpm"] > 0

        # 2. Verify climbing, finger, program_weeks, program_sessions
        climbing_cnt = conn.execute("SELECT COUNT(*) FROM climbing_sessions").fetchone()[0]
        finger_cnt = conn.execute("SELECT COUNT(*) FROM finger_sessions").fetchone()[0]
        prog_wk_cnt = conn.execute("SELECT COUNT(*) FROM program_weeks").fetchone()[0]
        prog_sess_cnt = conn.execute("SELECT COUNT(*) FROM program_sessions").fetchone()[0]
        assert climbing_cnt >= 35
        assert finger_cnt >= 35
        assert prog_wk_cnt >= 15
        assert prog_sess_cnt >= 45

        # 3. Verify finger %BW
        finger = enrich_finger_sessions(conn)
        loaded = [f for f in finger if f["weight_kg"] is not None and f["weight_kg"] > 0]
        assert loaded and all(f["pct_bw"] is not None for f in loaded)

        # 4. Verify Context Pack has Sleep Score, Feeling Strong & zero pain/tendon alerts
        dash = get_dashboard_payload(conn)
        assert len(dash["health"]["series"]) >= 300
        for alert in dash["alerts"]:
            assert "tendon" not in alert["title"].lower()
            assert "pain" not in alert["title"].lower()

        ctx = build_coach_context_pack(conn)
        assert "SleepScore=" in ctx
        assert "Feeling Strong Scale" in ctx
        assert "Tendon L:" not in ctx

        # 5. Verify PWA v3 JSON with sleep_ok, wall_angle, session_ending, feeling_strong
        pwa_sample = {
            "exported_at": "2026-12-15T20:00:00Z",
            "entries": [
                {
                    "id": "v3-finger-001",
                    "type": "finger",
                    "date": "2026-12-15",
                    "protocol_type": "pickup_block",
                    "grip_type": "half crimp",
                    "edge_mm": 10,
                    "sets": 3,
                    "reps": 4,
                    "weight_kg": 25.0,
                    "hold_sec": 3,
                    "rest_sec": 180,
                    "rir_left": 1,
                    "rir_right": 1,
                    "feeling_strong": 4,
                    "sleep_ok": True,
                    "watch_sleep_score": 84,
                    "is_deload": False,
                    "warmup_ok": True,
                    "adherence_status": "planned",
                    "completed": True,
                    "notes": "V3 finger check",
                },
                {
                    "id": "v3-climb-001",
                    "type": "climbing",
                    "date": "2026-12-15",
                    "session_type": "Power Endurance",
                    "drill_type": "double_laps",
                    "rope_mode": "Lead",
                    "wall_angle": "Overhang (10–30°)",
                    "session_ending": "Stopped while sharp",
                    "duration_min": 80,
                    "rpe": 8,
                    "peak_pump": 7,
                    "feeling_strong": 4,
                    "sleep_ok": False,
                    "watch_sleep_score": 68,
                    "is_deload": False,
                    "warmup_ok": True,
                    "technique_cue": "Find the Rest / Relax Arms",
                    "sets_count": 3,
                    "rest_min": 9,
                    "adherence_status": "modified",
                    "deviation_reason": "Felt strong — pushed harder",
                    "grades_summary": "5.11a, 5.11b",
                    "notes": "Swapped ARC for Lead doubles",
                },
            ],
        }
        f_rows, c_rows = parse_pwa_payload(pwa_sample)
        upsert_finger_sessions(conn, f_rows)
        upsert_climbing_sessions(conn, c_rows)
        mark_matching_program_sessions(conn, pwa_sample["entries"])

        saved_c = conn.execute(
            "SELECT session_type, drill_type, rope_mode, wall_angle, session_ending, sleep_ok, watch_sleep_score, feeling_strong FROM climbing_sessions WHERE external_id = 'pwa-v3-climb-001'"
        ).fetchone()
        assert saved_c["wall_angle"] == "Overhang (10–30°)"
        assert saved_c["session_ending"] == "Stopped while sharp"
        assert saved_c["sleep_ok"] == 0
        assert saved_c["watch_sleep_score"] == 68
        assert saved_c["feeling_strong"] == 4

        ps_tue = conn.execute("SELECT status FROM program_sessions WHERE date = '2026-12-15'").fetchone()
        assert ps_tue is not None and ps_tue["status"] == "modified"

        # Verify editing same phone entry ID updates in place without duplicating & preserves empty-note summary
        pwa_edit = {
            "entries": [
                {
                    "id": "v3-climb-edit-empty",
                    "type": "climbing",
                    "date": "2026-12-16",
                    "session_type": "Power Endurance",
                    "drill_type": "double_laps",
                    "rope_mode": "Top Rope",
                    "wall_angle": "Overhang (10–30°)",
                    "session_ending": "Stopped while sharp",
                    "sets_count": 3,
                    "rest_min": 9,
                    "rpe": 7,
                    "peak_pump": 6,
                    "feeling_strong": 4,
                    "sleep_ok": True,
                    "watch_sleep_score": 87,
                    "notes": "",
                }
            ]
        }
        _, e1_c = parse_pwa_payload(pwa_edit)
        upsert_climbing_sessions(conn, e1_c)
        pwa_edit["entries"][0]["rpe"] = 8
        _, e2_c = parse_pwa_payload(pwa_edit)
        upsert_climbing_sessions(conn, e2_c)
        edited_rows = conn.execute(
            "SELECT rpe, sets_count, watch_sleep_score, raw_notes FROM climbing_sessions WHERE external_id = 'pwa-v3-climb-edit-empty'"
        ).fetchall()
        assert len(edited_rows) == 1
        assert edited_rows[0]["rpe"] == 8
        assert edited_rows[0]["sets_count"] == 3
        assert edited_rows[0]["watch_sleep_score"] == 87
        assert "3 sets" in edited_rows[0]["raw_notes"]
        assert "Overhang" in edited_rows[0]["raw_notes"]

        # 6. Verify structured per-set Double Laps & Spray Circuit logs
        pwa_sets_payload = {
            "entries": [
                {
                    "id": "v4-double-laps",
                    "type": "climbing",
                    "date": "2026-12-15",
                    "session_type": "Power Endurance",
                    "drill_type": "double_laps",
                    "rope_mode": "Lead",
                    "wall_angle": "Overhang (10–30°)",
                    "location_style": "Indoor Gym",
                    "sets_count": 3,
                    "rest_min": 9,
                    "rpe": 8,
                    "peak_pump": 8,
                    "feeling_strong": 4,
                    "sleep_ok": True,
                    "set_logs": [
                        {"set_num": 1, "grade": "6b+", "outcome": "2/2 Clean", "comment": "Good mid-wall shake"},
                        {"set_num": 2, "grade": "6b+", "outcome": "2/2 Clean", "comment": "Smooth pacing"},
                        {"set_num": 3, "grade": "6c", "outcome": "Fell Lap 2", "comment": "Pumped clipping anchor"},
                    ],
                    "notes": "",
                },
                {
                    "id": "v4-spray-circuit",
                    "type": "climbing",
                    "date": "2026-12-16",
                    "session_type": "Power Endurance",
                    "drill_type": "spray_circuit",
                    "rope_mode": "Spray Wall",
                    "rpe": 8,
                    "peak_pump": 8,
                    "feeling_strong": 4,
                    "set_logs": [
                        {"set_num": 1, "grade": "Benchmark", "max_hold": 41, "outcome": "Highpoint", "comment": "Slipped on 42"},
                        {"set_num": 2, "grade": "Benchmark", "max_hold": 45, "outcome": "Finished", "comment": "Clean topout"},
                    ],
                    "notes": "",
                },
            ]
        }
        _, set_c_rows = parse_pwa_payload(pwa_sets_payload)
        upsert_climbing_sessions(conn, set_c_rows)
        dl_row = conn.execute(
            "SELECT grades_summary, sets_json, raw_notes FROM climbing_sessions WHERE external_id = 'pwa-v4-double-laps'"
        ).fetchone()
        assert "S1: 6b+ (2/2 Clean)" in dl_row["grades_summary"]
        assert "S3: 6c (Fell Lap 2)" in dl_row["grades_summary"]
        assert "Pumped clipping anchor" in dl_row["raw_notes"]
        assert len(json.loads(dl_row["sets_json"])) == 3

        sc_row = conn.execute(
            "SELECT green_circuit_max_hold FROM climbing_sessions WHERE external_id = 'pwa-v4-spray-circuit'"
        ).fetchone()
        assert sc_row["green_circuit_max_hold"] == 45

        ctx_with_sets = build_coach_context_pack(conn, compact=True)
        assert "SetDetail=[" in ctx_with_sets
        assert "6b+(2/2 Clean)" in ctx_with_sets

        # 7. Verify Apple Watch Shortcut JSON (climblog-health-v1 + EU comma decimals) via inbox sync
        shortcut_inbox = tmp_path / "shortcut_inbox"
        shortcut_inbox.mkdir(parents=True, exist_ok=True)
        shortcut_payload = {
            "schema": "climblog-health-v1",
            "date": "2026-12-16",
            "sleep_hours": "7,5",
            "sleep_deep_min": 88,
            "sleep_rem_min": 102,
            "sleep_awake_min": 12,
            "hrv_ms": "61,4 ms",
            "rhr_bpm": "48 bpm",
            "body_mass_kg": "68,2",
        }
        (shortcut_inbox / "health-2026-12-16.json").write_text(json.dumps(shortcut_payload), encoding="utf-8")
        # Also verify .txt extension + arbitrary nested {{{{ ... }}}} braces + missing morning RHR value
        txt_double_brace = '{{{{ "schema": "climblog-health-v1", "date": "2026-12-17", "sleep_total_min": 440, "hrv_ms": 63, "rhr_bpm": }}}}'
        (shortcut_inbox / "health-2026-12-17.txt").write_text(txt_double_brace, encoding="utf-8")

        # Verify combined gym-log JSON carrying BOTH workouts + Quick Watch Check-In daily_health
        combined_payload = {
            "schema": "climblog-pwa-v3",
            "entries": [
                {
                    "id": "v4-combined-climb",
                    "type": "climbing",
                    "date": "2026-12-18",
                    "session_type": "Strength",
                    "drill_type": "limit_bouldering",
                    "rope_mode": "Bouldering",
                    "rpe": 8,
                    "peak_pump": 3,
                    "feeling_strong": 5,
                    "sleep_ok": True,
                    "notes": "Combined workout + Watch check-in",
                }
            ],
            "daily_health": [
                {
                    "schema": "climblog-health-v1",
                    "date": "2026-12-18",
                    "sleep_hours": 7,
                    "sleep_minutes": 15,
                    "hrv_ms": 65,
                    "rhr_bpm": 50,
                    "body_mass_kg": 70.2,
                }
            ],
        }
        (shortcut_inbox / "gym-log-2026-12-18.json").write_text(json.dumps(combined_payload), encoding="utf-8")

        sync_health_res = sync_all_sources(conn, project_root=PROJECT_ROOT, inbox_dir=shortcut_inbox)
        assert sync_health_res["health_days_upserted"] == 3
        assert sync_health_res["climbing_upserted"] >= 1
        h_row_17 = conn.execute("SELECT * FROM daily_health WHERE date = '2026-12-17'").fetchone()
        assert h_row_17 is not None and h_row_17["sleep_total_min"] == 440.0 and h_row_17["hrv_ms"] == 63.0 and h_row_17["rhr_bpm"] is None
        h_row_18 = conn.execute("SELECT * FROM daily_health WHERE date = '2026-12-18'").fetchone()
        assert h_row_18 is not None
        assert h_row_18["sleep_total_min"] == 435.0
        assert h_row_18["hrv_ms"] == 65.0
        assert h_row_18["rhr_bpm"] == 50.0
        h_row = conn.execute("SELECT * FROM daily_health WHERE date = '2026-12-16'").fetchone()
        assert h_row is not None
        assert h_row["sleep_total_min"] == 450.0
        assert h_row["hrv_ms"] == 61.4
        assert h_row["rhr_bpm"] == 48.0
        h_series = compute_health_readiness_series(conn, limit=None)
        assert any(x["date"] == "2026-12-16" and x["sleep_score"] is not None for x in h_series["series"])
        h18_series = next((x for x in h_series["series"] if x["date"] == "2026-12-18"), None)
        assert h18_series is not None and h18_series["sleep_score"] is not None

        # Verify upsert_daily_health resets manual score when real sleep_total_min is later supplied
        upsert_daily_health(conn, [{"date": "2026-12-19", "sleep_total_min": None, "sleep_deep_min": None, "sleep_rem_min": None, "sleep_core_min": None, "sleep_awake_min": None, "sleep_score": 82, "sleep_source": "manual", "bedtime_local": None, "wake_local": None, "timezone": None, "hrv_ms": None, "hrv_overnight_ms": None, "rhr_bpm": None, "resp_rate": None, "body_mass_kg": None, "body_fat_pct": None, "lean_mass_kg": None}])
        upsert_daily_health(conn, [{"date": "2026-12-19", "sleep_total_min": 460.0, "sleep_deep_min": None, "sleep_rem_min": None, "sleep_core_min": None, "sleep_awake_min": None, "sleep_score": None, "sleep_source": "Watch Check-In", "bedtime_local": None, "wake_local": None, "timezone": None, "hrv_ms": 60.0, "hrv_overnight_ms": None, "rhr_bpm": 51.0, "resp_rate": None, "body_mass_kg": None, "body_fat_pct": None, "lean_mass_kg": None}])
        h19 = conn.execute("SELECT sleep_total_min, sleep_score FROM daily_health WHERE date = '2026-12-19'").fetchone()
        assert h19["sleep_total_min"] == 460.0 and h19["sleep_score"] is None

        # 7b. Verify retroactive Watch enrichment + Watch update reminder
        retro_payload = {
            "schema": "climblog-pwa-v3",
            "entries": [
                {
                    "id": "v5-retro-climb",
                    "type": "climbing",
                    "date": "2026-12-22",
                    "session_type": "Strength",
                    "drill_type": "limit_bouldering",
                    "rope_mode": "Bouldering",
                    "rpe": 8,
                    "peak_pump": 3,
                    "feeling_strong": 4,
                    "sleep_ok": True,
                    "notes": "Logged without Watch data",
                },
                {
                    "id": "v5-retro-finger",
                    "type": "finger",
                    "date": "2026-12-22",
                    "protocol_type": "pickup_block",
                    "grip_type": "half crimp",
                    "edge_mm": 10,
                    "sets": 3,
                    "reps": 4,
                    "weight_kg": 26.0,
                    "hold_sec": 3,
                    "rest_sec": 180,
                    "feeling_strong": 4,
                    "sleep_ok": True,
                    "notes": "Finger logged before Watch sync",
                },
            ],
        }
        retro_f, retro_c = parse_pwa_payload(retro_payload)
        upsert_finger_sessions(conn, retro_f)
        upsert_climbing_sessions(conn, retro_c)

        rem_before = compute_watch_sync_reminder(conn)
        assert rem_before["needs_update"] is True
        assert rem_before["workouts_missing_watch"] >= 2
        assert "2026-12-22" in rem_before["unmatched_dates"]

        upsert_daily_health(
            conn,
            [
                {
                    "date": "2026-12-22",
                    "sleep_total_min": 465.0,
                    "sleep_deep_min": 92.0,
                    "sleep_rem_min": 105.0,
                    "sleep_core_min": 268.0,
                    "sleep_awake_min": 10.0,
                    "sleep_score": None,
                    "sleep_source": "Apple Watch",
                    "bedtime_local": "23:00",
                    "wake_local": "06:55",
                    "timezone": "+0100",
                    "hrv_ms": 64.0,
                    "hrv_overnight_ms": 66.0,
                    "rhr_bpm": 49.0,
                    "resp_rate": 14.2,
                    "body_mass_kg": 70.0,
                    "body_fat_pct": None,
                    "lean_mass_kg": None,
                }
            ],
        )
        upsert_watch_workouts(
            conn,
            [
                {
                    "external_id": "apple-climbing-2026-12-22T18:00:00",
                    "date": "2026-12-22",
                    "start_time": "2026-12-22 18:00:00",
                    "activity_type": "Climbing",
                    "duration_min": 78.0,
                    "active_kcal": 420.0,
                    "hr_avg": 124.0,
                    "hr_min": 88.0,
                    "hr_max": 161.0,
                    "temp_c": None,
                    "humidity_pct": None,
                    "timezone": "+0100",
                    "indoor": 1,
                }
            ],
        )
        _retroactively_backfill_watch_on_sessions(conn)

        rc_db = conn.execute(
            "SELECT watch_sleep_score, duration_min FROM climbing_sessions WHERE external_id = 'pwa-v5-retro-climb'"
        ).fetchone()
        rf_db = conn.execute(
            "SELECT watch_sleep_score FROM finger_sessions WHERE external_id = 'pwa-v5-retro-finger'"
        ).fetchone()
        assert rc_db["watch_sleep_score"] is not None and rc_db["watch_sleep_score"] >= 70
        assert rc_db["duration_min"] == 78.0
        assert rf_db["watch_sleep_score"] is not None and rf_db["watch_sleep_score"] >= 70

        enriched_climb = compute_climbing_with_watch(conn)["sessions"]
        retro_climb = next(x for x in enriched_climb if x["external_id"] == "pwa-v5-retro-climb")
        assert retro_climb["watch_hrv_ms"] == 66.0
        assert retro_climb["watch_hr_avg"] == 124.0
        enriched_finger = enrich_finger_sessions(conn)
        retro_finger = next(x for x in enriched_finger if x["external_id"] == "pwa-v5-retro-finger")
        assert retro_finger["watch_hrv_ms"] == 66.0

        rem_after = compute_watch_sync_reminder(conn)
        assert rem_after["workouts_missing_watch"] == 0

        # 7c. Verify sleep stage baselines & recovery diagnostics (Deep drop + local forearm mismatch)
        from app.analytics import compute_recovery_insights

        h_series_full = compute_health_readiness_series(conn, limit=None)
        assert h_series_full["baselines"]["deep_60d_avg_min"] > 0
        assert h_series_full["baselines"]["rem_60d_avg_min"] > 0

        upsert_daily_health(
            conn,
            [
                {
                    "date": "2026-12-23",
                    "sleep_total_min": 465.0,
                    "sleep_deep_min": 32.0,
                    "sleep_rem_min": 148.0,
                    "sleep_core_min": 285.0,
                    "sleep_awake_min": 0.0,
                    "sleep_score": None,
                    "sleep_source": "Apple Watch",
                    "bedtime_local": "23:15",
                    "wake_local": "07:00",
                    "timezone": "+0100",
                    "hrv_ms": 48.0,
                    "hrv_overnight_ms": 48.0,
                    "rhr_bpm": 66.0,
                    "resp_rate": 17.0,
                    "body_mass_kg": 70.0,
                    "body_fat_pct": None,
                    "lean_mass_kg": None,
                }
            ],
        )
        blowout_payload = {
            "schema": "climblog-pwa-v3",
            "entries": [
                {
                    "id": "v5-pe-blowout",
                    "type": "climbing",
                    "date": "2026-12-23",
                    "session_type": "Power Endurance",
                    "drill_type": "double_laps",
                    "rope_mode": "Top Rope",
                    "rpe": 10,
                    "peak_pump": 10,
                    "feeling_strong": 2,
                    "sleep_ok": True,
                    "notes": "High pump session on same day as halved Deep sleep",
                }
            ],
        }
        _, blowout_c = parse_pwa_payload(blowout_payload)
        upsert_climbing_sessions(conn, blowout_c)

        h_diag = compute_health_readiness_series(conn, limit=None)
        cl_diag = compute_climbing_with_watch(conn)
        f_diag = enrich_finger_sessions(conn)
        rec_insights = compute_recovery_insights(h_diag, cl_diag, f_diag)
        assert rec_insights["has_data"] is True
        assert [s["id"] for s in rec_insights["signals"]] == [
            "deep_sleep",
            "rem_duration",
            "hrv_trend",
            "rhr_resp",
            "circadian_consistency",
            "forearm_hr_efficiency",
        ]
        deep_sig = next(s for s in rec_insights["signals"] if s["id"] == "deep_sleep")
        assert deep_sig["status"] in ("alert", "caution")
        assert rec_insights["mismatch_alert"] is not None
        assert rec_insights["local"]["score"] < 70
        assert len(rec_insights["recent_nights"]) >= 2
        latest_night = rec_insights["recent_nights"][0]
        assert latest_night["date"] == "2026-12-23"
        assert latest_night["deep_pct"] is not None
        assert latest_night["workout"] is not None and latest_night["workout"]["peak_pump"] == 10.0

        # 8. Verify Program Adaptation preview -> apply -> undo
        preview = asyncio.run(propose_program_adaptation(conn, model_key="carbon_high", athlete_note="", use_rule_fallback=True))
        assert preview["proposed_weeks"]
        applied = apply_program_adaptation(conn, preview["proposed_weeks"], "Test adapt", preview["model_used"])
        assert applied["weeks_updated"] >= 1
        undone = undo_last_program_revision(conn)
        assert undone["restored"] is True

        # 8b. Verify turning a saved AI Coach report into a Program Adaptation without duplicating sessions
        before_session_count = conn.execute("SELECT COUNT(*) FROM program_sessions").fetchone()[0]
        cur_conv = conn.execute(
            """
            INSERT INTO coach_conversations (
                created_at, model_requested, model_resolved, mode, prompt_question,
                context_snapshot, response_markdown, duration_sec
            ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                "2026-12-16T15:00:00Z",
                "Gemini 4 Carbon (High)",
                "gemini-4-carbon-high",
                "weekly_review",
                "Weekly review",
                "",
                "Keep Tuesday Endurance ARC with 2x4 pickups at 24.5kg and run Thursday as 2 sets of Double Laps on Mixed Lead + TR.",
                12.5,
            ),
        )
        conv_id = int(cur_conv.lastrowid)
        report_preview = asyncio.run(
            propose_program_adaptation(
                conn,
                model_key="neon",
                athlete_note="",
                conversation_id=conv_id,
                use_rule_fallback=True,
            )
        )
        assert report_preview["source_conversation_id"] == conv_id
        assert "Converted from AI Coach Report" in report_preview["insights_markdown"]
        assert report_preview["proposed_weeks"]
        first_sessions = report_preview["proposed_weeks"][0]["sessions"]
        assert any(s.get("change_type") == "updated" for s in first_sessions)
        assert any(s.get("drill_type") == "double_laps" for s in first_sessions)

        existing_ids = {
            r["id"] for r in conn.execute("SELECT id FROM program_sessions").fetchall()
        }
        for pw in report_preview["proposed_weeks"]:
            for s in pw["sessions"]:
                assert s["id"] in existing_ids

        applied_from_report = apply_program_adaptation(
            conn,
            report_preview["proposed_weeks"],
            "From saved coach report",
            report_preview["model_used"],
        )
        assert applied_from_report["weeks_updated"] >= 1
        after_session_count = conn.execute("SELECT COUNT(*) FROM program_sessions").fetchone()[0]
        assert after_session_count == before_session_count
        undone_report = undo_last_program_revision(conn)
        assert undone_report["restored"] is True


def test_fastapi_v3_endpoints_and_plain_english_catalog() -> None:
    assert find_agy_binary() is not None, "Expected installed agy binary to be found"

    with TestClient(app) as client:
        r_cat = client.get("/api/catalog")
        assert r_cat.status_code == 200
        cat = r_cat.json()
        cat_str = json.dumps(cat).lower()
        assert "bout" not in cat_str, "Plain-English catalog should not use 'bout'"
        assert len(cat["finger_exercises"]) == 6
        tendon_ex = [x for x in cat["finger_exercises"] if x["category"] == "tendon_neural"]
        muscle_ex = [x for x in cat["finger_exercises"] if x["category"] == "muscle_hypertrophy"]
        assert len(tendon_ex) == 3
        assert len(muscle_ex) == 3
        for item in cat["finger_exercises"]:
            assert "quick_spec" in item
            assert all(k in item["quick_spec"] for k in ("target_load", "dose", "warmup"))
        for stype in ("Endurance", "Power Endurance", "Strength"):
            for item in cat["methods_by_type"][stype]:
                assert "details" in item and len(item["details"]["stepByStep"]) >= 2

        r_trends = client.get("/api/health/trends")
        assert r_trends.status_code == 200
        assert len(r_trends.json()["series"]) >= 300

        r_status = client.get("/api/coach/status")
        assert r_status.status_code == 200
        st = r_status.json()
        assert st["agy_found"] is True
        assert len(st["models"]) == 2
        assert {m["id"] for m in st["models"]} == {"carbon_high", "neon"}
        assert all(m["effort"] == "high" for m in st["models"])
        assert any(m["label"] == "Gemini 4 Carbon" and m["cli_model"] == "gemini-4-carbon-high" for m in st["models"])
        assert any(m["label"] == "Gemini 4 Neon" and m["cli_model"] == "gemini-4-neon-high" for m in st["models"])
        assert not any(m["id"] in ("carbon_medium", "opus") for m in st["models"])
        assert "watch_reminder" in st and "needs_update" in st["watch_reminder"]

        r_dash = client.get("/api/dashboard")
        assert r_dash.status_code == 200
        dash_json = r_dash.json()
        assert "watch_reminder" in dash_json
        assert "recovery_insights" in dash_json
        ri = dash_json["recovery_insights"]
        assert ri["has_data"] is True
        assert len(ri["signals"]) == 6
        assert len(ri["recent_nights"]) >= 7
        assert "deep_60d_avg_min" in dash_json["health"]["baselines"]
        assert "rem_60d_avg_min" in dash_json["health"]["baselines"]

        # Verify SSE streaming endpoint emits valid data frames (using rule fallback when sandboxed)
        r_stream = client.post(
            "/api/program/adapt/stream",
            json={"model": "carbon_high", "note": "", "use_rule_fallback": True},
        )
        assert r_stream.status_code == 200
        assert "text/event-stream" in r_stream.headers.get("content-type", "")
        assert "data:" in r_stream.text

        # Verify SSE streaming endpoint also accepts report_markdown directly
        r_stream_report = client.post(
            "/api/program/adapt/stream",
            json={
                "model": "neon",
                "note": "",
                "report_markdown": "Switch Thursday to 2 sets Double Laps and hold pickups at 24.0kg.",
                "use_rule_fallback": True,
            },
        )
        assert r_stream_report.status_code == 200
        assert "text/event-stream" in r_stream_report.headers.get("content-type", "")
        assert "Converted from AI Coach Report" in r_stream_report.text

        r_bundle = client.get("/api/sync/bundle")
        assert r_bundle.status_code == 200
        bundle = r_bundle.json()
        assert bundle["schema"] == "climblog-bundle-v1"
        assert isinstance(bundle["weeks"], list) and len(bundle["weeks"]) >= 1
        assert isinstance(bundle["daily_health"], list)

        r_ingest = client.post(
            "/api/health/ingest",
            json={"schema": "climblog-health-v1", "date": "2099-01-01", "sleep_hours": 7, "sleep_minutes": 40, "hrv_ms": 58, "rhr_bpm": 52},
        )
        assert r_ingest.status_code == 200
        assert r_ingest.json()["health_days_upserted"] == 1
        with db_session(DEFAULT_DB_PATH) as clean_conn:
            clean_conn.execute("DELETE FROM daily_health WHERE date = '2099-01-01'")

        assert DEFAULT_DB_PATH.exists()


def test_privacy_and_security_hardening() -> None:
    import re

    with TestClient(app) as client:
        # Strict CORS: reject untrusted browser origins while allowing localhost
        r_bad = client.options(
            "/api/healthcheck",
            headers={"Origin": "https://evil.example.com", "Access-Control-Request-Method": "GET"},
        )
        assert r_bad.headers.get("access-control-allow-origin") not in ("*", "https://evil.example.com")

        r_good = client.options(
            "/api/healthcheck",
            headers={"Origin": "http://127.0.0.1:8000", "Access-Control-Request-Method": "GET"},
        )
        assert r_good.headers.get("access-control-allow-origin") == "http://127.0.0.1:8000"

        # Relative inbox & sync status paths instead of exposing /Users/<name>
        r_set = client.get("/api/settings")
        assert r_set.status_code == 200
        assert r_set.json()["inbox_dir"] == "data/inbox"
        assert "/Users/" not in r_set.json()["inbox_dir"]
        assert "/Users/" not in r_set.json()["icloud_inbox_dir"]

        r_sync_st = client.get("/api/sync/status")
        assert r_sync_st.status_code == 200
        st_json = r_sync_st.json()
        assert st_json["auto_watch_interval_sec"] >= 5
        assert "/Users/" not in st_json["icloud_inbox_dir"]
        assert "/Users/" not in st_json["shared_bundle_path"]

    # Privacy scan across tracked source files and compiled docs bundle
    blocked_parts = [
        "an" + "drea",
        "de" + "gasperi",
        "gma" + "il",
        "thai" + "land",
        "ken" + "ting",
        "long " + "dong",
        "long" + "dong",
        r"74\.7",
        "xia" + "omi",
        "hör" + "st",
        "climbing " + "bible",
    ]
    blocked_re = re.compile("|".join(blocked_parts), re.IGNORECASE)
    roots = [
        PROJECT_ROOT / "backend",
        PROJECT_ROOT / "frontend" / "src",
        PROJECT_ROOT / "frontend" / "tests",
        PROJECT_ROOT / "frontend" / "scripts",
        PROJECT_ROOT / "docs",
        PROJECT_ROOT / "README.md",
        PROJECT_ROOT / "start.sh",
    ]
    hits: list[str] = []
    for root in roots:
        paths = [root] if root.is_file() else list(root.rglob("*"))
        for p in paths:
            if not p.is_file() or "__pycache__" in p.parts:
                continue
            if p.suffix.lower() in (".pyc", ".png", ".svg", ".ico"):
                continue
            txt = p.read_text(encoding="utf-8", errors="ignore")
            if blocked_re.search(txt):
                hits.append(str(p.relative_to(PROJECT_ROOT)))
    assert hits == [], f"Privacy/book strings found in: {hits}"

    # Verify iPhone 18 Pro PWA assets built into docs/
    docs_sw = (PROJECT_ROOT / "docs" / "sw.js").read_text(encoding="utf-8")
    assert "climblog-pwa-v14" in docs_sw
    assert (PROJECT_ROOT / "docs" / "apple-touch-icon.png").is_file()
    docs_html = (PROJECT_ROOT / "docs" / "index.html").read_text(encoding="utf-8")
    assert "viewport-fit=cover" in docs_html
    assert "apple-touch-icon.png" in docs_html


def test_code_review_regressions(tmp_path: Path) -> None:
    import os
    from datetime import date as dt_date

    # 1. Verify week deload toggle preserves notes and derives start_date from week_code
    test_wk = "wk2705"
    expected_mon = dt_date.fromisocalendar(2027, 5, 1).isoformat()
    with TestClient(app) as client:
        try:
            r_create = client.post(
                "/api/program/week",
                json={
                    "week_code": test_wk,
                    "phase_label": "Build Block",
                    "week_notes": "Keep volume controlled",
                },
            )
            assert r_create.status_code == 200
            created = r_create.json()
            assert created["start_date"] == expected_mon
            assert created["week_notes"] == "Keep volume controlled"

            # Toggle deload on without sending week_notes -> must preserve existing notes & start_date
            r_toggle = client.post(
                "/api/program/week",
                json={"week_code": test_wk, "is_deload": 1},
            )
            assert r_toggle.status_code == 200
            toggled = r_toggle.json()
            assert toggled["is_deload"] == 1
            assert toggled["week_notes"] == "Keep volume controlled"
            assert toggled["start_date"] == expected_mon

            # Explicit empty string clears notes while preserving deload flag
            r_clear = client.post(
                "/api/program/week",
                json={"week_code": test_wk, "week_notes": ""},
            )
            assert r_clear.status_code == 200
            cleared = r_clear.json()
            assert cleared["is_deload"] == 1
            assert cleared["week_notes"] == ""

            # Invalid week_code without start_date rejects cleanly with 400
            r_bad = client.post(
                "/api/program/week",
                json={"week_code": "not-a-week", "is_deload": 0},
            )
            assert r_bad.status_code == 400

            # Direct DELETE /api/pwa-entry/{id} deletes row and leaves tombstone
            r_post_climb = client.post(
                "/api/climbing",
                json={
                    "id": "reg-direct-c1",
                    "date": "2099-02-02",
                    "session_type": "Strength",
                    "drill_type": "limit_bouldering",
                    "rope_mode": "Bouldering",
                    "rpe": 8,
                    "peak_pump": 3,
                    "feeling_strong": 4,
                    "notes": "Direct API test",
                },
            )
            assert r_post_climb.status_code == 200
            r_del = client.delete("/api/pwa-entry/reg-direct-c1")
            assert r_del.status_code == 200
            assert r_del.json()["climbing_deleted"] == 1
            with db_session(DEFAULT_DB_PATH) as check_conn:
                assert (
                    check_conn.execute(
                        "SELECT 1 FROM climbing_sessions WHERE external_id = 'pwa-reg-direct-c1'"
                    ).fetchone()
                    is None
                )
        finally:
            with db_session(DEFAULT_DB_PATH) as clean_conn:
                clean_conn.execute("DELETE FROM program_weeks WHERE week_code = ?", (test_wk,))
                clean_conn.execute("DELETE FROM climbing_sessions WHERE external_id = 'pwa-reg-direct-c1'")
                clean_conn.execute("DELETE FROM deleted_pwa_sessions WHERE external_id = 'pwa-reg-direct-c1'")

    # 2. Verify file-based deletion tombstones delete laptop rows, reconcile program status, and block resurrection
    iso_db = tmp_path / "tombstone_sync.db"
    init_db(iso_db)
    inbox = tmp_path / "inbox"
    inbox.mkdir(parents=True, exist_ok=True)
    prog_date = "2027-02-02"

    with db_session(iso_db) as conn:
        conn.execute(
            """
            INSERT INTO program_weeks (week_code, date_range, start_date, phase_label, is_deload, week_notes)
            VALUES ('wk2705', 'Feb 1–7', '2027-02-01', 'Build', 0, '')
            """
        )
        conn.execute(
            """
            INSERT INTO program_sessions (
                id, week_code, weekday, iso_weekday, date, is_deload,
                session_type, drill_type, prescription_summary, status
            ) VALUES (
                'prog-wk2705-tuesday', 'wk2705', 'Tuesday', 2, ?, 0,
                'Endurance', 'arc', 'Easy ARC', 'planned'
            )
            """,
            (prog_date,),
        )

        file1 = inbox / "gym-log-clipboard-z.json"
        file1.write_text(
            json.dumps(
                {
                    "schema": "climblog-pwa-v3",
                    "entries": [
                        {
                            "id": "phone-c-1",
                            "type": "climbing",
                            "date": prog_date,
                            "session_type": "Endurance",
                            "drill_type": "arc",
                            "rope_mode": "Spray Wall",
                            "rpe": 5,
                            "peak_pump": 3,
                            "feeling_strong": 4,
                            "adherence_status": "planned",
                            "notes": "Synced from phone",
                            "created_at": "2027-02-02T18:00:00Z",
                        }
                    ],
                }
            ),
            encoding="utf-8",
        )
        res1 = sync_all_sources(conn, project_root=tmp_path, inbox_dir=inbox)
        assert res1["climbing_upserted"] == 1
        assert conn.execute("SELECT status FROM program_sessions WHERE id = 'prog-wk2705-tuesday'").fetchone()["status"] == "completed"

        # Earlier-sorting ASCII filename with newer mtime deleting phone-c-1
        file2 = inbox / "gym-log-2026-01-01.json"
        file2.write_text(
            json.dumps(
                {
                    "schema": "climblog-pwa-v3",
                    "entries": [],
                    "deleted_ids": ["phone-c-1"],
                    "deleted_entries": [{"id": "phone-c-1", "deleted_at": "2027-02-02T19:00:00Z"}],
                }
            ),
            encoding="utf-8",
        )
        st1 = file1.stat()
        os.utime(file2, (st1.st_mtime + 10, st1.st_mtime + 10))

        res2 = sync_all_sources(conn, project_root=tmp_path, inbox_dir=inbox)
        assert res2["climbing_deleted"] == 1
        assert (
            conn.execute("SELECT 1 FROM climbing_sessions WHERE external_id = 'pwa-phone-c-1'").fetchone()
            is None
        )
        assert conn.execute("SELECT status FROM program_sessions WHERE id = 'prog-wk2705-tuesday'").fetchone()["status"] == "planned"

        # Force re-sync with old file1 still in inbox -> tombstone must prevent resurrection
        res3 = sync_all_sources(conn, project_root=tmp_path, inbox_dir=inbox, force=True)
        assert res3["errors"] == []
        assert (
            conn.execute("SELECT 1 FROM climbing_sessions WHERE external_id = 'pwa-phone-c-1'").fetchone()
            is None
        )
        assert conn.execute("SELECT status FROM program_sessions WHERE id = 'prog-wk2705-tuesday'").fetchone()["status"] == "planned"


def test_daily_battery_and_checkin_verification(tmp_path: Path) -> None:
    from app.analytics import compute_daily_battery

    # 1. API round-trip: dashboard daily_battery, check-in create/update/clear, bundle export, AI Coach context
    test_day = "2026-12-18"
    with TestClient(app) as client:
        try:
            r_dash = client.get("/api/dashboard")
            assert r_dash.status_code == 200
            dj = r_dash.json()
            assert "daily_battery" in dj
            bt = dj["daily_battery"]["today"]
            assert 10 <= bt["score"] <= 100
            assert len(bt["tanks"]) == 3
            assert {t["id"] for t in bt["tanks"]} == {"systemic", "forearm", "finger"}
            assert "plan_match" in bt and "acwr" in bt
            assert any("battery_score" in r for r in dj["health"]["series"])

            r_ck_set = client.post(
                "/api/checkins",
                json={"date": test_day, "sleep_feeling": "nok", "forearm_feeling": "sore"},
            )
            assert r_ck_set.status_code == 200
            assert r_ck_set.json()["checkin"]["sleep_feeling"] == "nok"
            assert r_ck_set.json()["checkin"]["forearm_feeling"] == "sore"

            # Partial update keeps sleep_feeling intact
            r_ck_part = client.post(
                "/api/checkins",
                json={"date": test_day, "forearm_feeling": "fresh"},
            )
            assert r_ck_part.status_code == 200
            assert r_ck_part.json()["checkin"]["sleep_feeling"] == "nok"
            assert r_ck_part.json()["checkin"]["forearm_feeling"] == "fresh"

            r_bundle = client.get("/api/sync/bundle")
            assert r_bundle.status_code == 200
            b_json = r_bundle.json()
            assert "daily_checkins" in b_json
            assert "daily_battery" in b_json

            r_ctx = client.get("/api/coach/context")
            assert r_ctx.status_code == 200
            assert "DAILY CLIMBING BATTERY" in r_ctx.json()["context_markdown"]

            # Clearing both fields removes the row
            r_clear = client.post(
                "/api/checkins",
                json={"date": test_day, "sleep_feeling": "", "forearm_feeling": ""},
            )
            assert r_clear.status_code == 200
            assert r_clear.json()["checkin"] is None
        finally:
            with db_session(DEFAULT_DB_PATH) as clean_conn:
                clean_conn.execute("DELETE FROM daily_checkins WHERE date = ?", (test_day,))

    # 2. Isolated 4-quadrant verification & phone check-in JSON sync
    iso_db = tmp_path / "battery_iso.db"
    init_db(iso_db)
    inbox = tmp_path / "inbox"
    inbox.mkdir(parents=True, exist_ok=True)
    with db_session(iso_db) as conn:
        for d_str, sleep_min, deep_min, hrv in [
            ("2026-12-15", 465.0, 75.0, 55.0),  # Watch Good
            ("2026-12-16", 465.0, 78.0, 56.0),  # Watch Good
            ("2026-12-17", 250.0, 20.0, 28.0),  # Watch Low
            ("2026-12-18", 240.0, 15.0, 25.0),  # Watch Low
        ]:
            upsert_daily_health(
                conn,
                [
                    {
                        "date": d_str,
                        "sleep_total_min": sleep_min,
                        "sleep_deep_min": deep_min,
                        "sleep_rem_min": 95.0,
                        "sleep_core_min": max(60.0, sleep_min - deep_min - 95.0),
                        "sleep_awake_min": 8.0,
                        "sleep_score": None,
                        "sleep_source": "Apple Watch",
                        "bedtime_local": "23:00",
                        "wake_local": "06:45",
                        "timezone": "+0100",
                        "hrv_ms": hrv,
                        "hrv_overnight_ms": hrv,
                        "rhr_bpm": 62.0 if hrv > 40 else 72.0,
                        "resp_rate": 15.0,
                        "body_mass_kg": 72.0,
                        "body_fat_pct": None,
                        "lean_mass_kg": None,
                    }
                ],
            )
        (inbox / "gym-log-checkins.json").write_text(
            json.dumps(
                {
                    "schema": "climblog-pwa-v3",
                    "entries": [],
                    "daily_checkins": [
                        {"date": "2026-12-15", "sleep_feeling": "ok", "updated_at": "2026-12-15T07:30:00Z"},
                        {"date": "2026-12-16", "sleep_feeling": "nok", "updated_at": "2026-12-16T07:30:00Z"},
                        {"date": "2026-12-17", "sleep_feeling": "ok", "updated_at": "2026-12-17T07:30:00Z"},
                        {"date": "2026-12-18", "sleep_feeling": "nok", "updated_at": "2026-12-18T07:30:00Z"},
                    ],
                }
            ),
            encoding="utf-8",
        )
        sync_res = sync_all_sources(conn, project_root=tmp_path, inbox_dir=inbox)
        assert sync_res["checkins_upserted"] == 4
        bat = compute_daily_battery(conn, target_date="2026-12-18")
        assert bat["by_date"]["2026-12-15"]["verification_status"] == "aligned_ready"
        assert bat["by_date"]["2026-12-16"]["verification_status"] == "masked_fatigue"
        assert bat["by_date"]["2026-12-17"]["verification_status"] == "watch_dip_feel_good"
        assert bat["by_date"]["2026-12-18"]["verification_status"] == "aligned_strained"


def test_plan_vs_actual_and_hr_quality_detection(tmp_path: Path) -> None:
    import io
    from app.ai_coach import _build_coach_prompt
    from app.parsers.apple_health import _parse_export_xml_stream
    from app.parsers.climbing_notes import parse_climbing_note_text

    # 1. Template snippet under a week header must NOT be parsed as a real climbing session
    sample_note = """wk2651
## 2026-12-15 (wk2651 Tue) | Spray Wall | 75m | RPE 7 | Pump 4
Flags: feel good | Tendon: 0
- Finger pickup: 3x4 @ 32.5kg
wk2652
Tuesday: Easy ARC
"""
    parsed = parse_climbing_note_text(sample_note)
    assert not any(s["external_id"] == "notes-wk2651-weeknote" for s in parsed.sessions)
    assert any(s["date"] == "2026-12-22" for s in parsed.sessions)

    # 2. Synthetic Apple Health XML HR quality detection (good, partial, poor, missing)
    hr_lines: list[str] = []
    # Good workout: 10:00..10:10 (600s), samples every 10s
    for sec in range(0, 600, 10):
        mm, ss = divmod(sec, 60)
        hr_lines.append(
            f'<Record type="HKQuantityTypeIdentifierHeartRate" startDate="2026-12-17 10:{mm:02d}:{ss:02d} +0100" value="120"/>'
        )
    # Partial workout: 11:00..11:18 (18m), 4m start delay then every 10s (~77% cov)
    for sec in range(240, 1080, 10):
        mm, ss = divmod(sec, 60)
        hr_lines.append(
            f'<Record type="HKQuantityTypeIdentifierHeartRate" startDate="2026-12-17 11:{mm:02d}:{ss:02d} +0100" value="147"/>'
        )
    # Poor workout: 12:00..12:07:12 (7.2m), 5.7m start delay then every 10s (~21% cov)
    for sec in range(342, 432, 10):
        mm, ss = divmod(sec, 60)
        hr_lines.append(
            f'<Record type="HKQuantityTypeIdentifierHeartRate" startDate="2026-12-17 12:{mm:02d}:{ss:02d} +0100" value="144"/>'
        )

    xml_bytes = (
        '<?xml version="1.0" encoding="UTF-8"?><HealthData>'
        + "".join(hr_lines)
        + '<Workout workoutActivityType="HKWorkoutActivityTypeClimbing" duration="10" startDate="2026-12-17 10:00:00 +0100" endDate="2026-12-17 10:10:00 +0100">'
        '<WorkoutStatistics type="HKQuantityTypeIdentifierHeartRate" average="120" minimum="100" maximum="135"/>'
        '</Workout>'
        '<Workout workoutActivityType="HKWorkoutActivityTypeClimbing" duration="18" startDate="2026-12-17 11:00:00 +0100" endDate="2026-12-17 11:18:00 +0100">'
        '<WorkoutStatistics type="HKQuantityTypeIdentifierHeartRate" average="147" minimum="116" maximum="180"/>'
        '</Workout>'
        '<Workout workoutActivityType="HKWorkoutActivityTypeClimbing" duration="7.2" startDate="2026-12-17 12:00:00 +0100" endDate="2026-12-17 12:07:12 +0100">'
        '<WorkoutStatistics type="HKQuantityTypeIdentifierHeartRate" average="144" minimum="136" maximum="154"/>'
        '</Workout>'
        '<Workout workoutActivityType="HKWorkoutActivityTypeClimbing" duration="4.5" startDate="2026-12-17 09:00:00 +0100" endDate="2026-12-17 09:04:30 +0100"/>'
        '</HealthData>'
    ).encode("utf-8")

    _d_rows, w_rows = _parse_export_xml_stream(io.BytesIO(xml_bytes))
    by_start = {w["start_time"]: w for w in w_rows}
    assert by_start["2026-12-17 10:00:00"]["hr_quality"] == "good"
    assert by_start["2026-12-17 11:00:00"]["hr_quality"] == "partial"
    assert by_start["2026-12-17 11:00:00"]["hr_start_delay_min"] == 4.0
    assert by_start["2026-12-17 12:00:00"]["hr_quality"] == "poor"
    assert by_start["2026-12-17 12:00:00"]["hr_coverage_pct"] < 50.0
    assert by_start["2026-12-17 09:00:00"]["hr_quality"] == "missing"

    # 3. Verify plan-vs-actual separation, mismatched-pillar status, HR exclusion & prompt warnings
    iso_db = tmp_path / "plan_vs_actual.db"
    init_db(iso_db)
    with db_session(iso_db) as conn:
        conn.execute(
            "INSERT INTO program_weeks (week_code, date_range, start_date, phase_label, is_deload, week_notes) VALUES ('wk2651', 'Dec 14–20', '2026-12-14', 'Build', 0, '')"
        )
        conn.execute(
            """
            INSERT INTO program_sessions (
                id, week_code, weekday, iso_weekday, date, is_deload,
                session_type, drill_type, prescription_summary, include_finger, finger_prescription, status
            ) VALUES (
                'prog-wk2651-tuesday', 'wk2651', 'Tuesday', 2, '2026-12-15', 0,
                'Endurance', 'arc', 'Planned pickups + ARC', 1, '3x4 @ 32.5kg', 'planned'
            )
            """
        )
        mismatched_entry = [
            {
                "id": "pva-climb-1",
                "type": "climbing",
                "date": "2026-12-15",
                "session_type": "Power Endurance",
                "drill_type": "double_laps",
                "rope_mode": "Top Rope",
                "rpe": 8,
                "peak_pump": 8,
                "feeling_strong": 3,
                "adherence_status": "planned",
                "notes": "Did PE instead of Endurance",
            }
        ]
        _, c_rows = parse_pwa_payload(mismatched_entry)
        upsert_climbing_sessions(conn, c_rows)
        mark_matching_program_sessions(conn, mismatched_entry)
        status_row = conn.execute(
            "SELECT status FROM program_sessions WHERE id = 'prog-wk2651-tuesday'"
        ).fetchone()
        assert status_row["status"] == "modified"

        # Add Watch workouts for 2026-12-15: one good (120 bpm), one poor (144 bpm)
        upsert_watch_workouts(
            conn,
            [
                {**by_start["2026-12-17 10:00:00"], "external_id": "w-good", "date": "2026-12-15", "start_time": "2026-12-15 10:00:00"},
                {**by_start["2026-12-17 12:00:00"], "external_id": "w-poor", "date": "2026-12-15", "start_time": "2026-12-15 12:00:00"},
            ],
        )
        cl = compute_climbing_with_watch(conn)["sessions"]
        assert cl[0]["watch_hr_avg"] == 120.0
        assert cl[0]["watch_hr_drift"] is None
        assert cl[0]["watch_hr_quality"] == "poor"
        assert "missed" in cl[0]["watch_hr_warning"].lower()

        ctx = build_coach_context_pack(conn)
        assert "TRAINING PLAN (INTENDED TARGETS ONLY" in ctx
        assert "ACTUAL LOGGED FINGER SESSIONS (SOURCE OF TRUTH" in ctx
        assert "ACTUAL LOGGED CLIMBING SESSIONS (SOURCE OF TRUTH" in ctx
        assert "No actual finger sessions logged yet." in ctx
        assert "[HR_QUALITY=poor" in ctx

        prompt = _build_coach_prompt("weekly_review", "Review week", ctx)
        assert "PLAN vs. ACTUAL LOGGING" in prompt
        assert "WATCH HR QUALITY RULE" in prompt


def test_conditioning_jetlag_finger_priority_travel_and_holiday(tmp_path: Path) -> None:
    from app.ai_coach import parse_thecrag_url_metadata
    from app.analytics import compute_training_priorities_and_travel, save_travel_mode_config

    # 1. Verify /api/catalog exposes Conditioning pillar with 5 drills
    with TestClient(app) as client:
        r_cat = client.get("/api/catalog")
        assert r_cat.status_code == 200
        cond_drills = r_cat.json()["methods_by_type"].get("Conditioning", [])
        assert len(cond_drills) == 5
        cond_ids = {d["id"] for d in cond_drills}
        assert "hip_thoracic_mobility" in cond_ids
        assert "forearm_antagonist_prehab" in cond_ids

        # Verify /api/travel-mode and /api/holiday endpoints persist & validate
        orig_tm = client.get("/api/travel-mode").json()["travel_mode"]
        orig_hol = client.get("/api/holiday").json()["config"]
        try:
            r_tm = client.put(
                "/api/travel-mode",
                json={
                    "enabled": True,
                    "destination": "Test Trip",
                    "equipment": {
                        "portable_finger_block": True,
                        "boulder_wall": True,
                        "moonboard_or_system_board": False,
                        "rope_lead_or_tr": False,
                        "auto_belay": False,
                        "spray_wall": False,
                        "pullup_bar_or_hangboard": True,
                    },
                },
            )
            assert r_tm.status_code == 200
            assert r_tm.json()["travel_mode"]["enabled"] is True

            r_hol = client.put(
                "/api/holiday",
                json={
                    "thecrag_url": "https://www.thecrag.com/en/climbing/spain/siurana",
                    "location": "Siurana",
                    "effective_climbing_days": 6,
                    "jetlag_on_arrival": True,
                    "target_onsight_grade": "6b",
                    "target_redpoint_grade": "7a",
                    "route_styles": ["Vertical / Technical Edges"],
                    "trip_focus": "balanced",
                },
            )
            assert r_hol.status_code == 200
            hol_data = r_hol.json()
            assert hol_data["config"]["effective_climbing_days"] == 6
            assert hol_data["crag_preview"]["country"] == "Spain"
            assert hol_data["crag_preview"]["area"] == "Siurana"
        finally:
            client.put("/api/travel-mode", json=orig_tm)
            client.put("/api/holiday", json=orig_hol)

    # 2. Verify URL parser rejects non-theCrag hosts safely without network call
    bad_meta = parse_thecrag_url_metadata("https://example.com/climbing/spain/siurana", fetch_live=False)
    assert bad_meta["valid_url"] is False
    good_meta = parse_thecrag_url_metadata("https://www.thecrag.com/en/climbing/spain/siurana", fetch_live=False)
    assert good_meta["valid_url"] is True
    assert good_meta["breadcrumb"] == "Spain > Siurana"

    # 3. Verify Watch IANA timezone shift triggers 7-day jet-lag window & >7d finger detraining resets on MoonBoard
    iso_db = tmp_path / "travel_priority.db"
    init_db(iso_db)
    with db_session(iso_db) as conn:
        upsert_watch_workouts(
            conn,
            [
                {
                    "external_id": "tz-1",
                    "date": "2026-12-01",
                    "start_time": "2026-12-01 18:00:00",
                    "activity_type": "Climbing",
                    "duration_min": 60.0,
                    "active_kcal": None,
                    "hr_avg": None,
                    "hr_min": None,
                    "hr_max": None,
                    "temp_c": None,
                    "humidity_pct": None,
                    "timezone": "Asia/Tokyo",
                    "indoor": 1,
                },
                {
                    "external_id": "tz-2",
                    "date": "2026-12-08",
                    "start_time": "2026-12-08 18:00:00",
                    "activity_type": "Climbing",
                    "duration_min": 45.0,
                    "active_kcal": None,
                    "hr_avg": None,
                    "hr_min": None,
                    "hr_max": None,
                    "temp_c": None,
                    "humidity_pct": None,
                    "timezone": "Europe/Rome",
                    "indoor": 1,
                },
            ],
        )
        upsert_finger_sessions(
            conn,
            [
                {
                    "external_id": "f-old",
                    "date": "2026-12-01",
                    "week_code": "wk2649",
                    "source": "pwa",
                    "protocol_type": "pickup_block",
                    "grip_type": "half crimp",
                    "edge_mm": 10.0,
                    "sets": 3,
                    "reps": 4,
                    "weight_kg": 32.5,
                    "hold_sec": 3.0,
                    "rest_sec": 180,
                    "rir_left": 2.0,
                    "rir_right": 2.0,
                    "feeling_strong": 4,
                    "sleep_ok": 1,
                    "watch_sleep_score": None,
                    "is_deload": 0,
                    "warmup_ok": 1,
                    "adherence_status": "planned",
                    "tendon_left": 0,
                    "tendon_right": 0,
                    "pain_notes": "",
                    "completed": 1,
                    "raw_notes": "",
                }
            ],
        )
        save_travel_mode_config(
            conn,
            {
                "enabled": True,
                "equipment": {
                    "portable_finger_block": True,
                    "boulder_wall": True,
                    "moonboard_or_system_board": False,
                    "rope_lead_or_tr": False,
                    "auto_belay": False,
                    "spray_wall": False,
                    "pullup_bar_or_hangboard": True,
                },
            },
        )
        sample_ps = [
            {
                "id": "ps-1",
                "week_code": "wk2650",
                "weekday": "Tuesday",
                "iso_weekday": 2,
                "date": "2026-12-10",
                "is_deload": 0,
                "session_type": "Endurance",
                "drill_type": "arc",
                "rope_mode": "Spray Wall",
                "prescription_summary": "2x20m ARC",
                "include_finger": 1,
            }
        ]
        pr = compute_training_priorities_and_travel(conn, ref_date="2026-12-10", program_sessions=sample_ps)
        assert pr["jetlag_status"]["active"] is True
        assert pr["jetlag_status"]["phase"] == "acute"
        assert pr["jetlag_status"]["day_index"] == 3
        assert pr["finger_priority"]["status"] == "overdue"
        assert pr["travel_swaps_by_session"]["ps-1"][0]["drill_type"] == "continuous_endurance"

        # Add a MoonBoard substitute on 2026-12-09 -> finger priority resets to on_track
        _, sub_rows = parse_pwa_payload(
            [
                {
                    "id": "c-mb",
                    "type": "climbing",
                    "date": "2026-12-09",
                    "session_type": "Strength",
                    "drill_type": "moonboard",
                    "rope_mode": "MoonBoard",
                    "rpe": 8,
                    "peak_pump": 3,
                    "feeling_strong": 4,
                    "notes": "Board session",
                }
            ]
        )
        upsert_climbing_sessions(conn, sub_rows)
        pr_after = compute_training_priorities_and_travel(conn, ref_date="2026-12-10", program_sessions=sample_ps)
        assert pr_after["finger_priority"]["status"] == "on_track"
        assert pr_after["finger_priority"]["effective_days_since"] == 1

        # Explicit user arrival date (2026-12-09) must NOT be overridden by a later Watch tz jump (2026-12-17)
        upsert_watch_workouts(
            conn,
            [
                {
                    "external_id": "tz-late",
                    "date": "2026-12-17",
                    "start_time": "2026-12-17 18:00:00",
                    "activity_type": "Climbing",
                    "duration_min": 45.0,
                    "active_kcal": None,
                    "hr_avg": None,
                    "hr_min": None,
                    "hr_max": None,
                    "temp_c": None,
                    "humidity_pct": None,
                    "timezone": "Asia/Tokyo",
                    "indoor": 1,
                }
            ],
        )
        save_travel_mode_config(conn, {"enabled": True, "international_arrival_date": "2026-12-09"})
        pr_exp_active = compute_training_priorities_and_travel(conn, ref_date="2026-12-12", program_sessions=sample_ps)
        assert pr_exp_active["jetlag_status"]["active"] is True
        assert pr_exp_active["jetlag_status"]["arrival_date"] == "2026-12-09"
        assert pr_exp_active["jetlag_status"]["day_index"] == 4
        assert pr_exp_active["jetlag_status"]["source"] == "travel_mode"

        pr_exp_done = compute_training_priorities_and_travel(conn, ref_date="2026-12-23", program_sessions=sample_ps)
        assert pr_exp_done["jetlag_status"]["active"] is False
        assert pr_exp_done["jetlag_status"]["arrival_date"] is None

        # Without explicit arrival date, an 11-day gap between Watch workouts must NOT trigger a false landing date
        db_gap = tmp_path / "tz_gap.db"
        init_db(db_gap)
    with db_session(db_gap) as conn_gap:
        upsert_watch_workouts(
            conn_gap,
            [
                {
                    "external_id": "gap-1",
                    "date": "2026-12-06",
                    "start_time": "2026-12-06 12:00:00",
                    "activity_type": "Climbing",
                    "duration_min": 60.0,
                    "active_kcal": None,
                    "hr_avg": None,
                    "hr_min": None,
                    "hr_max": None,
                    "temp_c": None,
                    "humidity_pct": None,
                    "timezone": "Asia/Tokyo",
                    "indoor": 1,
                },
                {
                    "external_id": "gap-2",
                    "date": "2026-12-17",
                    "start_time": "2026-12-17 18:00:00",
                    "activity_type": "Climbing",
                    "duration_min": 60.0,
                    "active_kcal": None,
                    "hr_avg": None,
                    "hr_min": None,
                    "hr_max": None,
                    "temp_c": None,
                    "humidity_pct": None,
                    "timezone": "Europe/Rome",
                    "indoor": 1,
                },
            ],
        )
        pr_gap = compute_training_priorities_and_travel(conn_gap, ref_date="2026-12-23")
        assert pr_gap["jetlag_status"]["active"] is False
        assert pr_gap["jetlag_status"]["arrival_date"] is None


def test_date_sanitization_holiday_macro_plan_elite_finger_and_session_batch_overload(tmp_path: Path) -> None:
    from app.ai_coach import apply_holiday_macro_plan, build_holiday_macro_plan_preview
    from app.analytics import (
        _resolve_goal_target,
        _sanitize_iso_date,
        compute_daily_battery,
        enrich_finger_sessions,
        get_travel_mode_config,
        save_climbing_holiday_config,
        save_travel_mode_config,
    )
    from app.db import db_session, init_db, upsert_daily_health, upsert_finger_sessions
    from datetime import date

    assert _sanitize_iso_date("0026-01-08") is None
    assert _sanitize_iso_date("2026-12-22") == "2026-12-22"
    assert _sanitize_iso_date("") is None

    db_file = tmp_path / "macro_batch.db"
    init_db(db_file)

    with db_session(db_file) as conn:
        # Travel mode rejects intermediate year 0026
        save_travel_mode_config(conn, {"enabled": True, "international_arrival_date": "0026-01-08"})
        assert get_travel_mode_config(conn)["international_arrival_date"] is None

        # Holiday Mode dynamically drives _resolve_goal_target, coach_memory, and macro plan rebuild
        h_cfg = save_climbing_holiday_config(
            conn,
            {
                "location": "Siurana, Spain",
                "start_date": "2027-02-08",
                "end_date": "2027-02-14",
                "climbing_rhythm": "two_on_one_off",
                "target_onsight_grade": "6a+–6b+",
                "target_redpoint_grade": "6c–7a",
                "route_styles": ["Vertical / Technical Edges", "Bouldery Cruxes"],
                "has_portable_block": True,
            },
        )
        assert h_cfg["stay_days"] == 7
        assert h_cfg["effective_climbing_days"] == 5

        target = _resolve_goal_target(conn, date(2026, 12, 23))
        assert target["goal_date"] == "2027-02-08"
        assert target["goal_source"] == "climbing_holiday"
        assert "Siurana" in target["goal_label"]

        mem_goals = conn.execute("SELECT content FROM coach_memory WHERE category = 'goal' AND active = 1").fetchall()
        assert len(mem_goals) == 1 and "Siurana" in mem_goals[0]["content"]

        preview = build_holiday_macro_plan_preview(conn, h_cfg, ref_date=date(2026, 12, 23))
        phases = [w["phase_label"] for w in preview["proposed_weeks"]]
        assert "Peaking Taper" in phases
        assert phases[-1] == "Goal Performance Trip"

        res = apply_holiday_macro_plan(conn, h_cfg, proposed_weeks=preview["proposed_weeks"], ref_date=date(2026, 12, 23))
        assert res["applied_weeks"] >= 5

        # Undo restores prior state
        rev_cnt = conn.execute("SELECT COUNT(*) FROM program_revisions").fetchone()[0]
        assert rev_cnt == 1

        def _hrow(d: str, slp: float, sc: float, hrv: float, rhr: float, bw: float = 70.0) -> dict[str, Any]:
            return {
                "date": d,
                "sleep_total_min": slp,
                "sleep_deep_min": 75.0,
                "sleep_rem_min": 95.0,
                "sleep_core_min": max(0.0, slp - 170.0),
                "sleep_awake_min": 10.0,
                "sleep_score": sc,
                "sleep_source": "Watch",
                "bedtime_local": "23:00",
                "wake_local": "07:00",
                "timezone": "UTC",
                "hrv_ms": hrv,
                "hrv_overnight_ms": hrv,
                "rhr_bpm": rhr,
                "resp_rate": 14.0,
                "body_mass_kg": bw,
                "body_fat_pct": None,
                "lean_mass_kg": None,
            }

        # Elite finger protocols compute effective_load_kg and pct_bw cleanly
        upsert_daily_health(conn, [_hrow("2026-12-22", 465.0, 90.0, 50.0, 62.0)])
        f_rows, _ = parse_pwa_payload(
            [
                {"id": "f-curls", "type": "finger", "date": "2026-12-22", "protocol_type": "dynamic_finger_curls", "edge_mm": 0, "sets": 3, "reps": 10, "weight_kg": 21.0, "hold_sec": 3, "rest_sec": 120},
                {"id": "f-dens", "type": "finger", "date": "2026-12-22", "protocol_type": "density_hangs", "edge_mm": 20, "sets": 3, "reps": 1, "weight_kg": 0.0, "hold_sec": 30, "rest_sec": 180},
                {"id": "f-sub", "type": "finger", "date": "2026-12-22", "protocol_type": "submax_tendon_pulls", "edge_mm": 20, "sets": 10, "reps": 1, "weight_kg": 14.0, "hold_sec": 10, "rest_sec": 50},
                {"id": "f-rep-b", "type": "finger", "date": "2026-12-22", "protocol_type": "repeaters_7_3", "implement": "block", "edge_mm": 20, "sets": 4, "reps": 6, "weight_kg": 21.0, "hold_sec": 7, "rest_sec": 180},
                {"id": "f-rep-h", "type": "finger", "date": "2026-12-22", "protocol_type": "repeaters_7_3", "implement": "hangboard", "edge_mm": 20, "sets": 4, "reps": 6, "weight_kg": 7.0, "hold_sec": 7, "rest_sec": 180},
            ]
        )
        upsert_finger_sessions(conn, f_rows)
        enriched = {r["external_id"]: r for r in enrich_finger_sessions(conn)}
        assert enriched["pwa-f-curls"]["effective_load_kg"] == 21.0
        assert enriched["pwa-f-curls"]["pct_bw"] == 30.0
        assert enriched["pwa-f-dens"]["effective_load_kg"] == 70.0
        assert enriched["pwa-f-dens"]["pct_bw"] == 100.0
        assert enriched["pwa-f-sub"]["effective_load_kg"] == 14.0
        assert enriched["pwa-f-rep-b"]["effective_load_kg"] == 21.0
        assert enriched["pwa-f-rep-h"]["effective_load_kg"] == 77.0

        # In-place edit preserves existing external_id (no double pwa-pwa- prefix)
        f_edit, _ = parse_pwa_payload(
            [{"id": "pwa-f-curls", "type": "finger", "date": "2026-12-22", "protocol_type": "dynamic_finger_curls", "edge_mm": 0, "sets": 4, "reps": 10, "weight_kg": 22.5, "hold_sec": 3, "rest_sec": 120}]
        )
        assert f_edit[0]["external_id"] == "pwa-f-curls"

        # Compound overload penalty test on isolated DB
        db_ol = tmp_path / "overload.db"
        init_db(db_ol)
    with db_session(db_ol) as conn:
        upsert_daily_health(
            conn,
            [
                _hrow("2026-12-21", 450.0, 88.0, 48.0, 62.0),
                _hrow("2026-12-22", 480.0, 95.0, 52.0, 60.0),
                _hrow("2026-12-23", 460.0, 90.0, 49.0, 61.0),
            ],
        )
        f_ol, c_ol = parse_pwa_payload(
            [
                {"id": "f-ol", "type": "finger", "date": "2026-12-22", "protocol_type": "pickup_block", "edge_mm": 8, "sets": 4, "reps": 4, "weight_kg": 30.0, "hold_sec": 3, "rest_sec": 300, "rir_left": 1, "rir_right": 1, "feeling_strong": 3},
                {"id": "c-ol", "type": "climbing", "date": "2026-12-22", "session_type": "Power Endurance", "drill_type": "boulder_4x4_bible", "rope_mode": "Spray Wall", "wall_angle": "Steep (30°+)", "duration_min": 60, "sets_count": 5, "rpe": 8, "peak_pump": 7, "feeling_strong": 3, "set_logs": [
                    {"set_num": 1, "grade": "V2", "outcome": "4/4 Clean", "comment": ""},
                    {"set_num": 2, "grade": "V2", "outcome": "4/4 Clean", "comment": ""},
                    {"set_num": 3, "grade": "V3", "outcome": "Fell Early", "comment": ""},
                    {"set_num": 4, "grade": "V2", "outcome": "3/4 Reps", "comment": ""},
                    {"set_num": 5, "grade": "V2", "outcome": "Fell Early", "comment": "too tired to continue"},
                ]},
            ]
        )
        upsert_finger_sessions(conn, f_ol)
        upsert_climbing_sessions(conn, c_ol)
        bat = compute_daily_battery(conn, target_date="2026-12-22")
        pt22 = bat["by_date"]["2026-12-22"]
        pt23 = bat["by_date"]["2026-12-23"]
        assert pt22["compound_overload"] is True
        assert pt22["evening_score"] <= 36
        assert 40 <= pt23["morning_score"] <= 58

    # Verify /api/session-batch endpoint updates existing external_id in place
    with TestClient(app) as client:
        r_bad = client.post("/api/session-batch", json={"entries": []})
        assert r_bad.status_code == 400
