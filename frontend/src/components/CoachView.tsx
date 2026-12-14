import React, { useEffect, useState } from 'react';
import {
  AlertCircle,
  Brain,
  Check,
  Copy,
  Eye,
  EyeOff,
  Loader2,
  LogIn,
  Plus,
  Send,
  ShieldCheck,
  Trash2,
} from 'lucide-react';
import { api } from '../lib/api';
import type { CoachConversation, CoachMemoryItem, CoachStatus } from '../types';

export const CoachView: React.FC = () => {
  const [status, setStatus] = useState<CoachStatus | null>(null);
  const [selectedModel, setSelectedModel] = useState<string>('carbon_high');
  const [selectedMode, setSelectedMode] = useState<string>('weekly_review');
  const [question, setQuestion] = useState<string>('');
  const [loading, setLoading] = useState(false);
  const [loginMessage, setLoginMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const [history, setHistory] = useState<CoachConversation[]>([]);
  const [activeConv, setActiveConv] = useState<CoachConversation | null>(null);
  const [memories, setMemories] = useState<CoachMemoryItem[]>([]);
  const [newMemory, setNewMemory] = useState('');

  const [showContext, setShowContext] = useState(false);
  const [contextMd, setContextMd] = useState('');
  const [copiedCtx, setCopiedCtx] = useState(false);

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
  }, []);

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

  const handleRunCoach = async () => {
    setLoading(true);
    setError(null);
    try {
      const conv = await api.askCoach({
        model: selectedModel,
        mode: selectedMode,
        question,
      });
      setActiveConv(conv);
      setHistory((prev) => [conv, ...prev]);
      setQuestion('');
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setLoading(false);
    }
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
        </div>

        {/* Model Selector & Modes */}
        <div className="rounded-2xl border border-slate-800 bg-[#111827] p-5 space-y-4">
          <div>
            <div className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-400">
              1. Choose Your Subscription Model
            </div>
            <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3">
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
                  <div className="mt-1.5 font-mono text-[10px] text-slate-500">{m.cli_model}</div>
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
          </div>

          <div>
            <textarea
              rows={3}
              value={question}
              onChange={(e) => setQuestion(e.target.value)}
              placeholder="Optional: ask any coaching question across Endurance, Power Endurance, Strength, Sleep, or Finger %BW..."
              className="w-full rounded-xl border border-slate-700 bg-slate-950 p-3 text-sm text-slate-100 placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none"
            />
            <div className="mt-3 flex items-center justify-between">
              <span className="text-xs text-slate-400">
                Includes Feeling Strong (1–5), Sleep Score, 3 Pillars, %BW, and your Program.
              </span>
              <button
                onClick={handleRunCoach}
                disabled={loading}
                className="flex items-center gap-2 rounded-xl bg-emerald-600 px-4 py-2.5 text-sm font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
              >
                {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
                {loading ? 'Analyzing...' : 'Run AI Coach'}
              </button>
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

        {activeConv && (
          <div className="rounded-2xl border border-slate-800 bg-[#111827] p-5">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-3">
              <div className="flex items-center gap-2">
                <Brain className="h-4 w-4 text-emerald-400" />
                <span className="text-sm font-semibold text-white">{activeConv.model_requested}</span>
                <span className="rounded bg-slate-800 px-2 py-0.5 text-xs text-slate-300">
                  {activeConv.mode}
                </span>
              </div>
              <span className="text-xs text-slate-400">
                {activeConv.created_at.slice(0, 16).replace('T', ' ')}
                {activeConv.duration_sec ? ` · ${activeConv.duration_sec}s` : ''}
              </span>
            </div>
            <div className="prose prose-invert max-w-none whitespace-pre-wrap text-sm leading-relaxed text-slate-200">
              {activeConv.response_markdown}
            </div>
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
                    {h.mode}: {h.response_markdown.slice(0, 60)}...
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
