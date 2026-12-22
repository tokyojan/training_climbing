import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  ArrowRight,
  Brain,
  Check,
  CheckCircle2,
  Copy,
  Eye,
  EyeOff,
  Loader2,
  LogIn,
  Moon,
  Plus,
  RotateCcw,
  Send,
  ShieldCheck,
  Sparkles,
  Square,
  Trash2,
} from 'lucide-react';
import { api } from '../lib/api';
import { saveOfflineProgram } from '../lib/methodCatalog';
import type {
  AdaptPreview,
  CoachConversation,
  CoachMemoryItem,
  CoachStatus,
  StreamProgressState,
} from '../types';
import { AdaptationPreviewCard } from './AdaptationPreviewCard';
import { MarkdownContent, stripMarkdownPreview } from './MarkdownContent';

interface CoachViewProps {
  onOpenSync?: () => void;
  onGoToProgram?: () => void;
  onProgramUpdated?: () => void;
}

export const CoachView: React.FC<CoachViewProps> = ({
  onOpenSync,
  onGoToProgram,
  onProgramUpdated,
}) => {
  const [status, setStatus] = useState<CoachStatus | null>(null);
  const [selectedModel, setSelectedModel] = useState<string>('carbon_high');
  const [selectedMode, setSelectedMode] = useState<string>('weekly_review');
  const [question, setQuestion] = useState<string>('');
  const [loading, setLoading] = useState(false);
  const [progress, setProgress] = useState<StreamProgressState | null>(null);
  const [elapsedTick, setElapsedTick] = useState(0);
  const [loginMessage, setLoginMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const [history, setHistory] = useState<CoachConversation[]>([]);
  const [activeConv, setActiveConv] = useState<CoachConversation | null>(null);
  const [memories, setMemories] = useState<CoachMemoryItem[]>([]);
  const [newMemory, setNewMemory] = useState('');

  const [showContext, setShowContext] = useState(false);
  const [contextMd, setContextMd] = useState('');
  const [copiedCtx, setCopiedCtx] = useState(false);
  const [copiedReport, setCopiedReport] = useState(false);

  // Convert active AI Coach report into a concrete Program adaptation
  const [planModel, setPlanModel] = useState<string>('neon');
  const [planNote, setPlanNote] = useState<string>('');
  const [adaptingPlan, setAdaptingPlan] = useState(false);
  const [planProgress, setPlanProgress] = useState<StreamProgressState | null>(null);
  const [planElapsedTick, setPlanElapsedTick] = useState(0);
  const [planPreview, setPlanPreview] = useState<AdaptPreview | null>(null);
  const [applyingPlan, setApplyingPlan] = useState(false);
  const [planResult, setPlanResult] = useState<string | null>(null);
  const [planError, setPlanError] = useState<string | null>(null);
  const planAbortRef = useRef<AbortController | null>(null);

  const loadAll = async () => {
    try {
      const [st, hist, mem] = await Promise.all([
        api.getCoachStatus(),
        api.getCoachHistory(),
        api.getMemory(),
      ]);
      setStatus(st);
      setHistory(hist.conversations);
      if (hist.conversations.length > 0 && !activeConv) {
        setActiveConv(hist.conversations[0]);
      }
      setMemories(mem.memories);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  useEffect(() => {
    loadAll();
    return () => {
      abortRef.current?.abort();
      planAbortRef.current?.abort();
    };
  }, []);

  useEffect(() => {
    setPlanPreview(null);
    setPlanResult(null);
    setPlanError(null);
  }, [activeConv?.id]);

  useEffect(() => {
    if (!planAdaptingOrZero(adaptingPlan)) {
      setPlanElapsedTick(0);
      return;
    }
    const id = window.setInterval(() => setPlanElapsedTick((s) => s + 1), 1000);
    return () => window.clearInterval(id);
  }, [adaptingPlan]);

  function planAdaptingOrZero(v: boolean): boolean {
    return v;
  }

  useEffect(() => {
    if (!loading) {
      setElapsedTick(0);
      return;
    }
    const id = window.setInterval(() => setElapsedTick((s) => s + 1), 1000);
    return () => window.clearInterval(id);
  }, [loading]);

  // Poll status automatically while waiting for Google sign-in
  useEffect(() => {
    if (!loginMessage || status?.authenticated) return;
    const id = window.setInterval(() => {
      api.getCoachStatus().then((st) => setStatus(st)).catch(() => {});
    }, 3000);
    return () => window.clearInterval(id);
  }, [loginMessage, status?.authenticated]);

  const handleActivateCoach = async () => {
    setError(null);
    try {
      const res = await api.loginCoach();
      setLoginMessage(res.message);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  const handleToggleContext = async () => {
    if (!showContext && !contextMd) {
      const res = await api.getCoachContext();
      setContextMd(res.context_markdown);
    }
    setShowContext((v) => !v);
  };

  const handleCopyContext = async () => {
    let md = contextMd;
    if (!md) {
      const res = await api.getCoachContext();
      md = res.context_markdown;
      setContextMd(md);
    }
    await navigator.clipboard.writeText(md);
    setCopiedCtx(true);
    setTimeout(() => setCopiedCtx(false), 2000);
  };

  const handleCopyReport = async () => {
    if (!activeConv?.response_markdown) return;
    await navigator.clipboard.writeText(activeConv.response_markdown);
    setCopiedReport(true);
    setTimeout(() => setCopiedReport(false), 2000);
  };

  const handleGeneratePlanFromReport = async () => {
    if (!activeConv) return;
    planAbortRef.current?.abort();
    const ctrl = new AbortController();
    planAbortRef.current = ctrl;

    setAdaptingPlan(true);
    setPlanError(null);
    setPlanResult(null);
    setPlanElapsedTick(0);
    setPlanProgress({
      stage: 'preparing',
      message: 'Reading this AI Coach report & matching upcoming program weeks...',
      elapsed_sec: 0,
      chars_received: 0,
      streamed_text: '',
    });

    try {
      const res = await api.adaptProgramStream(
        {
          model: planModel,
          note: planNote,
          conversation_id: activeConv.id > 0 ? activeConv.id : null,
          report_markdown: activeConv.response_markdown,
          use_rule_fallback: true,
        },
        (ev) => {
          setPlanProgress((prev) => {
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
      setPlanPreview(res);
    } catch (e) {
      if (e instanceof Error && e.name === 'AbortError') {
        setPlanError('Plan conversion cancelled.');
      } else {
        setPlanError(e instanceof Error ? e.message : String(e));
      }
    } finally {
      planAbortRef.current = null;
      setAdaptingPlan(false);
    }
  };

  const handleApplyPlanFromReport = async () => {
    if (!planPreview || !activeConv) return;
    setApplyingPlan(true);
    setPlanError(null);
    try {
      const summary =
        planNote.trim() ||
        `From ${activeConv.model_requested} (${activeConv.mode}) report on ${activeConv.created_at.slice(0, 10)}`;
      const res = await api.applyProgramAdaptation({
        proposed_weeks: planPreview.proposed_weeks,
        summary,
        model_used: planPreview.model_used,
      });
      setPlanPreview(null);
      setPlanResult(
        `Updated My Program (${res.weeks_updated} week(s), ${res.sessions_updated} sessions updated).`
      );
      api
        .getProgram()
        .then((p) => saveOfflineProgram(p.weeks))
        .catch(() => {});
      onProgramUpdated?.();
    } catch (e) {
      setPlanError(e instanceof Error ? e.message : String(e));
    } finally {
      setApplyingPlan(false);
    }
  };

  const handleUndoPlanUpdate = async () => {
    setPlanError(null);
    try {
      const res = await api.undoProgramAdaptation();
      if (res.restored) {
        setPlanResult(`Restored previous program snapshot (${res.summary}).`);
        api
          .getProgram()
          .then((p) => saveOfflineProgram(p.weeks))
          .catch(() => {});
        onProgramUpdated?.();
      } else {
        setPlanResult(res.message || 'Nothing to undo.');
      }
    } catch (e) {
      setPlanError(e instanceof Error ? e.message : String(e));
    }
  };

  const handleRunCoach = async () => {
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;

    setLoading(true);
    setError(null);
    setElapsedTick(0);
    setProgress({
      stage: 'preparing',
      message: 'Building Athlete Context Pack...',
      elapsed_sec: 0,
      chars_received: 0,
      streamed_text: '',
    });

    try {
      const conv = await api.askCoachStream(
        {
          model: selectedModel,
          mode: selectedMode,
          question,
        },
        (ev) => {
          setProgress((prev) => {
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
      setActiveConv(conv);
      setHistory((prev) => [conv, ...prev]);
      setQuestion('');
    } catch (e) {
      if (e instanceof Error && e.name === 'AbortError') {
        setError('Analysis cancelled.');
      } else {
        setError(e instanceof Error ? e.message : String(e));
      }
    } finally {
      abortRef.current = null;
      setLoading(false);
    }
  };

  const handleCancelCoach = () => {
    abortRef.current?.abort();
  };

  const handleAddMemory = async () => {
    if (!newMemory.trim()) return;
    const item = await api.addMemory('coach_note', newMemory.trim());
    setMemories((prev) => [...prev, item]);
    setNewMemory('');
  };

  const handleDeleteMemory = async (id: number) => {
    await api.deleteMemory(id);
    setMemories((prev) => prev.filter((m) => m.id !== id));
  };

  return (
    <div className="grid grid-cols-1 gap-6 lg:grid-cols-3">
      {/* Left 2 Columns */}
      <div className="space-y-5 lg:col-span-2">
        {/* Subscription CLI status */}
        <div className="rounded-2xl border border-slate-800 bg-[#111827] p-4 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-3">
              <div
                className={`flex h-9 w-9 items-center justify-center rounded-xl ${
                  status?.authenticated
                    ? 'bg-emerald-500/15 text-emerald-400'
                    : 'bg-amber-500/15 text-amber-400'
                }`}
              >
                <ShieldCheck className="h-5 w-5" />
              </div>
              <div>
                <div className="text-sm font-semibold text-white">
                  AI Coach Engine (Antigravity Subscription)
                </div>
                <div className="text-xs text-slate-400">
                  {status?.message || 'Checking AI Coach connection...'}
                </div>
              </div>
            </div>

            <div className="flex flex-wrap gap-2">
              {status && status.agy_found && !status.authenticated && (
                <button
                  onClick={handleActivateCoach}
                  className="flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500"
                >
                  <LogIn className="h-3.5 w-3.5" />
                  Sign In to Activate AI Coach
                </button>
              )}
              <button
                onClick={handleToggleContext}
                className="flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700"
              >
                {showContext ? <EyeOff className="h-3.5 w-3.5" /> : <Eye className="h-3.5 w-3.5" />}
                {showContext ? 'Hide Context' : 'Inspect Context'}
              </button>
              <button
                onClick={handleCopyContext}
                className="flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700"
              >
                {copiedCtx ? <Check className="h-3.5 w-3.5 text-emerald-400" /> : <Copy className="h-3.5 w-3.5" />}
                {copiedCtx ? 'Copied' : 'Copy Context'}
              </button>
            </div>
          </div>

          {loginMessage && !status?.authenticated && (
            <div className="rounded-xl border border-cyan-500/30 bg-cyan-500/10 p-3 text-xs text-cyan-200">
              {loginMessage}
            </div>
          )}

          {status?.quota_lines && status.quota_lines.length > 0 && (
            <div className="flex flex-wrap gap-2 pt-1">
              {status.quota_lines.map((ql, idx) => (
                <span
                  key={idx}
                  className="rounded-lg border border-slate-800 bg-slate-900/80 px-2.5 py-1 text-[11px] text-slate-300"
                >
                  {ql}
                </span>
              ))}
            </div>
          )}
        </div>

          {status?.watch_reminder?.needs_update && (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-amber-500/35 bg-amber-500/10 p-3 text-xs">
              <div className="flex items-center gap-2 text-amber-200">
                <Moon className="h-4 w-4 shrink-0 text-amber-400" />
                <span>
                  <strong>{status.watch_reminder.title}:</strong> {status.watch_reminder.reason}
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

        {/* Model Selector & Modes */}
        <div className="rounded-2xl border border-slate-800 bg-[#111827] p-5 space-y-4">
          <div>
            <div className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-400">
              1. Choose Your Subscription Model
            </div>
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-2">
              {(status?.models || []).map((m) => (
                <button
                  key={m.id}
                  onClick={() => setSelectedModel(m.id)}
                  className={`rounded-xl border p-3 text-left transition ${
                    selectedModel === m.id
                      ? 'border-emerald-500 bg-emerald-500/10'
                      : 'border-slate-800 bg-slate-900/60 hover:border-slate-700'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <span className="text-sm font-semibold text-white">{m.label}</span>
                    {m.id === 'carbon_high' && (
                      <span className="rounded bg-emerald-500/20 px-1.5 py-0.5 text-[10px] font-medium text-emerald-300">
                        Default
                      </span>
                    )}
                  </div>
                  <div className="mt-1 text-[11px] text-slate-400">{m.description}</div>
                </button>
              ))}
            </div>
          </div>

          <div>
            <div className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-400">
              2. Coaching Focus
            </div>
            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {(status?.modes || []).map((mode) => (
                <button
                  key={mode.id}
                  onClick={() => setSelectedMode(mode.id)}
                  className={`rounded-xl border px-3 py-2 text-left text-xs font-medium transition ${
                    selectedMode === mode.id
                      ? 'border-cyan-500 bg-cyan-500/15 text-cyan-200'
                      : 'border-slate-800 bg-slate-900/60 text-slate-300 hover:border-slate-700'
                  }`}
                >
                  {mode.label}
                </button>
              ))}
            </div>
            {onGoToProgram && (
              <div className="mt-2.5 flex items-center justify-between rounded-xl border border-amber-500/25 bg-amber-500/5 px-3 py-2 text-[11px] text-amber-200">
                <span>Planning an outdoor trip or traveling with limited gym gear?</span>
                <button
                  type="button"
                  onClick={onGoToProgram}
                  className="font-semibold text-amber-300 underline decoration-amber-400/50 underline-offset-2 hover:text-white"
                >
                  Open Traveling Mode &amp; Climbing Holiday →
                </button>
              </div>
            )}
          </div>

          <div>
            <textarea
              rows={3}
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              placeholder="Optional: ask any coaching question across Endurance, Power Endurance, Strength, Sleep, or Finger %BW..."
              className="w-full rounded-xl border border-slate-700 bg-slate-950 p-3 text-sm text-slate-100 placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none"
            />
            <div className="mt-3 flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs text-slate-400">
                Includes Feeling Strong (1–5), Sleep Score, 3 Pillars, %BW, and your Program.
              </span>
              <div className="flex items-center gap-2">
                {loading && (
                  <button
                    onClick={handleCancelCoach}
                    className="flex items-center gap-1.5 rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 py-2.5 text-xs font-semibold text-rose-300 hover:bg-rose-500/20"
                  >
                    <Square className="h-3.5 w-3.5" />
                    Cancel
                  </button>
                )}
                <button
                  onClick={handleRunCoach}
                  disabled={loading}
                  className="flex items-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
                >
                  {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
                  {loading ? `Running (${Math.max(elapsedTick, Math.floor(progress?.elapsed_sec || 0))}s)...` : 'Run AI Coach'}
                </button>
              </div>
            </div>
          </div>

          {error && (
            <div className="flex items-start gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-300">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <div>
                <div className="font-semibold">Coach Execution Notice</div>
                <div className="mt-0.5">{error}</div>
              </div>
            </div>
          )}
        </div>

        {showContext && contextMd && (
          <div className="rounded-2xl border border-slate-800 bg-slate-950 p-4">
            <div className="mb-2 text-xs font-semibold uppercase tracking-wider text-cyan-400">
              Computed Coach Context Pack (Sent to Model)
            </div>
            <pre className="max-h-96 overflow-auto whitespace-pre-wrap font-mono text-xs text-slate-300">
              {contextMd}
            </pre>
          </div>
        )}

        {loading && progress && (
          <div className="rounded-2xl border border-emerald-500/35 bg-[#111827] p-5 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-3">
              <div className="flex items-center gap-2 text-xs font-semibold text-emerald-300">
                <Loader2 className="h-4 w-4 animate-spin" />
                <span>{progress.message}</span>
              </div>
              <div className="flex items-center gap-3 text-xs font-mono text-slate-400">
                <span>{Math.max(elapsedTick, Math.floor(progress.elapsed_sec))}s elapsed</span>
                {progress.chars_received > 0 && (
                  <span className="text-cyan-300">{progress.chars_received.toLocaleString()} chars</span>
                )}
              </div>
            </div>

            <div className="flex flex-wrap gap-2 text-[11px]">
              {[
                { id: 'preparing', label: '1. Context Sent' },
                { id: 'thinking', label: '2. Model Thinking' },
                { id: 'streaming', label: '3. Writing Report' },
              ].map((st) => {
                const order = { preparing: 0, launching: 0, thinking: 1, streaming: 2 };
                const curRank = order[progress.stage];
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

            {progress.streamed_text ? (
              <div className="rounded-xl border border-slate-800 bg-slate-950/80 p-4 text-sm text-slate-200">
                <MarkdownContent content={progress.streamed_text} />
              </div>
            ) : (
              <div className="animate-pulse rounded-xl border border-slate-800 bg-slate-950/60 p-4 text-xs text-slate-400">
                Model is thinking through your training logs, Feeling Strong scores & Watch baselines...
              </div>
            )}
          </div>
        )}

        {activeConv && !loading && (
          <div className="rounded-2xl border border-slate-800 bg-[#111827] p-5 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-3">
              <div className="flex items-center gap-2">
                <Brain className="h-4 w-4 text-emerald-400" />
                <span className="text-sm font-semibold text-white">{activeConv.model_requested}</span>
                <span className="rounded bg-slate-800 px-2 py-0.5 text-xs text-slate-300">
                  {activeConv.mode}
                </span>
              </div>
              <div className="flex items-center gap-2">
                <span className="text-xs text-slate-400">
                  {activeConv.created_at.slice(0, 16).replace('T', ' ')}
                  {activeConv.duration_sec ? ` · ${activeConv.duration_sec}s` : ''}
                </span>
                <button
                  type="button"
                  onClick={handleCopyReport}
                  className="flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-800 px-2 py-1 text-[11px] font-medium text-slate-200 hover:bg-slate-700"
                >
                  {copiedReport ? <Check className="h-3 w-3 text-emerald-400" /> : <Copy className="h-3 w-3" />}
                  {copiedReport ? 'Copied' : 'Copy'}
                </button>
              </div>
            </div>

            {/* Turn This Analysis into an Updated Plan */}
            <div className="rounded-xl border border-emerald-500/25 bg-slate-950/60 p-3.5 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <div className="flex items-center gap-1.5 text-xs font-semibold text-emerald-300">
                    <Sparkles className="h-3.5 w-3.5" />
                    Turn This Analysis into an Updated Plan
                  </div>
                  <div className="text-[11px] text-slate-400">
                    Converts the recommendations in this report into structured weekly sessions so you can review the changes and apply them to My Program.
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-1.5">
                {(status?.models || []).map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => setPlanModel(m.id)}
                    className={`flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-medium transition ${
                      planModel === m.id
                        ? 'border-emerald-500 bg-emerald-500/15 text-emerald-300'
                        : 'border-slate-800 bg-slate-900 text-slate-400 hover:text-white'
                    }`}
                  >
                    <span>{m.label}</span>
                    {m.id === 'neon' && (
                      <span className="rounded bg-cyan-500/20 px-1 py-0.2 text-[9px] font-bold text-cyan-200">
                        Fast
                      </span>
                    )}
                  </button>
                ))}
              </div>

              <div className="flex flex-col gap-2 sm:flex-row">
                <input
                  type="text"
                  value={planNote}
                  onChange={(e) => setPlanNote(e.target.value)}
                  placeholder="Optional tweak before building the plan (e.g. 'Keep Thursday on Top Rope')..."
                  className="flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-slate-100 placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none"
                />
                <div className="flex items-center gap-2">
                  {adaptingPlan && (
                    <button
                      type="button"
                      onClick={() => planAbortRef.current?.abort()}
                      className="flex items-center gap-1 rounded-lg border border-rose-500/40 bg-rose-500/10 px-3 py-1.5 text-xs font-semibold text-rose-300 hover:bg-rose-500/20"
                    >
                      <Square className="h-3 w-3" />
                      Cancel
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={handleGeneratePlanFromReport}
                    disabled={adaptingPlan}
                    className="flex items-center justify-center gap-1.5 rounded-lg bg-emerald-600 px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
                  >
                    {adaptingPlan ? (
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                    ) : (
                      <Sparkles className="h-3.5 w-3.5" />
                    )}
                    {adaptingPlan
                      ? `Building Plan (${Math.max(planElapsedTick, Math.floor(planProgress?.elapsed_sec || 0))}s)...`
                      : 'Generate Plan Update'}
                  </button>
                </div>
              </div>

              {adaptingPlan && planProgress && (
                <div className="rounded-lg border border-emerald-500/30 bg-slate-900/80 p-2.5 text-[11px] text-slate-300">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-medium text-emerald-300">{planProgress.message}</span>
                    <span className="font-mono text-slate-400">
                      {Math.max(planElapsedTick, Math.floor(planProgress.elapsed_sec))}s
                      {planProgress.chars_received > 0
                        ? ` · ${planProgress.chars_received.toLocaleString()} chars`
                        : ''}
                    </span>
                  </div>
                </div>
              )}

              {planError && (
                <div className="rounded-lg border border-rose-500/30 bg-rose-500/10 p-2.5 text-xs text-rose-300">
                  {planError}
                </div>
              )}

              {planResult && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-emerald-500/35 bg-emerald-500/10 p-2.5 text-xs text-emerald-200">
                  <div className="flex items-center gap-2">
                    <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-400" />
                    <span>{planResult}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={handleUndoPlanUpdate}
                      className="flex items-center gap-1 rounded-md border border-slate-700 bg-slate-900 px-2.5 py-1 text-[11px] font-medium text-slate-200 hover:bg-slate-800"
                    >
                      <RotateCcw className="h-3 w-3" />
                      Undo
                    </button>
                    {onGoToProgram && (
                      <button
                        type="button"
                        onClick={onGoToProgram}
                        className="flex items-center gap-1 rounded-md bg-emerald-600 px-2.5 py-1 text-[11px] font-semibold text-white hover:bg-emerald-500"
                      >
                        Open My Program
                        <ArrowRight className="h-3 w-3" />
                      </button>
                    )}
                  </div>
                </div>
              )}

              {planPreview && (
                <AdaptationPreviewCard
                  preview={planPreview}
                  applying={applyingPlan}
                  onApply={handleApplyPlanFromReport}
                  onDiscard={() => setPlanPreview(null)}
                />
              )}
            </div>

            <MarkdownContent content={activeConv.response_markdown} className="text-sm" />
          </div>
        )}
      </div>

      {/* Right Column */}
      <div className="space-y-5">
        <div className="rounded-2xl border border-slate-800 bg-[#111827] p-4">
          <h3 className="text-sm font-semibold text-white">Coach Memory & Rules</h3>
          <p className="mt-0.5 text-xs text-slate-400">
            Boundaries, pathway rules & goals included in every AI run.
          </p>
          <div className="mt-3 max-h-80 space-y-2 overflow-y-auto pr-1">
            {memories.map((m) => (
              <div
                key={m.id}
                className="flex items-start justify-between gap-2 rounded-xl border border-slate-800 bg-slate-900/60 p-2.5 text-xs"
              >
                <div>
                  <span className="mr-1.5 rounded bg-slate-800 px-1.5 py-0.5 text-[10px] uppercase text-emerald-300">
                    {m.category}
                  </span>
                  <span className="text-slate-300">{m.content}</span>
                </div>
                <button
                  onClick={() => handleDeleteMemory(m.id)}
                  className="text-slate-500 hover:text-rose-400"
                  title="Remove memory"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            ))}
          </div>
          <div className="mt-3 flex gap-2">
            <input
              type="text"
              value={newMemory}
              onChange={(e) => setNewMemory(e.target.value)}
              placeholder="Add coach rule or note..."
              className="flex-1 rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-slate-200 placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none"
            />
            <button
              onClick={handleAddMemory}
              className="rounded-lg bg-slate-800 px-2.5 py-1.5 text-xs font-medium text-emerald-300 hover:bg-slate-700"
            >
              <Plus className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="rounded-2xl border border-slate-800 bg-[#111827] p-4">
          <h3 className="text-sm font-semibold text-white">Saved Coach Reports</h3>
          <div className="mt-3 space-y-2">
            {history.length === 0 ? (
              <p className="text-xs text-slate-500">No reports generated yet. Run your first coaching review!</p>
            ) : (
              history.map((h) => (
                <button
                  key={h.id}
                  onClick={() => setActiveConv(h)}
                  className={`w-full rounded-xl border p-2.5 text-left text-xs transition ${
                    activeConv?.id === h.id
                      ? 'border-emerald-500/40 bg-emerald-500/10'
                      : 'border-slate-800 bg-slate-900/60 hover:border-slate-700'
                  }`}
                >
                  <div className="flex items-center justify-between font-medium text-slate-200">
                    <span>{h.model_requested}</span>
                    <span className="text-[10px] text-slate-400">{h.created_at.slice(0, 10)}</span>
                  </div>
                  <div className="mt-1 truncate text-slate-400">
                    {h.mode}: {stripMarkdownPreview(h.response_markdown).slice(0, 75)}
                  </div>
                </button>
              ))
            )}
          </div>
        </div>
      </div>
    </div>
  );
};
