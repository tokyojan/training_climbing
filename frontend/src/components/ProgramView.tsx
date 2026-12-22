import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowRightLeft,
  BookOpen,
  Calendar,
  CheckCircle2,
  Copy,
  Download,
  Edit3,
  Loader2,
  Moon,
  Plane,
  PlayCircle,
  RotateCcw,
  Save,
  Sparkles,
  Square,
  Sun,
  X,
} from 'lucide-react';
import { api } from '../lib/api';
import { buildWeekDeloadTogglePayload } from '../lib/loggerWorkflows';
import {
  CLIMBING_METHODS_BY_TYPE,
  findMethodMeta,
  saveOfflineProgram,
  WHITE_PAPER_PRINCIPLES,
} from '../lib/methodCatalog';
import {
  DEFAULT_TRAVEL_MODE,
  saveTravelModeConfig,
  TRAVEL_EQUIPMENT_LABELS,
} from '../lib/travelPriorityEngine';
import type {
  AdaptPreview,
  CoachConversation,
  CoachStatus,
  ProgramPayload,
  ProgramSession,
  ProgramWeek,
  SessionPillar,
  StreamProgressState,
  TravelEquipment,
  TravelModeConfig,
  TravelSwapOption,
} from '../types';
import { AdaptationPreviewCard } from './AdaptationPreviewCard';
import { ClimbingHolidayPanel } from './ClimbingHolidayPanel';
import { stripMarkdownPreview } from './MarkdownContent';

interface ProgramViewProps {
  onLogSession: (ps: ProgramSession) => void;
  onOpenSync?: () => void;
}

export const ProgramView: React.FC<ProgramViewProps> = ({ onLogSession, onOpenSync }) => {
  const [program, setProgram] = useState<ProgramPayload | null>(null);
  const [coachStatus, setCoachStatus] = useState<CoachStatus | null>(null);
  const [coachReports, setCoachReports] = useState<CoachConversation[]>([]);
  const [selectedReportId, setSelectedReportId] = useState<string>('fresh');
  const [selectedModel, setSelectedModel] = useState<string>('carbon_high');
  const [adaptNote, setAdaptNote] = useState<string>('');
  const [adapting, setAdapting] = useState(false);
  const [applyingPreview, setApplyingPreview] = useState(false);
  const [adaptProgress, setAdaptProgress] = useState<StreamProgressState | null>(null);
  const [elapsedTick, setElapsedTick] = useState(0);
  const [preview, setPreview] = useState<AdaptPreview | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showPrinciples, setShowPrinciples] = useState(false);
  const [showAdaptPanel, setShowAdaptPanel] = useState(false);
  const [programSubtab, setProgramSubtab] = useState<'weekly' | 'travel' | 'holiday'>('weekly');
  const [savingTravel, setSavingTravel] = useState(false);
  const [weekFilter, setWeekFilter] = useState<'upcoming' | 'past' | 'all'>('upcoming');
  const abortRef = useRef<AbortController | null>(null);
  const currentWeekRef = useRef<HTMLDivElement | null>(null);

  // Inline editing state
  const [editingSession, setEditingSession] = useState<ProgramSession | null>(null);

  const loadProgram = async () => {
    try {
      const [prog, st, hist] = await Promise.all([
        api.getProgram(),
        api.getCoachStatus(),
        api.getCoachHistory().catch(() => ({ conversations: [] })),
      ]);
      setProgram(prog);
      setCoachStatus(st);
      setCoachReports(hist.conversations);
      saveOfflineProgram(prog.weeks);
      if (prog.travel_mode) saveTravelModeConfig(prog.travel_mode);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  useEffect(() => {
    loadProgram();
    return () => abortRef.current?.abort();
  }, []);

  useEffect(() => {
    if (!adapting) {
      setElapsedTick(0);
      return;
    }
    const id = window.setInterval(() => setElapsedTick((s) => s + 1), 1000);
    return () => window.clearInterval(id);
  }, [adapting]);

  const handleAdapt = async () => {
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;

    setAdapting(true);
    setError(null);
    setMessage(null);
    setElapsedTick(0);
    setAdaptProgress({
      stage: 'preparing',
      message: 'Preparing compact training context...',
      elapsed_sec: 0,
      chars_received: 0,
      streamed_text: '',
    });

    try {
      const chosenConvId = selectedReportId === 'fresh' ? null : Number(selectedReportId);
      const res = await api.adaptProgramStream(
        {
          model: selectedModel,
          note: adaptNote,
          conversation_id: chosenConvId,
          use_rule_fallback: true,
        },
        (ev) => {
          setAdaptProgress((prev) => {
            const base: StreamProgressState = prev ?? {
              stage: 'preparing',
              message: 'Connecting...',
              elapsed_sec: 0,
              chars_received: 0,
              streamed_text: '',
            };
            return {
              stage: ev.stage || base.stage,
              message: ev.message || base.message,
              elapsed_sec: ev.elapsed_sec ?? base.elapsed_sec,
              chars_received: ev.chars_received ?? base.chars_received,
              streamed_text: ev.delta ? base.streamed_text + ev.delta : base.streamed_text,
            };
          });
        },
        ctrl.signal
      );
      setPreview(res);
    } catch (e) {
      if (e instanceof Error && e.name === 'AbortError') {
        setMessage('Program adaptation cancelled.');
      } else {
        setError(e instanceof Error ? e.message : String(e));
      }
    } finally {
      abortRef.current = null;
      setAdapting(false);
    }
  };

  const handleCancelAdapt = () => {
    abortRef.current?.abort();
  };

  const handleApplyAdaptation = async () => {
    if (!preview) return;
    setApplyingPreview(true);
    setError(null);
    try {
      const res = await api.applyProgramAdaptation({
        proposed_weeks: preview.proposed_weeks,
        summary: adaptNote || `Adapted via ${preview.model_used}`,
        model_used: preview.model_used,
      });
      setPreview(null);
      setMessage(`Applied dynamic adaptation (${res.weeks_updated} week(s), ${res.sessions_updated} sessions updated).`);
      await loadProgram();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setApplyingPreview(false);
    }
  };

  const handleUndo = async () => {
    setError(null);
    const res = await api.undoProgramAdaptation();
    if (res.restored) {
      setMessage(`Restored previous program snapshot (${res.summary}).`);
      await loadProgram();
    } else {
      setMessage(res.message || 'Nothing to undo.');
    }
  };

  const handleToggleWeekDeload = async (wkCode: string, currentVal: number) => {
    await api.upsertProgramWeek(buildWeekDeloadTogglePayload(wkCode, currentVal));
    await loadProgram();
  };

  const handleSaveEdit = async () => {
    if (!editingSession) return;
    await api.updateProgramSession(editingSession.id, {
      session_type: editingSession.session_type,
      drill_type: editingSession.drill_type,
      rope_mode: editingSession.rope_mode,
      is_deload: editingSession.is_deload,
      prescription_summary: editingSession.prescription_summary,
      finger_prescription: editingSession.finger_prescription,
      include_finger: editingSession.include_finger,
    });
    setEditingSession(null);
    setMessage('Updated session prescription.');
    await loadProgram();
  };

  const buildIphoneSyncBundle = async () => {
    if (!program) return null;
    let dailyHealth: Array<Record<string, unknown>> = [];
    try {
      const h = await api.getHealthTrends();
      dailyHealth = h.series.slice(-45).map((r) => ({
        date: r.date,
        sleep_total_min: r.sleep_total_min,
        sleep_deep_min: r.sleep_deep_min,
        sleep_rem_min: r.sleep_rem_min,
        sleep_core_min: r.sleep_core_min,
        sleep_awake_min: r.sleep_awake_min,
        sleep_score: r.sleep_score,
        sleep_source: r.sleep_source,
        hrv_ms: r.hrv_ms,
        hrv_overnight_ms: r.hrv_overnight_ms,
        hrv_effective_ms: r.hrv_effective_ms,
        rhr_bpm: r.rhr_bpm,
        resp_rate: r.resp_rate,
        body_mass_kg: r.body_mass_kg,
      }));
    } catch {
      // fall back to program-only export if health fetch fails
    }
    let dailyCheckins: Array<Record<string, unknown>> = [];
    try {
      const ck = await api.getCheckins();
      dailyCheckins = ck.checkins.slice(0, 45).reverse() as unknown as Array<Record<string, unknown>>;
    } catch {
      // ignore if check-ins unavailable
    }
    return {
      schema: 'climblog-bundle-v1',
      exported_at: new Date().toISOString(),
      weeks: program.weeks,
      daily_health: dailyHealth,
      daily_checkins: dailyCheckins,
      travel_mode: program.travel_mode || DEFAULT_TRAVEL_MODE,
    };
  };

  const handleSaveTravelMode = async (nextCfg: TravelModeConfig) => {
    setSavingTravel(true);
    setError(null);
    try {
      const res = await api.updateTravelMode(nextCfg);
      saveTravelModeConfig(res.travel_mode);
      setMessage(res.travel_mode.enabled ? 'Traveling Mode updated & synced to iPhone bundle.' : 'Returned to home gym setup.');
      await loadProgram();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setSavingTravel(false);
    }
  };

  const handleApplyTravelSwapToPlan = async (ps: ProgramSession, sw: TravelSwapOption) => {
    try {
      await api.updateProgramSession(ps.id, {
        session_type: sw.session_type,
        drill_type: sw.drill_type,
        rope_mode: sw.rope_mode,
        prescription_summary: sw.dose_summary,
        status: 'modified',
      });
      setMessage(`Swapped ${ps.weekday} to ${sw.label}.`);
      await loadProgram();
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const handleLogTravelSwap = (ps: ProgramSession, sw: TravelSwapOption) => {
    onLogSession({
      ...ps,
      session_type: sw.session_type,
      drill_type: sw.drill_type,
      rope_mode: sw.rope_mode,
      prescription_summary: sw.dose_summary,
      status: 'modified',
    });
  };

  const handleExportProgramToPhone = async () => {
    const bundle = await buildIphoneSyncBundle();
    if (!bundle) return;
    const blob = new Blob([JSON.stringify(bundle, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'iphone-sync-bundle.json';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    setMessage(
      `Exported iphone-sync-bundle.json (${bundle.weeks.length} weeks + ${bundle.daily_health.length} Watch days) — open in iPhone ClimbLog → "File" button.`
    );
  };

  const handleCopyPlanForPhone = async () => {
    const bundle = await buildIphoneSyncBundle();
    if (!bundle) return;
    try {
      await navigator.clipboard.writeText(JSON.stringify(bundle, null, 2));
      setMessage(
        `Copied plan + ${bundle.daily_health.length} Watch health days to Clipboard! On your iPhone, open ClimbLog → Paste.`
      );
    } catch {
      setError('Could not copy to clipboard — use Export Plan File instead.');
    }
  };

  if (!program) {
    return (
      <div className="flex h-48 items-center justify-center text-slate-400">
        <Loader2 className="mr-2 h-5 w-5 animate-spin text-emerald-400" />
        Loading dynamic training program...
      </div>
    );
  }

  const currentWeek =
    program.weeks.find((w) => w.week_code === program.current_week_code) ?? null;
  const upcomingWeeks = program.weeks.filter((w) => w.week_code > program.current_week_code);
  const pastWeeks = [...program.weeks.filter((w) => w.week_code < program.current_week_code)].reverse();
  const displayedWeeks =
    weekFilter === 'upcoming'
      ? upcomingWeeks
      : weekFilter === 'past'
      ? pastWeeks
      : program.weeks;

  const exactMatchId = program.today_suggestion?.exact_match?.id ?? null;
  const nextUpcomingId = program.today_suggestion?.next_upcoming?.id ?? null;
  const adaptPanelVisible = showAdaptPanel || adapting || preview !== null;

  const renderWeekCard = (
    wk: ProgramWeek,
    opts: { isCurrent?: boolean; isNextWeek?: boolean; isHero?: boolean } = {}
  ) => {
    const isCurrent = Boolean(opts.isCurrent);
    const isHero = Boolean(opts.isHero);
    const completedCount = wk.sessions.filter(
      (s) => s.status === 'completed' || s.status === 'modified'
    ).length;

    return (
      <div
        key={`${isHero ? 'hero-' : ''}${wk.week_code}`}
        ref={!isHero && isCurrent ? currentWeekRef : undefined}
        className={`rounded-2xl border p-5 ${
          isHero
            ? 'border-2 border-emerald-500/60 bg-gradient-to-br from-emerald-950/30 via-[#111827] to-[#111827] shadow-lg shadow-emerald-950/20'
            : isCurrent
            ? 'border-emerald-500/50 bg-[#111827]'
            : 'border-slate-800 bg-[#111827]'
        }`}
      >
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-3">
          <div className="flex flex-wrap items-center gap-2">
            {isHero ? (
              <span className="rounded-lg bg-emerald-500 px-2.5 py-0.5 text-[11px] font-bold uppercase tracking-wide text-slate-950">
                This Week
              </span>
            ) : isCurrent ? (
              <span className="rounded bg-emerald-500/20 px-2 py-0.5 text-[11px] font-semibold text-emerald-300">
                Current Week
              </span>
            ) : opts.isNextWeek ? (
              <span className="rounded bg-cyan-500/20 px-2 py-0.5 text-[11px] font-semibold text-cyan-300">
                Next Week
              </span>
            ) : null}
            <span className="font-mono text-sm font-bold text-white">{wk.week_code}</span>
            <span className="text-xs text-slate-400">{wk.date_range}</span>
            <span className="rounded bg-slate-800 px-2 py-0.5 text-xs text-slate-200">
              {wk.phase_label}
            </span>
            {wk.sessions.length > 0 && (
              <span className="rounded bg-slate-900 px-2 py-0.5 text-[11px] text-slate-400">
                {completedCount}/{wk.sessions.length} done
              </span>
            )}
          </div>

          <button
            onClick={() => handleToggleWeekDeload(wk.week_code, wk.is_deload)}
            className={`rounded-lg border px-2.5 py-1 text-xs font-semibold transition ${
              wk.is_deload
                ? 'border-cyan-400 bg-cyan-500/20 text-cyan-200'
                : 'border-slate-700 bg-slate-900 text-slate-400 hover:text-white'
            }`}
          >
            {wk.is_deload ? '✓ De-load Week' : 'Mark De-load'}
          </button>
        </div>

        <div className="mt-4 grid grid-cols-1 gap-3 md:grid-cols-3">
          {wk.sessions.map((ps) => {
            const meta = findMethodMeta(ps.drill_type);
            const isTodaySession = ps.id === exactMatchId;
            const isNextSession = !isTodaySession && ps.id === nextUpcomingId;
            return (
              <div
                key={ps.id}
                className={`flex flex-col justify-between rounded-xl border p-3.5 text-xs ${
                  isTodaySession || isNextSession
                    ? 'border-emerald-400/70 bg-emerald-500/10 ring-1 ring-emerald-400/25'
                    : 'border-slate-800 bg-slate-900/60'
                }`}
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-1.5">
                      <span className="font-semibold text-white">
                        {ps.weekday} ({ps.date.slice(5)})
                      </span>
                      {isTodaySession && (
                        <span className="rounded bg-emerald-500 px-1.5 py-0.5 text-[10px] font-bold text-slate-950">
                          TODAY
                        </span>
                      )}
                      {isNextSession && (
                        <span className="rounded bg-cyan-500/25 px-1.5 py-0.5 text-[10px] font-bold text-cyan-200">
                          NEXT UP
                        </span>
                      )}
                    </div>
                    <span
                      className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                        ps.status === 'completed'
                          ? 'bg-emerald-500/20 text-emerald-300'
                          : ps.status === 'modified'
                          ? 'bg-amber-500/20 text-amber-300'
                          : 'bg-slate-800 text-slate-400'
                      }`}
                    >
                      {ps.status}
                    </span>
                  </div>

                  <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                    <span
                      className={`rounded px-2 py-0.5 text-[11px] font-semibold ${
                        ps.session_type === 'Endurance'
                          ? 'bg-emerald-500/15 text-emerald-300'
                          : ps.session_type === 'Power Endurance'
                          ? 'bg-amber-500/15 text-amber-300'
                          : ps.session_type === 'Conditioning'
                          ? 'bg-teal-500/15 text-teal-300'
                          : 'bg-violet-500/15 text-violet-300'
                      }`}
                    >
                      {ps.session_type}
                    </span>
                    {ps.rope_mode && (
                      <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[11px] text-cyan-300">
                        {ps.rope_mode}
                      </span>
                    )}
                  </div>

                  <div className="mt-1.5 font-medium text-slate-200">
                    {meta?.label || ps.drill_type}
                  </div>
                  <p className="mt-1 leading-relaxed text-slate-400">
                    {ps.prescription_summary}
                  </p>
                  {ps.include_finger && ps.finger_prescription ? (
                    <div className="mt-1.5 rounded bg-amber-500/10 px-2 py-1 text-[11px] text-amber-300">
                      + {ps.finger_prescription}
                    </div>
                  ) : null}
                  {ps.priority_stack && ps.priority_stack.length > 0 && (
                    <div className="mt-2 space-y-1 border-t border-slate-800/70 pt-2">
                      {ps.priority_stack.map((pItem) => (
                        <div key={`${ps.id}-${pItem.tier}`} className="flex items-start gap-1.5 text-[10px]">
                          <span
                            className={`shrink-0 rounded px-1 py-0.5 font-bold ${
                              pItem.tier === 'P1'
                                ? pItem.urgent
                                  ? 'bg-rose-500/25 text-rose-200'
                                  : 'bg-amber-500/20 text-amber-200'
                                : pItem.tier === 'P2'
                                ? 'bg-cyan-500/15 text-cyan-200'
                                : 'bg-teal-500/15 text-teal-200'
                            }`}
                          >
                            {pItem.tier}
                          </span>
                          <span className="text-slate-300 leading-snug">
                            <strong className="text-slate-200">{pItem.label}</strong>
                          </span>
                        </div>
                      ))}
                    </div>
                  )}
                </div>

                <div className="mt-3 flex items-center justify-between gap-2 border-t border-slate-800/80 pt-2.5">
                  <button
                    onClick={() => setEditingSession(ps)}
                    className="flex items-center gap-1 text-slate-400 hover:text-white"
                  >
                    <Edit3 className="h-3.5 w-3.5" />
                    Edit
                  </button>
                  <button
                    onClick={() => onLogSession(ps)}
                    className="flex items-center gap-1 font-semibold text-emerald-400 hover:text-emerald-300"
                  >
                    <PlayCircle className="h-3.5 w-3.5" />
                    Log This
                  </button>
                </div>
              </div>
            );
          })}
        </div>

        {isHero && (wk.actual_climbing?.length || wk.actual_finger?.length) ? (
          <div className="mt-4 flex flex-wrap items-center gap-2 border-t border-slate-800/80 pt-3 text-[11px]">
            <span className="font-semibold text-slate-400">Already logged this week:</span>
            {wk.actual_climbing?.map((c, idx) => (
              <span
                key={`ac-${idx}`}
                className="rounded-lg border border-slate-800 bg-slate-900 px-2.5 py-1 text-slate-200"
              >
                {c.date.slice(5)} · <strong className="text-emerald-300">{c.session_type || 'Climbing'}</strong>
                {c.rpe ? ` · RPE ${c.rpe}` : ''}
                {c.feeling_strong ? ` · Strong ${c.feeling_strong}/5` : ''}
              </span>
            ))}
            {wk.actual_finger?.map((f, idx) => (
              <span
                key={`af-${idx}`}
                className="rounded-lg border border-slate-800 bg-slate-900 px-2.5 py-1 text-amber-200"
              >
                {f.date.slice(5)} · Finger {f.edge_mm ?? ''}mm {f.weight_kg ? `@ ${f.weight_kg}kg` : ''}
              </span>
            ))}
          </div>
        ) : null}
      </div>
    );
  };

  return (
    <div className="space-y-6">
      {program.watch_reminder?.needs_update && (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/35 bg-amber-500/10 p-3 text-xs">
          <div className="flex items-center gap-2 text-amber-200">
            <Moon className="h-4 w-4 shrink-0 text-amber-400" />
            <span>
              <strong>{program.watch_reminder.title}:</strong> {program.watch_reminder.reason}
            </span>
          </div>
          {onOpenSync && (
            <button
              type="button"
              onClick={onOpenSync}
              className="shrink-0 rounded-lg bg-amber-500 px-3 py-1.5 text-[11px] font-bold text-slate-950 hover:bg-amber-400"
            >
              Update Watch Data (export.zip)
            </button>
          )}
        </div>
      )}

      {/* Header + Action Toggles */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-lg font-semibold text-white">
            <Calendar className="h-5 w-5 text-emerald-400" />
            Dynamic Training Program
            {program.days_to_goal !== null ? ` (${program.days_to_goal}d to ${program.goal_label})` : ''}
          </h2>
          <p className="text-xs text-slate-400">
            This week is pinned first so you can immediately see today&apos;s and upcoming sessions.
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            onClick={() => setShowAdaptPanel((v) => !v)}
            className={`flex items-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-semibold transition ${
              adaptPanelVisible
                ? 'border-emerald-500 bg-emerald-500/15 text-emerald-300'
                : 'border-emerald-600 bg-emerald-600 text-white hover:bg-emerald-500'
            }`}
          >
            <Sparkles className="h-3.5 w-3.5" />
            {adaptPanelVisible ? 'Hide AI Adapter' : 'Adapt with AI'}
          </button>
          <button
            onClick={() => setShowPrinciples((v) => !v)}
            className="flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-xs font-medium text-slate-200 hover:bg-slate-800"
          >
            <BookOpen className="h-3.5 w-3.5 text-cyan-400" />
            {showPrinciples ? 'Hide Rules' : 'Book Rules'}
          </button>
          <button
            onClick={handleCopyPlanForPhone}
            className="flex items-center gap-1.5 rounded-xl border border-cyan-500/40 bg-cyan-500/10 px-3 py-2 text-xs font-medium text-cyan-200 hover:bg-cyan-500/20"
          >
            <Copy className="h-3.5 w-3.5" />
            Copy Plan for iPhone
          </button>
          <button
            onClick={handleExportProgramToPhone}
            className="flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800 px-3 py-2 text-xs font-medium text-emerald-300 hover:bg-slate-700"
          >
            <Download className="h-3.5 w-3.5" />
            Export Plan File
          </button>
        </div>
      </div>

      {showPrinciples && (
        <div className="rounded-2xl border border-cyan-500/25 bg-cyan-500/5 p-4 text-xs text-slate-200 space-y-2">
          <div className="font-semibold text-cyan-300">
            Integrated Research & White Paper Rules (V4–V6 Sport Climbing Pathway)
          </div>
          <ul className="list-disc space-y-1 pl-5 text-slate-300">
            {WHITE_PAPER_PRINCIPLES.map((p, idx) => (
              <li key={idx}>{p}</li>
            ))}
          </ul>
        </div>
      )}

      {/* Sub-mode switcher + Live Priority / Jet-Lag Status Pills */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex gap-1 rounded-xl border border-slate-800 bg-slate-900/90 p-1 text-xs">
          <button
            type="button"
            onClick={() => setProgramSubtab('weekly')}
            className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 font-semibold transition ${
              programSubtab === 'weekly'
                ? 'bg-emerald-500/20 text-emerald-300'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            <Calendar className="h-3.5 w-3.5" />
            Weekly Program
          </button>
          <button
            type="button"
            onClick={() => setProgramSubtab('travel')}
            className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 font-semibold transition ${
              programSubtab === 'travel'
                ? 'bg-cyan-500/20 text-cyan-200'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            <Plane className="h-3.5 w-3.5" />
            Traveling Mode{program.travel_mode?.enabled ? ' (ON)' : ''}
          </button>
          <button
            type="button"
            onClick={() => setProgramSubtab('holiday')}
            className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 font-semibold transition ${
              programSubtab === 'holiday'
                ? 'bg-amber-500/20 text-amber-200'
                : 'text-slate-400 hover:text-white'
            }`}
          >
            <Sun className="h-3.5 w-3.5" />
            Climbing Holiday
          </button>
        </div>

        <div className="flex flex-wrap items-center gap-2 text-[11px]">
          {program.finger_priority && (
            <span
              title={program.finger_priority.action}
              className={`rounded-lg border px-2.5 py-1 font-semibold ${
                program.finger_priority.status === 'overdue'
                  ? 'border-rose-500/40 bg-rose-500/15 text-rose-200'
                  : program.finger_priority.status === 'due_soon'
                  ? 'border-amber-500/40 bg-amber-500/15 text-amber-200'
                  : 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
              }`}
            >
              Finger P1:{' '}
              {program.finger_priority.effective_days_since !== null
                ? `${program.finger_priority.effective_days_since}d ago`
                : 'none logged'}
              {program.finger_priority.status === 'overdue' ? ' (>7d Alert)' : ''}
            </span>
          )}
          {program.jetlag_status?.active && (
            <span
              title={program.jetlag_status.guidance}
              className="rounded-lg border border-amber-500/40 bg-amber-500/15 px-2.5 py-1 font-semibold text-amber-200"
            >
              Jet-Lag Day {program.jetlag_status.day_index}/7
            </span>
          )}
        </div>
      </div>

      {programSubtab === 'holiday' && (
        <ClimbingHolidayPanel coachStatus={coachStatus} onProgramUpdated={loadProgram} />
      )}

      {programSubtab === 'travel' && (() => {
        const tm: TravelModeConfig = program.travel_mode || DEFAULT_TRAVEL_MODE;
        const eq = tm.equipment;
        const targetSessions = (currentWeek?.sessions || []).filter((s) => s.status !== 'completed');
        const applyPreset = (preset: 'boulder_only' | 'hotel' | 'home') => {
          if (preset === 'boulder_only') {
            void handleSaveTravelMode({
              ...tm,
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
            });
          } else if (preset === 'hotel') {
            void handleSaveTravelMode({
              ...tm,
              enabled: true,
              equipment: {
                portable_finger_block: true,
                boulder_wall: false,
                moonboard_or_system_board: false,
                rope_lead_or_tr: false,
                auto_belay: false,
                spray_wall: false,
                pullup_bar_or_hangboard: false,
              },
            });
          } else {
            void handleSaveTravelMode({
              ...tm,
              enabled: false,
              international_arrival_date: null,
              equipment: {
                portable_finger_block: true,
                boulder_wall: true,
                moonboard_or_system_board: true,
                rope_lead_or_tr: true,
                auto_belay: true,
                spray_wall: true,
                pullup_bar_or_hangboard: true,
              },
            });
          }
        };

        return (
          <div className="space-y-4">
            <div className="rounded-2xl border border-cyan-500/30 bg-[#111827] p-5 space-y-4">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h3 className="flex items-center gap-2 text-base font-semibold text-white">
                    <Plane className="h-5 w-5 text-cyan-400" />
                    Traveling Mode &amp; Equipment-Aware Swaps
                  </h3>
                  <p className="mt-0.5 text-xs text-slate-400">
                    Tell the app what equipment you actually have (e.g. no spray wall or auto-belay for ARC) and any international arrival date for 7-day jet-lag recovery pacing.
                  </p>
                </div>
                <button
                  type="button"
                  disabled={savingTravel}
                  onClick={() => void handleSaveTravelMode({ ...tm, enabled: !tm.enabled })}
                  className={`rounded-xl px-4 py-2 text-xs font-bold transition ${
                    tm.enabled
                      ? 'bg-cyan-500 text-slate-950 hover:bg-cyan-400'
                      : 'border border-slate-700 bg-slate-900 text-slate-200 hover:bg-slate-800'
                  }`}
                >
                  {tm.enabled ? 'Traveling Mode: ON' : 'Turn ON Traveling Mode'}
                </button>
              </div>

              <div className="flex flex-wrap gap-2 text-[11px]">
                <button
                  type="button"
                  onClick={() => applyPreset('boulder_only')}
                  className="rounded-lg border border-cyan-500/35 bg-cyan-500/10 px-2.5 py-1.5 font-semibold text-cyan-200 hover:bg-cyan-500/20"
                >
                  Preset: Boulder Gym Only (No Spray / Auto-Belay)
                </button>
                <button
                  type="button"
                  onClick={() => applyPreset('hotel')}
                  className="rounded-lg border border-amber-500/35 bg-amber-500/10 px-2.5 py-1.5 font-semibold text-amber-200 hover:bg-amber-500/20"
                >
                  Preset: Hotel / No Gym (Portable Block)
                </button>
                <button
                  type="button"
                  onClick={() => applyPreset('home')}
                  className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1.5 font-medium text-slate-300 hover:bg-slate-800"
                >
                  Reset to Home Gym
                </button>
              </div>

              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-300">Destination (optional)</label>
                  <input
                    type="text"
                    value={tm.destination}
                    onBlur={(e) => void handleSaveTravelMode({ ...tm, destination: e.target.value })}
                    onChange={(e) =>
                      setProgram((prev) =>
                        prev ? { ...prev, travel_mode: { ...tm, destination: e.target.value } } : prev
                      )
                    }
                    placeholder="e.g. Work trip / Europe"
                    className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100"
                  />
                </div>
                <div>
                  <label className="mb-1 block text-xs font-medium text-slate-300">
                    International Arrival Date (triggers 7-day jet-lag window)
                  </label>
                  <input
                    type="date"
                    value={tm.international_arrival_date || ''}
                    onChange={(e) =>
                      void handleSaveTravelMode({
                        ...tm,
                        enabled: tm.enabled || Boolean(e.target.value),
                        international_arrival_date: e.target.value || null,
                      })
                    }
                    className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100"
                  />
                </div>
              </div>

              <div>
                <div className="mb-1.5 text-xs font-medium text-slate-300">Available Equipment</div>
                <div className="flex flex-wrap gap-2">
                  {TRAVEL_EQUIPMENT_LABELS.map(({ key, label }) => {
                    const checked = Boolean(eq[key as keyof TravelEquipment]);
                    return (
                      <button
                        key={key}
                        type="button"
                        disabled={savingTravel}
                        onClick={() =>
                          void handleSaveTravelMode({
                            ...tm,
                            equipment: { ...eq, [key]: !checked },
                          })
                        }
                        className={`rounded-lg border px-2.5 py-1.5 text-xs font-medium transition ${
                          checked
                            ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-200'
                            : 'border-slate-800 bg-slate-950 text-slate-500 line-through hover:text-slate-300'
                        }`}
                      >
                        {checked ? '✓ ' : ''}
                        {label}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* 1-Click Travel Swaps for This Week */}
            <div className="space-y-3">
              <div className="text-xs font-semibold uppercase tracking-wider text-slate-400">
                Recommended Goal-Preserving Switches for {currentWeek?.week_code || 'This Week'}
              </div>
              {targetSessions.length === 0 ? (
                <div className="rounded-xl border border-slate-800 bg-[#111827] p-4 text-xs text-slate-400">
                  All planned sessions this week are already completed.
                </div>
              ) : (
                targetSessions.map((ps) => {
                  const swaps = ps.travel_swaps || program.travel_swaps_by_session?.[ps.id] || [];
                  return (
                    <div key={ps.id} className="rounded-2xl border border-slate-800 bg-[#111827] p-4 space-y-3">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <div>
                          <span className="text-sm font-semibold text-white">
                            {ps.weekday} ({ps.date.slice(5)}) — Planned: {ps.session_type}
                          </span>
                          <span className="ml-2 text-xs text-slate-400">
                            {findMethodMeta(ps.drill_type)?.label || ps.drill_type}
                          </span>
                        </div>
                      </div>
                      {swaps.length === 0 ? (
                        <div className="text-xs text-emerald-300">
                          Your selected equipment covers this planned workout directly.
                        </div>
                      ) : (
                        <div className="grid grid-cols-1 gap-2.5 md:grid-cols-3">
                          {swaps.map((sw) => (
                            <div
                              key={sw.id}
                              className="flex flex-col justify-between rounded-xl border border-slate-800 bg-slate-950/70 p-3 text-xs"
                            >
                              <div className="space-y-1">
                                <div className="flex items-start justify-between gap-2">
                                  <span className="font-semibold text-white">{sw.label}</span>
                                  {sw.preserves_finger_stimulus && (
                                    <span className="shrink-0 rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-amber-200">
                                      Finger P1
                                    </span>
                                  )}
                                </div>
                                <div className="text-[11px] text-cyan-300">
                                  {sw.session_type} · {sw.rope_mode}
                                </div>
                                <p className="text-[11px] leading-relaxed text-slate-300">{sw.dose_summary}</p>
                                <p className="text-[10px] text-slate-500">{sw.why_it_fits}</p>
                              </div>
                              <div className="mt-3 flex gap-2 border-t border-slate-800 pt-2">
                                <button
                                  type="button"
                                  onClick={() => void handleApplyTravelSwapToPlan(ps, sw)}
                                  className="flex flex-1 items-center justify-center gap-1 rounded-lg border border-slate-700 bg-slate-900 py-1.5 text-[11px] font-medium text-slate-200 hover:bg-slate-800"
                                >
                                  <ArrowRightLeft className="h-3 w-3" />
                                  Swap in Plan
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleLogTravelSwap(ps, sw)}
                                  className="flex flex-1 items-center justify-center gap-1 rounded-lg bg-emerald-600 py-1.5 text-[11px] font-semibold text-white hover:bg-emerald-500"
                                >
                                  Log Now
                                </button>
                              </div>
                            </div>
                          ))}
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </div>
        );
      })()}

      {/* Pinned Current Week Hero Card */}
      {programSubtab === 'weekly' && currentWeek ? (
        <section className="space-y-2">
          {renderWeekCard(currentWeek, { isCurrent: true, isHero: true })}
        </section>
      ) : null}

      {/* Collapsible AI Program Adaptation Panel */}
      {adaptPanelVisible && (
        <div className="rounded-2xl border border-slate-800 bg-[#111827] p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <div className="flex items-center gap-2 text-sm font-semibold text-white">
              <Sparkles className="h-4 w-4 text-emerald-400" />
              Adapt Program Dynamically with AI Coach
            </div>
            <div className="text-xs text-slate-400">
              {coachStatus?.authenticated
                ? 'Connected to your Antigravity subscription — adapts upcoming weeks from your logs & Feeling Strong scores.'
                : 'agy CLI not signed in yet — clicking Adapt generates a 6-Pathway Rule Engine preview (or install agy CLI for Gemini 4 Carbon / Neon).'}
            </div>
          </div>

          {program.revisions.length > 0 && (
            <button
              onClick={handleUndo}
              className="flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-900 px-3 py-1.5 text-xs text-slate-300 hover:text-white"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Undo Last Adaptation
            </button>
          )}
        </div>

        <div className="space-y-3">
          {coachReports.length > 0 && (
            <div className="space-y-1">
              <label
                htmlFor="adapt-source-report"
                className="block text-[11px] font-semibold uppercase tracking-wider text-slate-400"
              >
                Base adaptation on
              </label>
              <select
                id="adapt-source-report"
                value={selectedReportId}
                onChange={(e) => {
                  const val = e.target.value;
                  setSelectedReportId(val);
                  if (val !== 'fresh') {
                    setSelectedModel('neon');
                  }
                }}
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100 focus:border-emerald-500 focus:outline-none"
              >
                <option value="fresh">
                  Fresh analysis from logs &amp; Watch baselines
                </option>
                {coachReports.slice(0, 12).map((rep) => (
                  <option key={rep.id} value={String(rep.id)}>
                    {rep.created_at.slice(0, 16).replace('T', ' ')} · {rep.model_requested} ({rep.mode}) —{' '}
                    {stripMarkdownPreview(rep.response_markdown).slice(0, 65)}
                  </option>
                ))}
              </select>
            </div>
          )}

          <div className="space-y-1.5">
            <div className="flex flex-wrap gap-2">
              {(coachStatus?.models || []).map((m) => (
                <button
                  key={m.id}
                  onClick={() => setSelectedModel(m.id)}
                  className={`rounded-xl border px-3 py-1.5 text-xs font-medium transition ${
                    selectedModel === m.id
                      ? 'border-emerald-500 bg-emerald-500/15 text-emerald-300'
                      : 'border-slate-800 bg-slate-900 text-slate-400 hover:text-white'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>
            <div className="text-[11px] text-slate-500">
              Speed guide: Gemini 4 Neon typically takes ~15–35s · Gemini 4 Carbon thinks deeper (~2–3.5 min).
            </div>
          </div>
        </div>

        <div className="flex flex-col gap-2 sm:flex-row">
          <input
            type="text"
            value={adaptNote}
            onChange={(e) => setAdaptNote(e.target.value)}
            placeholder="Optional coaching guidance (e.g. 'Keep Thursday Power Endurance on Top Rope this week' or 'Make next week a De-load')..."
            className="flex-1 rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2 text-xs text-white placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none"
          />
          {adapting && (
            <button
              onClick={handleCancelAdapt}
              className="flex items-center justify-center gap-1.5 rounded-xl border border-rose-500/40 bg-rose-500/10 px-3.5 py-2 text-xs font-semibold text-rose-300 hover:bg-rose-500/20"
            >
              <Square className="h-3.5 w-3.5" />
              Cancel
            </button>
          )}
          <button
            onClick={handleAdapt}
            disabled={adapting}
            className="flex items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
          >
            {adapting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
            {adapting
              ? `Adapting (${Math.max(elapsedTick, Math.floor(adaptProgress?.elapsed_sec || 0))}s)...`
              : 'Analyze & Propose Adaptation'}
          </button>
        </div>

        {adapting && adaptProgress && (
          <div className="rounded-2xl border border-emerald-500/35 bg-slate-950/90 p-4 space-y-2.5">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-xs font-semibold text-emerald-300">
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                <span>{adaptProgress.message}</span>
              </div>
              <div className="flex items-center gap-3 font-mono text-[11px] text-slate-400">
                <span>{Math.max(elapsedTick, Math.floor(adaptProgress.elapsed_sec))}s elapsed</span>
                {adaptProgress.chars_received > 0 && (
                  <span className="text-cyan-300">{adaptProgress.chars_received.toLocaleString()} chars generated</span>
                )}
              </div>
            </div>

            <div className="flex flex-wrap gap-2 text-[11px]">
              {[
                { id: 'preparing', label: '1. Context Pack' },
                { id: 'thinking', label: '2. Deep Thinking' },
                { id: 'streaming', label: '3. Streaming Plan JSON' },
              ].map((st) => {
                const order = { preparing: 0, launching: 0, thinking: 1, streaming: 2 };
                const curRank = order[adaptProgress.stage];
                const stepRank = order[st.id as keyof typeof order];
                const done = curRank > stepRank;
                const active = curRank === stepRank;
                return (
                  <span
                    key={st.id}
                    className={`rounded-lg px-2.5 py-1 font-medium ${
                      active
                        ? 'border border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                        : done
                        ? 'bg-slate-800 text-slate-200'
                        : 'bg-slate-900 text-slate-500'
                    }`}
                  >
                    {done ? '✓ ' : ''}
                    {st.label}
                  </span>
                );
              })}
            </div>

            {adaptProgress.streamed_text ? (
              <pre className="max-h-32 overflow-y-auto whitespace-pre-wrap rounded-xl border border-slate-800 bg-slate-950 p-3 font-mono text-[11px] text-slate-300">
                {adaptProgress.streamed_text.slice(-450)}
              </pre>
            ) : (
              <div className="animate-pulse rounded-xl border border-slate-800 bg-slate-900/50 p-2.5 text-[11px] text-slate-400">
                Waiting for first token from model (reasoning through upcoming weeks)...
              </div>
            )}
          </div>
        )}

        {message && (
          <div className="flex items-center gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-emerald-300">
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            <span>{message}</span>
          </div>
        )}
        {error && (
          <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-300">
            {error}
          </div>
        )}

        {/* Adaptation Diff Preview */}
        {preview && (
          <AdaptationPreviewCard
            preview={preview}
            applying={applyingPreview}
            onApply={handleApplyAdaptation}
            onDiscard={() => setPreview(null)}
          />
        )}
        </div>
      )}

      {/* Remaining Weeks Selector + Chronological Schedule */}
      {programSubtab === 'weekly' && (
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5 rounded-xl border border-slate-800 bg-slate-900 p-1 text-xs">
            {[
              { id: 'upcoming', label: `Upcoming Weeks (${upcomingWeeks.length})` },
              { id: 'past', label: `Past Weeks (${pastWeeks.length})` },
              { id: 'all', label: `All Weeks (${program.weeks.length})` },
            ].map((tabItem) => (
              <button
                key={tabItem.id}
                onClick={() => setWeekFilter(tabItem.id as typeof weekFilter)}
                className={`rounded-lg px-3 py-1.5 font-medium transition ${
                  weekFilter === tabItem.id
                    ? 'bg-emerald-500/20 text-emerald-300'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                {tabItem.label}
              </button>
            ))}
          </div>

          {weekFilter === 'all' && currentWeek && (
            <button
              type="button"
              onClick={() =>
                currentWeekRef.current?.scrollIntoView({ behavior: 'smooth', block: 'center' })
              }
              className="rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-3 py-1.5 text-xs font-semibold text-emerald-300 hover:bg-emerald-500/20"
            >
              Jump to This Week ({currentWeek.week_code})
            </button>
          )}
        </div>

        <div className="space-y-4">
          {displayedWeeks.length === 0 ? (
            <div className="rounded-2xl border border-slate-800 bg-[#111827] p-5 text-xs text-slate-400">
              No weeks in this view.
            </div>
          ) : (
            displayedWeeks.map((wk, idx) =>
              renderWeekCard(wk, {
                isCurrent: wk.week_code === program.current_week_code,
                isNextWeek: weekFilter === 'upcoming' && idx === 0,
              })
            )
          )}
        </div>
      </div>
      )}

      {/* Inline Session Edit Modal */}
      {editingSession && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
          <div className="w-full max-w-lg rounded-2xl border border-slate-800 bg-[#111827] p-5 space-y-4">
            <div className="flex items-center justify-between border-b border-slate-800 pb-3">
              <div className="text-sm font-semibold text-white">
                Edit {editingSession.week_code} · {editingSession.weekday} ({editingSession.date})
              </div>
              <button onClick={() => setEditingSession(null)} className="text-slate-400 hover:text-white">
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3 text-xs">
              <div>
                <label className="text-slate-400">Session Type</label>
                <select
                  value={editingSession.session_type}
                  onChange={(e) => {
                    const st = e.target.value as SessionPillar;
                    const first = CLIMBING_METHODS_BY_TYPE[st][0];
                    setEditingSession({
                      ...editingSession,
                      session_type: st,
                      drill_type: first.id,
                      rope_mode: first.ropeModes[0] || 'Lead',
                    });
                  }}
                  className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-white"
                >
                  <option value="Endurance">Endurance</option>
                  <option value="Power Endurance">Power Endurance</option>
                  <option value="Strength">Strength</option>
                  <option value="Conditioning">Conditioning</option>
                </select>
              </div>
              <div>
                <label className="text-slate-400">Method</label>
                <select
                  value={editingSession.drill_type}
                  onChange={(e) => {
                    const m = findMethodMeta(e.target.value);
                    setEditingSession({
                      ...editingSession,
                      drill_type: e.target.value,
                      rope_mode: m?.ropeModes[0] || editingSession.rope_mode,
                    });
                  }}
                  className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-white"
                >
                  {(CLIMBING_METHODS_BY_TYPE[editingSession.session_type] || []).map((m) => (
                    <option key={m.id} value={m.id}>
                      {m.label}
                    </option>
                  ))}
                </select>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-3 text-xs">
              <div>
                <label className="text-slate-400">Rope / Wall Mode</label>
                <input
                  type="text"
                  value={editingSession.rope_mode || ''}
                  onChange={(e) => setEditingSession({ ...editingSession, rope_mode: e.target.value })}
                  className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-white"
                />
              </div>
              <div className="flex items-end">
                <button
                  onClick={() =>
                    setEditingSession({
                      ...editingSession,
                      include_finger: editingSession.include_finger ? 0 : 1,
                    })
                  }
                  className={`w-full rounded-lg border py-2 font-medium ${
                    editingSession.include_finger
                      ? 'border-amber-500/40 bg-amber-500/15 text-amber-300'
                      : 'border-slate-700 bg-slate-950 text-slate-400'
                  }`}
                >
                  {editingSession.include_finger ? '✓ Includes Finger Work' : 'No Finger Work'}
                </button>
              </div>
            </div>

            {editingSession.include_finger ? (
              <div className="text-xs">
                <label className="text-slate-400">Finger Prescription</label>
                <input
                  type="text"
                  value={editingSession.finger_prescription || ''}
                  onChange={(e) =>
                    setEditingSession({ ...editingSession, finger_prescription: e.target.value })
                  }
                  className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-2 text-white"
                />
              </div>
            ) : null}

            <div className="text-xs">
              <label className="text-slate-400">Session Prescription</label>
              <textarea
                rows={3}
                value={editingSession.prescription_summary}
                onChange={(e) =>
                  setEditingSession({ ...editingSession, prescription_summary: e.target.value })
                }
                className="mt-1 w-full rounded-lg border border-slate-700 bg-slate-950 p-2.5 text-white"
              />
            </div>

            <div className="flex justify-end gap-2">
              <button
                onClick={() => setEditingSession(null)}
                className="rounded-xl border border-slate-700 px-4 py-2 text-xs text-slate-300"
              >
                Cancel
              </button>
              <button
                onClick={handleSaveEdit}
                className="flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-500"
              >
                <Save className="h-3.5 w-3.5" />
                Save Changes
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
