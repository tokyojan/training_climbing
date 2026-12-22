"""Fast streaming parser for Apple Health export.zip / export.xml and incremental JSON drops."""

from __future__ import annotations

import json
import math
import re
import xml.etree.ElementTree as ET
import zipfile
from bisect import bisect_left, bisect_right
from collections import defaultdict
from datetime import date, datetime, timedelta
from pathlib import Path
from typing import Any, BinaryIO

WANTED_RECORD_TYPES = {
    "HKCategoryTypeIdentifierSleepAnalysis",
    "HKQuantityTypeIdentifierHeartRateVariabilitySDNN",
    "HKQuantityTypeIdentifierRestingHeartRate",
    "HKQuantityTypeIdentifierRespiratoryRate",
    "HKQuantityTypeIdentifierBodyMass",
    "HKQuantityTypeIdentifierBodyFatPercentage",
    "HKQuantityTypeIdentifierLeanBodyMass",
}

MIN_DATE_PREFIX = "2018-01-01"


def _parse_apple_dt(s: str) -> tuple[datetime, str]:
    """Parse '2026-11-10 00:10:02 +0800' -> (local_naive_dt, '+0800')."""
    # Fast slicing: YYYY-MM-DD HH:MM:SS ±HHMM
    dt = datetime.strptime(s[:19], "%Y-%m-%d %H:%M:%S")
    tz = s[20:].strip() if len(s) > 20 else ""
    return dt, tz


def _wake_date_for_sleep(start_dt: datetime) -> str:
    """Assign sleep segment starting in evening (>=18:00) to next morning's wake date."""
    return (start_dt + timedelta(hours=6)).date().isoformat()


def _merge_intervals(intervals: list[tuple[datetime, datetime]]) -> float:
    """Merge overlapping [start, end] intervals and return total minutes."""
    if not intervals:
        return 0.0
    intervals.sort(key=lambda x: x[0])
    merged = [intervals[0]]
    for start, end in intervals[1:]:
        prev_s, prev_e = merged[-1]
        if start <= prev_e:
            merged[-1] = (prev_s, max(prev_e, end))
        else:
            merged.append((start, end))
    return sum((e - s).total_seconds() / 60.0 for s, e in merged)


def _parse_export_xml_stream(stream: BinaryIO, min_date: str = MIN_DATE_PREFIX) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    sleep_by_date: dict[str, list[tuple[datetime, datetime, str, str]]] = defaultdict(list)
    hrv_all: dict[str, list[float]] = defaultdict(list)
    hrv_overnight: dict[str, list[float]] = defaultdict(list)
    rhr_by_date: dict[str, list[float]] = defaultdict(list)
    resp_by_date: dict[str, list[float]] = defaultdict(list)
    mass_by_date: dict[str, float] = {}
    fat_by_date: dict[str, float] = {}
    lean_by_date: dict[str, float] = {}
    tz_by_date: dict[str, str] = {}
    hr_secs_by_date: dict[str, list[int]] = defaultdict(list)
    hr_min_date = max(min_date, "2024-01-01")
    workouts: list[dict[str, Any]] = []

    for _event, elem in ET.iterparse(stream, events=("end",)):
        tag = elem.tag
        if tag == "Record":
            attrib = elem.attrib
            rtype = attrib.get("type", "")
            if rtype == "HKQuantityTypeIdentifierHeartRate":
                sd = attrib.get("startDate", "")
                if sd >= hr_min_date and len(sd) >= 19:
                    try:
                        sec = int(sd[11:13]) * 3600 + int(sd[14:16]) * 60 + int(sd[17:19])
                        hr_secs_by_date[sd[:10]].append(sec)
                    except ValueError:
                        pass
            elif rtype in WANTED_RECORD_TYPES:
                sd = attrib.get("startDate", "")
                if sd >= min_date:
                    ed = attrib.get("endDate", sd)
                    val_str = attrib.get("value", "")
                    src = attrib.get("sourceName", "")
                    if rtype == "HKCategoryTypeIdentifierSleepAnalysis":
                        if "Asleep" in val_str or val_str.endswith("Awake") or val_str.endswith("InBed"):
                            st, tz = _parse_apple_dt(sd)
                            en, _ = _parse_apple_dt(ed)
                            if en > st:
                                wd = _wake_date_for_sleep(st)
                                sleep_by_date[wd].append((st, en, val_str, src))
                                if tz:
                                    tz_by_date[wd] = tz
                    else:
                        try:
                            val = float(val_str)
                        except ValueError:
                            val = None
                        if val is not None:
                            day = sd[:10]
                            if rtype == "HKQuantityTypeIdentifierHeartRateVariabilitySDNN":
                                hrv_all[day].append(val)
                                hr = int(sd[11:13])
                                if 0 <= hr <= 8:
                                    hrv_overnight[day].append(val)
                            elif rtype == "HKQuantityTypeIdentifierRestingHeartRate":
                                rhr_by_date[day].append(val)
                            elif rtype == "HKQuantityTypeIdentifierRespiratoryRate":
                                resp_by_date[day].append(val)
                            elif rtype == "HKQuantityTypeIdentifierBodyMass":
                                mass_by_date[day] = val
                            elif rtype == "HKQuantityTypeIdentifierBodyFatPercentage":
                                fat_by_date[day] = round(val * 100.0, 2) if val <= 1.0 else round(val, 2)
                            elif rtype == "HKQuantityTypeIdentifierLeanBodyMass":
                                lean_by_date[day] = val
            elem.clear()

        elif tag == "Workout":
            attrib = elem.attrib
            sd = attrib.get("startDate", "")
            act = attrib.get("workoutActivityType", "")
            if sd >= min_date and act:
                dur = float(attrib.get("duration") or 0.0)
                hr_avg = hr_min = hr_max = active_kcal = None
                temp_c = humidity_pct = None
                tz = sd[20:].strip()
                indoor = None

                for child in elem:
                    ca = child.attrib
                    if child.tag == "WorkoutStatistics":
                        ct = ca.get("type", "")
                        if ct == "HKQuantityTypeIdentifierHeartRate" and "average" in ca:
                            hr_avg = float(ca["average"])
                            hr_min = float(ca["minimum"]) if "minimum" in ca else None
                            hr_max = float(ca["maximum"]) if "maximum" in ca else None
                        elif ct == "HKQuantityTypeIdentifierActiveEnergyBurned" and "sum" in ca:
                            active_kcal = float(ca["sum"])
                    elif child.tag == "MetadataEntry":
                        k = ca.get("key", "")
                        v = ca.get("value", "")
                        if k == "HKWeatherTemperature":
                            num = float(v.split()[0])
                            temp_c = round((num - 32.0) * 5.0 / 9.0, 1) if "degF" in v else round(num, 1)
                        elif k == "HKWeatherHumidity":
                            num = float(v.split()[0])
                            humidity_pct = round(num / 100.0, 1) if num > 100 else round(num, 1)
                        elif k == "HKTimeZone" and v:
                            tz = v
                        elif k == "HKIndoorWorkout":
                            indoor = 1 if v == "1" else 0

                short_act = act.replace("HKWorkoutActivityType", "")
                ext_id = f"apple-{short_act.lower()}-{sd[:19].replace(' ', 'T')}"
                workouts.append(
                    {
                        "external_id": ext_id,
                        "date": sd[:10],
                        "start_time": sd[:19],
                        "activity_type": short_act,
                        "duration_min": round(dur, 2),
                        "active_kcal": round(active_kcal, 1) if active_kcal is not None else None,
                        "hr_avg": round(hr_avg, 1) if hr_avg is not None else None,
                        "hr_min": round(hr_min, 1) if hr_min is not None else None,
                        "hr_max": round(hr_max, 1) if hr_max is not None else None,
                        "temp_c": temp_c,
                        "humidity_pct": humidity_pct,
                        "timezone": tz,
                        "indoor": indoor,
                    }
                )
            elem.clear()

    # Compute Watch HR start-delay & coverage quality for each workout using fast bisect lookup
    for secs in hr_secs_by_date.values():
        secs.sort()

    for w in workouts:
        st_str = str(w.get("start_time") or "")
        dur_min = float(w.get("duration_min") or 0.0)
        dur_sec = max(0.0, dur_min * 60.0)
        hr_avg = w.get("hr_avg")

        offsets: list[int] = []
        if len(st_str) >= 19 and dur_sec > 0:
            day_str = st_str[:10]
            try:
                st_sec = int(st_str[11:13]) * 3600 + int(st_str[14:16]) * 60 + int(st_str[17:19])
                end_sec = int(math.ceil(st_sec + dur_sec))
                day_secs = hr_secs_by_date.get(day_str)
                if day_secs:
                    lo = bisect_left(day_secs, st_sec)
                    hi = bisect_right(day_secs, min(end_sec, 86399))
                    for s in day_secs[lo:hi]:
                        offsets.append(s - st_sec)
                if end_sec >= 86400:
                    next_day_str = (date.fromisoformat(day_str) + timedelta(days=1)).isoformat()
                    next_secs = hr_secs_by_date.get(next_day_str)
                    if next_secs:
                        hi_next = bisect_right(next_secs, end_sec - 86400)
                        for s in next_secs[:hi_next]:
                            offsets.append(s + 86400 - st_sec)
            except ValueError:
                offsets = []

        sample_cnt = len(offsets)
        if hr_avg is None or sample_cnt == 0:
            w["hr_sample_count"] = sample_cnt
            w["hr_start_delay_min"] = round(dur_min, 2) if dur_min > 0 else 0.0
            w["hr_coverage_pct"] = 0.0
            w["hr_max_gap_min"] = round(dur_min, 2) if dur_min > 0 else 0.0
            w["hr_quality"] = "missing"
        else:
            start_delay_s = max(0.0, float(offsets[0]))
            end_gap_s = max(0.0, dur_sec - float(offsets[-1]))
            internal_gaps = [float(offsets[i] - offsets[i - 1]) for i in range(1, sample_cnt)]
            covered_s = sum(g for g in internal_gaps if g <= 60.0)
            cov_pct = round(min(100.0, 100.0 * covered_s / max(1.0, dur_sec)), 1)
            delay_min = round(start_delay_s / 60.0, 2)
            max_gap_min = round(max([start_delay_s, end_gap_s, *internal_gaps]) / 60.0, 2)

            if cov_pct < 50.0 or (dur_min >= 5.0 and delay_min >= max(3.0, 0.35 * dur_min)):
                quality = "poor"
            elif cov_pct < 80.0 or delay_min >= 2.0 or max_gap_min >= max(3.0, 0.05 * dur_min):
                quality = "partial"
            else:
                quality = "good"

            w["hr_sample_count"] = sample_cnt
            w["hr_start_delay_min"] = delay_min
            w["hr_coverage_pct"] = cov_pct
            w["hr_max_gap_min"] = max_gap_min
            w["hr_quality"] = quality

    # Combine all dates seen across health metrics
    all_dates = (
        set(sleep_by_date.keys())
        | set(hrv_all.keys())
        | set(rhr_by_date.keys())
        | set(resp_by_date.keys())
        | set(mass_by_date.keys())
    )

    daily_rows: list[dict[str, Any]] = []
    for day in sorted(all_dates):
        segs = sleep_by_date.get(day, [])
        watch_asleep = [s for s in segs if "watch" in s[3].lower() and "Asleep" in s[2]]
        watch_awake = [s for s in segs if "watch" in s[3].lower() and s[2].endswith("Awake")]

        sleep_total = sleep_deep = sleep_rem = sleep_core = sleep_awake = None
        sleep_source = None
        bedtime_local = wake_local = None

        if watch_asleep:
            sleep_source = "Apple Watch"
            deep_ivs = [(s, e) for s, e, v, _ in watch_asleep if v.endswith("AsleepDeep")]
            rem_ivs = [(s, e) for s, e, v, _ in watch_asleep if v.endswith("AsleepREM")]
            core_ivs = [(s, e) for s, e, v, _ in watch_asleep if v.endswith("AsleepCore")]
            unspec_ivs = [(s, e) for s, e, v, _ in watch_asleep if v.endswith("AsleepUnspecified")]
            awake_ivs = [(s, e) for s, e, _, _ in watch_awake]

            sleep_deep = round(_merge_intervals(deep_ivs), 1)
            sleep_rem = round(_merge_intervals(rem_ivs), 1)
            sleep_core = round(_merge_intervals(core_ivs), 1)
            unspec_m = _merge_intervals(unspec_ivs)
            sleep_total = round(_merge_intervals([(s, e) for s, e, _, _ in watch_asleep]), 1)
            sleep_awake = round(_merge_intervals(awake_ivs), 1)
            if sleep_deep == 0 and sleep_rem == 0 and sleep_core == 0 and unspec_m > 0:
                sleep_core = round(unspec_m, 1)

            bedtime_local = min(s for s, _, _, _ in watch_asleep).strftime("%H:%M")
            wake_local = max(e for _, e, _, _ in watch_asleep).strftime("%H:%M")
        elif segs:
            asleep_fallback = [(s, e) for s, e, v, _ in segs if "Asleep" in v]
            inbed_fallback = [(s, e) for s, e, v, _ in segs if v.endswith("InBed")]
            chosen = asleep_fallback or inbed_fallback
            if chosen:
                sleep_source = "iPhone / 3rd-party"
                sleep_total = round(_merge_intervals(chosen), 1)
                bedtime_local = min(s for s, _ in chosen).strftime("%H:%M")
                wake_local = max(e for _, e in chosen).strftime("%H:%M")

        hrv_vals = hrv_all.get(day)
        hrv_on_vals = hrv_overnight.get(day)
        rhr_vals = rhr_by_date.get(day)
        resp_vals = resp_by_date.get(day)

        daily_rows.append(
            {
                "date": day,
                "sleep_total_min": sleep_total,
                "sleep_deep_min": sleep_deep,
                "sleep_rem_min": sleep_rem,
                "sleep_core_min": sleep_core,
                "sleep_awake_min": sleep_awake,
                "sleep_source": sleep_source,
                "bedtime_local": bedtime_local,
                "wake_local": wake_local,
                "timezone": tz_by_date.get(day),
                "hrv_ms": round(sum(hrv_vals) / len(hrv_vals), 1) if hrv_vals else None,
                "hrv_overnight_ms": round(sum(hrv_on_vals) / len(hrv_on_vals), 1) if hrv_on_vals else None,
                "rhr_bpm": round(sum(rhr_vals) / len(rhr_vals), 1) if rhr_vals else None,
                "resp_rate": round(sum(resp_vals) / len(resp_vals), 2) if resp_vals else None,
                "body_mass_kg": round(mass_by_date[day], 2) if day in mass_by_date else None,
                "body_fat_pct": fat_by_date.get(day),
                "lean_mass_kg": round(lean_by_date[day], 2) if day in lean_by_date else None,
            }
        )

    return daily_rows, workouts


def ingest_health_zip(zip_path: Path | str, min_date: str = MIN_DATE_PREFIX) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """Stream apple_health_export/export.xml from health-data.zip."""
    with zipfile.ZipFile(zip_path) as zf:
        xml_member = next(
            (name for name in zf.namelist() if name.endswith("export.xml") and not name.startswith("__MACOSX")),
            None,
        )
        if not xml_member:
            raise FileNotFoundError(f"No export.xml found inside {zip_path}")
        with zf.open(xml_member) as stream:
            return _parse_export_xml_stream(stream, min_date=min_date)


def ingest_health_xml(xml_path: Path | str, min_date: str = MIN_DATE_PREFIX) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    with Path(xml_path).open("rb") as stream:
        return _parse_export_xml_stream(stream, min_date=min_date)


def _flex_float(val: Any) -> float | None:
    """Parse floats forgivingly across EU/US locales, unit suffixes, or '7h 30m' strings."""
    if val is None or isinstance(val, bool):
        return None
    if isinstance(val, (int, float)):
        num = float(val)
        return num if math.isfinite(num) else None
    s = str(val).strip()
    if not s:
        return None
    hm = re.match(r"^\s*(\d+)\s*h(?:ours?|rs?)?\s*(?:(\d+)\s*m(?:in(?:utes?)?)?)?\s*$", s, re.IGNORECASE)
    if hm:
        hrs = float(hm.group(1))
        mins = float(hm.group(2) or 0)
        return round(hrs * 60.0 + mins, 1)
    cleaned = s.replace(",", ".")
    m = re.search(r"[-+]?\d+(?:\.\d+)?", cleaned)
    if not m:
        return None
    try:
        num = float(m.group(0))
        return num if math.isfinite(num) else None
    except ValueError:
        return None


def _normalize_shortcut_day(row: dict[str, Any]) -> dict[str, Any] | None:
    raw_date = str(row.get("date") or "").strip()
    if not raw_date:
        return None
    day_date = raw_date[:10]

    sleep_total = _flex_float(row.get("sleep_total_min"))
    if sleep_total is None:
        sleep_hrs = _flex_float(row.get("sleep_hours"))
        sleep_mins = _flex_float(row.get("sleep_minutes"))
        if sleep_mins is None:
            sleep_mins = _flex_float(row.get("sleep_min"))
        if sleep_hrs is not None or sleep_mins is not None:
            sleep_total = round((sleep_hrs or 0.0) * 60.0 + (sleep_mins or 0.0), 1)

    def _mins_or_hrs(min_key: str, hrs_key: str) -> float | None:
        v = _flex_float(row.get(min_key))
        if v is not None:
            return v
        h = _flex_float(row.get(hrs_key))
        return round(h * 60.0, 1) if h is not None else None

    return {
        "date": day_date,
        "sleep_total_min": sleep_total,
        "sleep_deep_min": _mins_or_hrs("sleep_deep_min", "sleep_deep_hours"),
        "sleep_rem_min": _mins_or_hrs("sleep_rem_min", "sleep_rem_hours"),
        "sleep_core_min": _mins_or_hrs("sleep_core_min", "sleep_core_hours"),
        "sleep_awake_min": _mins_or_hrs("sleep_awake_min", "sleep_awake_hours"),
        "sleep_score": _flex_float(row.get("sleep_score")),
        "sleep_source": str(row.get("sleep_source") or "Watch Check-In"),
        "bedtime_local": row.get("bedtime_local"),
        "wake_local": row.get("wake_local"),
        "timezone": row.get("timezone"),
        "hrv_ms": _flex_float(row.get("hrv_ms")),
        "hrv_overnight_ms": _flex_float(row.get("hrv_overnight_ms")),
        "rhr_bpm": _flex_float(row.get("rhr_bpm")),
        "resp_rate": _flex_float(row.get("resp_rate")),
        "body_mass_kg": _flex_float(row.get("body_mass_kg")),
        "body_fat_pct": _flex_float(row.get("body_fat_pct")),
        "lean_mass_kg": _flex_float(row.get("lean_mass_kg")),
    }


def _normalize_workout_row(w: dict[str, Any]) -> dict[str, Any] | None:
    st_raw = w.get("start_time") or w.get("start")
    if not st_raw:
        return None
    st = str(st_raw)
    act = str(w.get("activity_type") or w.get("name") or "Climbing")
    return {
        "external_id": w.get("external_id") or f"json-{act.lower()}-{st[:19]}",
        "date": st[:10],
        "start_time": st[:19],
        "activity_type": act,
        "duration_min": _flex_float(w.get("duration_min") or w.get("duration")),
        "active_kcal": _flex_float(w.get("active_kcal")),
        "hr_avg": _flex_float(w.get("hr_avg")),
        "hr_min": _flex_float(w.get("hr_min")),
        "hr_max": _flex_float(w.get("hr_max")),
        "temp_c": _flex_float(w.get("temp_c")),
        "humidity_pct": _flex_float(w.get("humidity_pct")),
        "timezone": w.get("timezone"),
        "indoor": w.get("indoor"),
    }


def _loads_json_lenient(raw_txt: str) -> Any:
    """Parse JSON while unwrapping {{ ... }} and filling blank Shortcut values as null."""
    txt = raw_txt.strip()
    while txt.startswith("{{") and txt.endswith("}}"):
        txt = txt[1:-1].strip()
    txt = re.sub(r'"([A-Za-z0-9_]+)"\s*:\s*(?=[,}])', r'"\1": null', txt)
    return json.loads(txt)


def parse_incremental_health_json(path: Path | str) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """Parse incremental health JSON from iOS Shortcut, bundle, or Health Auto Export."""
    data = _loads_json_lenient(Path(path).read_text(encoding="utf-8"))
    return parse_incremental_health_payload(data)


def parse_incremental_health_payload(data: Any) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """Parse parsed health JSON dict/list from iOS Shortcut or Health Auto Export."""
    daily_rows: list[dict[str, Any]] = []
    workout_rows: list[dict[str, Any]] = []

    if isinstance(data, list):
        for row in data:
            if isinstance(row, dict):
                norm = _normalize_shortcut_day(row)
                if norm:
                    daily_rows.append(norm)
        return daily_rows, workout_rows

    if not isinstance(data, dict):
        return daily_rows, workout_rows

    if isinstance(data.get("daily_health"), list) or isinstance(data.get("days"), list):
        day_list = data.get("daily_health") if isinstance(data.get("daily_health"), list) else data.get("days", [])
        for row in day_list:
            if isinstance(row, dict):
                norm = _normalize_shortcut_day(row)
                if norm:
                    daily_rows.append(norm)
        for w in data.get("workouts", []):
            if isinstance(w, dict):
                nw = _normalize_workout_row(w)
                if nw:
                    workout_rows.append(nw)
    elif data.get("date") and (
        any(k in data for k in ("sleep_total_min", "sleep_hours", "sleep_score", "hrv_ms", "hrv_overnight_ms", "rhr_bpm", "body_mass_kg"))
        or data.get("schema") == "climblog-health-v1"
    ):
        norm = _normalize_shortcut_day(data)
        if norm:
            daily_rows.append(norm)
        for w in data.get("workouts", []):
            if isinstance(w, dict):
                nw = _normalize_workout_row(w)
                if nw:
                    workout_rows.append(nw)
    elif isinstance(data.get("data"), dict):
        # Health Auto Export format
        metrics = data["data"].get("metrics", [])
        by_day: dict[str, dict[str, Any]] = {}
        for metric in metrics:
            name = str(metric.get("name", "")).lower()
            for pt in metric.get("data", []):
                day = str(pt.get("date", ""))[:10]
                if not day:
                    continue
                rec = by_day.setdefault(day, {"date": day})
                if "sleep" in name:
                    if "deep" in pt:
                        deep_h = _flex_float(pt["deep"])
                        if deep_h is not None:
                            rec["sleep_deep_min"] = round(deep_h * 60, 1)
                    if "rem" in pt:
                        rem_h = _flex_float(pt["rem"])
                        if rem_h is not None:
                            rec["sleep_rem_min"] = round(rem_h * 60, 1)
                    if "core" in pt:
                        core_h = _flex_float(pt["core"])
                        if core_h is not None:
                            rec["sleep_core_min"] = round(core_h * 60, 1)
                    if "awake" in pt:
                        aw_h = _flex_float(pt["awake"])
                        if aw_h is not None:
                            rec["sleep_awake_min"] = round(aw_h * 60, 1)
                    if "asleep" in pt:
                        asleep_h = _flex_float(pt["asleep"])
                        if asleep_h is not None:
                            rec["sleep_total_min"] = round(asleep_h * 60, 1)
                    rec["sleep_source"] = "Health Auto Export"
                elif "heart_rate_variability" in name:
                    v = _flex_float(pt.get("qty"))
                    rec["hrv_ms"] = v if v and v > 0 else None
                elif "resting_heart_rate" in name:
                    v = _flex_float(pt.get("qty"))
                    rec["rhr_bpm"] = v if v and v > 0 else None
                elif "respiratory_rate" in name:
                    v = _flex_float(pt.get("qty"))
                    rec["resp_rate"] = v if v and v > 0 else None
                elif "weight" in name or "body_mass" in name:
                    v = _flex_float(pt.get("qty"))
                    rec["body_mass_kg"] = v if v and v > 0 else None
        for rec in by_day.values():
            daily_rows.append(
                {
                    "date": rec["date"],
                    "sleep_total_min": rec.get("sleep_total_min"),
                    "sleep_deep_min": rec.get("sleep_deep_min"),
                    "sleep_rem_min": rec.get("sleep_rem_min"),
                    "sleep_core_min": rec.get("sleep_core_min"),
                    "sleep_awake_min": rec.get("sleep_awake_min"),
                    "sleep_score": None,
                    "sleep_source": rec.get("sleep_source"),
                    "bedtime_local": None,
                    "wake_local": None,
                    "timezone": None,
                    "hrv_ms": rec.get("hrv_ms"),
                    "hrv_overnight_ms": None,
                    "rhr_bpm": rec.get("rhr_bpm"),
                    "resp_rate": rec.get("resp_rate"),
                    "body_mass_kg": rec.get("body_mass_kg"),
                    "body_fat_pct": None,
                    "lean_mass_kg": None,
                }
            )
        for w in data["data"].get("workouts", []):
            if isinstance(w, dict):
                nw = _normalize_workout_row(w)
                if nw:
                    workout_rows.append(nw)

    return daily_rows, workout_rows
