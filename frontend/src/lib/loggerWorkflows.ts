import type { ClimbingSetLog, SessionPillar } from '../types';
import { getMethodSetConfig, type MethodSetConfig } from './methodCatalog';
import {
  computeIsoWeekCode,
  type OfflineClimbingEntry,
  type OfflineFingerEntry,
} from './offlineStore';

export type LoggerTab = 'climbing' | 'finger' | 'history';
export type AdherenceStatus = 'planned' | 'modified' | 'changed' | 'extra';

export interface ClimbingFormState {
  date: string;
  sessionType: SessionPillar;
  drillId: string;
  ropeMode: string;
  wallAngle: string;
  sessionEnding: string;
  indoor: boolean;
  venueName: string;
  durationMin: number;
  setsCount: number;
  restMin: number;
  setLogs: ClimbingSetLog[];
  rpe: number;
  pump: number;
  feelingStrong: number;
  sleepOk: boolean | null;
  isDeload: boolean;
  warmupOk: boolean;
  techniqueCue: string;
  adherence: AdherenceStatus;
  changedMode: boolean;
  deviationReason: string;
  notes: string;
}

export interface FingerFormState {
  date: string;
  protocolType: string;
  gripType: OfflineFingerEntry['grip_type'];
  edgeMm: number;
  weightKg: number;
  sets: number;
  reps: number;
  holdSec: number;
  restSec: number;
  rirLeft: number;
  rirRight: number;
  feelingStrong: number;
  sleepOk: boolean | null;
  isDeload: boolean;
  warmupOk: boolean;
  adherence: AdherenceStatus;
  notes: string;
}

export function createEmptySetLog(
  setNum: number,
  cfg: MethodSetConfig,
  prev?: ClimbingSetLog
): ClimbingSetLog {
  return {
    set_num: setNum,
    grade: prev?.grade || '',
    secondary_grade: cfg.secondaryGradeLabel ? prev?.secondary_grade || '' : undefined,
    outcome: cfg.outcomes[0] || '',
    duration_min: cfg.hasDurationMin ? prev?.duration_min ?? cfg.defaultDurationMin ?? 20 : undefined,
    max_hold: cfg.hasMaxHold ? null : undefined,
    moves: cfg.hasMoves ? cfg.defaultMoves ?? 100 : undefined,
    tries: cfg.hasTries ? 2 : undefined,
    comment: '',
  };
}

export function resizeSetLogs(
  prev: ClimbingSetLog[],
  targetCount: number,
  cfg: MethodSetConfig
): ClimbingSetLog[] {
  const safeCount = Math.max(1, Math.min(20, Math.round(targetCount) || 1));
  return Array.from({ length: safeCount }, (_, i) => {
    const existing = prev[i];
    if (existing) {
      return {
        ...existing,
        set_num: i + 1,
        secondary_grade: cfg.secondaryGradeLabel ? existing.secondary_grade || '' : undefined,
        outcome:
          existing.outcome && cfg.outcomes.includes(existing.outcome)
            ? existing.outcome
            : cfg.outcomes[0] || existing.outcome || '',
        duration_min: cfg.hasDurationMin
          ? existing.duration_min ?? cfg.defaultDurationMin ?? 20
          : undefined,
        max_hold: cfg.hasMaxHold ? existing.max_hold ?? null : undefined,
        moves: cfg.hasMoves ? existing.moves ?? cfg.defaultMoves ?? 100 : undefined,
        tries: cfg.hasTries ? existing.tries ?? 2 : undefined,
      };
    }
    const seed = prev[prev.length - 1];
    return createEmptySetLog(i + 1, cfg, seed);
  });
}

export function summarizeSetLogs(logs: ClimbingSetLog[]): string {
  const parts: string[] = [];
  for (const s of logs) {
    const g = s.secondary_grade ? `${s.grade} / ${s.secondary_grade}` : s.grade;
    if (g && s.outcome) parts.push(`S${s.set_num}: ${g} (${s.outcome})`);
    else if (g) parts.push(`S${s.set_num}: ${g}`);
    else if (s.outcome) parts.push(`S${s.set_num}: ${s.outcome}`);
  }
  return parts.join(' · ');
}

/**
 * Convert a saved climbing log entry into editable form state while preserving session-level notes.
 */
export function climbingEntryToFormState(
  entry: OfflineClimbingEntry,
  fallbackRestMin = 8
): ClimbingFormState {
  const cfg = getMethodSetConfig(entry.drill_type);
  const isOut =
    entry.indoor === false || Boolean(entry.location_style?.toLowerCase().includes('outdoor'));
  const venueName =
    entry.venue_name ||
    (!['Gym', 'Outdoor Crag', 'Indoor Gym', entry.rope_mode].includes(entry.location_style)
      ? entry.location_style
      : '');
  const loadedCount = entry.set_logs?.length || entry.sets_count || cfg.defaultCount;

  const setLogs: ClimbingSetLog[] =
    entry.set_logs && entry.set_logs.length > 0
      ? entry.set_logs.map((s, idx) => ({ ...s, set_num: idx + 1 }))
      : [
          {
            set_num: 1,
            grade: entry.grades_summary || '',
            outcome: cfg.outcomes[0] || '',
            duration_min:
              cfg.hasDurationMin && entry.arc_minutes && loadedCount
                ? Math.round(entry.arc_minutes / loadedCount)
                : cfg.hasDurationMin
                ? cfg.defaultDurationMin ?? 20
                : undefined,
            max_hold: cfg.hasMaxHold ? entry.green_circuit_max_hold ?? null : undefined,
            comment: '',
          },
          ...Array.from({ length: Math.max(0, loadedCount - 1) }, (_, idx) =>
            createEmptySetLog(idx + 2, cfg)
          ),
        ];

  const adherence: AdherenceStatus = entry.adherence_status || 'planned';

  return {
    date: entry.date,
    sessionType: entry.session_type,
    drillId: entry.drill_type,
    ropeMode: entry.rope_mode,
    wallAngle: entry.wall_angle,
    sessionEnding: entry.session_ending,
    indoor: !isOut,
    venueName,
    durationMin: entry.duration_min,
    setsCount: loadedCount,
    restMin: entry.rest_min !== null ? entry.rest_min : fallbackRestMin,
    setLogs,
    rpe: entry.rpe,
    pump: entry.peak_pump,
    feelingStrong: entry.feeling_strong,
    sleepOk: entry.sleep_ok,
    isDeload: entry.is_deload,
    warmupOk: entry.warmup_ok,
    techniqueCue: entry.technique_cue || 'No specific cue',
    adherence,
    changedMode: adherence === 'changed',
    deviationReason: entry.deviation_reason || '',
    notes: entry.notes || '',
  };
}

/**
 * Build a normalized OfflineClimbingEntry from the climbing form state.
 */
export function buildClimbingEntryFromForm(
  form: ClimbingFormState,
  opts: {
    editingId?: string | null;
    prevEntry?: OfflineClimbingEntry | null;
    watchSleepScore?: number | null;
    showSetsRest: boolean;
    activeSetConfig: MethodSetConfig;
    nowMs?: number;
  }
): OfflineClimbingEntry {
  const cleanSets = form.setLogs.map((s, idx) => ({
    ...s,
    set_num: idx + 1,
    grade: s.grade.trim(),
    secondary_grade: s.secondary_grade?.trim(),
    comment: s.comment.trim(),
  }));

  const setDurs = cleanSets
    .map((s) => s.duration_min)
    .filter((v): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0);
  const arcTotal =
    opts.activeSetConfig.hasDurationMin && setDurs.length > 0
      ? Math.round(setDurs.reduce((a, b) => a + b, 0) * 10) / 10
      : null;

  const setHolds = cleanSets
    .map((s) => s.max_hold)
    .filter((v): v is number => typeof v === 'number' && Number.isFinite(v) && v > 0);
  const derivedMaxHold = setHolds.length > 0 ? Math.max(...setHolds) : null;
  const derivedGrades = summarizeSetLogs(cleanSets);

  const trimmedVenue = form.venueName.trim();
  const venueLabel = trimmedVenue
    ? `${form.indoor ? 'Gym' : 'Crag'}: ${trimmedVenue}`
    : form.indoor
    ? 'Indoor Gym'
    : 'Outdoor Crag';

  const nowIso = new Date(opts.nowMs ?? Date.now()).toISOString();

  return {
    id: opts.editingId || `c-${opts.nowMs ?? Date.now()}`,
    type: 'climbing',
    date: form.date,
    week_code: computeIsoWeekCode(form.date),
    session_type: form.sessionType,
    drill_type: form.drillId,
    rope_mode: form.ropeMode,
    wall_angle: form.wallAngle,
    session_ending: form.sessionEnding,
    location_style: venueLabel,
    venue_name: trimmedVenue,
    indoor: form.indoor,
    duration_min: form.durationMin,
    sets_count: cleanSets.length,
    rest_min: opts.showSetsRest ? form.restMin : null,
    rpe: form.rpe,
    peak_pump: form.pump,
    feeling_strong: form.feelingStrong,
    sleep_ok: form.sleepOk,
    watch_sleep_score: opts.watchSleepScore ?? null,
    is_deload: form.isDeload,
    warmup_ok: form.warmupOk,
    technique_cue: form.techniqueCue === 'No specific cue' ? '' : form.techniqueCue,
    adherence_status: form.changedMode ? 'changed' : form.adherence,
    deviation_reason: form.changedMode ? form.deviationReason : '',
    arc_minutes: arcTotal,
    green_circuit_max_hold: derivedMaxHold,
    grades_summary: derivedGrades,
    set_logs: cleanSets,
    notes: form.notes.trim(),
    synced: false,
    created_at: opts.prevEntry?.created_at || nowIso,
    updated_at: opts.editingId ? nowIso : undefined,
  };
}

/**
 * Convert a saved finger entry into editable form state with isolated adherence.
 */
export function fingerEntryToFormState(entry: OfflineFingerEntry): FingerFormState {
  return {
    date: entry.date,
    protocolType: entry.protocol_type,
    gripType: entry.grip_type,
    edgeMm: entry.edge_mm,
    weightKg: entry.weight_kg,
    sets: entry.sets,
    reps: entry.reps,
    holdSec: entry.hold_sec,
    restSec: entry.rest_sec,
    rirLeft: entry.rir_left ?? 1,
    rirRight: entry.rir_right ?? 1,
    feelingStrong: entry.feeling_strong,
    sleepOk: entry.sleep_ok,
    isDeload: entry.is_deload,
    warmupOk: entry.warmup_ok,
    adherence: entry.adherence_status || 'planned',
    notes: entry.notes || '',
  };
}

/**
 * Build an OfflineFingerEntry strictly from finger state so climbing adherence never leaks into finger logs.
 */
export function buildFingerEntryFromForm(
  form: FingerFormState,
  opts: {
    completedSets: boolean[];
    editingId?: string | null;
    prevEntry?: OfflineFingerEntry | null;
    watchSleepScore?: number | null;
    nowMs?: number;
  }
): OfflineFingerEntry {
  const doneCount = opts.completedSets.filter(Boolean).length;
  const isCompleted = doneCount === 0 || doneCount === opts.completedSets.length;
  const rawNote = form.notes.trim();
  const partialMsg = !isCompleted ? `${doneCount}/${form.sets} sets completed` : '';
  const finalNotes =
    partialMsg && !rawNote.includes('sets completed')
      ? rawNote
        ? `${partialMsg}. ${rawNote}`
        : partialMsg
      : rawNote;

  const nowIso = new Date(opts.nowMs ?? Date.now()).toISOString();

  return {
    id: opts.editingId || `f-${opts.nowMs ?? Date.now()}`,
    type: 'finger',
    date: form.date,
    week_code: computeIsoWeekCode(form.date),
    protocol_type: form.protocolType,
    grip_type: form.gripType,
    edge_mm: form.edgeMm,
    sets: form.sets,
    reps: form.reps,
    weight_kg: form.weightKg,
    hold_sec: form.holdSec,
    rest_sec: form.restSec,
    rir_left: form.rirLeft,
    rir_right: form.rirRight,
    feeling_strong: form.feelingStrong,
    sleep_ok: form.sleepOk,
    watch_sleep_score: opts.watchSleepScore ?? null,
    is_deload: form.isDeload,
    warmup_ok: form.warmupOk,
    adherence_status: form.adherence,
    completed: isCompleted,
    notes: finalNotes,
    synced: false,
    created_at: opts.prevEntry?.created_at || nowIso,
    updated_at: opts.editingId ? nowIso : undefined,
  };
}

/**
 * Scope "Do Different" state updates to the active workout tab so climbing and finger adherence stay isolated.
 */
export function applyDoDifferentForTab(
  tab: LoggerTab,
  state: {
    cAdherence: AdherenceStatus;
    cChangedMode: boolean;
    fAdherence: AdherenceStatus;
  }
): {
  cAdherence: AdherenceStatus;
  cChangedMode: boolean;
  fAdherence: AdherenceStatus;
} {
  if (tab === 'finger') {
    return {
      ...state,
      fAdherence: 'changed',
    };
  }
  if (tab === 'climbing') {
    return {
      ...state,
      cAdherence: 'changed',
      cChangedMode: true,
    };
  }
  return { ...state };
}

/**
 * Build a minimal week deload toggle payload so existing week notes and dates are preserved server-side.
 */
export function buildWeekDeloadTogglePayload(
  weekCode: string,
  currentIsDeload: number
): { week_code: string; is_deload: number } {
  return {
    week_code: weekCode,
    is_deload: currentIsDeload ? 0 : 1,
  };
}
