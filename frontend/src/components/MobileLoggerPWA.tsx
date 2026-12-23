import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowRightLeft,
  BatteryCharging,
  BatteryFull,
  BatteryLow,
  BatteryMedium,
  BookOpen,
  CalendarCheck2,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  ClipboardPaste,
  Clock,
  Copy,
  Dumbbell,
  FolderDown,
  Moon,
  Mountain,
  Pause,
  Pencil,
  Plane,
  Play,
  RotateCcw,
  Share2,
  Shuffle,
  Trash2,
  UploadCloud,
  X,
} from 'lucide-react';
import { api } from '../lib/api';
import { saveHolidayConfig } from '../lib/offlineStore';
import { StructuredDateSelect } from './TravelModeCard';
import {
  GroupedDayHistory,
  UnifiedWorkoutPanel,
  type UnifiedDayRecord,
} from './UnifiedWorkoutPanel';
import type { ClimbingSession, FingerSession } from '../types';
import {
  CLIMBING_METHODS_BY_TYPE,
  FEELING_STRONG_SCALE,
  findFingerMeta,
  findMethodMeta,
  findOfflineSuggestionForDate,
  FINGER_EXERCISE_CATALOG,
  getMethodSetConfig,
  initPersistentProgram,
  isCustomProgramLoaded,
  loadOfflineProgram,
  saveOfflineProgram,
  TECHNIQUE_CUES,
} from '../lib/methodCatalog';
import {
  applyDoDifferentForTab,
  buildClimbingEntryFromForm,
  buildFingerEntryFromForm,
  climbingEntryToFormState,
  fingerEntryToFormState,
  resizeSetLogs,
  type AdherenceStatus,
} from '../lib/loggerWorkflows';
import { computeClientDailyBattery } from '../lib/batteryEngine';
import {
  computeClientFingerAndJetlagStatus,
  loadTravelModeConfig,
  recommendTravelSwaps,
  saveTravelModeConfig,
  TRAVEL_EQUIPMENT_LABELS,
} from '../lib/travelPriorityEngine';
import {
  addOfflineEntry,
  buildExportPayloadJson,
  computeIsoWeekCode,
  consumeUrlHealthHash,
  countUnsyncedChanges,
  deleteOfflineEntry,
  exportAndShareEntries,
  hasExportableChanges,
  initPersistentHealth,
  initPersistentStorage,
  loadDeletedOfflineEntries,
  loadLastVenues,
  loadOfflineBatterySnapshot,
  loadOfflineCheckins,
  loadOfflineEntries,
  loadOfflineHealth,
  markAllSynced,
  mergeImportedCheckins,
  parseIncomingHealthPayload,
  parseJsonLenient,
  PUMP_SCALE_REF,
  saveLastVenue,
  saveOfflineBatterySnapshot,
  saveOfflineCheckin,
  saveOfflineHealthDays,
  updateOfflineEntry,
  type OfflineClimbingEntry,
  type OfflineDailyCheckin,
  type OfflineDeletedEntry,
  type OfflineEntry,
  type OfflineFingerEntry,
} from '../lib/offlineStore';
import type {
  ClimbingSetLog,
  DailyBatteryPayload,
  DailyCheckinRow,
  DailyHealthRow,
  ForearmFeeling,
  ProgramSession,
  ProgramWeek,
  SessionPillar,
  SleepFeeling,
  TravelEquipment,
  TravelModeConfig,
  TravelSwapOption,
} from '../types';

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
  const [tab, setTab] = useState<'session' | 'history' | 'climbing' | 'finger'>('session');
  const [serverClimbing, setServerClimbing] = useState<ClimbingSession[]>([]);
  const [serverFinger, setServerFinger] = useState<FingerSession[]>([]);
  const [unifiedAddDate, setUnifiedAddDate] = useState<string | null>(null);
  const [unifiedEditTarget, setUnifiedEditTarget] = useState<
    | { type: 'climbing'; entry: OfflineClimbingEntry | ClimbingSession }
    | { type: 'finger'; entry: OfflineFingerEntry | FingerSession }
    | null
  >(null);
  const [activeSessionSeed, setActiveSessionSeed] = useState<ProgramSession | null>(
    preselectedProgramSession || null
  );
  const [unifiedKey, setUnifiedKey] = useState<number>(0);
  const [entries, setEntries] = useState<OfflineEntry[]>(() => loadOfflineEntries());
  const [deletedEntries, setDeletedEntries] = useState<OfflineDeletedEntry[]>(() =>
    loadDeletedOfflineEntries()
  );
  const [programWeeks, setProgramWeeks] = useState<ProgramWeek[]>(() => loadOfflineProgram());
  const [customPlanActive, setCustomPlanActive] = useState<boolean>(() => isCustomProgramLoaded());
  const [healthByDate, setHealthByDate] = useState<Record<string, DailyHealthRow>>(() => {
    consumeUrlHealthHash();
    return loadOfflineHealth();
  });
  const [checkinsByDate, setCheckinsByDate] = useState<Record<string, OfflineDailyCheckin>>(() =>
    loadOfflineCheckins()
  );
  const [travelMode, setTravelMode] = useState<TravelModeConfig>(() => loadTravelModeConfig());
  const [showTravelDrawer, setShowTravelDrawer] = useState(false);
  const [syncedBattery, setSyncedBattery] = useState<DailyBatteryPayload | null>(() =>
    loadOfflineBatterySnapshot()
  );
  const [showBatteryDetails, setShowBatteryDetails] = useState<boolean>(false);
  const [toast, setToast] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [showSyncGuide, setShowSyncGuide] = useState<boolean>(false);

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
  const [fAdherence, setFAdherence] = useState<AdherenceStatus>('planned');
  const [fNotes, setFNotes] = useState<string>('');
  const [showFingerDetails, setShowFingerDetails] = useState<boolean>(false);

  // Wall-clock Rest Countdown Timer + Screen Wake Lock
  const [timerSec, setTimerSec] = useState<number>(0);
  const [timerRunning, setTimerRunning] = useState<boolean>(false);
  const timerRef = useRef<number | null>(null);
  const timerEndAtRef = useRef<number | null>(null);
  const wakeLockRef = useRef<{ release?: () => Promise<void> } | null>(null);

  // Climbing State
  const initialVenues = useMemo(() => loadLastVenues(), []);
  const [cDate, setCDate] = useState(todayIso);
  const [cType, setCType] = useState<SessionPillar>('Endurance');
  const [cDrill, setCDrill] = useState<string>('arc');
  const [cRopeMode, setCRopeMode] = useState<string>('Auto-Belay');
  const [cWallAngle, setCWallAngle] = useState<string>('Vertical / Slab');
  const [cSessionEnding, setCSessionEnding] = useState<string>('Completed all sets');
  const [cIndoor, setCIndoor] = useState<boolean>(true);
  const [cVenueName, setCVenueName] = useState<string>(initialVenues.indoor);
  const [cDuration, setCDuration] = useState<number>(60);
  const [cSetsCount, setCSetsCount] = useState<number>(2);
  const [cRestMin, setCRestMin] = useState<number>(8);
  const [cSetLogs, setCSetLogs] = useState<ClimbingSetLog[]>(() =>
    resizeSetLogs([], 2, getMethodSetConfig('arc'))
  );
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

  // Hydrate persistent storage & load live program / Watch health when running on Mac or PWA
  useEffect(() => {
    void initPersistentStorage().then((restored) => {
      if (restored && restored.length > 0) setEntries(restored);
      setDeletedEntries(loadDeletedOfflineEntries());
      setCheckinsByDate(loadOfflineCheckins());
    });
    void initPersistentHealth().then(({ health }) => {
      if (health) setHealthByDate((prev) => ({ ...health, ...prev }));
    });

    if (isStandalonePwa) {
      void initPersistentProgram().then((restoredProg) => {
        if (restoredProg && restoredProg.length > 0) {
          setProgramWeeks(restoredProg);
          setCustomPlanActive(true);
        }
      });
    } else {
      api
        .getProgram()
        .then((p) => {
          if (p.weeks && p.weeks.length > 0) {
            setProgramWeeks(p.weeks);
            saveOfflineProgram(p.weeks, 'mac_sync');
            setCustomPlanActive(true);
          }
          if (p.travel_mode) {
            setTravelMode(p.travel_mode);
            saveTravelModeConfig(p.travel_mode);
          }
        })
        .catch(() => {});

      api
        .getHealthTrends()
        .then((res) => {
          const updated = saveOfflineHealthDays(res.series.slice(-90));
          setHealthByDate(updated);
        })
        .catch(() => {});

      api
        .getCheckins()
        .then((res) => {
          if (res.checkins && res.checkins.length > 0) {
            setCheckinsByDate(mergeImportedCheckins(res.checkins));
          }
        })
        .catch(() => {});

      api
        .getDashboard()
        .then((d) => {
          if (d.daily_battery) {
            saveOfflineBatterySnapshot(d.daily_battery);
            setSyncedBattery(d.daily_battery);
          }
          if (d.climbing_holiday) saveHolidayConfig(d.climbing_holiday);
          if (d.recent_climbing) setServerClimbing(d.recent_climbing);
          if (d.recent_finger) setServerFinger(d.recent_finger);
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

  const releaseWakeLock = () => {
    try {
      void wakeLockRef.current?.release?.();
    } catch {
      // ignore
    }
    wakeLockRef.current = null;
  };

  useEffect(() => {
    if (!timerRunning) {
      if (timerRef.current) window.clearInterval(timerRef.current);
      timerEndAtRef.current = null;
      releaseWakeLock();
      return;
    }

    if (!timerEndAtRef.current) {
      timerEndAtRef.current = Date.now() + Math.max(1, timerSec) * 1000;
    }

    try {
      const navWithWake = navigator as Navigator & {
        wakeLock?: { request: (type: 'screen') => Promise<{ release: () => Promise<void> }> };
      };
      void navWithWake.wakeLock
        ?.request?.('screen')
        .then((sent) => {
          wakeLockRef.current = sent;
        })
        .catch(() => {});
    } catch {
      // ignore
    }

    const syncRemaining = () => {
      if (!timerEndAtRef.current) return;
      const rem = Math.max(0, Math.ceil((timerEndAtRef.current - Date.now()) / 1000));
      setTimerSec(rem);
      if (rem <= 0) {
        timerEndAtRef.current = null;
        setTimerRunning(false);
        releaseWakeLock();
        playBeep();
      }
    };

    timerRef.current = window.setInterval(syncRemaining, 250);
    document.addEventListener('visibilitychange', syncRemaining);
    return () => {
      if (timerRef.current) window.clearInterval(timerRef.current);
      document.removeEventListener('visibilitychange', syncRemaining);
      releaseWakeLock();
    };
  }, [timerRunning]);

  const availableMethods = CLIMBING_METHODS_BY_TYPE[cType] || CLIMBING_METHODS_BY_TYPE.Endurance;
  const activeMethodMeta = useMemo(
    () => availableMethods.find((m) => m.id === cDrill) || availableMethods[0],
    [availableMethods, cDrill]
  );
  const activeSetConfig = useMemo(() => getMethodSetConfig(activeMethodMeta.id), [activeMethodMeta.id]);
  const activeFingerMeta = useMemo(
    () => findFingerMeta(fProto) || FINGER_EXERCISE_CATALOG[0],
    [fProto]
  );

  const resetSetLogsForDrill = (drillId: string, nextCount?: number) => {
    const cfg = getMethodSetConfig(drillId);
    const count = nextCount ?? cfg.defaultCount;
    setCSetsCount(count);
    setCSetLogs((prev) => resizeSetLogs(prev.map((s) => ({ ...s, outcome: cfg.outcomes[0] || '' })), count, cfg));
  };

  const handleSetCountChange = (newCount: number) => {
    const clamped = Math.max(1, Math.min(20, Math.round(newCount) || 1));
    setCSetsCount(clamped);
    setCSetLogs((prev) => resizeSetLogs(prev, clamped, activeSetConfig));
  };

  const updateSingleSet = (idx: number, patch: Partial<ClimbingSetLog>) => {
    setCSetLogs((prev) => prev.map((s, i) => (i === idx ? { ...s, ...patch } : s)));
  };

  const applyFirstGradeToAll = () => {
    const first = cSetLogs[0];
    if (!first) return;
    setCSetLogs((prev) =>
      prev.map((s) => ({
        ...s,
        grade: first.grade,
        secondary_grade: first.secondary_grade,
      }))
    );
    showToast('Copied Set 1 grade to all sets.');
  };

  const handleSelectSessionType = (newType: SessionPillar) => {
    setCType(newType);
    const first = CLIMBING_METHODS_BY_TYPE[newType][0];
    setCDrill(first.id);
    setCRopeMode(first.ropeModes[0] || 'Lead');
    if (first.defaultRestMin) setCRestMin(first.defaultRestMin);
    resetSetLogsForDrill(first.id);
    setShowMethodDetails(false);
  };

  const handleSelectDrill = (drillId: string) => {
    setCDrill(drillId);
    const meta = findMethodMeta(drillId);
    if (meta) {
      if (!meta.ropeModes.includes(cRopeMode)) {
        setCRopeMode(meta.ropeModes[0] || 'Lead');
      }
      if (meta.defaultRestMin) setCRestMin(meta.defaultRestMin);
    }
    resetSetLogsForDrill(drillId);
    setShowMethodDetails(false);
  };

  const activeDate = tab === 'finger' ? fDate : cDate;
  const suggestion = useMemo(
    () => findOfflineSuggestionForDate(programWeeks, activeDate),
    [programWeeks, activeDate]
  );
  const priorityStatus = useMemo(
    () => computeClientFingerAndJetlagStatus({ entries, travelMode, targetDate: activeDate }),
    [entries, travelMode, activeDate]
  );
  const activeTravelSwaps = useMemo(() => {
    const targetPs = suggestion.exact || suggestion.thisWeekSessions[0];
    if (!targetPs) return [];
    return recommendTravelSwaps(targetPs, travelMode, priorityStatus.finger, priorityStatus.jetlag);
  }, [suggestion, travelMode, priorityStatus]);

  const updateMobileTravelMode = (next: TravelModeConfig) => {
    setTravelMode(next);
    saveTravelModeConfig(next);
    if (!isStandalonePwa) {
      api.updateTravelMode(next).catch(() => {});
    }
  };

  const applyMobileTravelSwap = (sw: TravelSwapOption) => {
    const basePs = suggestion.exact;
    const seed: ProgramSession = basePs
      ? {
          ...basePs,
          session_type: sw.session_type,
          drill_type: sw.drill_type,
          rope_mode: sw.rope_mode,
          prescription_summary: sw.dose_summary,
          include_finger: sw.preserves_finger_stimulus ? 1 : basePs.include_finger,
        }
      : {
          id: `swap-${sw.id}-${Date.now()}`,
          week_code: computeIsoWeekCode(activeDate),
          weekday: '',
          date: activeDate,
          iso_weekday: 1,
          session_type: sw.session_type,
          drill_type: sw.drill_type,
          rope_mode: sw.rope_mode,
          target_dose: sw.dose_summary,
          prescription_summary: sw.dose_summary,
          stop_rule: '',
          technique_cue: '',
          include_finger: sw.preserves_finger_stimulus ? 1 : 0,
          finger_prescription: null,
          finger_protocol: null,
          finger_edge_mm: null,
          finger_sets: null,
          finger_reps: null,
          finger_weight_kg: null,
          is_deload: 0,
          status: 'modified',
        };
    setActiveSessionSeed(seed);
    setUnifiedAddDate(null);
    setUnifiedEditTarget(null);
    setUnifiedKey((k) => k + 1);
    setTab('session');
    setShowTravelDrawer(false);
    showToast(`Switched to ${sw.label}`);
  };
  const latestHealthDay = useMemo(() => {
    const keys = Object.keys(healthByDate).sort();
    return keys.length > 0 ? healthByDate[keys[keys.length - 1]] : null;
  }, [healthByDate]);

  const applyProgramSession = (ps: ProgramSession) => {
    setActiveSessionSeed(ps);
    setUnifiedAddDate(null);
    setUnifiedEditTarget(null);
    setUnifiedKey((k) => k + 1);
    setTab('session');
    const meta = findMethodMeta(ps.drill_type);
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
        timerEndAtRef.current = Date.now() + Math.max(1, fRestSec) * 1000;
        setTimerSec(fRestSec);
        setTimerRunning(true);
      }
      return next;
    });
  };

  const showToast = (msg: string) => {
    setToast(msg);
    setTimeout(() => setToast(null), 4000);
  };

  const handleLoadEntryForEdit = (entry: OfflineEntry) => {
    setEditingId(entry.id);
    if (entry.type === 'finger') {
      const st = fingerEntryToFormState(entry);
      setFDate(st.date);
      setFProto(st.protocolType);
      setFGrip(st.gripType);
      setFEdge(st.edgeMm);
      setFWeight(st.weightKg);
      setFSets(st.sets);
      setFReps(st.reps);
      setFHoldSec(st.holdSec);
      setFRestSec(st.restSec);
      setFRirL(st.rirLeft);
      setFRirR(st.rirRight);
      setFFeelingStrong(st.feelingStrong);
      setFSleepOk(st.sleepOk);
      setFIsDeload(st.isDeload);
      setFWarmupOk(st.warmupOk);
      setFAdherence(st.adherence);
      setFNotes(st.notes);
      setTab('finger');
    } else {
      const st = climbingEntryToFormState(entry, cRestMin);
      setCDate(st.date);
      setCType(st.sessionType);
      setCDrill(st.drillId);
      setCRopeMode(st.ropeMode);
      setCWallAngle(st.wallAngle);
      setCSessionEnding(st.sessionEnding);
      setCIndoor(st.indoor);
      setCVenueName(st.venueName);
      setCDuration(st.durationMin);
      setCSetsCount(st.setsCount);
      setCSetLogs(st.setLogs);
      setCRestMin(st.restMin);
      setCRpe(st.rpe);
      setCPump(st.pump);
      setCFeelingStrong(st.feelingStrong);
      setCSleepOk(st.sleepOk);
      setCIsDeload(st.isDeload);
      setCWarmupOk(st.warmupOk);
      setCTechniqueCue(st.techniqueCue);
      setCAdherence(st.adherence);
      setCChangedMode(st.changedMode);
      setCDeviationReason(st.deviationReason);
      setCNotes(st.notes);
      setTab('climbing');
    }
    showToast('Loaded saved workout for editing.');
  };

  const handleSaveFinger = async () => {
    const watchScore = healthByDate[fDate]?.sleep_score ?? null;
    const prevEntry = editingId
      ? entries.find((e): e is OfflineFingerEntry => e.id === editingId && e.type === 'finger') ?? null
      : null;
    const entry = buildFingerEntryFromForm(
      {
        date: fDate,
        protocolType: fProto,
        gripType: fGrip,
        edgeMm: fEdge,
        weightKg: fWeight,
        sets: fSets,
        reps: fReps,
        holdSec: fHoldSec,
        restSec: fRestSec,
        rirLeft: fRirL,
        rirRight: fRirR,
        feelingStrong: fFeelingStrong,
        sleepOk: fSleepOk,
        isDeload: fIsDeload,
        warmupOk: fWarmupOk,
        adherence: fAdherence,
        notes: fNotes,
      },
      {
        completedSets,
        editingId,
        prevEntry,
        watchSleepScore: watchScore,
      }
    );
    const wasEditing = Boolean(editingId);
    const updated = wasEditing ? updateOfflineEntry(entry) : addOfflineEntry(entry);
    setEntries(updated);
    setDeletedEntries(loadDeletedOfflineEntries());
    setEditingId(null);
    setFNotes('');
    setFAdherence('planned');
    setCompletedSets(Array(fSets).fill(false));

    if (!isStandalonePwa) {
      try {
        await api.createFinger(entry as unknown as Record<string, unknown>);
        setEntries(markAllSynced());
        setDeletedEntries(loadDeletedOfflineEntries());
        if (onDirectSaved) await onDirectSaved();
        showToast(wasEditing ? 'Finger workout updated in Mac DB!' : 'Finger workout saved to Mac database!');
        return;
      } catch {
        // fallback offline
      }
    }
    showToast(wasEditing ? 'Updated workout on phone! Tap Sync when ready.' : 'Saved offline on phone! Tap Sync when ready.');
  };

  const handleSaveClimbing = async () => {
    if (cVenueName.trim()) saveLastVenue(cIndoor, cVenueName.trim());

    const watchScore = healthByDate[cDate]?.sleep_score ?? null;
    const prevEntry = editingId
      ? entries.find((e): e is OfflineClimbingEntry => e.id === editingId && e.type === 'climbing') ?? null
      : null;
    const entry = buildClimbingEntryFromForm(
      {
        date: cDate,
        sessionType: cType,
        drillId: cDrill,
        ropeMode: cRopeMode,
        wallAngle: cWallAngle,
        sessionEnding: cSessionEnding,
        indoor: cIndoor,
        venueName: cVenueName,
        durationMin: cDuration,
        setsCount: cSetsCount,
        restMin: cRestMin,
        setLogs: cSetLogs,
        rpe: cRpe,
        pump: cPump,
        feelingStrong: cFeelingStrong,
        sleepOk: cSleepOk,
        isDeload: cIsDeload,
        warmupOk: cWarmupOk,
        techniqueCue: cTechniqueCue,
        adherence: cAdherence,
        changedMode: cChangedMode,
        deviationReason: cDeviationReason,
        notes: cNotes,
      },
      {
        editingId,
        prevEntry,
        watchSleepScore: watchScore,
        showSetsRest: Boolean(activeMethodMeta.showSetsRest),
        activeSetConfig,
      }
    );
    const wasEditing = Boolean(editingId);
    const updated = wasEditing ? updateOfflineEntry(entry) : addOfflineEntry(entry);
    setEntries(updated);
    setDeletedEntries(loadDeletedOfflineEntries());
    setEditingId(null);
    setCNotes('');
    setCAdherence('planned');
    setCChangedMode(false);
    setCDeviationReason('');
    resetSetLogsForDrill(cDrill, cSetsCount);

    if (!isStandalonePwa) {
      try {
        await api.createClimbing(entry as unknown as Record<string, unknown>);
        setEntries(markAllSynced());
        setDeletedEntries(loadDeletedOfflineEntries());
        if (onDirectSaved) await onDirectSaved();
        showToast(wasEditing ? 'Climbing workout updated in Mac DB!' : 'Climbing workout saved to Mac database!');
        return;
      } catch {
        // fallback offline
      }
    }
    showToast(wasEditing ? 'Updated workout on phone! Tap Sync to save to iCloud.' : 'Saved offline on phone! Tap Sync to save to iCloud.');
  };

  const handleShareToMac = async () => {
    if (!hasExportableChanges(entries, deletedEntries, checkinsByDate)) {
      showToast('No logged sessions, check-ins, or deletions yet to export.');
      return;
    }
    try {
      const mode = await exportAndShareEntries(entries, undefined, deletedEntries, checkinsByDate);
      if (mode === 'cancelled') {
        showToast('Share cancelled — logs remain safely stored on phone.');
        return;
      }
      setEntries(markAllSynced());
      setDeletedEntries(loadDeletedOfflineEntries());
      setCheckinsByDate(loadOfflineCheckins());
      showToast(
        mode === 'shared'
          ? 'Saved/Shared! Put the JSON in iCloud Drive → training_tracker/inbox'
          : 'Downloaded gym-log JSON! Drop into data/inbox/ on Mac.'
      );
    } catch (e) {
      showToast(`Export failed: ${e instanceof Error ? e.message : String(e)}`);
    }
  };

  const handleCopyLogsJson = async () => {
    if (!hasExportableChanges(entries, deletedEntries, checkinsByDate)) {
      showToast('No logged sessions, check-ins, or deletions yet to copy.');
      return;
    }
    try {
      await navigator.clipboard.writeText(
        buildExportPayloadJson(entries, undefined, deletedEntries, checkinsByDate)
      );
      setEntries(markAllSynced());
      setDeletedEntries(loadDeletedOfflineEntries());
      setCheckinsByDate(loadOfflineCheckins());
      showToast('Copied workout logs JSON! On Mac: Sync / Inbox → Paste Phone JSON.');
    } catch {
      showToast('Clipboard permission denied — use Sync button instead.');
    }
  };

  const applyImportedBundleObject = (parsed: unknown): string | null => {
    if (!parsed || typeof parsed !== 'object') return null;
    const obj = parsed as Record<string, unknown>;
    const msgs: string[] = [];

    const weeks = Array.isArray(parsed) ? (parsed as ProgramWeek[]) : (obj.weeks as ProgramWeek[] | undefined);
    if (Array.isArray(weeks) && weeks.length > 0 && weeks[0]?.week_code) {
      setProgramWeeks(weeks);
      saveOfflineProgram(weeks, 'mac_sync');
      setCustomPlanActive(true);
      msgs.push(`${weeks.length} program weeks`);
    }

    const healthDays = parseIncomingHealthPayload(parsed);
    if (healthDays.length > 0) {
      const updatedMap = saveOfflineHealthDays(healthDays);
      setHealthByDate(updatedMap);
      msgs.push(`${healthDays.length} Watch health day(s)`);
    }

    if (Array.isArray(obj.daily_checkins) && obj.daily_checkins.length > 0) {
      const merged = mergeImportedCheckins(obj.daily_checkins as DailyCheckinRow[]);
      setCheckinsByDate(merged);
      msgs.push(`${obj.daily_checkins.length} check-in(s)`);
    }

    if (obj.daily_battery && typeof obj.daily_battery === 'object' && (obj.daily_battery as DailyBatteryPayload).today) {
      const bat = obj.daily_battery as DailyBatteryPayload;
      saveOfflineBatterySnapshot(bat);
      setSyncedBattery(bat);
      msgs.push(`Battery ${bat.today.score}%`);
    }

    if (obj.travel_mode && typeof obj.travel_mode === 'object') {
      const tm = obj.travel_mode as TravelModeConfig;
      if (tm.equipment) {
        saveTravelModeConfig(tm);
        setTravelMode(tm);
        msgs.push('Traveling Mode');
      }
    }

    if (obj.climbing_holiday && typeof obj.climbing_holiday === 'object') {
      saveHolidayConfig(obj.climbing_holiday as import('../types').ClimbingHolidayConfig);
      msgs.push('Holiday Target');
    }

    if (Array.isArray(obj.recent_climbing)) {
      setServerClimbing(obj.recent_climbing as ClimbingSession[]);
    }
    if (Array.isArray(obj.recent_finger)) {
      setServerFinger(obj.recent_finger as FingerSession[]);
    }

    return msgs.length > 0 ? `Synced ${msgs.join(' + ')} onto this phone!` : null;
  };

  const handleImportProgramFile = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    try {
      const txt = await files[0].text();
      const parsed = parseJsonLenient(txt);
      const summary = applyImportedBundleObject(parsed);
      if (summary) {
        showToast(summary);
      } else {
        showToast('Unrecognized JSON file (expected program bundle or Watch health JSON).');
      }
    } catch {
      showToast('Invalid JSON file.');
    }
  };

  const handlePastePlanFromClipboard = async () => {
    try {
      const txt = await navigator.clipboard.readText();
      if (!txt || (!txt.trim().startsWith('{') && !txt.trim().startsWith('['))) {
        showToast('Clipboard has no JSON. Copy Plan or Health JSON first.');
        return;
      }
      const parsed = parseJsonLenient(txt);
      const summary = applyImportedBundleObject(parsed);
      if (summary) {
        showToast(summary);
      } else {
        showToast('Clipboard JSON is not a valid program plan or Watch health payload.');
      }
    } catch {
      showToast('Could not read clipboard — use File import instead.');
    }
  };

  const unsyncedCount = countUnsyncedChanges(entries, deletedEntries, checkinsByDate);
  const pumpInfo = PUMP_SCALE_REF.find((p) => p.level === cPump);
  const todayDateStr = todayIso();
  const clientBattery = useMemo(
    () =>
      computeClientDailyBattery({
        healthByDate,
        entries,
        programWeeks,
        checkinsByDate,
        syncedSnapshot: syncedBattery,
        targetDate: todayDateStr,
      }),
    [healthByDate, entries, programWeeks, checkinsByDate, syncedBattery, todayDateStr]
  );
  const batToday = clientBattery.today;
  const BatIcon =
    batToday.score >= 80
      ? BatteryFull
      : batToday.score >= 60
      ? BatteryCharging
      : batToday.score >= 40
      ? BatteryMedium
      : BatteryLow;

  const handleMorningSleepTap = async (val: SleepFeeling) => {
    const prevVal = checkinsByDate[todayDateStr]?.sleep_feeling ?? null;
    const nextVal = prevVal === val ? null : val;
    const updated = saveOfflineCheckin(todayDateStr, { sleep_feeling: val }, { toggle: true });
    setCheckinsByDate(updated);
    if (!isStandalonePwa) {
      try {
        const res = await api.saveCheckin({
          date: todayDateStr,
          sleep_feeling: nextVal ?? '',
        });
        saveOfflineCheckin(todayDateStr, { sleep_feeling: nextVal }, { synced: true });
        setCheckinsByDate(loadOfflineCheckins());
        if (res.daily_battery) {
          saveOfflineBatterySnapshot(res.daily_battery);
          setSyncedBattery(res.daily_battery);
        }
        if (onDirectSaved) await onDirectSaved();
      } catch {
        // stay saved offline
      }
    }
  };

  const handleMorningForearmTap = async (val: ForearmFeeling) => {
    const prevVal = checkinsByDate[todayDateStr]?.forearm_feeling ?? null;
    const nextVal = prevVal === val ? null : val;
    const updated = saveOfflineCheckin(todayDateStr, { forearm_feeling: val }, { toggle: true });
    setCheckinsByDate(updated);
    if (!isStandalonePwa) {
      try {
        const res = await api.saveCheckin({
          date: todayDateStr,
          forearm_feeling: nextVal ?? '',
        });
        saveOfflineCheckin(todayDateStr, { forearm_feeling: nextVal }, { synced: true });
        setCheckinsByDate(loadOfflineCheckins());
        if (res.daily_battery) {
          saveOfflineBatterySnapshot(res.daily_battery);
          setSyncedBattery(res.daily_battery);
        }
        if (onDirectSaved) await onDirectSaved();
      } catch {
        // stay saved offline
      }
    }
  };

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
      <div className="flex items-center justify-between gap-2">
        <span className="flex items-center gap-1.5 font-medium text-slate-300">
          <Moon className="h-3.5 w-3.5 text-sky-400" />
          Sleep &amp; Feeling Rested
        </span>
        <span className="text-[11px] text-slate-500">
          Watch sleep &amp; HRV attach later on Mac
        </span>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <button
          onClick={() => setSleepOk(true)}
          className={`min-h-[44px] rounded-xl border py-2 font-semibold transition ${
            sleepOk === true
              ? 'border-sky-400 bg-sky-500/20 text-sky-200'
              : 'border-slate-800 bg-slate-900 text-slate-400'
          }`}
        >
          ✓ Sleep OK · Felt Rested
        </button>
        <button
          onClick={() => setSleepOk(false)}
          className={`min-h-[44px] rounded-xl border py-2 font-semibold transition ${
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
    <div className="mx-auto max-w-md pb-8">
      {/* Top Sync Strip */}
      <div className="mb-3 rounded-2xl border border-slate-800 bg-[#111827] p-3 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <div>
            <div className="text-sm font-bold text-white">ClimbLog Mobile</div>
            <div className="text-[11px] text-slate-400">
              {unsyncedCount > 0 ? (
                <span className="font-medium text-amber-300">{unsyncedCount} pending sync change(s)</span>
              ) : (
                <span className="text-emerald-400">
                  All {entries.length} workout logs synced
                </span>
              )}
            </div>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              onClick={handleCopyLogsJson}
              title="Copy logs JSON for Mac Paste"
              className="flex min-h-[38px] items-center gap-1 rounded-xl border border-slate-700 bg-slate-800 px-2.5 py-1.5 text-[11px] font-medium text-slate-200 active:scale-95"
            >
              <Copy className="h-3.5 w-3.5 text-cyan-300" />
              Copy JSON
            </button>
            <button
              onClick={handleShareToMac}
              className="flex min-h-[38px] items-center gap-1.5 rounded-xl bg-emerald-600 px-3 py-1.5 text-xs font-semibold text-white active:scale-95"
            >
              {isStandalonePwa ? <Share2 className="h-3.5 w-3.5" /> : <UploadCloud className="h-3.5 w-3.5" />}
              Sync
            </button>
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-slate-800/80 pt-2 text-[11px]">
          <div className="flex items-center gap-2">
            <span className="text-slate-400">
              <strong className={customPlanActive ? 'text-cyan-300' : 'text-emerald-300'}>
                {customPlanActive ? 'Mac Plan' : '3-Pillar Plan'}
              </strong>
              {latestHealthDay ? (
                <span className="ml-1.5 text-sky-300">· Watch {latestHealthDay.date.slice(5)}</span>
              ) : null}
            </span>
            <button
              onClick={() => setShowSyncGuide((v) => !v)}
              className="rounded-md border border-slate-700 bg-slate-900 px-1.5 py-0.5 text-[10px] text-slate-300"
            >
              {showSyncGuide ? 'Hide Guide' : 'Auto-Sync Guide'}
            </button>
          </div>
          <div className="flex items-center gap-1.5">
            <button
              onClick={handlePastePlanFromClipboard}
              className="flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] font-medium text-cyan-300 active:scale-95"
            >
              <ClipboardPaste className="h-3 w-3" />
              Paste
            </button>
            <label
              title="Import iphone-sync-bundle.json, program-plan.json, or Watch health JSON from iCloud Drive"
              className="flex cursor-pointer items-center gap-1 rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] font-medium text-slate-200 active:scale-95"
            >
              <FolderDown className="h-3 w-3 text-emerald-400" />
              File
              <input
                type="file"
                accept=".json,.txt,application/json,text/plain"
                className="hidden"
                onChange={(e) => handleImportProgramFile(e.target.files)}
              />
            </label>
          </div>
        </div>

        {showSyncGuide && (
          <div className="rounded-xl border border-cyan-500/30 bg-slate-950/80 p-2.5 text-[11px] leading-relaxed text-slate-300 space-y-1.5">
            <div className="font-semibold text-cyan-300">Fast Workout &amp; Program Sync</div>
            <div>
              <strong className="text-white">1. Workouts → Mac:</strong> Tap <strong>Copy JSON</strong> → on Mac click <strong>Sync / Inbox → Paste Phone JSON</strong> (or tap <strong>Sync</strong> → save to{' '}
              <code className="text-emerald-300">iCloud Drive/training_tracker/inbox</code>).
            </div>
            <div>
              <strong className="text-white">2. Plan → Phone:</strong> On Mac click <strong>Copy Bundle for iPhone</strong> → tap <strong>Paste</strong> here (or <strong>File</strong> → <code className="text-sky-300">iphone-sync-bundle.json</code>).
            </div>
            <div>
              <strong className="text-white">3. Apple Watch (whenever you remember):</strong> Open <strong>Apple Health → Profile → Export All Health Data</strong> → save <code className="text-sky-300">export.zip</code> to <code className="text-emerald-300">training_tracker/inbox</code> so Mac retroactively enriches all logs.
            </div>
          </div>
        )}
      </div>

      {/* Daily Battery & Optional 1-Tap Morning Check-In Strip */}
      <div
        className={`mb-3 rounded-2xl border p-3 text-xs space-y-2 ${
          batToday.zone === 'peak'
            ? 'border-emerald-500/35 bg-emerald-950/20'
            : batToday.zone === 'ready'
            ? 'border-sky-500/35 bg-sky-950/20'
            : batToday.zone === 'moderate'
            ? 'border-amber-500/35 bg-amber-950/20'
            : 'border-rose-500/35 bg-rose-950/20'
        }`}
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <BatIcon
              className={`h-5 w-5 shrink-0 ${
                batToday.zone === 'peak'
                  ? 'text-emerald-300'
                  : batToday.zone === 'ready'
                  ? 'text-sky-300'
                  : batToday.zone === 'moderate'
                  ? 'text-amber-300'
                  : 'text-rose-300'
              }`}
            />
            <div>
              <div className="flex items-center gap-1.5">
                <span className="font-mono text-sm font-extrabold text-white">{batToday.score}%</span>
                <span className="text-[11px] font-semibold text-slate-200">{batToday.zone_label}</span>
              </div>
              <div className="font-mono text-[10px] text-slate-400">
                Sys {batToday.systemic}% · Arm {batToday.forearm}% · Fin {batToday.finger}%
              </div>
            </div>
          </div>

          <button
            type="button"
            onClick={() => setShowBatteryDetails((v) => !v)}
            className="flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-900/90 px-2 py-1 text-[10px] font-semibold text-slate-200"
          >
            Details
            {showBatteryDetails ? <ChevronUp className="h-3 w-3" /> : <ChevronDown className="h-3 w-3" />}
          </button>
        </div>

        {/* Always-accessible 1-Tap Sleep Check-In */}
        <div className="flex items-center justify-between gap-2 border-t border-slate-800/70 pt-2">
          <span className="text-[11px] text-slate-300">Sleep Check-In</span>
          <div className="grid grid-cols-3 gap-1">
            {(
              [
                { id: 'nok', label: 'NOK', active: 'border-rose-400 bg-rose-500/25 text-rose-100' },
                { id: 'ok', label: 'OK', active: 'border-sky-400 bg-sky-500/25 text-sky-100' },
                { id: 'great', label: 'Great', active: 'border-emerald-400 bg-emerald-500/25 text-emerald-100' },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => void handleMorningSleepTap(opt.id)}
                className={`min-h-[30px] rounded-lg border px-2.5 text-[11px] font-semibold transition ${
                  batToday.checkin_today.sleep_feeling === opt.id
                    ? opt.active
                    : 'border-slate-700 bg-slate-900 text-slate-400'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        {showBatteryDetails && (
          <div className="space-y-2 border-t border-slate-800/70 pt-2 text-[11px]">
            <div className="flex items-center justify-between gap-2">
              <span className="text-slate-300">Forearms / Fingers</span>
              <div className="grid grid-cols-3 gap-1">
                {(
                  [
                    { id: 'sore', label: 'Sore', active: 'border-amber-400 bg-amber-500/25 text-amber-100' },
                    { id: 'normal', label: 'Normal', active: 'border-slate-400 bg-slate-600/35 text-white' },
                    { id: 'fresh', label: 'Fresh', active: 'border-emerald-400 bg-emerald-500/25 text-emerald-100' },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => void handleMorningForearmTap(opt.id)}
                    className={`min-h-[30px] rounded-lg border px-2.5 text-[11px] font-semibold transition ${
                      batToday.checkin_today.forearm_feeling === opt.id
                        ? opt.active
                        : 'border-slate-700 bg-slate-900 text-slate-400'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="rounded-lg border border-slate-800 bg-slate-950/70 p-2 text-slate-200">
              <span className="font-semibold text-white">Plan Match:</span> {batToday.plan_match.advice}
            </div>
            <div className="rounded-lg border border-slate-800 bg-slate-950/70 p-2 text-slate-300">
              <span className="font-semibold text-sky-300">{batToday.verification_label}:</span>{' '}
              {batToday.verification_detail}
            </div>
          </div>
        )}
      </div>

      {/* Program Suggestion Banner (always populated) */}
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
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setShowTravelDrawer((v) => !v)}
                className={`flex items-center gap-1 rounded-lg border px-2 py-0.5 text-[10px] font-semibold ${
                  travelMode.enabled
                    ? 'border-cyan-400/50 bg-cyan-500/20 text-cyan-200'
                    : 'border-slate-700 bg-slate-900 text-slate-300'
                }`}
              >
                <Plane className="h-3 w-3" />
                {travelMode.enabled ? 'Travel ON' : 'Travel'}
              </button>
              {suggestion.week?.is_deload ? (
                <span className="rounded bg-cyan-500/20 px-2 py-0.5 text-[10px] font-bold uppercase text-cyan-300">
                  De-load
                </span>
              ) : null}
            </div>
          </div>

          {(priorityStatus.finger.status !== 'on_track' || priorityStatus.jetlag.active) && (
            <div className="mt-2 flex flex-wrap gap-1.5 text-[10px]">
              {priorityStatus.finger.status !== 'on_track' && (
                <span
                  className={`rounded-md px-2 py-0.5 font-semibold ${
                    priorityStatus.finger.status === 'overdue'
                      ? 'bg-rose-500/20 text-rose-200'
                      : 'bg-amber-500/20 text-amber-200'
                  }`}
                >
                  P1 Finger:{' '}
                  {priorityStatus.finger.effective_days_since !== null
                    ? `${priorityStatus.finger.effective_days_since}d ago`
                    : 'none yet'}{' '}
                  (&gt;7d Guard)
                </span>
              )}
              {priorityStatus.jetlag.active && (
                <span className="rounded-md bg-amber-500/20 px-2 py-0.5 font-semibold text-amber-200">
                  Jet-Lag Day {priorityStatus.jetlag.day_index}/7
                </span>
              )}
            </div>
          )}

          {showTravelDrawer && (
            <div className="mt-2.5 space-y-2.5 rounded-xl border border-cyan-500/30 bg-slate-950/80 p-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11px] font-semibold text-cyan-200">
                  Available Gym Equipment
                </span>
                <div className="flex gap-1.5">
                  <button
                    type="button"
                    onClick={() =>
                      updateMobileTravelMode({
                        ...travelMode,
                        enabled: true,
                        equipment: {
                          portable_finger_block: true,
                          boulder_wall: true,
                          moonboard_or_system_board: false,
                          rope_lead_or_tr: false,
                          auto_belay: false,
                          spray_wall: false,
                          pullup_bar_or_hangboard: true,
                        },
                      })
                    }
                    className="rounded border border-cyan-500/40 bg-cyan-500/10 px-2 py-0.5 text-[10px] font-semibold text-cyan-200"
                  >
                    Boulder Only
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      updateMobileTravelMode({
                        ...travelMode,
                        enabled: !travelMode.enabled,
                      })
                    }
                    className="rounded border border-slate-700 bg-slate-900 px-2 py-0.5 text-[10px] text-slate-200"
                  >
                    {travelMode.enabled ? 'Disable' : 'Enable'}
                  </button>
                </div>
              </div>
              <div className="border-t border-slate-800/80 pt-2">
                <StructuredDateSelect
                  label="International Arrival Date (7-day jet-lag window)"
                  value={travelMode.international_arrival_date}
                  showQuickChips
                  quickPreset="arrival"
                  onChange={(iso) =>
                    updateMobileTravelMode({
                      ...travelMode,
                      enabled: iso ? true : travelMode.enabled,
                      international_arrival_date: iso,
                    })
                  }
                />
              </div>
              <div className="flex flex-wrap gap-1.5">
                {TRAVEL_EQUIPMENT_LABELS.map(({ key, label }) => {
                  const checked = Boolean(travelMode.equipment[key as keyof TravelEquipment]);
                  return (
                    <button
                      key={key}
                      type="button"
                      onClick={() =>
                        updateMobileTravelMode({
                          ...travelMode,
                          enabled: true,
                          equipment: { ...travelMode.equipment, [key]: !checked },
                        })
                      }
                      className={`rounded-md border px-2 py-1 text-[10px] font-medium ${
                        checked
                          ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-200'
                          : 'border-slate-800 bg-slate-900 text-slate-500 line-through'
                      }`}
                    >
                      {checked ? '✓ ' : ''}
                      {label}
                    </button>
                  );
                })}
              </div>
              {activeTravelSwaps.length > 0 && (
                <div className="space-y-1.5 border-t border-slate-800 pt-2">
                  <div className="text-[10px] font-semibold uppercase tracking-wide text-slate-400">
                    1-Tap Goal-Preserving Switches
                  </div>
                  {activeTravelSwaps.map((sw) => (
                    <button
                      key={sw.id}
                      type="button"
                      onClick={() => applyMobileTravelSwap(sw)}
                      className="flex w-full items-start justify-between gap-2 rounded-lg border border-slate-800 bg-slate-900 p-2 text-left active:scale-[0.99]"
                    >
                      <div>
                        <div className="text-[11px] font-semibold text-white">{sw.label}</div>
                        <div className="text-[10px] text-slate-400">{sw.dose_summary}</div>
                      </div>
                      <ArrowRightLeft className="mt-0.5 h-3.5 w-3.5 shrink-0 text-cyan-300" />
                    </button>
                  ))}
                </div>
              )}
            </div>
          )}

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
                  className="min-h-[40px] flex-1 rounded-xl bg-emerald-600 py-1.5 font-semibold text-white active:scale-95"
                >
                  Load Today's Plan
                </button>
                <button
                  onClick={() => {
                    setActiveSessionSeed(null);
                    setUnifiedAddDate(null);
                    setUnifiedEditTarget(null);
                    setUnifiedKey((k) => k + 1);
                    setTab('session');
                    showToast('Cleared preset — pick any blocks for today.');
                  }}
                  className="flex min-h-[40px] items-center justify-center gap-1 rounded-xl border border-slate-700 bg-slate-900 px-3 py-1.5 text-slate-300"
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
                    className="min-h-[36px] rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1 text-[11px] text-slate-200 hover:border-emerald-500"
                  >
                    {ps.weekday.slice(0, 3)}: {ps.session_type}
                  </button>
                ))}
              </div>
            </div>
          )}
        </div>
      )}

      {editingId && (
        <div className="mb-3 flex items-center justify-between gap-2 rounded-xl border border-amber-500/40 bg-amber-500/15 px-3 py-2 text-xs text-amber-200">
          <span className="font-medium">Editing saved workout — save to update in place</span>
          <button
            onClick={() => {
              setEditingId(null);
              setCNotes('');
              setFNotes('');
              setCAdherence('planned');
              setCChangedMode(false);
              setCDeviationReason('');
              setFAdherence('planned');
              showToast('Edit cancelled.');
            }}
            className="flex items-center gap-1 rounded-lg bg-slate-900 px-2 py-1 text-[11px] text-slate-200"
          >
            <X className="h-3 w-3" />
            Cancel
          </button>
        </div>
      )}

      {toast && (
        <div className="mb-3 flex items-center gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/15 px-3 py-2 text-xs text-emerald-200">
          <CheckCircle2 className="h-4 w-4 shrink-0" />
          <span>{toast}</span>
        </div>
      )}

      {/* Unified 2-Tab Bar (Workout Session + Grouped History) */}
      <div className="mb-4 grid grid-cols-2 gap-1 rounded-2xl border border-slate-800 bg-slate-900 p-1 text-xs font-semibold">
        <button
          onClick={() => setTab('session')}
          className={`flex items-center justify-center gap-1.5 rounded-xl py-2.5 transition ${
            tab === 'session' ? 'bg-emerald-500/20 text-emerald-300' : 'text-slate-400'
          }`}
        >
          <Mountain className="h-4 w-4" />
          Workout Session
        </button>
        <button
          onClick={() => setTab('history')}
          className={`flex items-center justify-center gap-1.5 rounded-xl py-2.5 transition ${
            tab === 'history' ? 'bg-cyan-500/20 text-cyan-300' : 'text-slate-400'
          }`}
        >
          History ({Math.max(entries.length, serverClimbing.length + serverFinger.length)})
        </button>
      </div>

      {/* UNIFIED WORKOUT SESSION TAB */}
      {tab === 'session' && (() => {
        const targetD = unifiedEditTarget?.entry.date || unifiedAddDate || cDate;
        const existC = [
          ...entries.filter((e): e is OfflineClimbingEntry => e.type === 'climbing' && e.date === targetD),
          ...serverClimbing.filter((s) => s.date === targetD && !entries.some((e) => `pwa-${e.id}` === s.external_id || e.id === s.external_id)),
        ].map((c) => `${c.session_type || 'Climbing'} · ${findMethodMeta(c.drill_type || '')?.label || c.drill_type || 'Session'}`);
        const existF = [
          ...entries.filter((e): e is OfflineFingerEntry => e.type === 'finger' && e.date === targetD),
          ...serverFinger.filter((s) => s.date === targetD && s.protocol_type !== 'rest_skip' && !entries.some((e) => `pwa-${e.id}` === s.external_id || e.id === s.external_id)),
        ].map((f) => `${findFingerMeta(f.protocol_type)?.label || f.protocol_type} (${f.edge_mm ? `${f.edge_mm}mm · ` : ''}${f.sets}×${f.reps} @ ${f.weight_kg ?? '?'}kg)`);

        return (
          <UnifiedWorkoutPanel
            key={`${unifiedKey}-${activeSessionSeed?.id || 'default'}`}
            initialDate={unifiedAddDate || undefined}
            initialProgramSession={unifiedAddDate || unifiedEditTarget ? null : activeSessionSeed}
            prefilledEdit={unifiedEditTarget}
            contextBanner={unifiedAddDate ? `Adding an extra block to ${unifiedAddDate} — saved alongside existing blocks.` : null}
            existingDayBlocks={unifiedEditTarget ? undefined : { climbing: existC, finger: existF }}
            defaultFingerWeightKg={lastFinger?.weight_kg ?? 30}
            onCancelContext={() => {
              setUnifiedAddDate(null);
              setUnifiedEditTarget(null);
              setActiveSessionSeed(null);
              setUnifiedKey((k) => k + 1);
            }}
            onSaveBatch={async (batch, summary) => {
              if (!isStandalonePwa) {
                await api.saveSessionBatch(batch as Array<Record<string, unknown>>);
                if (onDirectSaved) await onDirectSaved();
                api.getDashboard().then((d) => {
                  if (d.daily_battery) {
                    saveOfflineBatterySnapshot(d.daily_battery);
                    setSyncedBattery(d.daily_battery);
                  }
                  if (d.recent_climbing) setServerClimbing(d.recent_climbing);
                  if (d.recent_finger) setServerFinger(d.recent_finger);
                }).catch(() => {});
                showToast(`Saved ${summary} to Mac DB & updated Daily Battery!`);
              } else {
                let latest = entries;
                for (const item of batch) {
                  const offItem = item as OfflineEntry;
                  const exists = latest.some((e) => e.id === offItem.id);
                  latest = exists ? updateOfflineEntry(offItem) : addOfflineEntry(offItem);
                }
                setEntries(latest);
                showToast(`Saved ${summary} locally on iPhone! Sync when ready.`);
              }
              setUnifiedAddDate(null);
              setUnifiedEditTarget(null);
              setActiveSessionSeed(null);
              setUnifiedKey((k) => k + 1);
            }}
          />
        );
      })()}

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

          {/* 4 Primary Session Types */}
          <div>
            <label className="text-xs font-medium text-slate-400">1. Session Type</label>
            <div className="mt-1.5 grid grid-cols-2 gap-1.5 text-xs sm:grid-cols-4">
              {(['Endurance', 'Power Endurance', 'Strength', 'Conditioning'] as SessionPillar[]).map((pillar) => (
                <button
                  key={pillar}
                  onClick={() => handleSelectSessionType(pillar)}
                  className={`rounded-xl border py-2.5 px-1 font-semibold transition ${
                    cType === pillar
                      ? pillar === 'Endurance'
                        ? 'border-emerald-400 bg-emerald-500/20 text-emerald-200'
                        : pillar === 'Power Endurance'
                        ? 'border-amber-400 bg-amber-500/20 text-amber-200'
                        : pillar === 'Conditioning'
                        ? 'border-teal-400 bg-teal-500/20 text-teal-200'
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

          {/* Venue + Structured Per-Set Builder (replaces old mixed Grades + bottom comment box) */}
          <div className="space-y-3 rounded-xl border border-slate-800 bg-slate-950/60 p-3">
            <div className="flex flex-wrap items-center gap-2">
              <div className="flex rounded-xl border border-slate-800 bg-slate-900 p-0.5 text-xs">
                <button
                  onClick={() => {
                    setCIndoor(true);
                    setCVenueName(loadLastVenues().indoor);
                  }}
                  className={`rounded-lg px-2.5 py-1.5 font-semibold transition ${
                    cIndoor ? 'bg-emerald-500/20 text-emerald-300' : 'text-slate-400'
                  }`}
                >
                  Indoor Gym
                </button>
                <button
                  onClick={() => {
                    setCIndoor(false);
                    setCVenueName(loadLastVenues().outdoor);
                  }}
                  className={`rounded-lg px-2.5 py-1.5 font-semibold transition ${
                    !cIndoor ? 'bg-amber-500/20 text-amber-300' : 'text-slate-400'
                  }`}
                >
                  Outdoor Crag
                </button>
              </div>
              <input
                type="text"
                value={cVenueName}
                onChange={(e) => setCVenueName(e.target.value)}
                placeholder={cIndoor ? 'Gym name (optional)' : 'Crag / sector (optional)'}
                className="min-w-0 flex-1 rounded-xl border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-white placeholder:text-slate-500"
              />
            </div>

            <div className="grid grid-cols-3 gap-2 text-xs">
              <div>
                <label className="text-[11px] text-slate-400">{activeSetConfig.itemLabel}s</label>
                <div className="mt-1 flex items-center justify-between rounded-lg border border-slate-700 bg-slate-950 px-1 py-1">
                  <button
                    onClick={() => handleSetCountChange(cSetsCount - 1)}
                    className="flex h-7 w-7 items-center justify-center rounded-md bg-slate-800 font-bold text-white"
                  >
                    -
                  </button>
                  <span className="font-mono font-bold text-white">{cSetsCount}</span>
                  <button
                    onClick={() => handleSetCountChange(cSetsCount + 1)}
                    className="flex h-7 w-7 items-center justify-center rounded-md bg-slate-800 font-bold text-white"
                  >
                    +
                  </button>
                </div>
              </div>

              <div>
                <label className="text-[11px] text-slate-400">Rest (min)</label>
                <input
                  type="number"
                  inputMode="decimal"
                  value={cRestMin}
                  onChange={(e) => setCRestMin(Number(e.target.value))}
                  className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-2 py-2 text-center font-mono text-white"
                />
              </div>

              <div>
                <label className="text-[11px] text-slate-400">Total (min)</label>
                <input
                  type="number"
                  inputMode="numeric"
                  value={cDuration}
                  onChange={(e) => setCDuration(Number(e.target.value))}
                  className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-2 py-2 text-center font-mono text-white"
                />
              </div>
            </div>

            {/* Rest Timer Strip inside Climbing Tab */}
            <div className="flex items-center justify-between rounded-lg border border-slate-800 bg-slate-900/70 px-2.5 py-1.5 text-xs">
              <span className="flex items-center gap-1.5 text-slate-300">
                <Clock className="h-3.5 w-3.5 text-cyan-300" />
                Set Rest Timer: <strong className="font-mono text-cyan-300">{fmtTimer(timerSec)}</strong>
              </span>
              <div className="flex items-center gap-1.5">
                <button
                  onClick={() => {
                    const sec = Math.max(30, Math.round((cRestMin || 5) * 60));
                    timerEndAtRef.current = Date.now() + sec * 1000;
                    setTimerSec(sec);
                    setTimerRunning(true);
                  }}
                  className="rounded-lg bg-cyan-600 px-2.5 py-1 text-[11px] font-semibold text-white"
                >
                  Start {cRestMin}m
                </button>
                {timerRunning && (
                  <button
                    onClick={() => setTimerRunning(false)}
                    className="rounded-lg bg-slate-800 px-2 py-1 text-[11px] text-slate-200"
                  >
                    Stop
                  </button>
                )}
              </div>
            </div>

            {/* Per-Set Structured Header & Same-Grade Shortcut */}
            <div className="flex items-center justify-between pt-1 text-xs">
              <span className="font-semibold text-slate-200">
                4. {activeMethodMeta.label} — Log Each {activeSetConfig.itemLabel}
              </span>
              {cSetLogs.length > 1 && (
                <button
                  onClick={applyFirstGradeToAll}
                  className="rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 text-[11px] font-medium text-cyan-300"
                >
                  Same grade for all
                </button>
              )}
            </div>

            <div className="space-y-2.5">
              {cSetLogs.map((s, idx) => (
                <div
                  key={s.set_num}
                  className="space-y-2 rounded-xl border border-slate-800 bg-[#0b1220] p-2.5 text-xs"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded-lg bg-slate-800 px-2 py-1 font-mono text-[11px] font-bold text-emerald-300">
                      {activeSetConfig.itemLabel} {s.set_num}
                    </span>

                    <input
                      type="text"
                      value={s.grade}
                      onChange={(e) => updateSingleSet(idx, { grade: e.target.value })}
                      placeholder={activeSetConfig.gradePlaceholder}
                      aria-label={`${activeSetConfig.itemLabel} ${s.set_num} ${activeSetConfig.gradeLabel}`}
                      className="min-w-0 flex-1 rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-white placeholder:text-slate-500"
                    />

                    {activeSetConfig.secondaryGradeLabel && (
                      <input
                        type="text"
                        value={s.secondary_grade || ''}
                        onChange={(e) => updateSingleSet(idx, { secondary_grade: e.target.value })}
                        placeholder={activeSetConfig.secondaryGradePlaceholder}
                        className="w-24 rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-white placeholder:text-slate-500"
                      />
                    )}

                    {activeSetConfig.hasDurationMin && (
                      <div className="flex items-center gap-1">
                        <input
                          type="number"
                          inputMode="numeric"
                          value={s.duration_min ?? ''}
                          onChange={(e) =>
                            updateSingleSet(idx, {
                              duration_min: e.target.value ? Number(e.target.value) : null,
                            })
                          }
                          placeholder="22"
                          className="w-14 rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-center font-mono text-white"
                        />
                        <span className="text-[11px] text-slate-400">min</span>
                      </div>
                    )}

                    {activeSetConfig.hasMaxHold && (
                      <div className="flex items-center gap-1">
                        <span className="text-[11px] text-slate-400">#</span>
                        <input
                          type="number"
                          inputMode="numeric"
                          value={s.max_hold ?? ''}
                          onChange={(e) =>
                            updateSingleSet(idx, {
                              max_hold: e.target.value ? Number(e.target.value) : null,
                            })
                          }
                          placeholder="42"
                          className="w-16 rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-center font-mono text-white"
                        />
                      </div>
                    )}

                    {activeSetConfig.hasMoves && (
                      <div className="flex items-center gap-1">
                        <input
                          type="number"
                          inputMode="numeric"
                          value={s.moves ?? ''}
                          onChange={(e) =>
                            updateSingleSet(idx, {
                              moves: e.target.value ? Number(e.target.value) : null,
                            })
                          }
                          placeholder="100"
                          className="w-16 rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-center font-mono text-white"
                        />
                        <span className="text-[11px] text-slate-400">moves</span>
                      </div>
                    )}

                    {activeSetConfig.hasTries && (
                      <div className="flex items-center gap-1">
                        <input
                          type="number"
                          inputMode="numeric"
                          value={s.tries ?? ''}
                          onChange={(e) =>
                            updateSingleSet(idx, {
                              tries: e.target.value ? Number(e.target.value) : null,
                            })
                          }
                          placeholder="2"
                          className="w-12 rounded-lg border border-slate-700 bg-slate-950 px-1.5 py-1.5 text-center font-mono text-white"
                        />
                        <span className="text-[11px] text-slate-400">tries</span>
                      </div>
                    )}
                  </div>

                  {/* Per-set outcome pills */}
                  <div className="border-t border-slate-800/80 pt-2">
                <StructuredDateSelect
                  label="International Arrival Date (7-day jet-lag window)"
                  value={travelMode.international_arrival_date}
                  showQuickChips
                  quickPreset="arrival"
                  onChange={(iso) =>
                    updateMobileTravelMode({
                      ...travelMode,
                      enabled: iso ? true : travelMode.enabled,
                      international_arrival_date: iso,
                    })
                  }
                />
              </div>
              <div className="flex flex-wrap gap-1.5">
                    {activeSetConfig.outcomes.map((out) => (
                      <button
                        key={out}
                        onClick={() => updateSingleSet(idx, { outcome: out })}
                        className={`rounded-lg border px-2.5 py-1 text-[11px] font-medium transition ${
                          s.outcome === out
                            ? 'border-cyan-400 bg-cyan-500/20 text-cyan-200'
                            : 'border-slate-800 bg-slate-900 text-slate-400'
                        }`}
                      >
                        {out}
                      </button>
                    ))}
                  </div>

                  {/* Per-set comment (replaces bottom catch-all comment box) */}
                  <input
                    type="text"
                    value={s.comment}
                    onChange={(e) => updateSingleSet(idx, { comment: e.target.value })}
                    placeholder={activeSetConfig.commentPlaceholder}
                    className="w-full rounded-lg border border-slate-800 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-100 placeholder:text-slate-500"
                  />
                </div>
              ))}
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
                  className={`min-h-[44px] rounded-xl border py-2 text-xs font-bold transition ${feelingButtonStyle(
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

          {/* RPE 1-10 (2 rows x 5 thumb-sized targets for iPhone 18 Pro) */}
          <div>
            <div className="flex justify-between text-xs">
              <span className="text-slate-400">Effort (RPE 1–10)</span>
              <span className="font-bold text-amber-300">{cRpe} / 10</span>
            </div>
            <div className="mt-1.5 grid grid-cols-5 gap-1.5">
              {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((v) => (
                <button
                  key={v}
                  onClick={() => setCRpe(v)}
                  className={`min-h-[44px] rounded-xl py-2 text-xs font-bold ${
                    cRpe === v ? 'bg-amber-500 text-slate-950' : 'bg-slate-900 text-slate-400'
                  }`}
                >
                  {v}
                </button>
              ))}
            </div>
          </div>

          {/* Peak Pump 1-10 (2 rows x 5 thumb-sized targets for iPhone 18 Pro) */}
          <div>
            <div className="flex justify-between text-xs">
              <span className="text-slate-400">Peak Pump (1–10)</span>
              <span className="font-bold text-rose-300">
                {cPump}/10 · {pumpInfo?.meaning}
              </span>
            </div>
            <div className="mt-1.5 grid grid-cols-5 gap-1.5">
              {[1, 2, 3, 4, 5, 6, 7, 8, 9, 10].map((v) => (
                <button
                  key={v}
                  onClick={() => setCPump(v)}
                  className={`min-h-[44px] rounded-xl py-2 text-xs font-bold ${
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

          {cNotes.length > 0 && (
            <div className="space-y-1">
              <label className="text-xs font-medium text-slate-400">Session Note</label>
              <textarea
                rows={2}
                value={cNotes}
                onChange={(e) => setCNotes(e.target.value)}
                placeholder="Optional session notes..."
                className="w-full rounded-xl border border-slate-700 bg-slate-950 p-2.5 text-xs text-white placeholder:text-slate-500"
              />
            </div>
          )}

          <button
            onClick={handleSaveClimbing}
            className="min-h-[48px] w-full rounded-xl bg-emerald-500 py-3 text-sm font-bold text-slate-950 active:scale-[0.99]"
          >
            {editingId ? `Update ${cType} Workout` : `Save ${cType} Workout`}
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

          {fAdherence === 'changed' && (
            <div className="flex items-center justify-between rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-1.5 text-[11px] text-amber-200">
              <span>Marked as different from today&apos;s plan</span>
              <button
                onClick={() => setFAdherence('planned')}
                className="rounded-lg bg-slate-900 px-2 py-0.5 text-[10px] font-semibold text-slate-200"
              >
                Reset
              </button>
            </div>
          )}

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
            <div className="flex items-center justify-between gap-2 text-xs text-slate-400">
              <span>Weight (kg) — negative = pulley help</span>
              <div className="flex items-center gap-1">
                <input
                  type="number"
                  step={0.5}
                  inputMode="decimal"
                  value={fWeight}
                  onChange={(e) => {
                    const v = Number(e.target.value);
                    if (Number.isFinite(v)) setFWeight(v);
                  }}
                  className="w-20 rounded-lg border border-slate-700 bg-slate-900 px-2 py-1 text-right font-mono font-bold text-amber-300"
                />
                <span className="font-mono text-xs text-amber-300">kg</span>
              </div>
            </div>
            <div className="mt-2 grid grid-cols-4 gap-2 text-xs font-semibold">
              <button onClick={() => setFWeight((w) => Number((w - 2.5).toFixed(1)))} className="min-h-[42px] rounded-lg bg-slate-800 py-2 text-slate-200">-2.5</button>
              <button onClick={() => setFWeight((w) => Number((w - 0.5).toFixed(1)))} className="min-h-[42px] rounded-lg bg-slate-800 py-2 text-slate-200">-0.5</button>
              <button onClick={() => setFWeight((w) => Number((w + 0.5).toFixed(1)))} className="min-h-[42px] rounded-lg bg-slate-800 py-2 text-slate-200">+0.5</button>
              <button onClick={() => setFWeight((w) => Number((w + 2.5).toFixed(1)))} className="min-h-[42px] rounded-lg bg-slate-800 py-2 text-slate-200">+2.5</button>
            </div>
          </div>

          <div className="grid grid-cols-4 gap-2 text-center text-xs">
            <div className="rounded-xl border border-slate-800 bg-slate-950 p-2">
              <div className="text-[10px] text-slate-400">Sets</div>
              <input type="number" inputMode="numeric" value={fSets} onChange={(e) => setFSets(Math.max(1, Number(e.target.value)))} className="mt-1 w-full bg-transparent text-center font-mono text-sm font-bold text-white focus:outline-none" />
            </div>
            <div className="rounded-xl border border-slate-800 bg-slate-950 p-2">
              <div className="text-[10px] text-slate-400">Reps</div>
              <input type="number" inputMode="numeric" value={fReps} onChange={(e) => setFReps(Math.max(1, Number(e.target.value)))} className="mt-1 w-full bg-transparent text-center font-mono text-sm font-bold text-white focus:outline-none" />
            </div>
            <div className="rounded-xl border border-slate-800 bg-slate-950 p-2">
              <div className="text-[10px] text-slate-400">Hold(s)</div>
              <input type="number" inputMode="decimal" value={fHoldSec} onChange={(e) => setFHoldSec(Number(e.target.value))} className="mt-1 w-full bg-transparent text-center font-mono text-sm font-bold text-white focus:outline-none" />
            </div>
            <div className="rounded-xl border border-slate-800 bg-slate-950 p-2">
              <div className="text-[10px] text-slate-400">Rest(s)</div>
              <input type="number" inputMode="numeric" step={30} value={fRestSec} onChange={(e) => setFRestSec(Number(e.target.value))} className="mt-1 w-full bg-transparent text-center font-mono text-sm font-bold text-white focus:outline-none" />
            </div>
          </div>

          <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-3">
            <div className="flex items-center justify-between">
              <span className="text-xs font-medium text-slate-300">Tap Set → Rest Timer</span>
              <div className="flex items-center gap-2 font-mono text-sm font-bold text-cyan-300">
                <Clock className="h-4 w-4" />
                {fmtTimer(timerSec)}
                <button
                  onClick={() => {
                    if (timerRunning) {
                      setTimerRunning(false);
                    } else {
                      const nextSec = timerSec > 0 ? timerSec : fRestSec;
                      timerEndAtRef.current = Date.now() + Math.max(1, nextSec) * 1000;
                      setTimerSec(nextSec);
                      setTimerRunning(true);
                    }
                  }}
                  className="rounded bg-slate-800 p-1.5 text-slate-200"
                >
                  {timerRunning ? <Pause className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
                </button>
                <button
                  onClick={() => {
                    timerEndAtRef.current = null;
                    setTimerRunning(false);
                    setTimerSec(fRestSec);
                  }}
                  className="rounded bg-slate-800 p-1.5 text-slate-200"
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
            className="min-h-[48px] w-full rounded-xl bg-amber-500 py-3 text-sm font-bold text-slate-950 active:scale-[0.99]"
          >
            {editingId ? 'Update Finger Workout' : 'Save Finger Workout'}
          </button>
        </div>
      )}

      {/* TAB 3: GROUPED HISTORY (+ Add Block & Edit) */}
      {tab === 'history' && (() => {
        const dayMap = new Map<string, UnifiedDayRecord>();
        const ensure = (d: string) => {
          if (!dayMap.has(d)) dayMap.set(d, { date: d, climbing: [], finger: [] });
          return dayMap.get(d)!;
        };
        const seenIds = new Set<string>();
        for (const e of entries) {
          seenIds.add(e.id);
          seenIds.add(`pwa-${e.id}`);
          const rec = ensure(e.date);
          if (e.type === 'climbing') rec.climbing.push(e);
          else rec.finger.push(e);
        }
        for (const c of serverClimbing) {
          if (seenIds.has(c.external_id)) continue;
          ensure(c.date).climbing.push(c);
        }
        for (const f of serverFinger) {
          if (f.protocol_type === 'rest_skip' || seenIds.has(f.external_id)) continue;
          ensure(f.date).finger.push(f);
        }
        const groupedDays = Array.from(dayMap.values()).sort((a, b) => b.date.localeCompare(a.date));

        return (
          <div className="space-y-4">
            <GroupedDayHistory
              days={groupedDays}
              onAddBlockForDay={(day) => {
                setUnifiedEditTarget(null);
                setUnifiedAddDate(day.date);
                setUnifiedKey((k) => k + 1);
                setTab('session');
              }}
              onEditClimbing={(c) => {
                setUnifiedAddDate(null);
                setUnifiedEditTarget({ type: 'climbing', entry: c });
                setUnifiedKey((k) => k + 1);
                setTab('session');
              }}
              onEditFinger={(f) => {
                setUnifiedAddDate(null);
                setUnifiedEditTarget({ type: 'finger', entry: f });
                setUnifiedKey((k) => k + 1);
                setTab('session');
              }}
              onDeleteBlock={async (id) => {
                const nextEntries = deleteOfflineEntry(id);
                setEntries(nextEntries);
                setDeletedEntries(loadDeletedOfflineEntries());
                setServerClimbing((prev) => prev.filter((c) => c.external_id !== id));
                setServerFinger((prev) => prev.filter((f) => f.external_id !== id));
                if (!isStandalonePwa) {
                  try {
                    await api.deletePwaEntry(id);
                    setEntries(markAllSynced());
                    setDeletedEntries(loadDeletedOfflineEntries());
                    if (onDirectSaved) await onDirectSaved();
                    api.getDashboard().then((d) => {
                      if (d.daily_battery) {
                        saveOfflineBatterySnapshot(d.daily_battery);
                        setSyncedBattery(d.daily_battery);
                      }
                      if (d.recent_climbing) setServerClimbing(d.recent_climbing);
                      if (d.recent_finger) setServerFinger(d.recent_finger);
                    }).catch(() => {});
                    showToast('Deleted block from Mac database.');
                    return;
                  } catch {
                    // fallback offline
                  }
                }
                showToast('Deleted on phone — tap Sync to remove from Mac too.');
              }}
            />
          </div>
        );
      })()}
      {false && tab === 'history' && (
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
                      onClick={() => handleLoadEntryForEdit(e)}
                      title="Edit saved workout"
                      className="rounded-lg bg-slate-800 p-1.5 text-slate-300 hover:text-white"
                    >
                      <Pencil className="h-3.5 w-3.5" />
                    </button>
                    {confirmDeleteId === e.id ? (
                      <button
                        onClick={async () => {
                          const nextEntries = deleteOfflineEntry(e.id);
                          setEntries(nextEntries);
                          setDeletedEntries(loadDeletedOfflineEntries());
                          setConfirmDeleteId(null);
                          if (editingId === e.id) {
                            setEditingId(null);
                          }
                          if (!isStandalonePwa) {
                            try {
                              await api.deletePwaEntry(e.id);
                              setEntries(markAllSynced());
                              setDeletedEntries(loadDeletedOfflineEntries());
                              if (onDirectSaved) await onDirectSaved();
                              showToast('Deleted workout from Mac database.');
                              return;
                            } catch {
                              // fallback offline
                            }
                          }
                          showToast('Deleted on phone — tap Sync or Copy JSON to remove from Mac too.');
                        }}
                        className="rounded-lg bg-rose-600 px-2 py-1 text-[10px] font-bold text-white"
                      >
                        Confirm?
                      </button>
                    ) : (
                      <button
                        onClick={() => {
                          setConfirmDeleteId(e.id);
                          setTimeout(() => {
                            setConfirmDeleteId((cur) => (cur === e.id ? null : cur));
                          }, 3500);
                        }}
                        title="Delete workout"
                        className="rounded-lg bg-slate-800 p-1.5 text-slate-400 hover:text-rose-400"
                      >
                        <Trash2 className="h-3.5 w-3.5" />
                      </button>
                    )}
                  </div>
                </div>
                <div className="mt-1.5 text-slate-300">
                  {e.type === 'finger'
                    ? `${e.protocol_type} · ${e.edge_mm}mm ${e.grip_type} · ${e.sets}×${e.reps} @ ${e.weight_kg}kg`
                    : `${findMethodMeta(e.drill_type)?.label || e.drill_type} (${e.rope_mode})${
                        e.location_style && e.location_style !== e.rope_mode ? ` · ${e.location_style}` : ''
                      } · RPE ${e.rpe} · Pump ${e.peak_pump}`}
                </div>
                {e.type === 'climbing' && e.set_logs && e.set_logs.length > 0 && (
                  <div className="mt-2 space-y-1">
                    {e.set_logs.map((s) => (
                      <div
                        key={s.set_num}
                        className="rounded-lg border border-slate-800/80 bg-slate-950/60 px-2 py-1 text-[11px] text-slate-300"
                      >
                        <span className="font-mono font-semibold text-emerald-300">S{s.set_num}</span>{' '}
                        {s.grade ? <strong className="text-white">{s.grade}</strong> : null}
                        {s.secondary_grade ? <span className="text-slate-400"> / {s.secondary_grade}</span> : null}
                        {s.duration_min ? <span className="text-cyan-300"> · {s.duration_min}m</span> : null}
                        {s.max_hold ? <span className="text-emerald-300"> · Hold #{s.max_hold}</span> : null}
                        {s.tries ? <span className="text-slate-400"> · {s.tries} tries</span> : null}
                        {s.outcome ? (
                          <span className="ml-1.5 rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-cyan-200">
                            {s.outcome}
                          </span>
                        ) : null}
                        {s.comment ? <span className="ml-1.5 text-slate-400">— {s.comment}</span> : null}
                      </div>
                    ))}
                  </div>
                )}
                {e.notes && <p className="mt-1 text-slate-400">{e.notes}</p>}
              </div>
            ))
          )}
        </div>
      )}
    </div>
  );
};
