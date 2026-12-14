"""Fast streaming parser for Apple Health export.zip / export.xml and incremental JSON drops."""

from __future__ import annotations

import json
import xml.etree.ElementTree as ET
import zipfile
from collections import defaultdict
from datetime import datetime, timedelta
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
    workouts: list[dict[str, Any]] = []

    for _event, elem in ET.iterparse(stream, events=("end",)):
        tag = elem.tag
        if tag == "Record":
            attrib = elem.attrib
            rtype = attrib.get("type", "")
            if rtype in WANTED_RECORD_TYPES:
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


def parse_incremental_health_json(path: Path | str) -> tuple[list[dict[str, Any]], list[dict[str, Any]]]:
    """Parse incremental health JSON from iOS Shortcut or Health Auto Export."""
    data = json.loads(Path(path).read_text(encoding="utf-8"))
    daily_rows: list[dict[str, Any]] = []
    workout_rows: list[dict[str, Any]] = []

    if isinstance(data, dict) and "daily_health" in data:
        for row in data.get("daily_health", []):
            if not row.get("date"):
                continue
            daily_rows.append(
                {
                    "date": str(row["date"])[:10],
                    "sleep_total_min": row.get("sleep_total_min"),
                    "sleep_deep_min": row.get("sleep_deep_min"),
                    "sleep_rem_min": row.get("sleep_rem_min"),
                    "sleep_core_min": row.get("sleep_core_min"),
                    "sleep_awake_min": row.get("sleep_awake_min"),
                    "sleep_source": row.get("sleep_source", "iOS Shortcut"),
                    "bedtime_local": row.get("bedtime_local"),
                    "wake_local": row.get("wake_local"),
                    "timezone": row.get("timezone"),
                    "hrv_ms": row.get("hrv_ms"),
                    "hrv_overnight_ms": row.get("hrv_overnight_ms"),
                    "rhr_bpm": row.get("rhr_bpm"),
                    "resp_rate": row.get("resp_rate"),
                    "body_mass_kg": row.get("body_mass_kg"),
                    "body_fat_pct": row.get("body_fat_pct"),
                    "lean_mass_kg": row.get("lean_mass_kg"),
                }
            )
        for w in data.get("workouts", []):
            if not w.get("start_time"):
                continue
            st = str(w["start_time"])
            act = str(w.get("activity_type") or "Climbing")
            workout_rows.append(
                {
                    "external_id": w.get("external_id") or f"json-{act.lower()}-{st[:19]}",
                    "date": st[:10],
                    "start_time": st[:19],
                    "activity_type": act,
                    "duration_min": w.get("duration_min"),
                    "active_kcal": w.get("active_kcal"),
                    "hr_avg": w.get("hr_avg"),
                    "hr_min": w.get("hr_min"),
                    "hr_max": w.get("hr_max"),
                    "temp_c": w.get("temp_c"),
                    "humidity_pct": w.get("humidity_pct"),
                    "timezone": w.get("timezone"),
                    "indoor": w.get("indoor"),
                }
            )
    elif isinstance(data, dict) and "data" in data and isinstance(data["data"], dict):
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
                        rec["sleep_deep_min"] = round(float(pt["deep"]) * 60, 1)
                    if "rem" in pt:
                        rec["sleep_rem_min"] = round(float(pt["rem"]) * 60, 1)
                    if "core" in pt:
                        rec["sleep_core_min"] = round(float(pt["core"]) * 60, 1)
                    if "asleep" in pt:
                        rec["sleep_total_min"] = round(float(pt["asleep"]) * 60, 1)
                    rec["sleep_source"] = "Health Auto Export"
                elif "heart_rate_variability" in name:
                    rec["hrv_ms"] = float(pt.get("qty") or 0) or None
                elif "resting_heart_rate" in name:
                    rec["rhr_bpm"] = float(pt.get("qty") or 0) or None
                elif "respiratory_rate" in name:
                    rec["resp_rate"] = float(pt.get("qty") or 0) or None
                elif "weight" in name or "body_mass" in name:
                    rec["body_mass_kg"] = float(pt.get("qty") or 0) or None
        for rec in by_day.values():
            daily_rows.append(
                {
                    "date": rec["date"],
                    "sleep_total_min": rec.get("sleep_total_min"),
                    "sleep_deep_min": rec.get("sleep_deep_min"),
                    "sleep_rem_min": rec.get("sleep_rem_min"),
                    "sleep_core_min": rec.get("sleep_core_min"),
                    "sleep_awake_min": rec.get("sleep_awake_min"),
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

    return daily_rows, workout_rows
