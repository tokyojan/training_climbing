"""Parser for Apple Note 'Finger training' (.textClipping or text)."""

from __future__ import annotations

import re
from datetime import date, timedelta
from typing import Any

from app.parsers.climbing_notes import week_code_to_date

WEEK_BLOCK_RE = re.compile(r"^week\s+(\d+)\b(.*)$", re.IGNORECASE)
WK_CODE_RE = re.compile(r"\bwk(\d{4})\b", re.IGNORECASE)
SETS_REPS_RE = re.compile(r"(\d+)\s*sets?\s*[x×]\s*(\d+)\s*reps?", re.IGNORECASE)
WEIGHT_RE = re.compile(r"(?:with|max weight\s*:)\s*(-?\d+(?:\.\d+)?)\s*kg", re.IGNORECASE)
EDGE_RE = re.compile(r"(?:around\s+)?(\d+(?:\.\d+)?)\s*mm\s*edge", re.IGNORECASE)
GRIP_RE = re.compile(r"\b(half crimp|open hand|full crimp)\b", re.IGNORECASE)
HOLD_SEC_RE = re.compile(r"(?:hold\s*(\d+(?:\.\d+)?)\s*sec|(\d+(?:\.\d+)?)\s*sec\s*hold)", re.IGNORECASE)
REST_MIN_RE = re.compile(r"(\d+)(?:\s*-\s*(\d+))?\s*min(?:\s*rest)?", re.IGNORECASE)
SUBBLOCK_RE = re.compile(r"^(Session\s+\d+|Exercise\s+\d+)\s*$", re.IGNORECASE)


def _next_week_code(prev_wk: str) -> str:
    m = re.match(r"^wk(\d{2})(\d{2})$", prev_wk, re.IGNORECASE)
    if not m:
        return prev_wk
    d = date.fromisocalendar(2000 + int(m.group(1)), int(m.group(2)), 1) + timedelta(days=7)
    iso = d.isocalendar()
    return f"wk{iso.year % 100:02d}{iso.week:02d}"


def _classify_finger_protocol(header: str, body: str, weight_kg: float | None, sets: int | None) -> str:
    low = f"{header}\n{body}".lower()
    if "test" in low and ("max weight" in low or "strength test" in low):
        return "test"
    if weight_kg is not None and weight_kg < 0:
        return "one_arm_hang"
    if "one arm" in low and sets is not None:
        return "one_arm_hang"
    if "2 arm" in low or ("open hand" in low and "20 mm" in low and weight_kg is not None and weight_kg <= 25):
        return "two_arm_hang"
    if sets is None and weight_kg is None and (
        "rest" in low or "skip" in low or "de load" in low or "deload" in low or "no finger" in low or "outdoor climbing" in low
    ):
        return "rest_skip"
    return "pickup_block"


def _infer_finger_feeling(text: str) -> tuple[int | None, int]:
    low = text.lower()
    warmup_ok = 0 if "bad warmup" in low else 1
    if any(k in low for k in ("too tired", "over 100%", "accumulated fatigue", "failed")):
        return 2, warmup_ok
    if any(k in low for k in ("feeling tired", "didn’t feel 100%", "didn't feel 100%")):
        return 2, warmup_ok
    if any(k in low for k in ("surprisingly good", "felt really good", "feeling good")):
        return 4, warmup_ok
    return None, warmup_ok


def parse_finger_note_text(
    text: str,
    climbing_finger_days: dict[str, str] | None = None,
    source_name: str = "apple_notes",
) -> list[dict[str, Any]]:
    """Parse 'Finger training' text into normalized finger_sessions rows."""
    climbing_finger_days = climbing_finger_days or {}
    lines = [ln.rstrip() for ln in text.splitlines()]

    week_blocks: list[tuple[int, str, list[str]]] = []
    cur_num: int | None = None
    cur_hdr = ""
    cur_lines: list[str] = []

    for ln in lines:
        s = ln.strip()
        m = WEEK_BLOCK_RE.match(s)
        if m:
            if cur_num is not None:
                week_blocks.append((cur_num, cur_hdr, cur_lines))
            cur_num = int(m.group(1))
            cur_hdr = s
            cur_lines = []
        elif cur_num is not None:
            cur_lines.append(s)

    if cur_num is not None:
        week_blocks.append((cur_num, cur_hdr, cur_lines))

    sessions: list[dict[str, Any]] = []
    last_wk_code: str | None = None

    for week_num, hdr, body_lines in week_blocks:
        m_wk = WK_CODE_RE.search(hdr)
        if m_wk:
            wk_code = f"wk{m_wk.group(1)}".lower()
        elif last_wk_code is not None:
            wk_code = _next_week_code(last_wk_code)
        else:
            wk_code = f"wk26{week_num:02d}"
        last_wk_code = wk_code

        is_deload = 1 if any(k in hdr.lower() for k in ("deload", "de load", "de-load", "rest", "maintain")) else 0

        sub_blocks: list[tuple[str, list[str]]] = []
        sub_label = "Main"
        sub_lines: list[str] = []
        preamble_lines: list[str] = []
        seen_sub = False

        for ln in body_lines:
            sm = SUBBLOCK_RE.match(ln)
            if sm:
                if seen_sub:
                    sub_blocks.append((sub_label, sub_lines))
                seen_sub = True
                sub_label = sm.group(1)
                sub_lines = []
            elif seen_sub:
                sub_lines.append(ln)
            else:
                preamble_lines.append(ln)

        if seen_sub:
            sub_blocks.append((sub_label, sub_lines))
        else:
            sub_blocks.append(("Main", body_lines))

        preamble_text = "\n".join(x for x in preamble_lines if x).strip()

        for idx, (label, slines) in enumerate(sub_blocks):
            sub_text = "\n".join(x for x in slines if x).strip()
            combined = f"{hdr}\n{preamble_text}\n{sub_text}".strip()

            if idx == 0 and wk_code in climbing_finger_days and "session 2" not in label.lower():
                sess_date = climbing_finger_days[wk_code]
            elif "session 2" in label.lower():
                sess_date = week_code_to_date(wk_code, 4)
            else:
                sess_date = week_code_to_date(wk_code, 2)

            m_sr = SETS_REPS_RE.search(sub_text or combined)
            sets = int(m_sr.group(1)) if m_sr else None
            reps = int(m_sr.group(2)) if m_sr else None

            m_wt = WEIGHT_RE.search(sub_text or combined)
            weight_kg = float(m_wt.group(1)) if m_wt else None

            m_edge = EDGE_RE.search(sub_text or combined)
            edge_mm = float(m_edge.group(1)) if m_edge else None

            m_grip = GRIP_RE.search(sub_text or combined)
            grip_type = m_grip.group(1).lower() if m_grip else ("half crimp" if weight_kg is not None else None)

            m_hold = HOLD_SEC_RE.search(sub_text or combined)
            if m_hold:
                hold_sec = float(m_hold.group(1) or m_hold.group(2))
            elif sets is not None and weight_kg is not None:
                hold_sec = 3.0
            else:
                hold_sec = None

            m_rest = REST_MIN_RE.search(sub_text or combined)
            if m_rest:
                if m_rest.group(2):
                    rest_sec = int(((float(m_rest.group(1)) + float(m_rest.group(2))) / 2.0) * 60)
                else:
                    rest_sec = int(float(m_rest.group(1)) * 60)
            else:
                rest_sec = None

            protocol = _classify_finger_protocol(hdr, sub_text or combined, weight_kg, sets)
            if protocol == "test" and sets is None:
                sets = 1
                reps = 1

            feeling_strong, warmup_ok = _infer_finger_feeling(sub_text or hdr)
            completed = 0 if "failed" in (sub_text or "").lower() else 1

            slug = re.sub(r"[^a-z0-9]+", "-", label.lower()).strip("-")
            ext_id = f"finger-week{week_num}-{wk_code}-{slug}"

            sessions.append(
                {
                    "external_id": ext_id,
                    "date": sess_date,
                    "week_code": wk_code,
                    "source": source_name,
                    "protocol_type": protocol,
                    "grip_type": grip_type,
                    "edge_mm": edge_mm,
                    "sets": sets,
                    "reps": reps,
                    "weight_kg": weight_kg,
                    "hold_sec": hold_sec,
                    "rest_sec": rest_sec,
                    "rir_left": None,
                    "rir_right": None,
                    "feeling_strong": feeling_strong,
                    "is_deload": is_deload,
                    "warmup_ok": warmup_ok,
                    "adherence_status": None,
                    "completed": completed,
                    "raw_notes": f"{hdr}\n{sub_text}".strip(),
                }
            )

    return sessions
