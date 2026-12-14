import React, { useEffect, useState } from 'react';
import {
  BookOpen,
  Calendar,
  CheckCircle2,
  Download,
  Edit3,
  Loader2,
  PlayCircle,
  RotateCcw,
  Save,
  Sparkles,
  X,
} from 'lucide-react';
import { api } from '../lib/api';
import {
  CLIMBING_METHODS_BY_TYPE,
  findMethodMeta,
  saveOfflineProgram,
  WHITE_PAPER_PRINCIPLES,
} from '../lib/methodCatalog';
import type {
  AdaptPreview,
  CoachStatus,
  ProgramPayload,
  ProgramSession,
  SessionPillar,
} from '../types';

interface ProgramViewProps {
  onLogSession: (ps: ProgramSession) => void;
}

export const ProgramView: React.FC<ProgramViewProps> = ({ onLogSession }) => {
  const [program, setProgram] = useState<ProgramPayload | null>(null);
  const [coachStatus, setCoachStatus] = useState<CoachStatus | null>(null);
  const [selectedModel, setSelectedModel] = useState<string>('carbon_high');
  const [adaptNote, setAdaptNote] = useState<string>('');
  const [adapting, setAdapting] = useState(false);
  const [preview, setPreview] = useState<AdaptPreview | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showPrinciples, setShowPrinciples] = useState(false);

  // Inline editing state
  const [editingSession, setEditingSession] = useState<ProgramSession | null>(null);

  const loadProgram = async () => {
    try {
      const [prog, st] = await Promise.all([api.getProgram(), api.getCoachStatus()]);
      setProgram(prog);
      setCoachStatus(st);
      saveOfflineProgram(prog.weeks);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    }
  };

  useEffect(() => {
    loadProgram();
  }, []);

  const handleAdapt = async () => {
    setAdapting(true);
    setError(null);
    setMessage(null);
    try {
      const res = await api.adaptProgram({
        model: selectedModel,
        note: adaptNote,
        use_rule_fallback: true,
      });
      setPreview(res);
    } catch (e) {
      setError(e instanceof Error ? e.message : String(e));
    } finally {
      setAdapting(false);
    }
  };

  const handleApplyAdaptation = async () => {
    if (!preview) return;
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
    await api.upsertProgramWeek({
      week_code: wkCode,
      is_deload: currentVal ? 0 : 1,
    });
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

  const handleExportProgramToPhone = () => {
    if (!program) return;
    const blob = new Blob(
      [JSON.stringify({ exported_at: new Date().toISOString(), weeks: program.weeks }, null, 2)],
      { type: 'application/json' }
    );
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'program-plan.json';
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    setMessage('Exported program-plan.json — open in iPhone ClimbLog → "Plan" button to update offline phone schedule.');
  };

  if (!program) {
    return (
      <div className="flex h-48 items-center justify-center text-slate-400">
        <Loader2 className="mr-2 h-5 w-5 animate-spin text-emerald-400" />
        Loading dynamic training program...
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header + 6-Pathway Principles Drawer */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-lg font-semibold text-white">
            <Calendar className="h-5 w-5 text-emerald-400" />
            Dynamic Training Program
            {program.days_to_goal !== null ? ` (${program.days_to_goal}d to ${program.goal_label})` : ''}
          </h2>
          <p className="text-xs text-slate-400">
            Editable schedule integrated into your Mac & iPhone logger, dynamically adaptable by your AI Coach.
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          <button
            onClick={() => setShowPrinciples((v) => !v)}
            className="flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-xs font-medium text-slate-200 hover:bg-slate-800"
          >
            <BookOpen className="h-3.5 w-3.5 text-cyan-400" />
            {showPrinciples ? 'Hide Evidence Rules' : '6-Pathway & Book Rules'}
          </button>
          <button
            onClick={handleExportProgramToPhone}
            className="flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800 px-3 py-2 text-xs font-medium text-emerald-300 hover:bg-slate-700"
          >
            <Download className="h-3.5 w-3.5" />
            Export Plan to iPhone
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

      {/* AI Program Adaptation Panel */}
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
                : 'agy CLI not signed in yet — clicking Adapt generates a 6-Pathway Rule Engine preview (or install agy CLI for Carbon High / Neon / Opus).'}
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

        <div className="flex flex-col gap-2 sm:flex-row">
          <input
            type="text"
            value={adaptNote}
            onChange={(e) => setAdaptNote(e.target.value)}
            placeholder="Optional coaching guidance (e.g. 'Keep Thursday Power Endurance on Top Rope this week' or 'Make next week a De-load')..."
            className="flex-1 rounded-xl border border-slate-700 bg-slate-950 px-3.5 py-2 text-xs text-white placeholder:text-slate-500 focus:border-emerald-500 focus:outline-none"
          />
          <button
            onClick={handleAdapt}
            disabled={adapting}
            className="flex items-center justify-center gap-2 rounded-xl bg-emerald-600 px-4 py-2 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
          >
            {adapting ? <Loader2 className="h-4 w-4 animate-spin" /> : <Sparkles className="h-4 w-4" />}
            {adapting ? 'Adapting...' : 'Analyze & Propose Adaptation'}
          </button>
        </div>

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
          <div className="rounded-2xl border border-emerald-500/40 bg-slate-950/80 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-2">
              <div className="text-xs font-semibold text-emerald-300">
                Proposed Adaptation ({preview.model_used})
              </div>
              <div className="flex gap-2">
                <button
                  onClick={() => setPreview(null)}
                  className="rounded-lg border border-slate-700 px-3 py-1 text-xs text-slate-300"
                >
                  Discard
                </button>
                <button
                  onClick={handleApplyAdaptation}
                  className="rounded-lg bg-emerald-600 px-3 py-1 text-xs font-semibold text-white hover:bg-emerald-500"
                >
                  Apply to My Program
                </button>
              </div>
            </div>
            <div className="whitespace-pre-wrap text-xs leading-relaxed text-slate-200">
              {preview.insights_markdown}
            </div>
            <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
              {preview.proposed_weeks.map((pw) => (
                <div key={pw.week_code} className="rounded-xl border border-slate-800 bg-slate-900/70 p-3 text-xs">
                  <div className="font-semibold text-white">
                    {pw.week_code} · {pw.phase_label} {pw.is_deload ? '(DE-LOAD)' : ''}
                  </div>
                  <div className="mt-1.5 space-y-1 text-slate-300">
                    {pw.sessions.map((s) => (
                      <div key={s.id}>
                        <strong className="text-emerald-300">{s.weekday}:</strong> {s.session_type} — {s.prescription_summary}
                      </div>
                    ))}
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>

      {/* Program Weeks Timeline */}
      <div className="space-y-4">
        {[...program.weeks].reverse().map((wk) => {
          const isCurrent = wk.week_code === program.current_week_code;
          return (
            <div
              key={wk.week_code}
              className={`rounded-2xl border p-5 ${
                isCurrent
                  ? 'border-emerald-500/50 bg-[#111827]'
                  : 'border-slate-800 bg-[#111827]'
              }`}
            >
              <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-3">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-mono text-sm font-bold text-white">{wk.week_code}</span>
                  <span className="text-xs text-slate-400">{wk.date_range}</span>
                  <span className="rounded bg-slate-800 px-2 py-0.5 text-xs text-slate-200">
                    {wk.phase_label}
                  </span>
                  {isCurrent && (
                    <span className="rounded bg-emerald-500/20 px-2 py-0.5 text-[11px] font-semibold text-emerald-300">
                      Current Week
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
                  return (
                    <div
                      key={ps.id}
                      className="flex flex-col justify-between rounded-xl border border-slate-800 bg-slate-900/60 p-3.5 text-xs"
                    >
                      <div>
                        <div className="flex items-center justify-between gap-2">
                          <span className="font-semibold text-white">
                            {ps.weekday} ({ps.date.slice(5)})
                          </span>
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
            </div>
          );
        })}
      </div>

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
