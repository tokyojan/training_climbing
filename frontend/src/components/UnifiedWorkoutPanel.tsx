import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Dumbbell,
  Edit3,
  Flame,
  Mountain,
  Plus,
  Trash2,
  Zap,
} from 'lucide-react';
import {
  CLIMBING_METHODS_BY_TYPE,
  FINGER_EXERCISE_CATALOG,
  FEELING_STRONG_SCALE,
  findFingerMeta,
  findMethodMeta,
  localTodayIso,
} from '../lib/methodCatalog';
import {
  computeIsoWeekCode,
  loadLastVenues,
  saveLastVenue,
  type OfflineClimbingEntry,
  type OfflineEntry,
  type OfflineFingerEntry,
} from '../lib/offlineStore';
import type {
  ClimbingSession,
  ClimbingSetLog,
  FingerSession,
  ProgramSession,
  SessionPillar,
} from '../types';

export interface ClimbingBlockDraft {
  localKey: string;
  editId?: string;
  session_type: SessionPillar;
  drill_type: string;
  rope_mode: string;
  wall_angle: string;
  duration_min: number;
  sets_count: number;
  rest_min: number;
  rpe: number;
  peak_pump: number;
  session_ending: string;
  set_logs: ClimbingSetLog[];
  notes: string;
  showDetails: boolean;
}

export interface FingerBlockDraft {
  editId?: string;
  category: 'tendon_neural' | 'muscle_hypertrophy';
  protocol_type: string;
  implement: 'block' | 'hangboard';
  grip_type: OfflineFingerEntry['grip_type'];
  edge_mm: number;
  weight_kg: number;
  sets: number;
  reps: number;
  hold_sec: number;
  rest_sec: number;
  rir_left: number;
  rir_right: number;
  notes: string;
}

const WALL_ANGLES = ['Slab', 'Vertical', 'Overhang (10–30°)', 'Steep (30°+)'];
const ENDINGS = ['Completed all sets', 'Stopped while sharp', 'Ran out of time', 'Fell / Exhausted'];
const GRIP_TYPES: Array<OfflineFingerEntry['grip_type']> = [
  'half crimp',
  'open hand',
  '3-finger drag',
  'full crimp',
];

const PE_DRILLS = new Set([
  'double_laps',
  'spray_circuit',
  'routes_2x4',
  'boulder_4x4_bible',
  'boulder_4x4_horst',
  'foot_on_campus',
  'linked_boulder_circuit',
]);

function defaultOutcomeFor(drillId: string): string {
  if (drillId === 'double_laps') return '2/2 Clean';
  if (drillId.startsWith('boulder_4x4')) return '4/4 Clean';
  return 'Clean / Sent';
}

function outcomeOptionsFor(drillId: string): string[] {
  if (drillId === 'double_laps') return ['2/2 Clean', 'Fell Lap 2', 'Hung / Took', 'Fell Lap 1'];
  if (drillId.startsWith('boulder_4x4'))
    return ['4/4 Clean', '3/4 Reps', '2/4 Reps', 'Fell Early', 'Hung / Rested'];
  if (drillId === 'arc' || drillId === 'endurance_circles')
    return ['Completed', 'Easy Flow', 'Got Pumped Early'];
  return ['Clean / Sent', 'Flash / OS', 'Hung / Worked', 'Fell Early'];
}

function makeSetLogs(count: number, drillId: string, existing?: ClimbingSetLog[]): ClimbingSetLog[] {
  const out: ClimbingSetLog[] = [];
  const defOutcome = defaultOutcomeFor(drillId);
  for (let i = 1; i <= Math.max(1, Math.min(12, count)); i++) {
    const prev = existing?.[i - 1];
    out.push({
      set_num: i,
      grade: prev?.grade || '',
      outcome: prev?.outcome || defOutcome,
      comment: prev?.comment || '',
    });
  }
  return out;
}

export function createDefaultClimbingBlock(
  pillar: SessionPillar = 'Endurance',
  drillId?: string,
  ropeMode?: string
): ClimbingBlockDraft {
  const methods = CLIMBING_METHODS_BY_TYPE[pillar] || CLIMBING_METHODS_BY_TYPE.Endurance;
  const meta = (drillId && methods.find((m) => m.id === drillId)) || methods[0];
  const sets = meta.defaultSets ?? (pillar === 'Power Endurance' ? 4 : 3);
  return {
    localKey: `blk-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    session_type: pillar,
    drill_type: meta.id,
    rope_mode: ropeMode || meta.ropeModes[0] || 'Lead',
    wall_angle: pillar === 'Power Endurance' ? 'Overhang (10–30°)' : 'Vertical',
    duration_min: pillar === 'Conditioning' ? 20 : 60,
    sets_count: sets,
    rest_min: meta.defaultRestMin ?? (pillar === 'Power Endurance' ? 10 : 5),
    rpe: pillar === 'Endurance' ? 5 : pillar === 'Conditioning' ? 3 : 7,
    peak_pump: pillar === 'Endurance' ? 3 : pillar === 'Power Endurance' ? 7 : 4,
    session_ending: 'Completed all sets',
    set_logs: makeSetLogs(sets, meta.id),
    notes: '',
    showDetails: false,
  };
}

export function createDefaultFingerBlock(protoId = 'pickup_block', weightKg = 30): FingerBlockDraft {
  const meta = findFingerMeta(protoId) || FINGER_EXERCISE_CATALOG[0];
  const isMuscle = meta.category === 'muscle_hypertrophy';
  const defaults: Record<string, { sets: number; reps: number; hold: number; rest: number; edge: number }> = {
    pickup_block: { sets: 3, reps: 4, hold: 3, rest: 210, edge: 10 },
    two_arm_hang: { sets: 4, reps: 1, hold: 10, rest: 240, edge: 20 },
    submax_tendon_pulls: { sets: 10, reps: 1, hold: 10, rest: 50, edge: 20 },
    dynamic_finger_curls: { sets: 4, reps: 10, hold: 3, rest: 120, edge: 0 },
    density_hangs: { sets: 3, reps: 1, hold: 30, rest: 180, edge: 20 },
    repeaters_7_3: { sets: 4, reps: 6, hold: 7, rest: 180, edge: 20 },
  };
  const d = defaults[meta.id] || defaults.pickup_block;
  return {
    category: isMuscle ? 'muscle_hypertrophy' : 'tendon_neural',
    protocol_type: meta.id,
    implement: meta.loadMode === 'bw_plus_kg' ? 'hangboard' : 'block',
    grip_type: 'half crimp',
    edge_mm: d.edge,
    weight_kg: weightKg,
    sets: d.sets,
    reps: d.reps,
    hold_sec: d.hold,
    rest_sec: d.rest,
    rir_left: 2,
    rir_right: 2,
    notes: '',
  };
}

export interface UnifiedDayRecord {
  date: string;
  climbing: Array<OfflineClimbingEntry | ClimbingSession>;
  finger: Array<OfflineFingerEntry | FingerSession>;
}

interface UnifiedWorkoutPanelProps {
  initialDate?: string;
  initialProgramSession?: ProgramSession | null;
  onSaveBatch: (entries: Array<OfflineEntry | Record<string, unknown>>, summary: string) => Promise<void>;
  existingDayBlocks?: { climbing: string[]; finger: string[] };
  onCancelContext?: () => void;
  prefilledEdit?: { type: 'climbing'; entry: OfflineClimbingEntry | ClimbingSession } | { type: 'finger'; entry: OfflineFingerEntry | FingerSession } | null;
  contextBanner?: string | null;
  defaultFingerWeightKg?: number;
}

export const UnifiedWorkoutPanel: React.FC<UnifiedWorkoutPanelProps> = ({
  initialDate,
  initialProgramSession,
  onSaveBatch,
  existingDayBlocks,
  onCancelContext,
  prefilledEdit,
  contextBanner,
  defaultFingerWeightKg = 30,
}) => {
  const venues = useMemo(() => loadLastVenues(), []);
  const [date, setDate] = useState<string>(
    prefilledEdit?.entry.date || initialProgramSession?.date || initialDate || localTodayIso()
  );
  const [indoor, setIndoor] = useState<boolean>(true);
  const [venueName, setVenueName] = useState<string>(venues.indoor || '');
  const [feelingStrong, setFeelingStrong] = useState<number>(() => {
    const fs = prefilledEdit?.entry.feeling_strong;
    return fs && fs >= 1 && fs <= 5 ? fs : 3;
  });
  const [isDeload, setIsDeload] = useState<boolean>(
    Boolean(prefilledEdit?.entry.is_deload || initialProgramSession?.is_deload)
  );
  const [warmupOk, setWarmupOk] = useState<boolean>(
    prefilledEdit ? Boolean(prefilledEdit.entry.warmup_ok ?? true) : true
  );
  const [adherence, setAdherence] = useState<'planned' | 'modified' | 'changed' | 'extra'>('planned');
  const [saving, setSaving] = useState(false);

  const [includeFinger, setIncludeFinger] = useState<boolean>(() => {
    if (prefilledEdit) return prefilledEdit.type === 'finger';
    return Boolean(initialProgramSession?.include_finger);
  });
  const [fingerDraft, setFingerDraft] = useState<FingerBlockDraft>(() => {
    if (prefilledEdit?.type === 'finger') {
      const f = prefilledEdit.entry;
      const proto = f.protocol_type || 'pickup_block';
      const meta = findFingerMeta(proto);
      const raw = ('raw_notes' in f ? f.raw_notes : f.notes) || '';
      const impl: 'block' | 'hangboard' = raw.toLowerCase().includes('[block]')
        ? 'block'
        : meta?.loadMode === 'bw_plus_kg'
        ? 'hangboard'
        : 'block';
      const idVal = 'external_id' in f ? f.external_id : f.id;
      return {
        editId: idVal,
        category: meta?.category || 'tendon_neural',
        protocol_type: proto,
        implement: impl,
        grip_type: ((f.grip_type as OfflineFingerEntry['grip_type']) || 'half crimp'),
        edge_mm: f.edge_mm ?? 10,
        weight_kg: f.weight_kg ?? defaultFingerWeightKg,
        sets: f.sets ?? 3,
        reps: f.reps ?? 4,
        hold_sec: f.hold_sec ?? 3,
        rest_sec: f.rest_sec ?? 180,
        rir_left: f.rir_left ?? 2,
        rir_right: f.rir_right ?? 2,
        notes: raw,
      };
    }
    return createDefaultFingerBlock(
      initialProgramSession?.finger_protocol || 'pickup_block',
      initialProgramSession?.finger_weight_kg ?? defaultFingerWeightKg
    );
  });

  const [blocks, setBlocks] = useState<ClimbingBlockDraft[]>(() => {
    if (prefilledEdit?.type === 'finger') return [];
    if (prefilledEdit?.type === 'climbing') {
      const c = prefilledEdit.entry;
      const stype = (c.session_type as SessionPillar) || 'Endurance';
      const dId = c.drill_type || CLIMBING_METHODS_BY_TYPE[stype][0].id;
      const existingSets = c.set_logs || [];
      const setCount = Math.max(1, c.sets_count || existingSets.length || 3);
      const idVal = 'external_id' in c ? c.external_id : c.id;
      const rawNote = ('raw_notes' in c ? c.raw_notes : c.notes) || '';
      return [
        {
          localKey: `edit-${idVal}`,
          editId: idVal,
          session_type: stype,
          drill_type: dId,
          rope_mode: c.rope_mode || 'Lead',
          wall_angle: c.wall_angle || 'Overhang (10–30°)',
          duration_min: c.duration_min ?? 60,
          sets_count: setCount,
          rest_min: c.rest_min ?? 5,
          rpe: c.rpe ?? 7,
          peak_pump: c.peak_pump ?? 5,
          session_ending: c.session_ending || 'Completed all sets',
          set_logs: makeSetLogs(setCount, dId, existingSets),
          notes: rawNote,
          showDetails: false,
        },
      ];
    }
    if (initialProgramSession) {
      return [
        createDefaultClimbingBlock(
          initialProgramSession.session_type,
          initialProgramSession.drill_type,
          initialProgramSession.rope_mode || undefined
        ),
      ];
    }
    return [createDefaultClimbingBlock('Endurance')];
  });

  // Live Compound Overload Warning Preview
  const overloadWarning = useMemo(() => {
    const hardClimbs = blocks.filter((b) => b.session_type !== 'Conditioning');
    const hasPe = hardClimbs.some(
      (b) => b.session_type === 'Power Endurance' || PE_DRILLS.has(b.drill_type)
    );
    const hasVolOrStr = hardClimbs.some(
      (b) =>
        b.session_type === 'Strength' ||
        (b.session_type === 'Endurance' && b.duration_min * b.rpe >= 300)
    );
    const hardFinger = includeFinger && fingerDraft.protocol_type !== 'submax_tendon_pulls';
    const highRirFinger = hardFinger && Math.min(fingerDraft.rir_left, fingerDraft.rir_right) <= 1;

    const existingC = existingDayBlocks?.climbing.length || 0;
    const existingF = existingDayBlocks?.finger.length || 0;

    if ((hardFinger || existingF > 0) && hardClimbs.length + existingC >= 2) {
      return 'Triple Stack Overload (Finger + Volume + Climbing PE): Daily Battery will apply a heavy overload penalty and slower 48–72h recovery.';
    }
    if (hardClimbs.length + existingC >= 2 && (hasVolOrStr || hasPe)) {
      return 'Stacked Multi-Block Climbing Overload: Combining high volume / strength with Power Endurance heavily drains Forearm & CNS tanks.';
    }
    if (highRirFinger && hasPe) {
      return 'High-Load Finger (RIR≤1) + Power Endurance on the same day triggers a compound overload penalty.';
    }
    return null;
  }, [blocks, includeFinger, fingerDraft, existingDayBlocks]);

  const updateBlock = (key: string, patch: Partial<ClimbingBlockDraft>) => {
    setBlocks((prev) => prev.map((b) => (b.localKey === key ? { ...b, ...patch } : b)));
  };

  const handleBlockPillarChange = (key: string, pillar: SessionPillar) => {
    const def = CLIMBING_METHODS_BY_TYPE[pillar][0];
    const sets = def.defaultSets ?? (pillar === 'Power Endurance' ? 4 : 3);
    updateBlock(key, {
      session_type: pillar,
      drill_type: def.id,
      rope_mode: def.ropeModes[0] || 'Lead',
      sets_count: sets,
      rest_min: def.defaultRestMin ?? 5,
      rpe: pillar === 'Endurance' ? 5 : pillar === 'Conditioning' ? 3 : 7,
      peak_pump: pillar === 'Endurance' ? 3 : pillar === 'Power Endurance' ? 7 : 4,
      set_logs: makeSetLogs(sets, def.id),
    });
  };

  const handleBlockDrillChange = (key: string, pillar: SessionPillar, drillId: string) => {
    const meta = CLIMBING_METHODS_BY_TYPE[pillar].find((m) => m.id === drillId);
    if (!meta) return;
    const sets = meta.defaultSets ?? 3;
    updateBlock(key, {
      drill_type: drillId,
      rope_mode: meta.ropeModes[0] || 'Lead',
      sets_count: sets,
      rest_min: meta.defaultRestMin ?? 5,
      set_logs: makeSetLogs(sets, drillId),
    });
  };

  const handleSelectFingerProto = (protoId: string) => {
    const meta = findFingerMeta(protoId);
    if (!meta) return;
    const fresh = createDefaultFingerBlock(protoId, fingerDraft.weight_kg);
    setFingerDraft((prev) => ({
      ...fresh,
      editId: prev.editId,
      notes: prev.notes,
      grip_type: prev.grip_type,
      weight_kg: prev.weight_kg,
    }));
  };

  const handleSubmit = async () => {
    if (!includeFinger && blocks.length === 0) return;
    setSaving(true);
    try {
      saveLastVenue(indoor, venueName);
      const groupId = `grp-${Date.now()}`;
      const wkCode = computeIsoWeekCode(date);
      const nowIso = new Date().toISOString();
      const locStyle = venueName.trim()
        ? `${indoor ? 'Gym' : 'Crag'}: ${venueName.trim()}`
        : indoor
        ? 'Indoor Gym'
        : 'Outdoor Crag';

      const payload: Array<OfflineEntry> = [];

      if (includeFinger) {
        const implTag =
          fingerDraft.protocol_type === 'repeaters_7_3'
            ? fingerDraft.implement === 'block'
              ? '[block] '
              : '[hangboard] '
            : '';
        payload.push({
          id: fingerDraft.editId || `f-${Date.now()}`,
          session_group_id: groupId,
          type: 'finger',
          date,
          week_code: wkCode,
          protocol_type: fingerDraft.protocol_type,
          implement: fingerDraft.implement,
          grip_type: fingerDraft.grip_type,
          edge_mm: fingerDraft.edge_mm,
          sets: fingerDraft.sets,
          reps: fingerDraft.reps,
          weight_kg: fingerDraft.weight_kg,
          hold_sec: fingerDraft.hold_sec,
          rest_sec: fingerDraft.rest_sec,
          rir_left: fingerDraft.rir_left,
          rir_right: fingerDraft.rir_right,
          feeling_strong: feelingStrong,
          sleep_ok: null,
          is_deload: isDeload,
          warmup_ok: warmupOk,
          adherence_status: adherence,
          completed: true,
          notes: `${implTag}${fingerDraft.notes}`.trim(),
          created_at: nowIso,
        });
      }

      blocks.forEach((b, idx) => {
        const gradesSummary = b.set_logs
          .filter((s) => s.grade || s.outcome)
          .map((s) => `S${s.set_num}: ${s.grade || '—'} (${s.outcome})`)
          .join(' · ');
        payload.push({
          id: b.editId || `c-${Date.now()}-${idx}`,
          session_group_id: groupId,
          type: 'climbing',
          date,
          week_code: wkCode,
          session_type: b.session_type,
          drill_type: b.drill_type,
          rope_mode: b.rope_mode,
          wall_angle: b.wall_angle,
          session_ending: b.session_ending,
          location_style: locStyle,
          venue_name: venueName.trim(),
          indoor,
          duration_min: b.duration_min,
          sets_count: b.sets_count,
          rest_min: b.rest_min,
          rpe: b.rpe,
          peak_pump: b.peak_pump,
          feeling_strong: feelingStrong,
          sleep_ok: null,
          is_deload: isDeload,
          warmup_ok: warmupOk,
          technique_cue: '',
          adherence_status: blocks.length > 1 ? 'modified' : adherence,
          deviation_reason: blocks.length > 1 ? 'Combined multi-block session' : '',
          arc_minutes: b.drill_type === 'arc' ? b.duration_min : null,
          green_circuit_max_hold: null,
          grades_summary: gradesSummary,
          set_logs: b.set_logs,
          notes: b.notes.trim(),
          created_at: nowIso,
        });
      });

      const summary = [
        includeFinger ? 'Finger' : null,
        ...blocks.map((b) => b.session_type),
      ]
        .filter(Boolean)
        .join(' + ');

      await onSaveBatch(payload, summary);
    } finally {
      setSaving(false);
    }
  };

  const fingerCatalogInCat = FINGER_EXERCISE_CATALOG.filter(
    (e) => e.category === fingerDraft.category
  );
  const activeFingerMeta = findFingerMeta(fingerDraft.protocol_type);
  const totalBlocks = (includeFinger ? 1 : 0) + blocks.length;

  return (
    <div className="space-y-4">
      {(contextBanner || prefilledEdit) && (
        <div className="flex items-center justify-between gap-2 rounded-xl border border-amber-500/40 bg-amber-500/15 px-3 py-2 text-xs text-amber-200">
          <span>
            {prefilledEdit
              ? `Editing saved ${prefilledEdit.type} block (${date}) — save to update in place.`
              : contextBanner}
          </span>
          {onCancelContext && (
            <button
              type="button"
              onClick={onCancelContext}
              className="rounded-lg bg-slate-900 px-2 py-1 text-[11px] text-slate-200"
            >
              Cancel
            </button>
          )}
        </div>
      )}

      {existingDayBlocks && (existingDayBlocks.finger.length > 0 || existingDayBlocks.climbing.length > 0) && (
        <div className="rounded-xl border border-cyan-500/30 bg-cyan-500/10 p-3 text-xs text-cyan-100">
          <div className="font-semibold">Already logged on {date}:</div>
          <ul className="mt-1 list-disc space-y-0.5 pl-4 text-[11px] text-cyan-200/90">
            {existingDayBlocks.finger.map((t, i) => (
              <li key={`ef-${i}`}>Finger: {t}</li>
            ))}
            {existingDayBlocks.climbing.map((t, i) => (
              <li key={`ec-${i}`}>Climbing: {t}</li>
            ))}
          </ul>
        </div>
      )}

      {/* 1. Shared Session Header */}
      <div className="space-y-3 rounded-2xl border border-slate-800 bg-[#111827] p-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label className="mb-1 block text-[11px] font-medium text-slate-400">Session Date</label>
            <input
              type="date"
              value={date}
              onChange={(e) => setDate(e.target.value)}
              className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
            />
          </div>
          <div>
            <div className="mb-1 flex items-center justify-between text-[11px] font-medium text-slate-400">
              <span>Venue</span>
              <div className="flex gap-1">
                <button
                  type="button"
                  onClick={() => setIndoor(true)}
                  className={`rounded px-1.5 py-0.5 text-[10px] ${
                    indoor ? 'bg-emerald-500/20 text-emerald-300' : 'text-slate-500'
                  }`}
                >
                  Indoor
                </button>
                <button
                  type="button"
                  onClick={() => setIndoor(false)}
                  className={`rounded px-1.5 py-0.5 text-[10px] ${
                    !indoor ? 'bg-amber-500/20 text-amber-300' : 'text-slate-500'
                  }`}
                >
                  Outdoor
                </button>
              </div>
            </div>
            <input
              type="text"
              value={venueName}
              onChange={(e) => setVenueName(e.target.value)}
              placeholder={indoor ? 'Gym name' : 'Crag / sector name'}
              className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white placeholder:text-slate-600"
            />
          </div>
        </div>

        {/* Shared Feeling Strong (1–5) */}
        <div>
          <div className="flex justify-between text-xs">
            <span className="font-medium text-slate-300">Feeling Strong (1–5)</span>
            <span className="font-bold text-emerald-300">
              {feelingStrong}/5 · {FEELING_STRONG_SCALE.find((f) => f.level === feelingStrong)?.label}
            </span>
          </div>
          <div className="mt-1.5 grid grid-cols-5 gap-1.5">
            {FEELING_STRONG_SCALE.map((f) => (
              <button
                key={f.level}
                type="button"
                onClick={() => setFeelingStrong(f.level)}
                className={`rounded-xl border py-2 text-xs font-bold transition ${
                  feelingStrong === f.level
                    ? f.level >= 4
                      ? 'border-emerald-400 bg-emerald-500/20 text-emerald-200'
                      : f.level === 3
                      ? 'border-cyan-400 bg-cyan-500/20 text-cyan-200'
                      : 'border-amber-400 bg-amber-500/20 text-amber-200'
                    : 'border-slate-800 bg-slate-950 text-slate-400'
                }`}
              >
                <div>{f.level}</div>
                <div className="text-[9px] font-normal">{f.label}</div>
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-xs">
          <button
            type="button"
            onClick={() => setWarmupOk((w) => !w)}
            className={`rounded-lg border px-2.5 py-1 font-medium ${
              warmupOk
                ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                : 'border-slate-700 bg-slate-950 text-slate-400'
            }`}
          >
            {warmupOk ? '✓ Warmup Done' : 'Short Warmup'}
          </button>
          <button
            type="button"
            onClick={() => setIsDeload((d) => !d)}
            className={`rounded-lg border px-2.5 py-1 font-medium ${
              isDeload
                ? 'border-cyan-500/40 bg-cyan-500/15 text-cyan-200'
                : 'border-slate-700 bg-slate-950 text-slate-400'
            }`}
          >
            {isDeload ? '✓ De-load Week' : 'Normal Week'}
          </button>
          <select
            value={adherence}
            onChange={(e) => setAdherence(e.target.value as typeof adherence)}
            className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1 text-xs text-slate-200"
          >
            <option value="planned">As Planned</option>
            <option value="modified">Modified Dose</option>
            <option value="changed">Changed Exercise</option>
            <option value="extra">Extra Session</option>
          </select>
        </div>
      </div>

      {/* 2. Optional Finger Block */}
      {!includeFinger ? (
        <button
          type="button"
          onClick={() => setIncludeFinger(true)}
          className="flex w-full items-center justify-center gap-2 rounded-2xl border border-dashed border-amber-500/40 bg-amber-500/5 py-3 text-xs font-semibold text-amber-200 hover:bg-amber-500/10"
        >
          <Dumbbell className="h-4 w-4" />
          + Add Finger Block to This Session
        </button>
      ) : (
        <div className="space-y-3 rounded-2xl border border-amber-500/35 bg-[#111827] p-4">
          <div className="flex items-center justify-between">
            <span className="flex items-center gap-2 text-sm font-semibold text-amber-300">
              <Dumbbell className="h-4 w-4" />
              Finger Block
            </span>
            {totalBlocks > 1 && (
              <button
                type="button"
                onClick={() => setIncludeFinger(false)}
                className="flex items-center gap-1 rounded-lg bg-slate-900 px-2 py-1 text-[11px] text-rose-300 hover:bg-slate-800"
              >
                <Trash2 className="h-3 w-3" /> Remove
              </button>
            )}
          </div>

          {/* 2-Category Selector */}
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => {
                const first = FINGER_EXERCISE_CATALOG.find((e) => e.category === 'tendon_neural');
                if (first) handleSelectFingerProto(first.id);
              }}
              className={`flex items-center justify-center gap-1.5 rounded-xl border py-2 text-xs font-semibold ${
                fingerDraft.category === 'tendon_neural'
                  ? 'border-amber-400 bg-amber-500/20 text-amber-200'
                  : 'border-slate-800 bg-slate-950 text-slate-400'
              }`}
            >
              <Zap className="h-3.5 w-3.5" /> Tendon &amp; Neural
            </button>
            <button
              type="button"
              onClick={() => {
                const first = FINGER_EXERCISE_CATALOG.find((e) => e.category === 'muscle_hypertrophy');
                if (first) handleSelectFingerProto(first.id);
              }}
              className={`flex items-center justify-center gap-1.5 rounded-xl border py-2 text-xs font-semibold ${
                fingerDraft.category === 'muscle_hypertrophy'
                  ? 'border-rose-400 bg-rose-500/20 text-rose-200'
                  : 'border-slate-800 bg-slate-950 text-slate-400'
              }`}
            >
              <Flame className="h-3.5 w-3.5" /> Forearm Muscle
            </button>
          </div>

          {/* 3 Elite Protocol Pills */}
          <div className="flex flex-wrap gap-1.5">
            {fingerCatalogInCat.map((ex) => (
              <button
                key={ex.id}
                type="button"
                onClick={() => handleSelectFingerProto(ex.id)}
                className={`rounded-lg border px-2.5 py-1.5 text-[11px] font-medium ${
                  fingerDraft.protocol_type === ex.id
                    ? 'border-amber-400/70 bg-amber-500/15 text-white'
                    : 'border-slate-800 bg-slate-950 text-slate-400'
                }`}
              >
                {ex.label.split(' (')[0]}
              </button>
            ))}
          </div>

          {activeFingerMeta && (
            <div className="rounded-lg border border-slate-800 bg-slate-950/70 px-2.5 py-1.5 text-[11px] text-slate-300">
              <strong className="text-white">{activeFingerMeta.quickSpec.dose}</strong> ·{' '}
              {activeFingerMeta.quickSpec.targetLoad}
            </div>
          )}

          {fingerDraft.protocol_type === 'repeaters_7_3' && (
            <div className="flex gap-2 text-xs">
              <button
                type="button"
                onClick={() => setFingerDraft((p) => ({ ...p, implement: 'block' }))}
                className={`flex-1 rounded-lg border py-1.5 font-medium ${
                  fingerDraft.implement === 'block'
                    ? 'border-amber-400 bg-amber-500/20 text-amber-200'
                    : 'border-slate-800 bg-slate-950 text-slate-400'
                }`}
              >
                Pickup Block
              </button>
              <button
                type="button"
                onClick={() => setFingerDraft((p) => ({ ...p, implement: 'hangboard' }))}
                className={`flex-1 rounded-lg border py-1.5 font-medium ${
                  fingerDraft.implement === 'hangboard'
                    ? 'border-amber-400 bg-amber-500/20 text-amber-200'
                    : 'border-slate-800 bg-slate-950 text-slate-400'
                }`}
              >
                Hangboard
              </button>
            </div>
          )}

          <div className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
            <div>
              <label className="mb-1 block text-[10px] text-slate-400">Weight (kg)</label>
              <input
                type="number"
                step="0.5"
                value={fingerDraft.weight_kg}
                onChange={(e) => setFingerDraft((p) => ({ ...p, weight_kg: Number(e.target.value) || 0 }))}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-white"
              />
            </div>
            <div>
              <label className="mb-1 block text-[10px] text-slate-400">Sets × Reps</label>
              <div className="flex gap-1">
                <input
                  type="number"
                  min={1}
                  max={20}
                  value={fingerDraft.sets}
                  onChange={(e) => setFingerDraft((p) => ({ ...p, sets: Math.max(1, Number(e.target.value) || 1) }))}
                  className="w-1/2 rounded-lg border border-slate-700 bg-slate-950 px-2 py-2 text-white"
                />
                <input
                  type="number"
                  min={1}
                  max={30}
                  value={fingerDraft.reps}
                  onChange={(e) => setFingerDraft((p) => ({ ...p, reps: Math.max(1, Number(e.target.value) || 1) }))}
                  className="w-1/2 rounded-lg border border-slate-700 bg-slate-950 px-2 py-2 text-white"
                />
              </div>
            </div>
            <div>
              <label className="mb-1 block text-[10px] text-slate-400">Edge (mm)</label>
              <input
                type="number"
                value={fingerDraft.edge_mm}
                onChange={(e) => setFingerDraft((p) => ({ ...p, edge_mm: Math.max(0, Number(e.target.value) || 0) }))}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-white"
              />
            </div>
            <div>
              <label className="mb-1 block text-[10px] text-slate-400">Grip</label>
              <select
                value={fingerDraft.grip_type}
                onChange={(e) =>
                  setFingerDraft((p) => ({
                    ...p,
                    grip_type: e.target.value as OfflineFingerEntry['grip_type'],
                  }))
                }
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2 py-2 text-white"
              >
                {GRIP_TYPES.map((g) => (
                  <option key={g} value={g}>{g}</option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
            <div>
              <label className="mb-1 block text-[10px] text-slate-400">Hold / Tempo (s)</label>
              <input
                type="number"
                value={fingerDraft.hold_sec}
                onChange={(e) => setFingerDraft((p) => ({ ...p, hold_sec: Number(e.target.value) || 0 }))}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-white"
              />
            </div>
            <div>
              <label className="mb-1 block text-[10px] text-slate-400">Rest (s)</label>
              <input
                type="number"
                value={fingerDraft.rest_sec}
                onChange={(e) => setFingerDraft((p) => ({ ...p, rest_sec: Number(e.target.value) || 0 }))}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-white"
              />
            </div>
            <div>
              <label className="mb-1 block text-[10px] text-slate-400">Left RIR</label>
              <select
                value={fingerDraft.rir_left}
                onChange={(e) => setFingerDraft((p) => ({ ...p, rir_left: Number(e.target.value) }))}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-white"
              >
                {[0, 0.5, 1, 2, 3, 4].map((v) => <option key={v} value={v}>{v} RIR</option>)}
              </select>
            </div>
            <div>
              <label className="mb-1 block text-[10px] text-slate-400">Right RIR</label>
              <select
                value={fingerDraft.rir_right}
                onChange={(e) => setFingerDraft((p) => ({ ...p, rir_right: Number(e.target.value) }))}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-white"
              >
                {[0, 0.5, 1, 2, 3, 4].map((v) => <option key={v} value={v}>{v} RIR</option>)}
              </select>
            </div>
          </div>
        </div>
      )}

      {/* 3. Multi-Block Climbing List */}
      {blocks.map((blk, idx) => {
        const methods = CLIMBING_METHODS_BY_TYPE[blk.session_type] || [];
        const meta = findMethodMeta(blk.drill_type);
        const outcomes = outcomeOptionsFor(blk.drill_type);
        return (
          <div key={blk.localKey} className="space-y-3 rounded-2xl border border-emerald-500/30 bg-[#111827] p-4">
            <div className="flex items-center justify-between">
              <span className="flex items-center gap-2 text-sm font-semibold text-emerald-300">
                <Mountain className="h-4 w-4" />
                Climbing Block {blocks.length > 1 ? idx + 1 : ''}
              </span>
              {totalBlocks > 1 && (
                <button
                  type="button"
                  onClick={() => setBlocks((prev) => prev.filter((b) => b.localKey !== blk.localKey))}
                  className="flex items-center gap-1 rounded-lg bg-slate-900 px-2 py-1 text-[11px] text-rose-300 hover:bg-slate-800"
                >
                  <Trash2 className="h-3 w-3" /> Remove
                </button>
              )}
            </div>

            {/* Pillar Selector */}
            <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
              {(['Endurance', 'Power Endurance', 'Strength', 'Conditioning'] as SessionPillar[]).map(
                (p) => (
                  <button
                    key={p}
                    type="button"
                    onClick={() => handleBlockPillarChange(blk.localKey, p)}
                    className={`rounded-xl border py-2 text-xs font-semibold transition ${
                      blk.session_type === p
                        ? 'border-emerald-400 bg-emerald-500/20 text-emerald-200'
                        : 'border-slate-800 bg-slate-950 text-slate-400'
                    }`}
                  >
                    {p}
                  </button>
                )
              )}
            </div>

            {/* Drill + Details Toggle */}
            <div className="flex gap-2">
              <select
                value={blk.drill_type}
                onChange={(e) => handleBlockDrillChange(blk.localKey, blk.session_type, e.target.value)}
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-white"
              >
                {methods.map((m) => (
                  <option key={m.id} value={m.id}>{m.label}</option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => updateBlock(blk.localKey, { showDetails: !blk.showDetails })}
                className="flex shrink-0 items-center gap-1 rounded-xl border border-slate-700 bg-slate-900 px-2.5 text-xs text-cyan-300"
              >
                <BookOpen className="h-3.5 w-3.5" />
                {blk.showDetails ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
              </button>
            </div>

            {blk.showDetails && meta && (
              <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-3 text-[11px] text-slate-300">
                <div className="font-semibold text-white">{meta.doseHint}</div>
                <div className="mt-1">{meta.details.summary}</div>
              </div>
            )}

            <div className="grid grid-cols-2 gap-2 text-xs sm:grid-cols-4">
              <div>
                <label className="mb-1 block text-[10px] text-slate-400">Mode</label>
                <select
                  value={blk.rope_mode}
                  onChange={(e) => updateBlock(blk.localKey, { rope_mode: e.target.value })}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-white"
                >
                  {(meta?.ropeModes || ['Lead', 'Top Rope', 'Spray Wall', 'Boulder']).map((rm) => (
                    <option key={rm} value={rm}>{rm}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-[10px] text-slate-400">Wall Angle</label>
                <select
                  value={blk.wall_angle}
                  onChange={(e) => updateBlock(blk.localKey, { wall_angle: e.target.value })}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-white"
                >
                  {WALL_ANGLES.map((a) => <option key={a} value={a}>{a}</option>)}
                </select>
              </div>
              <div>
                <label className="mb-1 block text-[10px] text-slate-400">Minutes</label>
                <input
                  type="number"
                  min={5}
                  max={240}
                  value={blk.duration_min}
                  onChange={(e) => updateBlock(blk.localKey, { duration_min: Math.max(5, Number(e.target.value) || 5) })}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-white"
                />
              </div>
              <div>
                <label className="mb-1 block text-[10px] text-slate-400">Rest (min)</label>
                <input
                  type="number"
                  min={0}
                  max={60}
                  value={blk.rest_min}
                  onChange={(e) => updateBlock(blk.localKey, { rest_min: Math.max(0, Number(e.target.value) || 0) })}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-white"
                />
              </div>
            </div>

            {/* Sets Table */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between text-[11px] text-slate-400">
                <span>Sets ({blk.sets_count})</span>
                <div className="flex gap-1">
                  <button
                    type="button"
                    onClick={() => {
                      const next = Math.max(1, blk.sets_count - 1);
                      updateBlock(blk.localKey, {
                        sets_count: next,
                        set_logs: makeSetLogs(next, blk.drill_type, blk.set_logs),
                      });
                    }}
                    className="rounded border border-slate-700 px-2 py-0.5 text-slate-300"
                  >
                    −
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      const next = Math.min(12, blk.sets_count + 1);
                      updateBlock(blk.localKey, {
                        sets_count: next,
                        set_logs: makeSetLogs(next, blk.drill_type, blk.set_logs),
                      });
                    }}
                    className="rounded border border-slate-700 px-2 py-0.5 text-slate-300"
                  >
                    + Set
                  </button>
                </div>
              </div>
              {blk.set_logs.map((sl, si) => (
                <div key={sl.set_num} className="grid grid-cols-12 gap-1.5 text-xs">
                  <span className="col-span-1 flex items-center text-[11px] font-semibold text-slate-500">
                    S{sl.set_num}
                  </span>
                  <input
                    type="text"
                    value={sl.grade}
                    onChange={(e) => {
                      const next = blk.set_logs.map((row, rIdx) =>
                        rIdx === si ? { ...row, grade: e.target.value } : row
                      );
                      updateBlock(blk.localKey, { set_logs: next });
                    }}
                    placeholder="Grade"
                    className="col-span-3 rounded-lg border border-slate-800 bg-slate-950 px-2 py-1 text-white"
                  />
                  <select
                    value={sl.outcome}
                    onChange={(e) => {
                      const next = blk.set_logs.map((row, rIdx) =>
                        rIdx === si ? { ...row, outcome: e.target.value } : row
                      );
                      updateBlock(blk.localKey, { set_logs: next });
                    }}
                    className="col-span-4 rounded-lg border border-slate-800 bg-slate-950 px-1.5 py-1 text-white"
                  >
                    {outcomes.map((o) => <option key={o} value={o}>{o}</option>)}
                  </select>
                  <input
                    type="text"
                    value={sl.comment || ''}
                    onChange={(e) => {
                      const next = blk.set_logs.map((row, rIdx) =>
                        rIdx === si ? { ...row, comment: e.target.value } : row
                      );
                      updateBlock(blk.localKey, { set_logs: next });
                    }}
                    placeholder="Note"
                    className="col-span-4 rounded-lg border border-slate-800 bg-slate-950 px-2 py-1 text-slate-200 placeholder:text-slate-600"
                  />
                </div>
              ))}
            </div>

            {/* RPE / Peak Pump / Ending */}
            <div className="grid grid-cols-3 gap-2 text-xs">
              <div>
                <label className="mb-1 block text-[10px] text-slate-400">RPE ({blk.rpe}/10)</label>
                <input
                  type="range"
                  min={1}
                  max={10}
                  value={blk.rpe}
                  onChange={(e) => updateBlock(blk.localKey, { rpe: Number(e.target.value) })}
                  className="w-full accent-emerald-400"
                />
              </div>
              <div>
                <label className="mb-1 block text-[10px] text-slate-400">Pump ({blk.peak_pump}/10)</label>
                <input
                  type="range"
                  min={1}
                  max={10}
                  value={blk.peak_pump}
                  onChange={(e) => updateBlock(blk.localKey, { peak_pump: Number(e.target.value) })}
                  className="w-full accent-amber-400"
                />
              </div>
              <div>
                <label className="mb-1 block text-[10px] text-slate-400">How it ended</label>
                <select
                  value={blk.session_ending}
                  onChange={(e) => updateBlock(blk.localKey, { session_ending: e.target.value })}
                  className="w-full rounded-lg border border-slate-700 bg-slate-950 px-1.5 py-1.5 text-[11px] text-white"
                >
                  {ENDINGS.map((end) => <option key={end} value={end}>{end}</option>)}
                </select>
              </div>
            </div>
          </div>
        );
      })}

      {/* Add Another Climbing Block Button */}
      <button
        type="button"
        onClick={() =>
          setBlocks((prev) => [
            ...prev,
            createDefaultClimbingBlock(prev.length > 0 ? 'Power Endurance' : 'Endurance'),
          ])
        }
        className="flex w-full items-center justify-center gap-2 rounded-2xl border border-dashed border-emerald-500/40 bg-emerald-500/5 py-3 text-xs font-semibold text-emerald-200 hover:bg-emerald-500/10"
      >
        <Plus className="h-4 w-4" />
        + Add Climbing Block (e.g. Heavy Volume + 4×4 PE)
      </button>

      {/* Overload Warning */}
      {overloadWarning && (
        <div className="flex items-start gap-2.5 rounded-xl border border-rose-500/40 bg-rose-500/15 p-3 text-xs text-rose-100">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-rose-300" />
          <span>{overloadWarning}</span>
        </div>
      )}

      {/* Single Save Action */}
      <button
        type="button"
        disabled={saving || totalBlocks === 0}
        onClick={handleSubmit}
        className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-2xl bg-emerald-500 py-3 text-sm font-bold text-slate-950 hover:bg-emerald-400 disabled:opacity-50"
      >
        <CheckCircle2 className="h-4 w-4" />
        {saving
          ? 'Saving Session...'
          : prefilledEdit
          ? 'Update Saved Block'
          : `Save Workout Session (${totalBlocks} block${totalBlocks === 1 ? '' : 's'})`}
      </button>
    </div>
  );
};

interface GroupedDayHistoryProps {
  days: UnifiedDayRecord[];
  onAddBlockForDay: (day: UnifiedDayRecord) => void;
  onEditClimbing: (c: OfflineClimbingEntry | ClimbingSession) => void;
  onEditFinger: (f: OfflineFingerEntry | FingerSession) => void;
  onDeleteBlock?: (id: string) => void;
}

export const GroupedDayHistory: React.FC<GroupedDayHistoryProps> = ({
  days,
  onAddBlockForDay,
  onEditClimbing,
  onEditFinger,
  onDeleteBlock,
}) => {
  const [confirmDeleteKey, setConfirmDeleteKey] = useState<string | null>(null);
  if (days.length === 0) {
    return (
      <div className="rounded-2xl border border-slate-800 bg-[#111827] p-6 text-center text-xs text-slate-400">
        No sessions logged yet. Start your first unified Workout Session!
      </div>
    );
  }
  return (
    <div className="space-y-3">
      {days.map((day) => (
        <div
          key={day.date}
          className="space-y-2 rounded-2xl border border-slate-800 bg-[#111827] p-3.5 text-xs"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800/70 pb-2">
            <div className="font-semibold text-white">
              {day.date}{' '}
              <span className="ml-1 text-[11px] font-normal text-slate-400">
                ({day.finger.length + day.climbing.length} block
                {day.finger.length + day.climbing.length === 1 ? '' : 's'})
              </span>
            </div>
            <button
              type="button"
              onClick={() => onAddBlockForDay(day)}
              className="flex items-center gap-1 rounded-lg border border-emerald-500/40 bg-emerald-500/15 px-2.5 py-1 text-[11px] font-semibold text-emerald-200 hover:bg-emerald-500/25"
            >
              <Plus className="h-3 w-3" /> Add Block
            </button>
          </div>
          {day.finger.map((f) => {
            const key = 'external_id' in f ? f.external_id : f.id;
            const meta = findFingerMeta(f.protocol_type);
            return (
              <div
                key={key}
                className="flex items-center justify-between gap-2 rounded-xl border border-amber-500/20 bg-amber-500/5 px-3 py-2"
              >
                <div>
                  <span className="rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-amber-300">
                    FINGER
                  </span>{' '}
                  <span className="font-medium text-white">{meta?.label || f.protocol_type}</span>
                  <div className="mt-0.5 text-[11px] text-slate-400">
                    {f.edge_mm ? `${f.edge_mm}mm · ` : ''}
                    {f.sets && f.reps ? `${f.sets}×${f.reps}` : '—'} @ {f.weight_kg ?? '—'} kg
                    {f.rir_left != null ? ` · RIR ${f.rir_left}/${f.rir_right ?? f.rir_left}` : ''}
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => onEditFinger(f)}
                    className="flex items-center gap-1 rounded-lg bg-slate-900 px-2 py-1 text-[11px] text-slate-200 hover:bg-slate-800"
                  >
                    <Edit3 className="h-3 w-3" /> Edit
                  </button>
                  {onDeleteBlock &&
                    (confirmDeleteKey === key ? (
                      <button
                        type="button"
                        onClick={() => {
                          onDeleteBlock(key);
                          setConfirmDeleteKey(null);
                        }}
                        className="rounded-lg bg-rose-600 px-2 py-1 text-[10px] font-bold text-white"
                      >
                        Confirm
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          setConfirmDeleteKey(key);
                          setTimeout(() => setConfirmDeleteKey((cur) => (cur === key ? null : cur)), 3500);
                        }}
                        title="Delete block"
                        className="rounded-lg bg-slate-900 p-1.5 text-slate-400 hover:text-rose-400"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    ))}
                </div>
              </div>
            );
          })}
          {day.climbing.map((c) => {
            const key = 'external_id' in c ? c.external_id : c.id;
            const meta = c.drill_type ? findMethodMeta(c.drill_type) : undefined;
            return (
              <div
                key={key}
                className="flex items-center justify-between gap-2 rounded-xl border border-emerald-500/20 bg-emerald-500/5 px-3 py-2"
              >
                <div className="min-w-0">
                  <span className="rounded bg-emerald-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-300">
                    {c.session_type || 'Climbing'}
                  </span>{' '}
                  <span className="font-medium text-white">
                    {meta?.label || c.drill_type || 'Session'}
                  </span>
                  <div className="mt-0.5 truncate text-[11px] text-slate-400">
                    {c.duration_min ?? '—'}m · RPE {c.rpe ?? '—'} · Pump {c.peak_pump ?? '—'}
                    {c.grades_summary ? ` · ${c.grades_summary}` : ''}
                  </div>
                </div>
                <div className="flex shrink-0 items-center gap-1.5">
                  <button
                    type="button"
                    onClick={() => onEditClimbing(c)}
                    className="flex items-center gap-1 rounded-lg bg-slate-900 px-2 py-1 text-[11px] text-slate-200 hover:bg-slate-800"
                  >
                    <Edit3 className="h-3 w-3" /> Edit
                  </button>
                  {onDeleteBlock &&
                    (confirmDeleteKey === key ? (
                      <button
                        type="button"
                        onClick={() => {
                          onDeleteBlock(key);
                          setConfirmDeleteKey(null);
                        }}
                        className="rounded-lg bg-rose-600 px-2 py-1 text-[10px] font-bold text-white"
                      >
                        Confirm
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => {
                          setConfirmDeleteKey(key);
                          setTimeout(() => setConfirmDeleteKey((cur) => (cur === key ? null : cur)), 3500);
                        }}
                        title="Delete block"
                        className="rounded-lg bg-slate-900 p-1.5 text-slate-400 hover:text-rose-400"
                      >
                        <Trash2 className="h-3 w-3" />
                      </button>
                    ))}
                </div>
              </div>
            );
          })}
        </div>
      ))}
    </div>
  );
};
