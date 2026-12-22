import type {
  BatteryPlanMatch,
  BatteryVerificationStatus,
  DailyBatteryDayPoint,
  DailyBatteryPayload,
  DailyHealthRow,
  ForearmFeeling,
  ProgramWeek,
  SleepFeeling,
} from '../types';
import type {
  OfflineClimbingEntry,
  OfflineDailyCheckin,
  OfflineEntry,
  OfflineFingerEntry,
} from './offlineStore';

function clamp(val: number, lo: number, hi: number): number {
  return Math.max(lo, Math.min(hi, val));
}

function mean(vals: number[]): number | null {
  return vals.length > 0 ? vals.reduce((a, b) => a + b, 0) / vals.length : null;
}

function daysBetweenIso(a: string, b: string): number {
  const da = Date.parse(`${a.slice(0, 10)}T00:00:00Z`);
  const db = Date.parse(`${b.slice(0, 10)}T00:00:00Z`);
  return Math.round((db - da) / 86400000);
}

function batteryZone(score: number): {
  zone: 'peak' | 'ready' | 'moderate' | 'recharge';
  zone_label: string;
  zone_color: 'green' | 'emerald' | 'amber' | 'red';
} {
  if (score >= 80) return { zone: 'peak', zone_label: 'Peak Charge', zone_color: 'green' };
  if (score >= 60) return { zone: 'ready', zone_label: 'Ready to Train', zone_color: 'emerald' };
  if (score >= 40) return { zone: 'moderate', zone_label: 'Moderate — Cap Volume', zone_color: 'amber' };
  return { zone: 'recharge', zone_label: 'Low Battery — Recharge', zone_color: 'red' };
}

function bottleneckScore(s: number, f: number, n: number): number {
  const weighted = 0.35 * s + 0.35 * f + 0.3 * n;
  const weakest = Math.min(s, f, n);
  return Math.round(clamp(0.65 * weighted + 0.35 * weakest, 10, 100));
}

function evaluateVerification(
  hasWatch: boolean,
  watchSysRaw: number | null,
  sleepFeeling: SleepFeeling | null,
  forearmFeeling: ForearmFeeling | null
): {
  status: BatteryVerificationStatus;
  label: string;
  detail: string;
} {
  const hasSubj = sleepFeeling !== null || forearmFeeling !== null;
  if (hasWatch && watchSysRaw !== null && hasSubj) {
    const watchGood = watchSysRaw >= 70;
    const subjNeg = sleepFeeling === 'nok' || forearmFeeling === 'sore';
    const subjPos =
      sleepFeeling === 'ok' ||
      sleepFeeling === 'great' ||
      (sleepFeeling === null && forearmFeeling === 'fresh');
    if (watchGood && subjNeg) {
      return {
        status: 'masked_fatigue',
        label: 'Watch High vs. Felt Tired/Sore',
        detail:
          'Watch biomarkers look solid, yet your check-in flags fatigue (possible HRV masking or light sleep). Cap volume today.',
      };
    }
    if (watchGood && subjPos) {
      return {
        status: 'aligned_ready',
        label: 'Verified Ready (Watch + Feel Agree)',
        detail:
          'Both Apple Watch overnight metrics and your morning check-in confirm strong readiness.',
      };
    }
    if (!watchGood && subjPos && !subjNeg) {
      return {
        status: 'watch_dip_feel_good',
        label: 'Watch Dip, Feel Rested — Warmup Check',
        detail:
          'Watch flagged lower overnight metrics while you feel rested. Judge intensity on your final RIR-2 warmup pull.',
      };
    }
    if (!watchGood && subjNeg) {
      return {
        status: 'aligned_strained',
        label: 'Confirmed Strain (Watch + Feel Agree)',
        detail:
          'Both Apple Watch metrics and your morning check-in confirm incomplete recovery. Favor rest or light movement.',
      };
    }
  }
  if (hasWatch) {
    return {
      status: 'watch_only',
      label: 'Watch Data Only (Add 1-Tap Check-In)',
      detail: 'Tap today’s Sleep check-in to cross-check Watch scores against how you feel.',
    };
  }
  if (hasSubj) {
    return {
      status: 'subjective_only',
      label: 'Check-In Only (Watch Sync Pending)',
      detail: 'Using your check-in and 24–72h workout decay until the next Apple Health export.',
    };
  }
  return {
    status: 'unverified',
    label: 'Estimated from Load Curve',
    detail: 'Estimated from your 24–72h climbing and finger recovery curves.',
  };
}

function buildPlanMatch(
  s: number,
  f: number,
  n: number,
  score: number,
  programWeeks: ProgramWeek[],
  targetDate: string
): BatteryPlanMatch {
  const allSessions = programWeeks.flatMap((w) => w.sessions || []);
  const nextPs =
    allSessions.find((ps) => ps.date === targetDate) ||
    allSessions.find((ps) => ps.date >= targetDate) ||
    null;

  if (!nextPs) {
    if (score >= 70) {
      return {
        status: 'green',
        session_label: 'Open Day',
        advice: 'All three tanks support quality climbing or finger strength today.',
      };
    }
    if (score >= 45) {
      return {
        status: 'modify',
        session_label: 'Open Day',
        advice: 'Moderate charge — keep pump controlled and leave 2+ reps in reserve on edges.',
      };
    }
    return {
      status: 'swap',
      session_label: 'Open Day',
      advice: 'Low charge — prioritize rest or gentle mobility so your tanks refill.',
    };
  }

  const label = `${nextPs.weekday} (${nextPs.date.slice(5)}) · ${nextPs.session_type}${
    nextPs.include_finger ? ' + Finger' : ''
  }`;
  if (nextPs.session_type === 'Conditioning') {
    return {
      status: 'green',
      session_label: label,
      advice: 'Conditioning, mobility, and antagonist work supports recovery and joint health on any battery level.',
    };
  }

  if (nextPs.session_type === 'Power Endurance') {
    if (f < 45 || score < 45) {
      return {
        status: 'swap',
        session_label: label,
        advice: `Forearm tank is depleted (${f}%). Swap high-pump sets for easy ARC (Pump ≤ 3/10) or rest.`,
      };
    }
    if (f < 65 || s < 58 || score < 62) {
      return {
        status: 'modify',
        session_label: label,
        advice: `Forearm tank is moderate (${f}%). Trim 1 set, keep 10–12 min rests, stop before Pump 9/10.`,
      };
    }
    return {
      status: 'green',
      session_label: label,
      advice: `Forearm (${f}%) and Systemic (${s}%) tanks support full Power Endurance quality.`,
    };
  }

  if (nextPs.session_type === 'Strength' || nextPs.include_finger) {
    if (n < 45 || score < 42) {
      return {
        status: 'swap',
        session_label: label,
        advice: `Finger tank is low (${n}%). Skip heavy edge pulls or steep limit moves today.`,
      };
    }
    if (n < 65 || s < 58) {
      return {
        status: 'modify',
        session_label: label,
        advice: `Finger tank is partial (${n}%). Reduce load ~5%, rest 3.5–4 min, keep crisp RIR 2–3.`,
      };
    }
    return {
      status: 'green',
      session_label: label,
      advice: `Finger & Power tank (${n}%) supports crisp recruitment today.`,
    };
  }

  if (s < 42 || score < 38) {
    return {
      status: 'swap',
      session_label: label,
      advice: `Systemic charge is low (${s}%). Prioritize sleep and full rest today.`,
    };
  }
  if (f < 55) {
    return {
      status: 'modify',
      session_label: label,
      advice: `Forearms are still recovering (${f}%). Keep climbing easy (Pump ≤ 3/10, 1×20–24 min).`,
    };
  }
  return {
    status: 'green',
    session_label: label,
    advice: `Endurance fits well today (Systemic ${s}%, Forearm ${f}%).`,
  };
}

export function computeClientDailyBattery(input: {
  healthByDate: Record<string, DailyHealthRow>;
  entries: OfflineEntry[];
  programWeeks: ProgramWeek[];
  checkinsByDate: Record<string, OfflineDailyCheckin>;
  syncedSnapshot?: DailyBatteryPayload | null;
  targetDate: string;
}): DailyBatteryPayload {
  const { healthByDate, entries, programWeeks, checkinsByDate, syncedSnapshot, targetDate } = input;

  const watchDates = Object.keys(healthByDate)
    .filter((d) => {
      const r = healthByDate[d];
      return r && (r.sleep_total_min !== null || r.sleep_score !== null || r.hrv_effective_ms !== null);
    })
    .sort();
  const latestWatchDate =
    watchDates.length > 0 ? watchDates[watchDates.length - 1] : syncedSnapshot?.today?.latest_watch_date ?? null;

  const climbByDate = new Map<string, OfflineClimbingEntry[]>();
  const fingerByDate = new Map<string, OfflineFingerEntry[]>();
  for (const e of entries) {
    if (!e.date) continue;
    if (e.type === 'climbing') {
      const arr = climbByDate.get(e.date) || [];
      arr.push(e);
      climbByDate.set(e.date, arr);
    } else if (e.protocol_type !== 'rest_skip') {
      const arr = fingerByDate.get(e.date) || [];
      arr.push(e);
      fingerByDate.set(e.date, arr);
    }
  }

  const allDatesSet = new Set<string>([
    ...watchDates,
    ...Object.keys(checkinsByDate),
    ...Array.from(climbByDate.keys()),
    ...Array.from(fingerByDate.keys()),
    ...(syncedSnapshot?.recent_days || []).map((d) => d.date),
    targetDate,
  ]);
  const allDates = Array.from(allDatesSet)
    .filter((d) => d <= targetDate)
    .sort();

  const snapshotByDate = new Map<string, DailyBatteryDayPoint>();
  for (const d of syncedSnapshot?.recent_days || []) {
    snapshotByDate.set(d.date, d);
  }

  // Seed starting fatigue from oldest synced snapshot if available and earlier than local events
  let forearmFatigue = 8;
  let fingerFatigue = 6;
  let prevDate: string | null = null;
  let prevEveningBattery: number | null = null;
  const recentWatchSys: number[] = [];
  const peDatesHist: string[] = [];
  const ratedFeelEvents: Array<{ date: string; feel: number }> = [];
  const points: DailyBatteryDayPoint[] = [];

  for (const dStr of allDates) {
    const dtDays = prevDate ? Math.max(1, daysBetweenIso(prevDate, dStr)) : 1;
    const hRow = healthByDate[dStr];
    const snap = snapshotByDate.get(dStr);
    const hasWatch = Boolean(
      (hRow && (hRow.sleep_total_min !== null || hRow.sleep_score !== null || hRow.hrv_effective_ms !== null)) ||
        snap?.confidence === 'exact_watch'
    );
    const ck = checkinsByDate[dStr];
    const cRows = climbByDate.get(dStr) || [];
    const fRows = fingerByDate.get(dStr) || [];

    let sleepFeeling: SleepFeeling | null = ck?.sleep_feeling ?? null;
    const forearmFeeling: ForearmFeeling | null = ck?.forearm_feeling ?? null;
    let checkinSource: string | null = sleepFeeling || forearmFeeling ? 'morning_checkin' : null;
    if (sleepFeeling === null) {
      const wSleeps = [...cRows, ...fRows]
        .map((r) => r.sleep_ok)
        .filter((v): v is boolean => v !== null && v !== undefined);
      if (wSleeps.length > 0) {
        sleepFeeling = wSleeps[wSleeps.length - 1] ? 'ok' : 'nok';
        checkinSource = checkinSource || 'workout_log';
      }
    }

    let watchSysRaw: number | null = null;
    let sScore = 76;
    const confidence: 'exact_watch' | 'estimated' = hasWatch ? 'exact_watch' : 'estimated';

    if (hasWatch) {
      const base =
        snap?.watch_sys_raw ??
        hRow?.readiness_score ??
        hRow?.sleep_score ??
        75;
      watchSysRaw = clamp(base, 15, 100);
      let adj = watchSysRaw;
      if (sleepFeeling === 'nok') adj -= watchSysRaw >= 72 ? 9 : 4;
      else if (sleepFeeling === 'great') adj += 3;
      sScore = Math.round(clamp(adj, 15, 100));
      recentWatchSys.push(watchSysRaw);
    } else {
      const rolling = mean(recentWatchSys.slice(-7)) ?? syncedSnapshot?.today?.systemic ?? 78;
      let adj = 0.65 * rolling + 0.35 * 78;
      if (sleepFeeling === 'great') adj += 8;
      else if (sleepFeeling === 'nok') adj -= 16;
      sScore = Math.round(clamp(adj, 20, 96));
    }

    // If we have a synced Mac snapshot for this day and no newer local check-in/workouts on that date, anchor fatigue smoothly
    if (snap && !ck && cRows.length === 0 && fRows.length === 0) {
      forearmFatigue = clamp(100 - snap.forearm, 0, 88);
      fingerFatigue = clamp(100 - snap.finger, 0, 85);
    } else {
      const sleepMult = sScore >= 82 ? 1.08 : sScore >= 60 ? 1.0 : 0.84;
      const tauF = forearmFatigue > 45 ? 2.35 : 2.0;
      const tauN = 2.15;
      forearmFatigue *= Math.exp((-dtDays * sleepMult) / tauF);
      fingerFatigue *= Math.exp((-dtDays * sleepMult) / tauN);
    }

    const recentRated = ratedFeelEvents.filter((ev) => {
      const diff = daysBetweenIso(ev.date, dStr);
      return diff >= 1 && diff <= 5;
    });
    const lowFeelCount = recentRated.filter((ev) => ev.feel <= 2).length;
    const lastRatedDiff =
      recentRated.length > 0 ? daysBetweenIso(recentRated[recentRated.length - 1].date, dStr) : 99;
    const feelPenF = lowFeelCount >= 2 && lastRatedDiff <= 2 ? 12 : 0;
    const feelPenN = lowFeelCount >= 2 && lastRatedDiff <= 2 ? 7 : 0;
    const fcModF = forearmFeeling === 'sore' ? -12 : forearmFeeling === 'fresh' ? 5 : 0;
    const fcModN = forearmFeeling === 'sore' ? -9 : forearmFeeling === 'fresh' ? 4 : 0;

    const fMorning = Math.round(clamp(100 - forearmFatigue - feelPenF + fcModF, 12, 100));
    const nMorning = Math.round(clamp(100 - fingerFatigue - feelPenN + fcModN, 15, 100));
    const morningBattery = bottleneckScore(sScore, fMorning, nMorning);
    const overnightRecharge =
      prevEveningBattery !== null ? Math.max(0, morningBattery - prevEveningBattery) : 0;

    let dayFDrain = 0;
    let dayNDrain = 0;
    let dayPeSeen = false;
    const recent3dPe = peDatesHist.filter((pd) => {
      const diff = daysBetweenIso(pd, dStr);
      return diff >= 1 && diff <= 3;
    }).length;

    for (const c of cRows) {
      if (c.session_type === 'Conditioning') {
        dayFDrain += 2;
        dayNDrain += 1;
        continue;
      }
      const dur = clamp(c.duration_min || c.arc_minutes || (c.session_type === 'Strength' ? 45 : 65), 15, 180);
      const rpe = clamp(c.rpe || 6.5, 2, 10);
      const pump = clamp(c.peak_pump || 4, 1, 10);
      const srpe = dur * rpe;
      const pumpMult =
        0.65 + 0.08 * pump + (pump >= 8 ? 0.28 : 0) + (pump >= 9.5 ? 0.2 : 0);
      const isPe =
        c.session_type === 'Power Endurance' ||
        ['double_laps', 'spray_circuit', 'routes_2x4'].includes(c.drill_type);
      if (isPe) dayPeSeen = true;
      const pillarF = isPe
        ? 1.2
        : c.session_type === 'Strength'
        ? 0.82
        : pump <= 4.5
        ? 0.72
        : 0.95;
      const failPen = c.session_ending === 'Fell / Exhausted' || rpe >= 9.5 || pump >= 9.5 ? 6 : 0;
      const peStackMult = isPe && recent3dPe >= 1 ? 1.25 : 1;
      let cFImp = clamp((18 * (srpe / 600) * pumpMult * pillarF + failPen) * peStackMult, 6, 52);
      let cNImp =
        c.session_type === 'Strength'
          ? clamp(20 * (rpe / 8), 12, 30)
          : isPe
          ? clamp(10 * (rpe / 8), 6, 15)
          : 4.5;
      ratedFeelEvents.push({ date: dStr, feel: c.feeling_strong });
      if (c.feeling_strong <= 2) {
        cFImp += 6;
        cNImp += 4;
      }
      dayFDrain += cFImp;
      dayNDrain += cNImp;
    }

    if (dayPeSeen) peDatesHist.push(dStr);

    for (const f of fRows) {
      const vol = clamp((f.sets * f.reps) / 12, 0.35, 1.6);
      const rirs = [f.rir_left, f.rir_right].filter((v): v is number => v !== null && v !== undefined);
      const minRir = rirs.length > 0 ? Math.min(...rirs) : 1.5;
      const rirMult = minRir <= 0.5 ? 1.42 : minRir <= 1 ? 1.2 : minRir <= 2 ? 0.92 : 0.68;
      const edgeMult = f.edge_mm <= 8 ? 1.12 : f.edge_mm <= 12 ? 1 : 0.85;
      let fNImp = clamp(18 * vol * rirMult * edgeMult, 5, 36);
      const fFImp = clamp(0.28 * fNImp, 2, 10);
      ratedFeelEvents.push({ date: dStr, feel: f.feeling_strong });
      if (f.feeling_strong <= 2) fNImp += 4;
      dayFDrain += fFImp;
      dayNDrain += fNImp;
    }

    forearmFatigue = Math.min(88, forearmFatigue + dayFDrain);
    fingerFatigue = Math.min(85, fingerFatigue + dayNDrain);

    const fEvening = Math.round(clamp(100 - forearmFatigue - feelPenF + fcModF, 12, 100));
    const nEvening = Math.round(clamp(100 - fingerFatigue - feelPenN + fcModN, 15, 100));
    const eveningBattery = bottleneckScore(sScore, fEvening, nEvening);
    const hasWorkout = cRows.length > 0 || fRows.length > 0;
    const workoutDrain = hasWorkout ? Math.max(0, morningBattery - eveningBattery) : 0;

    const displayScore = dStr === targetDate && hasWorkout ? eveningBattery : morningBattery;
    const displayF = dStr === targetDate && hasWorkout ? fEvening : fMorning;
    const displayN = dStr === targetDate && hasWorkout ? nEvening : nMorning;
    const z = batteryZone(displayScore);
    const ver = evaluateVerification(hasWatch, watchSysRaw, sleepFeeling, forearmFeeling);

    const ranked = [
      { key: 'systemic' as const, label: 'Autonomic & Sleep', val: sScore },
      { key: 'forearm' as const, label: 'Forearm & Pump', val: displayF },
      { key: 'finger' as const, label: 'Finger & Power', val: displayN },
    ].sort((a, b) => a.val - b.val);

    points.push({
      date: dStr,
      score: displayScore,
      morning_score: morningBattery,
      evening_score: eveningBattery,
      overnight_recharge_pct: overnightRecharge,
      workout_drain_pct: workoutDrain,
      systemic: sScore,
      forearm: displayF,
      finger: displayN,
      zone: z.zone,
      zone_label: z.zone_label,
      zone_color: z.zone_color,
      limiting_tank: ranked[0].key,
      limiting_label: ranked[0].label,
      limiting_score: ranked[0].val,
      confidence,
      acwr: snap?.acwr ?? 0,
      has_workout: hasWorkout,
      watch_sys_raw: watchSysRaw !== null ? Number(watchSysRaw.toFixed(1)) : null,
      checkin_sleep: sleepFeeling,
      checkin_forearm: forearmFeeling,
      checkin_source: checkinSource,
      verification_status: ver.status,
      verification_label: ver.label,
      verification_detail: ver.detail,
    });

    prevDate = dStr;
    prevEveningBattery = eveningBattery;
  }

  const todayPt = points[points.length - 1];
  const daysSinceWatch = latestWatchDate ? daysBetweenIso(latestWatchDate, targetDate) : null;
  const planMatch = buildPlanMatch(
    todayPt.systemic,
    todayPt.forearm,
    todayPt.finger,
    todayPt.score,
    programWeeks,
    targetDate
  );

  const latestVerified =
    [...points]
      .reverse()
      .find((p) =>
        ['aligned_ready', 'masked_fatigue', 'watch_dip_feel_good', 'aligned_strained'].includes(
          p.verification_status
        )
      ) ?? null;

  const verifiedCounts = {
    aligned_ready: 0,
    masked_fatigue: 0,
    watch_dip_feel_good: 0,
    aligned_strained: 0,
  };
  for (const p of points.slice(-30)) {
    if (p.verification_status in verifiedCounts) {
      verifiedCounts[p.verification_status as keyof typeof verifiedCounts] += 1;
    }
  }

  const ckToday = checkinsByDate[targetDate];

  return {
    today: {
      ...todayPt,
      latest_watch_date: latestWatchDate,
      days_since_watch: daysSinceWatch,
      tanks: [
        {
          id: 'systemic',
          label: 'Autonomic & Sleep',
          score: todayPt.systemic,
          recovery_window: '~12–24h',
          detail:
            todayPt.confidence === 'exact_watch'
              ? 'Watch sleep stages, HRV & RHR + check-in'
              : daysSinceWatch !== null
              ? `Estimated (${daysSinceWatch}d since Watch sync) + check-in`
              : 'Estimated from check-in',
        },
        {
          id: 'forearm',
          label: 'Forearm & Pump',
          score: todayPt.forearm,
          recovery_window: '~36–72h',
          detail: 'Duration × RPE × Pump decay curve',
        },
        {
          id: 'finger',
          label: 'Finger & Power',
          score: todayPt.finger,
          recovery_window: '~36–72h',
          detail: 'Edge load, RIR & steep strength decay',
        },
      ],
      plan_match: planMatch,
      checkin_today: {
        date: targetDate,
        sleep_feeling: ckToday?.sleep_feeling ?? null,
        forearm_feeling: ckToday?.forearm_feeling ?? null,
      },
      latest_verified: latestVerified,
      verified_counts_30d: verifiedCounts,
    },
    recent_days: points.slice(-14),
    methodology_short:
      'Weakest-link 3-system model (0.65×weighted + 0.35×min): Autonomic & Sleep, Forearm & Pump, and Finger & Power.',
  };
}
