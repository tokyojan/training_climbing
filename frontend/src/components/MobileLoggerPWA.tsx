import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  BookOpen,
  CalendarCheck2,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Clock,
  Dumbbell,
  FolderDown,
  Moon,
  Mountain,
  Pause,
  Play,
  RotateCcw,
  Share2,
  Shuffle,
  Trash2,
  UploadCloud,
} from 'lucide-react';
import { api } from '../lib/api';
import {
  CLIMBING_METHODS_BY_TYPE,
  FEELING_STRONG_SCALE,
  findFingerMeta,
  findMethodMeta,
  findOfflineSuggestionForDate,
  FINGER_EXERCISE_CATALOG,
  loadOfflineProgram,
  saveOfflineProgram,
  TECHNIQUE_CUES,
} from '../lib/methodCatalog';
import {
  addOfflineEntry,
  computeIsoWeekCode,
  deleteOfflineEntry,
  exportAndShareEntries,
  loadOfflineEntries,
  markAllSynced,
  PUMP_SCALE_REF,
  type OfflineEntry,
  type OfflineFingerEntry,
} from '../lib/offlineStore';
import type { DailyHealthRow, ProgramSession, ProgramWeek, SessionPillar } from '../types';

interface MobileLoggerPWAProps {
  isStandalonePwa: boolean;
  onDirectSaved?: () => Promise<void>;
  preselectedProgramSession?: ProgramSession | null;
}

function playBeep() {
  try {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    const ctx = new AudioCtx();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(880, ctx.currentTime);
    gain.gain.setValueAtTime(0.15, ctx.currentTime);
    osc.connect(gain);
    gain.connect(ctx.destination);
    osc.start();
    osc.stop(ctx.currentTime + 0.25);
  } catch {
    // ignore
  }
}

function todayIso(): string {
  const now = new Date();
  const offsetMs = now.getTimezoneOffset() * 60000;
  return new Date(now.getTime() - offsetMs).toISOString().slice(0, 10);
}

export const MobileLoggerPWA: React.FC<MobileLoggerPWAProps> = ({
  isStandalonePwa,
  onDirectSaved,
  preselectedProgramSession,
}) => {
  const [tab, setTab] = useState<'climbing' | 'finger' | 'history'>('climbing');
  const [entries, setEntries] = useState<OfflineEntry[]>(() => loadOfflineEntries());
  const [programWeeks, setProgramWeeks] = useState<ProgramWeek[]>(() => loadOfflineProgram());
  const [healthByDate, setHealthByDate] = useState<Record<string, DailyHealthRow>>({});
  const [toast, setToast] = useState<string | null>(null);

  const lastFinger = entries.find((e): e is OfflineFingerEntry => e.type === 'finger');

  // Finger State
  const [fDate, setFDate] = useState(todayIso);
  const [fProto, setFProto] = useState<string>(lastFinger?.protocol_type || 'pickup_block');
  const [fGrip, setFGrip] = useState<OfflineFingerEntry['grip_type']>(
    lastFinger?.grip_type || 'half crimp'
  );
  const [fEdge, setFEdge] = useState<number>(lastFinger?.edge_mm ?? 10);
  const [fWeight, setFWeight] = useState<number>(lastFinger?.weight_kg ?? 20);
  const [fSets, setFSets] = useState<number>(lastFinger?.sets ?? 3);
  const [fReps, setFReps] = useState<number>(lastFinger?.reps ?? 4);
  const [fHoldSec, setFHoldSec] = useState<number>(lastFinger?.hold_sec ?? 3);
  const [fRestSec, setFRestSec] = useState<number>(lastFinger?.rest_sec ?? 180);
  const [completedSets, setCompletedSets] = useState<boolean[]>(() =>
    Array(lastFinger?.sets ?? 3).fill(false)
  );
  const [fRirL, setFRirL] = useState<number>(1);
  const [fRirR, setFRirR] = useState<number>(1);
  const [fFeelingStrong, setFFeelingStrong] = useState<number>(3);
  const [fSleepOk, setFSleepOk] = useState<boolean | null>(true);
  const [fIsDeload, setFIsDeload] = useState<boolean>(false);
  const [fWarmupOk, setFWarmupOk] = useState<boolean>(true);
  const [fNotes, setFNotes] = useState<string>('');
  const [showFingerDetails, setShowFingerDetails] = useState<boolean>(false);

  // Rest Countdown Timer
  const [timerSec, setTimerSec] = useState<number>(0);
  const [timerRunning, setTimerRunning] = useState<boolean>(false);
  const timerRef = useRef<number | null>(null);

  // Climbing State
  const [cDate, setCDate] = useState(todayIso);
  const [cType, setCType] = useState<SessionPillar>('Endurance');
  const [cDrill, setCDrill] = useState<string>('arc');
  const [cRopeMode, setCRopeMode] = useState<string>('Auto-Belay');
  const [cWallAngle, setCWallAngle] = useState<string>('Vertical / Slab');
  const [cSessionEnding, setCSessionEnding] = useState<string>('Completed all sets');
  const [cLocation, setCLocation] = useState<string>('Gym');
  const [cDuration, setCDuration] = useState<number>(60);
  const [cArcSets, setCArcSets] = useState<number>(2);
  const [cArcMinPerSet, setCArcMinPerSet] = useState<number>(24);
  const [cSetsCount, setCSetsCount] = useState<number>(3);
  const [cRestMin, setCRestMin] = useState<number>(9);
  const [cGreenHold, setCGreenHold] = useState<string>('');
  const [cGrades, setCGrades] = useState<string>('');
  const [cRpe, setCRpe] = useState<number>(7);
  const [cPump, setCPump] = useState<number>(5);
  const [cFeelingStrong, setCFeelingStrong] = useState<number>(3);
  const [cSleepOk, setCSleepOk] = useState<boolean | null>(true);
  const [cIsDeload, setCIsDeload] = useState<boolean>(false);
  const [cWarmupOk, setCWarmupOk] = useState<boolean>(true);
  const [cTechniqueCue, setCTechniqueCue] = useState<string>('No specific cue');
  const [cAdherence, setCAdherence] = useState<'planned' | 'modified' | 'changed' | 'extra'>('planned');
  const [cChangedMode, setCChangedMode] = useState<boolean>(false);
  const [cDeviationReason, setCDeviationReason] = useState<string>('');
  const [cNotes, setCNotes] = useState<string>('');
  const [showMethodDetails, setShowMethodDetails] = useState<boolean>(false);

  // Load live program & Watch sleep scores when running locally on Mac
  useEffect(() => {
    if (!isStandalonePwa) {
      api
        .getProgram()
        .then((p) => {
          if (p.weeks && p.weeks.length > 0) {
            setProgramWeeks(p.weeks);
            saveOfflineProgram(p.weeks);
          }
        })
        .catch(() => {});

      api
        .getHealthTrends()
        .then((res) => {
          const map: Record<string, DailyHealthRow> = {};
          for (const row of res.series) {
            map[row.date] = row;
          }
          setHealthByDate(map);
        })
        .catch(() => {});
    }
  }, [isStandalonePwa]);

  useEffect(() => {
    setCompletedSets((prev) => {
      if (prev.length === fSets) return prev;
      return Array.from({ length: fSets }, (_, i) => prev[i] || false);
    });
  }, [fSets]);

  useEffect(() => {
    if (!timerRunning) {
      if (timerRef.current) window.clearInterval(timerRef.current);
      return;
    }
    timerRef.current = window.setInterval(() => {
      setTimerSec((prev) => {
        if (prev <= 1) {
          setTimerRunning(false);
          playBeep();
          return 0;
        }
        return prev - 1;
      });
    }, 1000);
    return () => {
      if (timerRef.current) window.clearInterval(timerRef.current);
    };
  }, [timerRunning]);

  const availableMethods = CLIMBING_METHODS_BY_TYPE[cType] || CLIMBING_METHODS_BY_TYPE.Endurance;
  const activeMethodMeta = useMemo(
    () => availableMethods.find((m) => m.id === cDrill) || availableMethods[0],
    [availableMethods, cDrill]
  );
  const activeFingerMeta = useMemo(
    () => findFingerMeta(fProto) || FINGER_EXERCISE_CATALOG[0],
    [fProto]
  );

  const handleSelectSessionType = (newType: SessionPillar) => {
    setCType(newType);
    const first = CLIMBING_METHODS_BY_TYPE[newType][0];
    setCDrill(first.id);
    setCRopeMode(first.ropeModes[0] || 'Lead');
    if (first.defaultSets) setCSetsCount(first.defaultSets);
    if (first.defaultRestMin) setCRestMin(first.defaultRestMin);
    setShowMethodDetails(false);
  };

  const handleSelectDrill = (drillId: string) => {
    setCDrill(drillId);
    const meta = findMethodMeta(drillId);
    if (meta) {
      if (!meta.ropeModes.includes(cRopeMode)) {
        setCRopeMode(meta.ropeModes[0] || 'Lead');
      }
      if (meta.defaultSets) setCSetsCount(meta.defaultSets);
      if (meta.defaultRestMin) setCRestMin(meta.defaultRestMin);
    }
    setShowMethodDetails(false);
  };

  const activeDate = tab === 'finger' ? fDate : cDate;
  const suggestion = useMemo(
    () => findOfflineSuggestionForDate(programWeeks, activeDate),
    [programWeeks, activeDate]
  );
  const activeWatchDay = healthByDate[activeDate] || null;

  const applyProgramSession = (ps: ProgramSession) => {
    setCDate(ps.date);
    setFDate(ps.date);
    setCType(ps.session_type);
    const meta = findMethodMeta(ps.drill_type);
    const resolvedDrill = meta ? ps.drill_type : CLIMBING_METHODS_BY_TYPE[ps.session_type][0].id;
    setCDrill(resolvedDrill);
    setCRopeMode(ps.rope_mode || meta?.ropeModes[0] || 'Lead');
    setCIsDeload(Boolean(ps.is_deload));
    setFIsDeload(Boolean(ps.is_deload));
    if (ps.technique_cue) setCTechniqueCue(ps.technique_cue);
    if (meta?.defaultSets) setCSetsCount(meta.defaultSets);
    if (meta?.defaultRestMin) setCRestMin(meta.defaultRestMin);
    setCAdherence('planned');
    setCChangedMode(false);
    setCDeviationReason('');

    if (ps.include_finger) {
      if (ps.finger_protocol) setFProto(ps.finger_protocol);
      if (ps.finger_edge_mm) setFEdge(ps.finger_edge_mm);
      if (ps.finger_sets) setFSets(ps.finger_sets);
      if (ps.finger_reps) setFReps(ps.finger_reps);
      if (ps.finger_weight_kg) setFWeight(ps.finger_weight_kg);
    }
    showToast(`Loaded ${ps.weekday} plan (${ps.session_type} · ${meta?.label || ps.drill_type})`);
  };

  useEffect(() => {
    if (preselectedProgramSession) {
      applyProgramSession(preselectedProgramSession);
    }
  }, [preselectedProgramSession]);

  const toggleSet = (idx: number) => {
    setCompletedSets((prev) => {
      const next = [...prev];
      next[idx] = !next[idx];
      if (next[idx]) {
        setTimerSec(fRestSec);
        setTimerRunning(true);
      }
      return next;
    });
  };

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 3500);
  };

  const handleSaveFinger = async () => {
    const watchScore = healthByDate[fDate]?.sleep_score ?? null;
    const entry: OfflineFingerEntry = {
      id: `f-${Date.now()}`,
      type: 'finger',
      date: fDate,
      week_code: computeIsoWeekCode(fDate),
      protocol_type: fProto,
      grip_type: fGrip,
      edge_mm: fEdge,
      sets: fSets,
      reps: fReps,
      weight_kg: fWeight,
      hold_sec: fHoldSec,
      rest_sec: fRestSec,
      rir_left: fRirL,
      rir_right: fRirR,
      feeling_strong: fFeelingStrong,
      sleep_ok: fSleepOk,
      watch_sleep_score: watchScore,
      is_deload: fIsDeload,
      warmup_ok: fWarmupOk,
      adherence_status: cAdherence,
      completed: completedSets.some(Boolean) || true,
      notes: fNotes.trim(),
      synced: false,
      created_at: new Date().toISOString(),
    };
    const updated = addOfflineEntry(entry);
    setEntries(updated);
    setFNotes('');
    setCompletedSets(Array(fSets).fill(false));

    if (!isStandalonePwa) {
      try {
        await api.createFinger(entry as unknown as Record<string, unknown>);
        setEntries(markAllSynced());
        if (onDirectSaved) await onDirectSaved();
        showToast('Finger workout saved to Mac database!');
        return;
      } catch {
        // fallback offline
      }
    }
    showToast('Saved offline on phone! Tap "Sync to Mac" when ready.');
  };

  const handleSaveClimbing = async () => {
    const arcTotal = activeMethodMeta.showArcSets ? cArcSets * cArcMinPerSet : null;
    const watchScore = healthByDate[cDate]?.sleep_score ?? null;
    const entry: OfflineEntry = {
      id: `c-${Date.now()}`,
      type: 'climbing',
      date: cDate,
      week_code: computeIsoWeekCode(cDate),
      session_type: cType,
      drill_type: cDrill,
      rope_mode: cRopeMode,
      wall_angle: cWallAngle,
      session_ending: cSessionEnding,
      location_style: cLocation.trim() || cRopeMode,
      duration_min: cDuration,
      sets_count: activeMethodMeta.showSetsRest ? cSetsCount : null,
      rest_min: activeMethodMeta.showSetsRest ? cRestMin : null,
      rpe: cRpe,
      peak_pump: cPump,
      feeling_strong: cFeelingStrong,
      sleep_ok: cSleepOk,
      watch_sleep_score: watchScore,
      is_deload: cIsDeload,
      warmup_ok: cWarmupOk,
      technique_cue: cTechniqueCue === 'No specific cue' ? '' : cTechniqueCue,
      adherence_status: cChangedMode ? 'changed' : cAdherence,
      deviation_reason: cChangedMode ? cDeviationReason : '',
      arc_minutes: arcTotal,
      green_circuit_max_hold: cGreenHold ? Number(cGreenHold) : null,
      grades_summary: cGrades.trim(),
      notes: cNotes.trim(),
      synced: false,
      created_at: new Date().toISOString(),
    };
    const updated = addOfflineEntry(entry);
    setEntries(updated);
    setCNotes('');
    setCGreenHold('');

    if (!isStandalonePwa) {
      try {
        await api.createClimbing(entry as unknown as Record<string, unknown>);
        setEntries(markAllSynced());
        if (onDirectSaved) await onDirectSaved();
        showToast('Climbing workout saved to Mac database!');
        return;
      } catch {
        // fallback offline
      }
    }
    showToast('Saved offline on phone! Tap "Sync to Mac" when ready.');
  };

  const handleShareToMac = async () => {
    if (entries.length === 0) {
      showToast('No logged sessions yet to export.');
      return;
    }
    try {
      const mode = await exportAndShareEntries(entries);
      setEntries(markAllSynced());
      showToast(
        mode === 'shared'
          ? 'Save the file to iCloud Drive → training_tracker/inbox'
          : 'Downloaded gym-log JSON! Drop into data/inbox/ on your Mac.'
      );
    } catch (e) {
      showToast(`Export cancelled or failed: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const handleImportProgramFile = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    try {
      const txt = await files[0].text();
      const parsed = JSON.parse(txt);
      const weeks = Array.isArray(parsed) ? parsed : parsed.weeks;
      if (Array.isArray(weeks) && weeks.length > 0) {
        setProgramWeeks(weeks);
        saveOfflineProgram(weeks);
        showToast(`Imported ${weeks.length} program weeks onto this phone!`);
      }
    } catch {
      showToast('Invalid program JSON file.');
    }
  };

  const unsyncedCount = entries.filter((e) => !e.synced).length;
  const pumpInfo = PUMP_SCALE_REF.find((p) => p.level === cPump);

  const fmtTimer = (sec: number) => {
    const m = Math.floor(sec / 60);
    const s = sec % 60;
    return `${m}:${String(s).padStart(2, '0')}`;
  };

  const feelingButtonStyle = (lvl: number, activeVal: number) => {
    const active = lvl === activeVal;
    if (!active) return 'bg-slate-900 text-slate-400 border-slate-800';
    if (lvl === 1) return 'bg-rose-600 text-white border-rose-500';
    if (lvl === 2) return 'bg-amber-500 text-slate-950 border-amber-400';
    if (lvl === 3) return 'bg-slate-600 text-white border-slate-400';
    if (lvl === 4) return 'bg-cyan-500 text-slate-950 border-cyan-400';
    return 'bg-emerald-500 text-slate-950 border-emerald-400';
  };

  const renderSleepSelector = (
    sleepOk: boolean | null,
    setSleepOk: (v: boolean) => void
  ) => (
    <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-3 text-xs space-y-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="flex items-center gap-1.5 font-medium text-slate-300">
          <Moon className="h-3.5 w-3.5 text-sky-400" />
          Sleep & Feeling Rested
        </span>
        {activeWatchDay?.sleep_score ? (
          <span className="rounded bg-sky-500/15 px-2 py-0.5 text-[11px] font-semibold text-sky-300">
            Watch Sleep Score: {activeWatchDay.sleep_score}/100 (
            {((activeWatchDay.sleep_total_min || 0) / 60).toFixed(1)}h)
          </span>
        ) : null}
      </div>
      <div className="grid grid-cols-2 gap-2">
        <button
          onClick={() => setSleepOk(true)}
          className={`rounded-xl border py-2 font-semibold transition ${
            sleepOk === true
              ? 'border-sky-400 bg-sky-500/20 text-sky-200'
              : 'border-slate-800 bg-slate-900 text-slate-400'
          }`}
        >
          ✓ Sleep OK · Felt Rested
        </button>
        <button
          onClick={() => setSleepOk(false)}
          className={`rounded-xl border py-2 font-semibold transition ${
            sleepOk === false
              ? 'border-orange-400 bg-orange-500/20 text-orange-200'
              : 'border-slate-800 bg-slate-900 text-slate-400'
          }`}
        >
          ✕ Sleep NOK · Felt Tired
        </button>
      </div>
    </div>
  );

  return (
    <div className="mx-auto max-w-md pb-16">
      {/* Top Sync Strip */}
      <div className="mb-3 flex items-center justify-between gap-2 rounded-2xl border border-slate-800 bg-[#111827] p-3">
        <div>
          <div className="text-sm font-bold text-white">ClimbLog Mobile</div>
          <div className="text-[11px] text-slate-400">
            {unsyncedCount > 0 ? (
              <span className="font-medium text-amber-300">{unsyncedCount} unsynced log(s)</span>
            ) : (
              <span className="text-emerald-400">All {entries.length} logs synced</span>
            )}
          </div>
        </div>
        <div className="flex items-center gap-1.5">
          <label
            title="Import updated program-plan.json from iCloud Drive"
            className="flex cursor-pointer items-center gap-1 rounded-xl border border-slate-700 bg-slate-800 px-2.5 py-2 text-[11px] font-medium text-slate-200"
          >
            <FolderDown className="h-3.5 w-3.5 text-cyan-400" />
            Plan
            <input
              type="file"
              accept=".json"
              className="hidden"
              onChange={(e) => handleImportProgramFile(e.target.files)}
            />
          </label>
          <button
            onClick={handleShareToMac}
            className="flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3 py-2 text-xs font-semibold text-white active:scale-95"
          >
            {isStandalonePwa ? <Share2 className="h-3.5 w-3.5" /> : <UploadCloud className="h-3.5 w-3.5" />}
            Sync to Mac
          </button>
        </div>
      </div>

      {/* Program Suggestion Banner */}
      {tab !== 'history' && !suggestion.week && !suggestion.exact && isStandalonePwa && (
        <div className="mb-3 rounded-2xl border border-slate-800 bg-slate-900/70 p-3 text-xs text-slate-400">
          No local program imported yet. Tap <strong className="text-cyan-300">Plan</strong> above to load{' '}
          <code>program-plan.json</code> from your Mac, or log any workout directly below.
        </div>
      )}
      {tab !== 'history' && (suggestion.week || suggestion.exact) && (
        <div className="mb-3 rounded-2xl border border-emerald-500/25 bg-emerald-500/5 p-3 text-xs">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 font-semibold text-emerald-300">
              <CalendarCheck2 className="h-4 w-4" />
              <span>
                {suggestion.week?.week_code || computeIsoWeekCode(activeDate)} ·{' '}
                {suggestion.week?.phase_label || 'Program'}
              </span>
            </div>
            {suggestion.week?.is_deload ? (
              <span className="rounded bg-cyan-500/20 px-2 py-0.5 text-[10px] font-bold uppercase text-cyan-300">
                De-load Week
              </span>
            ) : null}
          </div>

          {suggestion.exact ? (
            <div className="mt-2 space-y-2">
              <div className="text-slate-200">{suggestion.exact.prescription_summary}</div>
              {suggestion.exact.include_finger && suggestion.exact.finger_prescription ? (
                <div className="text-[11px] text-amber-300">
                  + Finger: {suggestion.exact.finger_prescription}
                </div>
              ) : null}
              <div className="flex gap-2">
                <button
                  onClick={() => applyProgramSession(suggestion.exact!)}
                  className="flex-1 rounded-xl bg-emerald-600 py-1.5 font-semibold text-white active:scale-95"
                >
                  Load Today's Plan
                </button>
                <button
                  onClick={() => {
                    setCChangedMode(true);
                    setCAdherence('changed');
                  }}
                  className="flex items-center justify-center gap-1 rounded-xl border border-slate-700 bg-slate-900 px-3 py-1.5 text-slate-300"
                >
                  <Shuffle className="h-3 w-3" />
                  Do Different
                </button>
              </div>
            </div>
          ) : (
            <div className="mt-2 space-y-1.5">
              <div className="text-[11px] text-slate-400">
                No fixed workout on {activeDate}. Tap a day from this week to load:
              </div>
              <div className="flex flex-wrap gap-1.5">
                {suggestion.thisWeekSessions.map((ps) => (
                  <button
                    key={ps.id}
                    onClick={() => applyProgramSession(ps)}
                    className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1 text-[11px] text-slate-200 hover:border-emerald-500"
                  >
                    {ps.weekday.slice(0, 3)}: {ps.session_type}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {toast && (
        <div className="mb-3 flex items-center gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/15 px-3 py-2 text-xs text-emerald-200">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{toast}</span>
        </div>
      )}

      {/* Segmented Tab Bar */}
      <div className="mb-4 grid grid-cols-3 gap-1 rounded-2xl border border-slate-800 bg-slate-900 p-1 text-xs font-semibold">
        <button
          onClick={() => setTab('climbing')}
          className={`flex items-center justify-center gap-1.5 rounded-xl py-2.5 transition ${
            tab === 'climbing' ? 'bg-emerald-500/20 text-emerald-300' : 'text-slate-400'
          }`}
        >
          <Mountain className="h-4 w-4" />
          Climbing
        </button>
        <button
          onClick={() => setTab('finger')}
          className={`flex items-center justify-center gap-1.5 rounded-xl py-2.5 transition ${
            tab === 'finger' ? 'bg-amber-500/20 text-amber-300' : 'text-slate-400'
          }`}
        >
          <Dumbbell className="h-4 w-4" />
          Finger
        </button>
        <button
          onClick={() => setTab('history')}
          className={`flex items-center justify-center gap-1.5 rounded-xl py-2.5 transition ${
            tab === 'history' ? 'bg-cyan-500/20 text-cyan-300' : 'text-slate-400'
          }`}
        >
          History ({entries.length})
        </button>
      </div>

      {/* TAB 1: DYNAMIC 3-PILLAR CLIMBING LOGGER */}
      {tab === 'climbing' && (
        <div className="space-y-4 rounded-2xl border border-slate-800 bg-[#111827] p-4">
          <div className="flex items-center justify-between gap-2">
            <input
              type="date"
              value={cDate}
              onChange={(e) => setCDate(e.target.value)}
              className="rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
            />
            <button
              onClick={() => setCIsDeload((d) => !d)}
              className={`rounded-xl border px-3 py-2 text-xs font-semibold transition ${
                cIsDeload
                  ? 'border-cyan-400 bg-cyan-500/20 text-cyan-200'
                  : 'border-slate-700 bg-slate-950 text-slate-400'
              }`}
            >
              {cIsDeload ? '✓ De-load Week' : 'De-load Tag'}
            </button>
          </div>

          {cChangedMode && (
            <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 p-2.5 text-xs">
              <div className="font-semibold text-amber-300">Why are you doing a different workout?</div>
              <div className="mt-1.5 flex flex-wrap gap-1.5">
                {[
                  'Low energy / tired',
                  'Felt strong — pushed harder',
                  'Gym / belayer / partner',
                  'Weather / conditions',
                  'Short on time',
                ].map((r) => (
                  <button
                    key={r}
                    onClick={() => setCDeviationReason(r)}
                    className={`rounded-lg border px-2 py-1 text-[11px] ${
                      cDeviationReason === r
                        ? 'border-amber-400 bg-amber-500/25 text-white'
                        : 'border-slate-700 bg-slate-900 text-slate-300'
                    }`}
                  >
                    {r}
                  </button>
                ))}
              </div>
            </div>
          )}

          {/* 3 Primary Session Types */}
          <div>
            <label className="text-xs font-medium text-slate-400">1. Session Type</label>
            <div className="mt-1.5 grid grid-cols-3 gap-1.5 text-xs">
              {(['Endurance', 'Power Endurance', 'Strength'] as SessionPillar[]).map((pillar) => (
                <button
                  key={pillar}
                  onClick={() => handleSelectSessionType(pillar)}
                  className={`rounded-xl border py-2.5 px-1 font-semibold transition ${
                    cType === pillar
                      ? pillar === 'Endurance'
                        ? 'border-emerald-400 bg-emerald-500/20 text-emerald-200'
                        : pillar === 'Power Endurance'
                        ? 'border-amber-400 bg-amber-500/20 text-amber-200'
                        : 'border-violet-400 bg-violet-500/20 text-violet-200'
                      : 'border-slate-800 bg-slate-950 text-slate-400'
                  }`}
                >
                  {pillar}
                </button>
              ))}
            </div>
          </div>

          {/* Dynamic Method Dropdown + Expandable Details */}
          <div>
            <label className="text-xs font-medium text-slate-400">
              2. {cType} Exercise
            </label>
            <select
              value={cDrill}
              onChange={(e) => handleSelectDrill(e.target.value)}
              className="mt-1.5 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2.5 text-xs font-medium text-white"
            >
              {availableMethods.map((m) => (
                <option key={m.id} value={m.id}>
                  {m.label}
                </option>
              ))}
            </select>

            <div className="mt-2 rounded-xl border border-slate-800 bg-slate-900/70 p-2.5 text-[11px] text-slate-300">
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 font-semibold text-cyan-300">
                  <BookOpen className="h-3.5 w-3.5" />
                  {activeMethodMeta.source}
                </span>
                <button
                  onClick={() => setShowMethodDetails((v) => !v)}
                  className="flex items-center gap-1 rounded-lg bg-slate-800 px-2 py-1 text-[11px] font-semibold text-emerald-300"
                >
                  Details
                  {showMethodDetails ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
                </button>
              </div>
              <div className="mt-1">{activeMethodMeta.doseHint}</div>

              {showMethodDetails && (
                <div className="mt-2.5 space-y-2 border-t border-slate-800 pt-2.5 text-[11px] leading-relaxed text-slate-300">
                  <p className="text-slate-100">{activeMethodMeta.details.summary}</p>
                  <div><strong className="text-white">Goal:</strong> {activeMethodMeta.details.whatItTrains}</div>
                  <div><strong className="text-white">Choosing route/grade:</strong> {activeMethodMeta.details.howToPickLoadOrGrade}</div>
                  <div>
                    <strong className="text-white">How to do it:</strong>
                    <ul className="mt-0.5 list-disc pl-4 space-y-0.5">
                      {activeMethodMeta.details.stepByStep.map((s, idx) => (
                        <li key={idx}>{s}</li>
                      ))}
                    </ul>
                  </div>
                  <div><strong className="text-white">When to stop:</strong> {activeMethodMeta.details.whenToStop}</div>
                  <div><strong className="text-white">How to progress:</strong> {activeMethodMeta.details.howToProgress}</div>
                  <div>
                    <strong className="text-amber-300">Watch out for:</strong>{' '}
                    {activeMethodMeta.details.commonMistakes.join(' ')}
                  </div>
                </div>
              )}
            </div>
          </div>

          {/* Wall / Rope Mode + Wall Angle */}
          <div className="space-y-3">
            <div>
              <label className="text-xs font-medium text-slate-400">3. Climbing Style / Rope</label>
              <div className="mt-1.5 flex flex-wrap gap-1.5 text-xs">
                {activeMethodMeta.ropeModes.map((mode) => (
                  <button
                    key={mode}
                    onClick={() => setCRopeMode(mode)}
                    className={`rounded-xl border px-3 py-1.5 font-medium ${
                      cRopeMode === mode
                        ? 'border-cyan-400 bg-cyan-500/20 text-cyan-200'
                        : 'border-slate-800 bg-slate-950 text-slate-400'
                    }`}
                  >
                    {mode}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <label className="text-xs font-medium text-slate-400">Wall Angle</label>
              <div className="mt-1 grid grid-cols-3 gap-1.5 text-[11px]">
                {['Vertical / Slab', 'Overhang (10–30°)', 'Steep (30°+)'].map((ang) => (
                  <button
                    key={ang}
                    onClick={() => setCWallAngle(ang)}
                    className={`rounded-xl border py-1.5 font-medium ${
                      cWallAngle === ang
                        ? 'border-emerald-400 bg-emerald-500/15 text-emerald-200'
                        : 'border-slate-800 bg-slate-950 text-slate-400'
                    }`}
                  >
                    {ang}
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Dynamic Dose Inputs (Plain English: Sets & Minutes per set) */}
          <div className="grid grid-cols-3 gap-2 text-xs">
            {activeMethodMeta.showArcSets && (
              <>
                <div>
                  <label className="text-[11px] text-slate-400">Sets</label>
                  <input
                    type="number"
                    value={cArcSets}
                    onChange={(e) => setCArcSets(Math.max(1, Number(e.target.value)))}
                    className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-white"
                  />
                </div>
                <div>
                  <label className="text-[11px] text-slate-400">Minutes per set</label>
                  <input
                    type="number"
                    value={cArcMinPerSet}
                    onChange={(e) => setCArcMinPerSet(Math.max(1, Number(e.target.value)))}
                    className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-white"
                  />
                </div>
              </>
            )}

            {activeMethodMeta.showSetsRest && (
              <>
                <div>
                  <label className="text-[11px] text-slate-400">Sets / Tries</label>
                  <input
                    type="number"
                    value={cSetsCount}
                    onChange={(e) => setCSetsCount(Number(e.target.value))}
                    className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-white"
                  />
                </div>
                <div>
                  <label className="text-[11px] text-slate-400">Rest (min)</label>
                  <input
                    type="number"
                    value={cRestMin}
                    onChange={(e) => setCRestMin(Number(e.target.value))}
                    className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-white"
                  />
                </div>
              </>
            )}

            {activeMethodMeta.showCircuitHold && (
              <div>
                <label className="text-[11px] text-slate-400">Max Hold #</label>
                <input
                  type="number"
                  placeholder="42"
                  value={cGreenHold}
                  onChange={(e) => setCGreenHold(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-white"
                />
              </div>
            )}

            <div>
              <label className="text-[11px] text-slate-400">Total time (min)</label>
              <input
                type="number"
                value={cDuration}
                onChange={(e) => setCDuration(Number(e.target.value))}
                className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-white"
              />
            </div>

            <div className="col-span-2">
              <label className="text-[11px] text-slate-400">Grades & Gym / Crag</label>
              <input
                type="text"
                placeholder="e.g. 6b+, 5.11b · Local Crag"
                value={cGrades}
                onChange={(e) => setCGrades(e.target.value)}
                className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-white"
              />
            </div>
          </div>

          {/* Sleep OK / NOK */}
          {renderSleepSelector(cSleepOk, setCSleepOk)}

          {/* Feeling Strong (1–5) */}
          <div>
            <div className="flex justify-between text-xs">
              <span className="font-medium text-slate-300">Feeling Strong (1–5)</span>
              <span className="font-bold text-emerald-300">
                {cFeelingStrong}/5 · {FEELING_STRONG_SCALE.find((f) => f.level === cFeelingStrong)?.label}
              </span>
            </div>
            <div className="mt-1.5 grid grid-cols-5 gap-1.5">
              {FEELING_STRONG_SCALE.map((f) => (
                <button
                  key={f.level}
                  onClick={() => setCFeelingStrong(f.level)}
                  className={`rounded-xl border py-2 text-xs font-bold transition ${feelingButtonStyle(
                    f.level,
                    cFeelingStrong
                  )}`}
                >
                  <div>{f.level}</div>
                  <div className="text-[10px] font-normal opacity-90">{f.label}</div>
                </button>
              ))}
            </div>
          </div>

          {/* RPE 1-10 */}
          <div>
            <div className="flex justify-between text-xs">
              <span className="text-slate-400">Effort (RPE 1–10)</span>
              <span className="font-bold text-amber-300">{cRpe} / 10</span>
            </div>
            <div className="mt-1.5 grid grid-cols-10 gap-1">
              {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((v) => (
                <button
                  key={v}
                  onClick={() => setCRpe(v)}
                  className={`rounded-lg py-2 text-xs font-bold ${
                    cRpe === v ? 'bg-amber-500 text-slate-950' : 'bg-slate-900 text-slate-400'
                  }`}
                >
                  {v}
                </button>
              ))}
            </div>
          </div>

          {/* Peak Pump 1-10 */}
          <div>
            <div className="flex justify-between text-xs">
              <span className="text-slate-400">Peak Pump (1–10)</span>
              <span className="font-bold text-rose-300">
                {cPump}/10 · {pumpInfo?.meaning}
              </span>
            </div>
            <div className="mt-1.5 grid grid-cols-10 gap-1">
              {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((v) => (
                <button
                  key={v}
                  onClick={() => setCPump(v)}
                  className={`rounded-lg py-2 text-xs font-bold ${
                    cPump === v ? 'bg-rose-500 text-white' : 'bg-slate-900 text-slate-400'
                  }`}
                >
                  {v}
                </button>
              ))}
            </div>
            {pumpInfo && <p className="mt-1 text-[11px] text-slate-400">{pumpInfo.feel}</p>}
          </div>

          {/* How It Ended + Optional Focus Cue + Warmup */}
          <div className="space-y-3 text-xs">
            <div>
              <label className="text-slate-400">How Did the Session End?</label>
              <div className="mt-1 grid grid-cols-3 gap-1.5 text-[11px]">
                {['Completed all sets', 'Stopped while sharp', 'Fell / Exhausted'].map((end) => (
                  <button
                    key={end}
                    onClick={() => setCSessionEnding(end)}
                    className={`rounded-xl border px-1.5 py-1.5 font-medium ${
                      cSessionEnding === end
                        ? 'border-cyan-400 bg-cyan-500/15 text-cyan-200'
                        : 'border-slate-800 bg-slate-950 text-slate-400'
                    }`}
                  >
                    {end}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="text-slate-400">Skill Focus (optional)</label>
                <select
                  value={cTechniqueCue}
                  onChange={(e) => setCTechniqueCue(e.target.value)}
                  className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-xs text-white"
                >
                  {TECHNIQUE_CUES.map((c) => (
                    <option key={c} value={c}>
                      {c}
                    </option>
                  ))}
                </select>
              </div>
              <div className="flex flex-col justify-end">
                <button
                  onClick={() => setCWarmupOk((w) => !w)}
                  className={`rounded-lg border px-2 py-1.5 text-xs font-medium ${
                    cWarmupOk
                      ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                      : 'border-slate-700 bg-slate-950 text-slate-400'
                  }`}
                >
                  {cWarmupOk ? '✓ Full Warm-up Done' : 'Short Warm-up'}
                </button>
              </div>
            </div>
          </div>

          <textarea
            rows={3}
            value={cNotes}
            onChange={(e) => setCNotes(e.target.value)}
            placeholder="Routes, rests, what worked or felt hard..."
            className="w-full rounded-xl border border-slate-700 bg-slate-950 p-3 text-sm text-white placeholder:text-slate-500"
          />

          <button
            onClick={handleSaveClimbing}
            className="w-full rounded-xl bg-emerald-500 py-3 text-sm font-bold text-slate-950 active:scale-[0.99]"
          >
            Save {cType} Workout
          </button>
        </div>
      )}

      {/* TAB 2: FINGER LOGGER */}
      {tab === 'finger' && (
        <div className="space-y-4 rounded-2xl border border-slate-800 bg-[#111827] p-4">
          <div className="flex items-center justify-between gap-2">
            <input
              type="date"
              value={fDate}
              onChange={(e) => setFDate(e.target.value)}
              className="rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-sm text-white"
            />
            <button
              onClick={() => setFIsDeload((d) => !d)}
              className={`rounded-xl border px-3 py-2 text-xs font-semibold transition ${
                fIsDeload
                  ? 'border-cyan-400 bg-cyan-500/20 text-cyan-200'
                  : 'border-slate-700 bg-slate-950 text-slate-400'
              }`}
            >
              {fIsDeload ? '✓ De-load Week' : 'De-load Tag'}
            </button>
          </div>

          <div>
            <label className="text-xs text-slate-400">Finger Exercise</label>
            <select
              value={fProto}
              onChange={(e) => {
                setFProto(e.target.value);
                setShowFingerDetails(false);
              }}
              className="mt-1 w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2.5 text-xs font-medium text-white"
            >
              {FINGER_EXERCISE_CATALOG.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.label}
                </option>
              ))}
            </select>

            <div className="mt-2 rounded-xl border border-slate-800 bg-slate-900/70 p-2.5 text-[11px] text-slate-300">
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-1.5 font-semibold text-cyan-300">
                  <BookOpen className="h-3.5 w-3.5" />
                  {activeFingerMeta.source}
                </span>
                <button
                  onClick={() => setShowFingerDetails((v) => !v)}
                  className="flex items-center gap-1 rounded-lg bg-slate-800 px-2 py-1 text-[11px] font-semibold text-amber-300"
                >
                  Details
                  {showFingerDetails ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
                </button>
              </div>
              <div className="mt-1">{activeFingerMeta.doseHint}</div>

              {showFingerDetails && (
                <div className="mt-2.5 space-y-2 border-t border-slate-800 pt-2.5 text-[11px] leading-relaxed text-slate-300">
                  <p className="text-slate-100">{activeFingerMeta.details.summary}</p>
                  <div><strong className="text-white">Goal:</strong> {activeFingerMeta.details.whatItTrains}</div>
                  <div><strong className="text-white">Picking weight:</strong> {activeFingerMeta.details.howToPickLoadOrGrade}</div>
                  <div>
                    <strong className="text-white">Steps:</strong>
                    <ul className="mt-0.5 list-disc pl-4 space-y-0.5">
                      {activeFingerMeta.details.stepByStep.map((s, idx) => <li key={idx}>{s}</li>)}
                    </ul>
                  </div>
                  <div><strong className="text-white">When to stop:</strong> {activeFingerMeta.details.whenToStop}</div>
                  <div><strong className="text-white">How to progress:</strong> {activeFingerMeta.details.howToProgress}</div>
                </div>
              )}
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3 text-xs">
            <div>
              <label className="text-slate-400">Edge (mm)</label>
              <div className="mt-1 flex gap-1">
                {[8, 10, 20, 22].map((mm) => (
                  <button
                    key={mm}
                    onClick={() => setFEdge(mm)}
                    className={`flex-1 rounded-lg border py-1.5 font-mono ${
                      fEdge === mm
                        ? 'border-amber-500 bg-amber-500/20 text-amber-300'
                        : 'border-slate-800 bg-slate-950 text-slate-400'
                    }`}
                  >
                    {mm}
                  </button>
                ))}
              </div>
            </div>
            <div>
              <label className="text-slate-400">Grip</label>
              <select
                value={fGrip}
                onChange={(e) => setFGrip(e.target.value as OfflineFingerEntry['grip_type'])}
                className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-xs text-white"
              >
                <option value="half crimp">Half Crimp</option>
                <option value="open hand">Open Hand</option>
                <option value="3-finger drag">3-Finger Drag</option>
                <option value="full crimp">Full Crimp</option>
              </select>
            </div>
          </div>

          <div className="rounded-xl border border-slate-800 bg-slate-950/70 p-3">
            <div className="flex items-center justify-between text-xs text-slate-400">
              <span>Weight (kg) — negative = pulley help</span>
              <span className="font-mono text-lg font-bold text-amber-300">{fWeight} kg</span>
            </div>
            <div className="mt-2 grid grid-cols-4 gap-2 text-xs font-semibold">
              <button onClick={() => setFWeight((w) => Number((w - 2.5).toFixed(1)))} className="rounded-lg bg-slate-800 py-2 text-slate-200">-2.5</button>
              <button onClick={() => setFWeight((w) => Number((w - 0.5).toFixed(1)))} className="rounded-lg bg-slate-800 py-2 text-slate-200">-0.5</button>
              <button onClick={() => setFWeight((w) => Number((w + 0.5).toFixed(1)))} className="rounded-lg bg-slate-800 py-2 text-slate-200">+0.5</button>
              <button onClick={() => setFWeight((w) => Number((w + 2.5).toFixed(1)))} className="rounded-lg bg-slate-800 py-2 text-slate-200">+2.5</button>
            </div>
          </div>

          <div className="grid grid-cols-4 gap-2 text-center text-xs">
            <div className="rounded-xl border border-slate-800 bg-slate-950 p-2">
              <div className="text-[10px] text-slate-400">Sets</div>
              <input type="number" value={fSets} onChange={(e) => setFSets(Math.max(1, Number(e.target.value)))} className="mt-1 w-full bg-transparent text-center font-mono text-sm font-bold text-white focus:outline-none" />
            </div>
            <div className="rounded-xl border border-slate-800 bg-slate-950 p-2">
              <div className="text-[10px] text-slate-400">Reps</div>
              <input type="number" value={fReps} onChange={(e) => setFReps(Math.max(1, Number(e.target.value)))} className="mt-1 w-full bg-transparent text-center font-mono text-sm font-bold text-white focus:outline-none" />
            </div>
            <div className="rounded-xl border border-slate-800 bg-slate-950 p-2">
              <div className="text-[10px] text-slate-400">Hold(s)</div>
              <input type="number" value={fHoldSec} onChange={(e) => setFHoldSec(Number(e.target.value))} className="mt-1 w-full bg-transparent text-center font-mono text-sm font-bold text-white focus:outline-none" />
            </div>
            <div className="rounded-xl border border-slate-800 bg-slate-950 p-2">
              <div className="text-[10px] text-slate-400">Rest(s)</div>
              <input type="number" step={30} value={fRestSec} onChange={(e) => setFRestSec(Number(e.target.value))} className="mt-1 w-full bg-transparent text-center font-mono text-sm font-bold text-white focus:outline-none" />
            </div>
          </div>

          <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-slate-300">Tap Set → Rest Timer</span>
              <div className="flex items-center gap-2 font-mono text-sm font-bold text-cyan-300">
                <Clock className="h-4 w-4" />
                {fmtTimer(timerSec)}
                <button onClick={() => setTimerRunning((r) => !r)} className="rounded bg-slate-800 p-1 text-slate-200">
                  {timerRunning ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
                </button>
                <button
                  onClick={() => {
                    setTimerRunning(false);
                    setTimerSec(fRestSec);
                  }}
                  className="rounded bg-slate-800 p-1 text-slate-200"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                </button>
              </div>
            </div>
            <div className="mt-2.5 flex flex-wrap gap-2">
              {completedSets.map((done, i) => (
                <button
                  key={i}
                  onClick={() => toggleSet(i)}
                  className={`flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-semibold transition ${
                    done
                      ? 'border-emerald-500 bg-emerald-500/20 text-emerald-300'
                      : 'border-slate-700 bg-slate-950 text-slate-300'
                  }`}
                >
                  <Check className={`h-3.5 w-3.5 ${done ? 'opacity-100' : 'opacity-25'}`} />
                  Set {i + 1}
                </button>
              ))}
            </div>
          </div>

          {/* L / R RIR */}
          <div className="grid grid-cols-2 gap-3 text-xs">
            <div className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-950/60 px-3 py-2">
              <span className="text-slate-400">Left Reps Left</span>
              <select value={fRirL} onChange={(e) => setFRirL(Number(e.target.value))} className="rounded bg-slate-800 px-2 py-1 text-white">
                {[0, 0.5, 1, 2, 3].map((v) => (
                  <option key={v} value={v}>{v} RIR</option>
                ))}
              </select>
            </div>
            <div className="flex items-center justify-between rounded-xl border border-slate-800 bg-slate-950/60 px-3 py-2">
              <span className="text-slate-400">Right Reps Left</span>
              <select value={fRirR} onChange={(e) => setFRirR(Number(e.target.value))} className="rounded bg-slate-800 px-2 py-1 text-white">
                {[0, 0.5, 1, 2, 3].map((v) => (
                  <option key={v} value={v}>{v} RIR</option>
                ))}
              </select>
            </div>
          </div>

          {/* Sleep OK / NOK */}
          {renderSleepSelector(fSleepOk, setFSleepOk)}

          {/* Feeling Strong (1–5) */}
          <div>
            <div className="flex justify-between text-xs">
              <span className="font-medium text-slate-300">Feeling Strong (1–5)</span>
              <span className="font-bold text-emerald-300">
                {fFeelingStrong}/5 · {FEELING_STRONG_SCALE.find((f) => f.level === fFeelingStrong)?.label}
              </span>
            </div>
            <div className="mt-1.5 grid grid-cols-5 gap-1.5">
              {FEELING_STRONG_SCALE.map((f) => (
                <button
                  key={f.level}
                  onClick={() => setFFeelingStrong(f.level)}
                  className={`rounded-xl border py-2 text-xs font-bold transition ${feelingButtonStyle(
                    f.level,
                    fFeelingStrong
                  )}`}
                >
                  <div>{f.level}</div>
                  <div className="text-[10px] font-normal opacity-90">{f.label}</div>
                </button>
              ))}
            </div>
          </div>

          <button
            onClick={() => setFWarmupOk((w) => !w)}
            className={`w-full rounded-xl border py-2 text-xs font-medium ${
              fWarmupOk
                ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                : 'border-slate-700 bg-slate-950 text-slate-400'
            }`}
          >
            {fWarmupOk ? '✓ Full Finger Warm-up Done' : 'Short Warm-up'}
          </button>

          <textarea
            rows={2}
            value={fNotes}
            onChange={(e) => setFNotes(e.target.value)}
            placeholder="How did your fingers feel? Next target weight..."
            className="w-full rounded-xl border border-slate-700 bg-slate-950 p-3 text-sm text-white placeholder:text-slate-500"
          />

          <button
            onClick={handleSaveFinger}
            className="w-full rounded-xl bg-amber-500 py-3 text-sm font-bold text-slate-950 active:scale-[0.99]"
          >
            Save Finger Workout
          </button>
        </div>
      )}

      {/* TAB 3: HISTORY */}
      {tab === 'history' && (
        <div className="space-y-3">
          {entries.length === 0 ? (
            <div className="rounded-2xl border border-slate-800 bg-[#111827] p-6 text-center text-xs text-slate-400">
              No sessions stored in this browser yet. Log a Climbing or Finger workout!
            </div>
          ) : (
            entries.map((e) => (
              <div key={e.id} className="rounded-2xl border border-slate-800 bg-[#111827] p-3.5 text-xs">
                <div className="flex items-center justify-between">
                  <div className="flex items-center gap-2">
                    <span
                      className={`rounded px-2 py-0.5 font-semibold ${
                        e.type === 'finger'
                          ? 'bg-amber-500/20 text-amber-300'
                          : 'bg-emerald-500/20 text-emerald-300'
                      }`}
                    >
                      {e.type === 'finger' ? 'FINGER' : e.session_type}
                    </span>
                    <span className="font-semibold text-white">{e.date}</span>
                    {e.is_deload && (
                      <span className="rounded bg-cyan-500/20 px-1.5 py-0.5 text-[10px] text-cyan-300">
                        De-load
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-emerald-300">Strong {e.feeling_strong}/5</span>
                    <span className={e.synced ? 'text-emerald-400' : 'text-amber-300'}>
                      {e.synced ? 'Synced' : 'Pending'}
                    </span>
                    <button
                      onClick={() => setEntries(deleteOfflineEntry(e.id))}
                      className="text-slate-500 hover:text-rose-400"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
                <div className="mt-1.5 text-slate-300">
                  {e.type === 'finger'
                    ? `${e.protocol_type} · ${e.edge_mm}mm ${e.grip_type} · ${e.sets}×${e.reps} @ ${e.weight_kg}kg`
                    : `${findMethodMeta(e.drill_type)?.label || e.drill_type} (${e.rope_mode}) · RPE ${e.rpe} · Pump ${e.peak_pump}`}
                </div>
                {e.notes && <p className="mt-1 text-slate-400">{e.notes}</p>}
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
};
