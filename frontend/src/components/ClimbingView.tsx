import React, { useState } from 'react';
import { Flame, Mountain, Watch } from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { findMethodMeta } from '../lib/methodCatalog';
import type { ClimbingSession, PlannedWeek, PumpScaleRow, WatchWorkout } from '../types';

interface ClimbingViewProps {
  sessions: ClimbingSession[];
  climbingWorkouts: WatchWorkout[];
  greenCircuit: Array<{
    date: string;
    week_code: string;
    max_hold: number;
    rpe: number | null;
    peak_pump: number | null;
  }>;
  schedule: PlannedWeek[];
  pumpScale: PumpScaleRow[];
}

export const ClimbingView: React.FC<ClimbingViewProps> = ({
  sessions,
  climbingWorkouts,
  greenCircuit,
  pumpScale,
}) => {
  const [subtab, setSubtab] = useState<'logs' | 'watch' | 'pump'>('logs');
  const [pillarFilter, setPillarFilter] = useState<'ALL' | 'Endurance' | 'Power Endurance' | 'Strength' | 'Conditioning' | 'DELOAD'>('ALL');

  const filteredSessions = sessions.filter((s) => {
    if (pillarFilter === 'ALL') return true;
    if (pillarFilter === 'DELOAD') return Boolean(s.is_deload);
    return s.session_type === pillarFilter;
  });

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="flex items-center gap-2 text-lg font-semibold text-white">
            <Mountain className="h-5 w-5 text-emerald-400" />
            Climbing Sessions & Watch Telemetry
          </h2>
          <p className="text-xs text-slate-400">
            Organized across Endurance, Power Endurance, Strength, and Conditioning with Feeling Strong (1–5), Sleep Score, Pump, and Watch HR drift.
          </p>
        </div>

        <div className="flex gap-1.5 rounded-xl border border-slate-800 bg-slate-900 p-1 text-xs">
          {[
            { id: 'logs', label: `Session Logs (${sessions.length})` },
            { id: 'watch', label: `Apple Watch Climbing (${climbingWorkouts.length})` },
            { id: 'pump', label: 'Pump Scale (1–10)' },
          ].map((t) => (
            <button
              key={t.id}
              onClick={() => setSubtab(t.id as typeof subtab)}
              className={`rounded-lg px-3 py-1.5 font-medium transition ${
                subtab === t.id ? 'bg-emerald-500/20 text-emerald-300' : 'text-slate-400 hover:text-white'
              }`}
            >
              {t.label}
            </button>
          ))}
        </div>
      </div>

      {subtab === 'logs' && (
        <>
          {greenCircuit.length > 0 && (
            <div className="rounded-2xl border border-slate-800 bg-[#111827] p-5">
              <div className="mb-3">
                <h3 className="flex items-center gap-2 text-sm font-semibold text-white">
                  <Flame className="h-4 w-4 text-emerald-400" />
                  Spray Wall Circuit Benchmark — Max Hold Reached (#)
                </h3>
                <p className="text-xs text-slate-400">
                  Tracks Power Endurance spray-wall circuit progress by highest hold reached
                </p>
              </div>
              <div className="h-52">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart data={greenCircuit}>
                    <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
                    <XAxis dataKey="date" stroke="#64748b" fontSize={11} />
                    <YAxis domain={[30, 48]} stroke="#64748b" fontSize={11} />
                    <Tooltip contentStyle={{ backgroundColor: '#0f172a', borderColor: '#334155', fontSize: 12 }} />
                    <Bar dataKey="max_hold" fill="#10b981" radius={[4, 4, 0, 0]} name="Max Hold #" />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            </div>
          )}

          <div className="flex flex-wrap gap-1.5">
            {(['ALL', 'Endurance', 'Power Endurance', 'Strength', 'Conditioning', 'DELOAD'] as const).map((c) => (
              <button
                key={c}
                onClick={() => setPillarFilter(c)}
                className={`rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
                  pillarFilter === c
                    ? 'border-emerald-500/40 bg-emerald-500/15 text-emerald-300'
                    : 'border-slate-800 bg-slate-900 text-slate-400 hover:text-white'
                }`}
              >
                {c === 'DELOAD' ? 'De-load Weeks Only' : c}
              </button>
            ))}
          </div>

          <div className="space-y-3">
            {filteredSessions.map((s) => {
              const method = findMethodMeta(s.drill_type);
              return (
                <div
                  key={s.external_id}
                  className="rounded-2xl border border-slate-800 bg-[#111827] p-4"
                >
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-sm font-semibold text-white">{s.date}</span>
                      <span className="rounded bg-slate-800 px-2 py-0.5 font-mono text-xs text-slate-300">
                        {s.week_code} · {s.weekday}
                      </span>
                      <span
                        className={`rounded px-2 py-0.5 text-xs font-semibold ${
                          s.session_type === 'Endurance'
                            ? 'bg-emerald-500/15 text-emerald-300'
                            : s.session_type === 'Power Endurance'
                            ? 'bg-amber-500/15 text-amber-300'
                            : s.session_type === 'Conditioning'
                            ? 'bg-teal-500/15 text-teal-300'
                            : 'bg-violet-500/15 text-violet-300'
                        }`}
                      >
                        {s.session_type || 'Endurance'}
                      </span>
                      {method && <span className="text-xs text-slate-200">{method.label}</span>}
                      {s.rope_mode && (
                        <span className="rounded bg-slate-800 px-2 py-0.5 text-xs text-cyan-300">
                          {s.rope_mode}
                        </span>
                      )}
                      {s.wall_angle && (
                        <span className="text-xs text-slate-400">{s.wall_angle}</span>
                      )}
                      {s.is_deload ? (
                        <span className="rounded bg-cyan-500/20 px-2 py-0.5 text-[11px] text-cyan-300">
                          De-load
                        </span>
                      ) : null}
                    </div>
                    <div className="flex flex-wrap items-center gap-2 text-xs">
                      {s.feeling_strong !== null && (
                        <span className="rounded bg-emerald-500/15 px-2 py-0.5 font-semibold text-emerald-300">
                          Strong {s.feeling_strong}/5
                        </span>
                      )}
                      {s.sleep_ok !== null && s.sleep_ok !== undefined && (
                        <span
                          className={`rounded px-2 py-0.5 ${
                            s.sleep_ok ? 'bg-sky-500/15 text-sky-300' : 'bg-orange-500/15 text-orange-300'
                          }`}
                        >
                          {s.sleep_ok ? 'Sleep OK' : 'Sleep NOK'}
                        </span>
                      )}
                      {s.watch_sleep_score !== null && s.watch_sleep_score !== undefined && (
                        <span className="rounded bg-slate-800 px-2 py-0.5 text-sky-300">
                          Watch Sleep {s.watch_sleep_score}/100
                        </span>
                      )}
                      {s.watch_hrv_ms !== null && s.watch_hrv_ms !== undefined && (
                        <span className="rounded bg-emerald-500/15 px-2 py-0.5 text-emerald-300">
                          HRV {Math.round(s.watch_hrv_ms)}ms
                        </span>
                      )}
                      {s.rpe !== null && (
                        <span className="rounded bg-amber-500/15 px-2 py-0.5 text-amber-300">
                          RPE {s.rpe}/10
                        </span>
                      )}
                      {s.peak_pump !== null && (
                        <span className="rounded bg-rose-500/15 px-2 py-0.5 text-rose-300">
                          Pump {s.peak_pump}/10
                        </span>
                      )}
                      {s.arc_minutes !== null && (
                        <span className="rounded bg-cyan-500/15 px-2 py-0.5 text-cyan-300">
                          ARC {s.arc_minutes}m
                        </span>
                      )}
                      {s.watch_hr_avg !== null && s.watch_hr_avg !== undefined && (
                        <span className="rounded bg-indigo-500/15 px-2 py-0.5 text-indigo-300">
                          Watch HR {s.watch_hr_avg} bpm
                          {s.watch_hr_drift ? ` (${s.watch_hr_drift > 0 ? '+' : ''}${s.watch_hr_drift})` : ''}
                        </span>
                      )}
                      {s.watch_hr_warning && (
                        <span
                          title={s.watch_hr_warning}
                          className={`rounded px-2 py-0.5 ${
                            s.watch_hr_quality === 'poor' || s.watch_hr_quality === 'missing'
                              ? 'bg-rose-500/15 text-rose-300'
                              : 'bg-amber-500/15 text-amber-300'
                          }`}
                        >
                          {s.watch_hr_avg === null && (s.watch_hr_quality === 'poor' || s.watch_hr_quality === 'missing')
                            ? 'Watch HR unreliable'
                            : s.watch_hr_warning}
                        </span>
                      )}
                    </div>
                  </div>
                  {s.grades_summary && (!s.set_logs || s.set_logs.length === 0) && (
                    <div className="mt-2 text-xs text-slate-400">
                      Grades: <span className="text-slate-200">{s.grades_summary}</span>
                    </div>
                  )}
                  {s.set_logs && s.set_logs.length > 0 && (
                    <div className="mt-2.5 grid grid-cols-1 gap-1.5 sm:grid-cols-2">
                      {s.set_logs.map((sl) => (
                        <div
                          key={sl.set_num}
                          className="rounded-xl border border-slate-800/80 bg-slate-950/60 px-3 py-2 text-xs text-slate-300"
                        >
                          <div className="flex flex-wrap items-center gap-1.5">
                            <span className="rounded bg-slate-800 px-1.5 py-0.5 font-mono text-[11px] font-bold text-emerald-300">
                              Set {sl.set_num}
                            </span>
                            {sl.grade && <strong className="text-white">{sl.grade}</strong>}
                            {sl.secondary_grade && <span className="text-slate-400">/ {sl.secondary_grade}</span>}
                            {sl.duration_min ? <span className="text-cyan-300">{sl.duration_min}m</span> : null}
                            {sl.max_hold ? <span className="text-emerald-300">Hold #{sl.max_hold}</span> : null}
                            {sl.tries ? <span className="text-slate-400">{sl.tries} tries</span> : null}
                            {sl.outcome && (
                              <span className="rounded bg-cyan-500/15 px-1.5 py-0.5 text-[11px] font-medium text-cyan-200">
                                {sl.outcome}
                              </span>
                            )}
                          </div>
                          {sl.comment && <div className="mt-1 text-[11px] text-slate-400">{sl.comment}</div>}
                        </div>
                      ))}
                    </div>
                  )}
                  <p className="mt-2 whitespace-pre-line text-xs leading-relaxed text-slate-300">
                    {s.raw_notes}
                  </p>
                </div>
              );
            })}
          </div>
        </>
      )}

      {subtab === 'watch' && (
        <div className="overflow-hidden rounded-2xl border border-slate-800 bg-[#111827]">
          <div className="flex items-center gap-2 border-b border-slate-800 p-4 text-xs text-slate-400">
            <Watch className="h-4 w-4 text-cyan-400" />
            Apple Watch SE 2 Climbing Workouts (Heart Rate, Duration, Temperature & Humidity)
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="border-b border-slate-800 bg-slate-900/70 text-slate-400">
                <tr>
                  <th className="px-4 py-3">Start Time</th>
                  <th className="px-4 py-3">Duration</th>
                  <th className="px-4 py-3">HR Avg / Min / Max</th>
                  <th className="px-4 py-3">HR Quality</th>
                  <th className="px-4 py-3">Active kcal</th>
                  <th className="px-4 py-3">Weather</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/70">
                {climbingWorkouts.map((w) => (
                  <tr key={w.external_id} className="hover:bg-slate-900/40">
                    <td className="px-4 py-2.5 font-mono text-slate-200">{w.start_time}</td>
                    <td className="px-4 py-2.5 text-slate-300">{w.duration_min} min</td>
                    <td className="px-4 py-2.5 text-cyan-300">
                      {w.hr_avg ?? '—'} ({w.hr_min ?? '—'}–{w.hr_max ?? '—'}) bpm
                    </td>
                    <td className="px-4 py-2.5">
                      {w.hr_quality === 'good' ? (
                        <span className="rounded bg-emerald-500/15 px-2 py-0.5 text-[11px] font-medium text-emerald-300">
                          Good ({Math.round(w.hr_coverage_pct ?? 100)}%)
                        </span>
                      ) : w.hr_quality === 'partial' ? (
                        <span className="rounded bg-amber-500/15 px-2 py-0.5 text-[11px] font-medium text-amber-300">
                          Partial (+{(w.hr_start_delay_min ?? 0).toFixed(1)}m start · {Math.round(w.hr_coverage_pct ?? 0)}%)
                        </span>
                      ) : w.hr_quality === 'poor' ? (
                        <span className="rounded bg-rose-500/15 px-2 py-0.5 text-[11px] font-medium text-rose-300">
                          Poor (+{(w.hr_start_delay_min ?? 0).toFixed(1)}m start · {Math.round(w.hr_coverage_pct ?? 0)}%)
                        </span>
                      ) : w.hr_quality === 'missing' ? (
                        <span className="rounded bg-slate-800 px-2 py-0.5 text-[11px] font-medium text-slate-400">
                          No HR
                        </span>
                      ) : (
                        <span className="text-slate-500">—</span>
                      )}
                    </td>
                    <td className="px-4 py-2.5 text-slate-300">{w.active_kcal ?? '—'} kcal</td>
                    <td className="px-4 py-2.5 text-slate-400">
                      {w.temp_c !== null ? `${w.temp_c}°C` : '—'}
                      {w.humidity_pct !== null ? ` · ${w.humidity_pct}%` : ''}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {subtab === 'pump' && (
        <div className="rounded-2xl border border-slate-800 bg-[#111827] p-5">
          <h3 className="mb-3 text-sm font-semibold text-white">Your Pump Scale Reference (1–10)</h3>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {pumpScale.map((p) => (
              <div
                key={p.level}
                className="flex items-start gap-3 rounded-xl border border-slate-800 bg-slate-900/50 p-2.5 text-xs"
              >
                <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-lg bg-slate-800 font-bold text-emerald-300">
                  {p.level}
                </span>
                <div>
                  <div className="font-semibold text-slate-200">{p.meaning}</div>
                  <div className="text-slate-400">{p.description}</div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}
    </div>
  );
};
