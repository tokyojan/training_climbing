import type {
  ConditioningAddon,
  FingerPriorityStatus,
  JetLagStatus,
  PriorityStackItem,
  ProgramSession,
  TravelEquipment,
  TravelModeConfig,
  TravelSwapOption,
} from '../types';
import type { OfflineEntry } from './offlineStore';

const TRAVEL_MODE_KEY = 'climblog_travel_mode_v1';

export const DEFAULT_TRAVEL_MODE: TravelModeConfig = {
  enabled: false,
  destination: '',
  international_arrival_date: null,
  timezone_shift_hours: 0,
  equipment: {
    portable_finger_block: true,
    boulder_wall: true,
    moonboard_or_system_board: false,
    rope_lead_or_tr: false,
    auto_belay: false,
    spray_wall: false,
    pullup_bar_or_hangboard: true,
  },
};

export const TRAVEL_EQUIPMENT_LABELS: Array<{ key: keyof TravelEquipment; label: string }> = [
  { key: 'portable_finger_block', label: '10mm Portable Block' },
  { key: 'boulder_wall', label: 'Boulder Wall' },
  { key: 'moonboard_or_system_board', label: 'MoonBoard / System Board' },
  { key: 'rope_lead_or_tr', label: 'Rope + Partner' },
  { key: 'auto_belay', label: 'Auto-Belay' },
  { key: 'spray_wall', label: 'Spray Wall' },
  { key: 'pullup_bar_or_hangboard', label: 'Pull-Up / Hangboard' },
];

export const FINGER_SUBSTITUTE_DRILLS = new Set([
  'moonboard',
  'prepared_limit',
  'max_bouldering',
  'lockoff_tension',
]);

function daysBetweenIso(a: string, b: string): number {
  const da = new Date(`${a.slice(0, 10)}T12:00:00Z`).getTime();
  const db = new Date(`${b.slice(0, 10)}T12:00:00Z`).getTime();
  return Math.round((db - da) / 86400000);
}

export function loadTravelModeConfig(): TravelModeConfig {
  try {
    const raw = localStorage.getItem(TRAVEL_MODE_KEY);
    if (!raw) return { ...DEFAULT_TRAVEL_MODE, equipment: { ...DEFAULT_TRAVEL_MODE.equipment } };
    const parsed = JSON.parse(raw) as Partial<TravelModeConfig>;
    return {
      enabled: Boolean(parsed.enabled),
      destination: String(parsed.destination || ''),
      international_arrival_date: parsed.international_arrival_date
        ? String(parsed.international_arrival_date).slice(0, 10)
        : null,
      timezone_shift_hours: Number(parsed.timezone_shift_hours || 0),
      equipment: {
        ...DEFAULT_TRAVEL_MODE.equipment,
        ...(parsed.equipment || {}),
      },
    };
  } catch {
    return { ...DEFAULT_TRAVEL_MODE, equipment: { ...DEFAULT_TRAVEL_MODE.equipment } };
  }
}

export function saveTravelModeConfig(cfg: TravelModeConfig): void {
  try {
    localStorage.setItem(TRAVEL_MODE_KEY, JSON.stringify(cfg));
  } catch {
    // ignore storage errors
  }
}

export function getConditioningAddon(ps: ProgramSession, jetlagActive: boolean): ConditioningAddon {
  if (ps.is_deload || jetlagActive) {
    return {
      drill_id: 'active_recovery_stretching',
      label: 'Hip/Thoracic Flow + Evening Stretch & Nasal Breathing',
      duration_min: '15–20 min',
      reason: 'Down-regulates stress and restores range of motion during de-load or jet-lag recovery.',
    };
  }
  if (ps.session_type === 'Power Endurance') {
    return {
      drill_id: 'climbing_core_tension',
      label: 'Core Tension + Forearm Extensor Reset',
      duration_min: '12–15 min',
      reason: 'Reinforces steep body tension and balances heavy gripping after pumped route sets.',
    };
  }
  if (ps.session_type === 'Strength') {
    return {
      drill_id: 'shoulder_scapular_stability',
      label: 'Scapular Pulls, Rotator Cuff & Push Balance',
      duration_min: '15 min',
      reason: 'Supports lock-off stability and offsets intense pulling volume.',
    };
  }
  if (ps.session_type === 'Conditioning') {
    return {
      drill_id: ps.drill_type || 'hip_thoracic_mobility',
      label: 'Dedicated Mobility & Antagonist Session',
      duration_min: '20–30 min',
      reason: 'Keeps hips, thoracic spine, elbows, and shoulders resilient between climbing blocks.',
    };
  }
  return {
    drill_id: 'forearm_antagonist_prehab',
    label: 'Forearm Extensors + Hip/Thoracic Mobility',
    duration_min: '10–15 min',
    reason: 'Pairs smoothly with low-pump ARC to protect elbows and open hips for high steps.',
  };
}

export function computeClientFingerAndJetlagStatus(input: {
  entries: OfflineEntry[];
  travelMode: TravelModeConfig;
  targetDate: string;
}): { jetlag: JetLagStatus; finger: FingerPriorityStatus } {
  const { entries, travelMode, targetDate } = input;
  const refDate = targetDate.slice(0, 10);

  // 1. Jet-Lag 7-day window (ignore corrupted/intermediate years < 2020)
  // Priority 1: Explicit user arrival date is authoritative and never overridden by travel_log entries.
  const candidates: Array<{ date: string; source: string }> = [];
  let hasExplicitArrival = false;
  if (travelMode.international_arrival_date) {
    const arrClean = travelMode.international_arrival_date.slice(0, 10);
    const yr = Number(arrClean.slice(0, 4));
    if (/^\d{4}-\d{2}-\d{2}$/.test(arrClean) && yr >= 2020 && yr <= 2100) {
      hasExplicitArrival = true;
      if (arrClean <= refDate) {
        candidates.push({ date: arrClean, source: 'travel_mode' });
      }
    }
  }
  if (!hasExplicitArrival) {
    const jetlagRe = /\bjet[- ]?lag\b/i;
    for (const e of entries) {
      if (e.type !== 'climbing' || !e.date || e.date > refDate) continue;
      if (e.location_style === 'Recovery / Travel' || jetlagRe.test(e.notes || '')) {
        candidates.push({ date: e.date.slice(0, 10), source: 'travel_log' });
      }
    }
  }

  let jetlag: JetLagStatus = {
    active: false,
    arrival_date: null,
    day_index: null,
    days_remaining: 0,
    phase: 'none',
    source: null,
    summary: 'No active jet-lag recovery window.',
    guidance: 'Normal circadian readiness rules apply.',
  };
  if (candidates.length > 0) {
    candidates.sort((a, b) => a.date.localeCompare(b.date));
    const latest = candidates[candidates.length - 1];
    const elapsed = daysBetweenIso(latest.date, refDate);
    if (elapsed >= 0 && elapsed < 7) {
      const dayIdx = elapsed + 1;
      const daysRem = 7 - elapsed;
      const phase: 'acute' | 'realigning' = dayIdx <= 3 ? 'acute' : 'realigning';
      jetlag = {
        active: true,
        arrival_date: latest.date,
        day_index: dayIdx,
        days_remaining: daysRem,
        phase,
        source: latest.source,
        summary: `Jet-Lag Recovery Day ${dayIdx}/7 (${daysRem}d remaining · landed ${latest.date})`,
        guidance:
          phase === 'acute'
            ? 'Days 1–3 (Acute): Avoid deep-pump Double Laps / max 4×4s. Keep P1 crisp low-volume finger pulls (RIR 2–3), easy aerobic movement, and evening stretch.'
            : 'Days 4–7 (Realigning): Trim Power Endurance volume by 1 set, enforce full 10–12m rests, and avoid back-to-back high-pump days.',
      };
    }
  }

  // 2. Finger detraining guard (>7 days)
  const directDates = entries
    .filter((e) => e.type === 'finger' && e.protocol_type !== 'rest_skip' && e.date && e.date <= refDate)
    .map((e) => e.date.slice(0, 10))
    .sort();
  const subEvents = entries
    .filter(
      (e): e is Extract<OfflineEntry, { type: 'climbing' }> =>
        e.type === 'climbing' &&
        Boolean(e.date) &&
        e.date <= refDate &&
        (FINGER_SUBSTITUTE_DRILLS.has(e.drill_type) ||
          (e.session_type === 'Strength' && ['MoonBoard', 'Spray Wall', 'Boulder'].includes(e.rope_mode || '')))
    )
    .map((e) => ({ date: e.date.slice(0, 10), drill: e.drill_type }))
    .sort((a, b) => a.date.localeCompare(b.date));

  const lastDirect = directDates.length > 0 ? directDates[directDates.length - 1] : null;
  const daysDirect = lastDirect ? daysBetweenIso(lastDirect, refDate) : null;
  const lastSub = subEvents.length > 0 ? subEvents[subEvents.length - 1] : null;
  const daysSub = lastSub ? daysBetweenIso(lastSub.date, refDate) : null;

  const effCandidates = [daysDirect, daysSub].filter((v): v is number => v !== null);
  const effDays = effCandidates.length > 0 ? Math.min(...effCandidates) : null;

  let finger: FingerPriorityStatus;
  if (effDays === null) {
    finger = {
      status: 'overdue',
      last_direct_date: null,
      days_since_direct: null,
      last_substitute_date: null,
      last_substitute_drill: null,
      days_since_substitute: null,
      effective_days_since: null,
      headline: 'No finger or board stimulus logged yet — schedule P1 Finger Pickups.',
      action: 'Start with 3×3–4 @ 10mm Half Crimp (RIR 2) while fresh, or a crisp MoonBoard session.',
    };
  } else if (effDays > 7) {
    finger = {
      status: 'overdue',
      last_direct_date: lastDirect,
      days_since_direct: daysDirect,
      last_substitute_date: lastSub?.date ?? null,
      last_substitute_drill: lastSub?.drill ?? null,
      days_since_substitute: daysSub,
      effective_days_since: effDays,
      headline: `Finger Detraining Alert: ${effDays}d since last finger/board stimulus (>7d limit).`,
      action: 'Make 10mm Finger Pickups (or MoonBoard / small-edge limit bouldering substitute) Priority 1 while fresh.',
    };
  } else if (effDays >= 6) {
    finger = {
      status: 'due_soon',
      last_direct_date: lastDirect,
      days_since_direct: daysDirect,
      last_substitute_date: lastSub?.date ?? null,
      last_substitute_drill: lastSub?.drill ?? null,
      days_since_substitute: daysSub,
      effective_days_since: effDays,
      headline: `7-day finger retention window closing (${effDays}d since last stimulus).`,
      action: 'Keep your next Finger Pickup block (or MoonBoard substitute) as Priority 1 so strength stays sharp.',
    };
  } else {
    finger = {
      status: 'on_track',
      last_direct_date: lastDirect,
      days_since_direct: daysDirect,
      last_substitute_date: lastSub?.date ?? null,
      last_substitute_drill: lastSub?.drill ?? null,
      days_since_substitute: daysSub,
      effective_days_since: effDays,
      headline: `Finger strength stimulus fresh (${effDays}d ago).`,
      action: 'Stay on your planned rotation—avoid doubling up heavy finger days.',
    };
  }

  return { jetlag, finger };
}

export function buildSessionPriorityStack(
  ps: ProgramSession,
  fingerPriority: FingerPriorityStatus,
  jetlag: JetLagStatus,
  isNextSession: boolean
): PriorityStackItem[] {
  const urgentFinger = fingerPriority.status === 'due_soon' || fingerPriority.status === 'overdue';
  const includeP1Finger = Boolean(ps.include_finger) || (urgentFinger && isNextSession);
  const addon = getConditioningAddon(ps, jetlag.active);

  const stack: PriorityStackItem[] = [];
  if (includeP1Finger) {
    let detail =
      ps.finger_prescription ||
      '10mm Half-Crimp Pickups 3×3–4 @ RIR 2 (3.5–4m rest), OR substitute 6–8 crisp MoonBoard / limit edge tries.';
    if (jetlag.phase === 'acute') {
      detail = 'Jet-lag cap: keep crisp low volume (2–3×3 @ RIR 2–3, 3.5–4m rest) while fresh.';
    }
    stack.push({
      tier: 'P1',
      role: 'Must-Do Anchor',
      label: urgentFinger ? 'Finger Strength Retention (>7d Guard)' : 'Fresh Finger Anchor',
      detail,
      urgent: fingerPriority.status === 'overdue',
      drill_id: 'pickup_block',
    });
    stack.push({
      tier: 'P2',
      role: 'Primary Climb',
      label: `${ps.session_type} · ${ps.drill_type.replace(/_/g, ' ')}`,
      detail: ps.prescription_summary,
      urgent: false,
      drill_id: ps.drill_type,
    });
  } else {
    let note = ps.prescription_summary;
    if (jetlag.phase === 'acute' && ps.session_type === 'Power Endurance') {
      note = `Jet-Lag Day ${jetlag.day_index}/7: Cap pump & swap heavy Double Laps for easy climbing. (${note})`;
    } else if (jetlag.phase === 'realigning' && ps.session_type === 'Power Endurance') {
      note = `Jet-Lag Day ${jetlag.day_index}/7: Trim 1 set & keep full 10–12m rests. (${note})`;
    }
    stack.push({
      tier: 'P1',
      role: 'Must-Do Anchor',
      label: `${ps.session_type} Primary Quality Target`,
      detail: note,
      urgent: false,
      drill_id: ps.drill_type,
    });
    stack.push({
      tier: 'P2',
      role: 'Technique & Dose Guard',
      label: ps.technique_cue || 'Smooth Pacing & Full Rests',
      detail: ps.stop_rule || 'Stop early if form drops rather than shortening rests.',
      urgent: false,
      drill_id: null,
    });
  }

  stack.push({
    tier: 'P3',
    role: 'Conditioning / Mobility',
    label: `${addon.label} (${addon.duration_min})`,
    detail: addon.reason,
    urgent: false,
    drill_id: addon.drill_id,
  });
  return stack;
}

export function recommendTravelSwaps(
  ps: ProgramSession,
  travelMode: TravelModeConfig,
  fingerPriority: FingerPriorityStatus,
  jetlag: JetLagStatus
): TravelSwapOption[] {
  const eq = travelMode.equipment;
  const swaps: TravelSwapOption[] = [];
  const fingerUrgent = fingerPriority.status === 'due_soon' || fingerPriority.status === 'overdue';

  if (ps.session_type === 'Endurance') {
    const needsSprayOrAuto =
      ['arc', 'continuous_endurance', 'moves_300'].includes(ps.drill_type) &&
      !(eq.spray_wall || eq.auto_belay);
    if (needsSprayOrAuto || !travelMode.enabled) {
      if (eq.boulder_wall) {
        swaps.push({
          id: `${ps.id}-swap-updown`,
          label: 'Up-Down Easy Boulder Loops (ARC Substitute)',
          session_type: 'Endurance',
          drill_type: 'continuous_endurance',
          rope_mode: 'Boulder',
          dose_summary:
            'Pick 3–4 easy V0–V2 boulders; climb up & downclimb 60–90s on / 30–40s walk-off for 2 × 15–18 min (8m rest), keeping Pump ≤ 3–4/10.',
          why_it_fits:
            'Gives the same forearm aerobic blood-flow stimulus when no Spray Wall or Auto-Belay is available.',
          preserves_finger_stimulus: false,
        });
        swaps.push({
          id: `${ps.id}-swap-traverse`,
          label: 'Perimeter Boulder Traverse Circles',
          session_type: 'Endurance',
          drill_type: 'endurance_circles',
          rope_mode: 'Traverse',
          dose_summary: '4–5 × 5 min continuous easy horizontal loops, 2m rest, quiet feet & Pump ≤ 3–4/10.',
          why_it_fits: 'Works on almost any gym wall with zero partner or auto-belay required.',
          preserves_finger_stimulus: false,
        });
      }
      if (eq.rope_lead_or_tr) {
        swaps.push({
          id: `${ps.id}-swap-mileage`,
          label: 'Easy Single-Pitch Route Mileage',
          session_type: 'Endurance',
          drill_type: 'easy_mileage',
          rope_mode: 'Lead',
          dose_summary: '5–6 relaxed single pitches 3 grades below max with 30s shakeouts, Pump ≤ 4/10.',
          why_it_fits: 'Maintains outdoor-specific clipping rhythm and pacing at a rope gym.',
          preserves_finger_stimulus: false,
        });
      }
    }
    if (!eq.boulder_wall && !eq.rope_lead_or_tr && !eq.auto_belay && !eq.spray_wall) {
      swaps.push({
        id: `${ps.id}-swap-hotel`,
        label: `${eq.portable_finger_block ? 'Portable Pickup Block P1 + ' : ''}25m Hip/Thoracic Yoga & Core Flow`,
        session_type: 'Conditioning',
        drill_type: 'hip_thoracic_mobility',
        rope_mode: 'Rest Day / Hotel',
        dose_summary: eq.portable_finger_block
          ? 'P1: 3×3 crisp 10mm pickups (RIR 2–3, 3.5m rest) · P3: 20m hip/thoracic flow + evening stretch.'
          : '20–25m dynamic hip/thoracic flow + 10m forearm extensors & slow nasal breathing.',
        why_it_fits: 'Protects finger strength & mobility when you have no gym access while traveling.',
        preserves_finger_stimulus: eq.portable_finger_block,
      });
    }
  } else if (ps.session_type === 'Power Endurance') {
    if (jetlag.phase === 'acute') {
      swaps.push({
        id: `${ps.id}-swap-jetlag-downshift`,
        label: 'Jet-Lag Recovery Downshift (Easy Loops + Stretch)',
        session_type: 'Endurance',
        drill_type: eq.rope_lead_or_tr ? 'easy_mileage' : 'continuous_endurance',
        rope_mode: eq.rope_lead_or_tr ? 'Lead' : eq.boulder_wall ? 'Boulder' : 'Rest Day / Hotel',
        dose_summary:
          'Swap heavy PE during acute jet-lag (Days 1–3) for 30–40 min easy climbing (Pump ≤ 3–4/10) + 15m evening static stretch.',
        why_it_fits: `Respects Day ${jetlag.day_index}/7 of international jet-lag recovery without digging a fatigue hole.`,
        preserves_finger_stimulus: false,
      });
    }
    if (eq.boulder_wall && (!eq.rope_lead_or_tr || !eq.spray_wall || !travelMode.enabled)) {
      swaps.push({
        id: `${ps.id}-swap-4x4`,
        label: 'Timed Boulder 4×4 (1-Min Starts)',
        session_type: 'Power Endurance',
        drill_type: 'boulder_4x4_horst',
        rope_mode: 'Boulder',
        dose_summary:
          '4 boulders 2–3 V-grades below max; 1-min starts × 4 reps, 4m full rest (trim to 3 boulders if jet-lagged).',
        why_it_fits: 'Replaces rope Double Laps cleanly at a boulder-only travel gym with zero partner needed.',
        preserves_finger_stimulus: false,
      });
      swaps.push({
        id: `${ps.id}-swap-circuit20`,
        label: '15–20 Move Linked Boulder Circuit',
        session_type: 'Power Endurance',
        drill_type: 'circuit_15_20',
        rope_mode: 'Boulder',
        dose_summary: '4 × 15–20 linked steep moves (Pump 7–8/10), strict 4m rest between sets.',
        why_it_fits: 'Simulates a sustained sport-route crux section on any steep boulder wall.',
        preserves_finger_stimulus: false,
      });
    }
    if (!eq.boulder_wall && !eq.rope_lead_or_tr) {
      swaps.push({
        id: `${ps.id}-swap-hotel-pe`,
        label: 'Hotel Core Tension + Forearm Antagonists',
        session_type: 'Conditioning',
        drill_type: 'climbing_core_tension',
        rope_mode: 'Floor / Mat',
        dose_summary:
          eq.portable_finger_block || eq.pullup_bar_or_hangboard
            ? 'Light 7:3 block/hang repeaters (2–3 sets) + 15m hollow-body & posterior-chain tension.'
            : '15m climbing core tension + 10m forearm extensors & static stretch.',
        why_it_fits: 'Keeps tension & connective tissue active with no climbing wall available.',
        preserves_finger_stimulus: eq.portable_finger_block || eq.pullup_bar_or_hangboard,
      });
    }
  } else if (ps.session_type === 'Strength') {
    if (eq.moonboard_or_system_board) {
      swaps.push({
        id: `${ps.id}-swap-board`,
        label: 'MoonBoard / System Board Strength (Finger Substitute)',
        session_type: 'Strength',
        drill_type: 'moonboard',
        rope_mode: 'MoonBoard',
        dose_summary: '6–8 crisp tries across 2–3 benchmarks, full 4–5m rests. Stop immediately when snap drops.',
        why_it_fits: 'Counts as a full high-recruitment finger stimulus when you do not have a pickup block.',
        preserves_finger_stimulus: true,
      });
    }
    if (eq.boulder_wall) {
      swaps.push({
        id: `${ps.id}-swap-limit`,
        label: 'Prepared Limit Bouldering (Small-Edge Focus)',
        session_type: 'Strength',
        drill_type: 'prepared_limit',
        rope_mode: 'Boulder',
        dose_summary: '2–3 hard 4–6 move problems on crisp edges, 8–10 total quality tries, ≥4m rest.',
        why_it_fits: 'Preserves maximum finger recruitment & steep tension on travel boulders.',
        preserves_finger_stimulus: true,
      });
    }
    if (!eq.boulder_wall && !eq.moonboard_or_system_board) {
      swaps.push({
        id: `${ps.id}-swap-hotel-str`,
        label: `${eq.portable_finger_block ? 'Portable Block Max-Recruitment + ' : ''}Scapular & Core Stability`,
        session_type: 'Conditioning',
        drill_type: 'shoulder_scapular_stability',
        rope_mode: 'Floor / Mat',
        dose_summary: eq.portable_finger_block
          ? 'P1: 3×3–4 @ 10mm pickup block (RIR 2, 4m rest) + P3: scapular pulls, cuff & push balance (15m).'
          : '3×8–10 scapular pulls/push-ups + core tension to maintain pulling readiness.',
        why_it_fits: 'Safeguards top-end strength and shoulder balance during gym-free travel.',
        preserves_finger_stimulus: eq.portable_finger_block,
      });
    }
  }

  if ((ps.include_finger || fingerUrgent) && !eq.portable_finger_block) {
    if (eq.moonboard_or_system_board && !swaps.some((s) => s.drill_type === 'moonboard')) {
      swaps.unshift({
        id: `${ps.id}-swap-finger-board`,
        label: 'Finger Maintenance via MoonBoard / System Board',
        session_type: 'Strength',
        drill_type: 'moonboard',
        rope_mode: 'MoonBoard',
        dose_summary: '6 crisp tries on 2 small-edge problems (4–5m rest) while fresh to reset your 7-day finger clock.',
        why_it_fits: 'Protects finger strength without needing a portable pickup block.',
        preserves_finger_stimulus: true,
      });
    } else if (eq.boulder_wall && !swaps.some((s) => s.preserves_finger_stimulus)) {
      swaps.unshift({
        id: `${ps.id}-swap-finger-limit`,
        label: 'Finger Maintenance via Steep Edge Boulders',
        session_type: 'Strength',
        drill_type: 'prepared_limit',
        rope_mode: 'Boulder',
        dose_summary: '4–6 crisp tries on positive small-edge problems (4m rest) before any endurance work.',
        why_it_fits: 'Resets your >7-day finger recruitment window when traveling without a pickup block.',
        preserves_finger_stimulus: true,
      });
    }
  }

  return swaps.slice(0, 3);
}
