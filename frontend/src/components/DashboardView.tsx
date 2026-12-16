import React, { useState } from 'react';
import {
  AlertTriangle,
  CalendarClock,
  Dumbbell,
  Flame,
  Info,
  Moon,
  Sparkles,
} from 'lucide-react';
import { api } from '../lib/api';
import { findMethodMeta } from '../lib/methodCatalog';
import type { DashboardPayload } from '../types';
import { BevelTrendsPanel } from './BevelTrendsPanel';

interface DashboardViewProps {
  data: DashboardPayload;
  onGoToCoach: () => void;
  onGoToProgram: () => void;
  onRefresh?: () => Promise<void>;
}

function localTodayIso(): string {
  const now = new Date();
  const offsetMs = now.getTimezoneOffset() * 60000;
  return new Date(now.getTime() - offsetMs).toISOString().slice(0, 10);
}

export const DashboardView: React.FC<DashboardViewProps> = ({
  data,
  onGoToCoach,
  onGoToProgram,
  onRefresh,
}) => {
  const [quickOpen, setQuickOpen] = useState(false);
  const [qDate, setQDate] = useState(localTodayIso);
  const [qSleepHr, setQSleepHr] = useState('');
  const [qSleepMin, setQSleepMin] = useState('');
  const [qHrv, setQHrv] = useState('');
  const [qRhr, setQRhr] = useState('');
  const [qWeight, setQWeight] = useState('');
  const [qSaving, setQSaving] = useState(false);

  const handleQuickWatchSave = async () => {
    const h = qSleepHr.trim() !== '' ? Number(qSleepHr) : null;
    const m = qSleepMin.trim() !== '' ? Number(qSleepMin) : null;
    const sleepMin =
      (h !== null && Number.isFinite(h)) || (m !== null && Number.isFinite(m))
        ? Math.max(0, Math.round(((Number.isFinite(h) ? h! : 0) * 60 + (Number.isFinite(m) ? m! : 0)) * 10) / 10)
        : null;
    const hrvVal = qHrv.trim() !== '' && Number.isFinite(Number(qHrv)) ? Number(qHrv) : null;
    const rhrVal = qRhr.trim() !== '' && Number.isFinite(Number(qRhr)) ? Number(qRhr) : null;
    const wtVal = qWeight.trim() !== '' && Number.isFinite(Number(qWeight)) ? Number(qWeight) : null;
    if (sleepMin === null && hrvVal === null && rhrVal === null && wtVal === null) return;
    setQSaving(true);
    try {
      await api.ingestHealth({
        schema: 'climblog-health-v1',
        date: qDate,
        sleep_total_min: sleepMin,
        sleep_source: 'Watch Check-In',
        hrv_ms: hrvVal,
        rhr_bpm: rhrVal,
        body_mass_kg: wtVal,
      });
      setQuickOpen(false);
      setQSleepHr('');
      setQSleepMin('');
      setQHrv('');
      setQRhr('');
      setQWeight('');
      if (onRefresh) await onRefresh();
    } finally {
      setQSaving(false);
    }
  };
  const { kpis, alerts, health, weekly, today_suggestion, recent_climbing, recent_finger } = data;
  const latestHealth = health.latest;
  const baselines = health.baselines;

  const currentPlan =
    weekly.plan_vs_actual.find((p) => p.week_code === kpis.current_week_code) ||
    weekly.plan_vs_actual.find((p) => (p.actual_climbing?.length || 0) > 0);

  const nextProg = today_suggestion?.exact_match || today_suggestion?.next_upcoming;

  return (
    <div className="space-y-6">
      {/* Top KPI Row */}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="rounded-2xl border border-slate-800 bg-[#111827] p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium uppercase tracking-wider text-slate-400">
              {kpis.goal_label || 'Training Block'}
            </span>
            <CalendarClock className="h-4 w-4 text-emerald-400" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-3xl font-bold text-white">
              {kpis.days_to_goal !== null ? `${kpis.days_to_goal}d` : kpis.current_week_code}
            </span>
            <span className="text-xs text-slate-400">
              {kpis.goal_date ? `until ${kpis.goal_date}` : 'Active cycle'}
            </span>
          </div>
          <div className="mt-2 text-xs text-emerald-400">
            Week <span className="font-mono font-semibold">{kpis.current_week_code}</span> ·{' '}
            {today_suggestion?.is_deload_week ? 'De-load Week' : 'Build Block'}
          </div>
        </div>

        <div className="rounded-2xl border border-slate-800 bg-[#111827] p-5">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium uppercase tracking-wider text-slate-400">
              Watch Sleep Score ({health.latest_date || 'N/A'})
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => setQuickOpen((v) => !v)}
                className="rounded-md border border-sky-500/40 bg-sky-500/10 px-1.5 py-0.5 text-[10px] font-semibold text-sky-300 hover:bg-sky-500/20"
              >
                {quickOpen ? 'Close' : '+ Log'}
              </button>
              <Moon className="h-4 w-4 text-sky-400" />
            </div>
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-3xl font-bold text-white">
              {latestHealth?.sleep_score ?? '—'}
            </span>
            <span className="text-xs text-slate-400">/ 100</span>
          </div>
          <div className="mt-2 text-xs text-slate-400">
            60d Sleep Avg: <span className="text-slate-200">{baselines.sleep_score_60d_avg ?? '—'}/100</span> ·{' '}
            {latestHealth?.sleep_total_min ? `${(latestHealth.sleep_total_min / 60).toFixed(1)}h` : '—'}
          </div>
        </div>

        <div className="rounded-2xl border border-slate-800 bg-[#111827] p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium uppercase tracking-wider text-slate-400">
              10mm Pickup Peak / Latest
            </span>
            <Dumbbell className="h-4 w-4 text-amber-400" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-3xl font-bold text-white">
              {kpis.best_10mm_pickup?.weight_kg ?? '—'} kg
            </span>
            <span className="text-xs text-amber-400">
              {kpis.best_10mm_pickup?.pct_bw ? `${kpis.best_10mm_pickup.pct_bw}% BW` : ''}
            </span>
          </div>
          <div className="mt-2 text-xs text-slate-400">
            Latest: {kpis.latest_10mm_pickup?.weight_kg ?? '—'} kg ({kpis.latest_10mm_pickup?.week_code}) ·{' '}
            {kpis.latest_body_mass_kg ?? '—'} kg BW
          </div>
        </div>

        <div className="rounded-2xl border border-slate-800 bg-[#111827] p-5">
          <div className="flex items-center justify-between">
            <span className="text-xs font-medium uppercase tracking-wider text-slate-400">
              Feeling Strong & 3 Pillars
            </span>
            <Flame className="h-4 w-4 text-emerald-400" />
          </div>
          <div className="mt-2 flex items-baseline gap-2">
            <span className="text-3xl font-bold text-white">
              {kpis.avg_feeling_strong ?? '—'}
            </span>
            <span className="text-xs text-slate-400">/ 5 recent avg</span>
          </div>
          <div className="mt-2 text-[11px] text-slate-400">
            End <span className="text-emerald-300">{kpis.pillar_counts?.Endurance ?? 0}</span> · PE{' '}
            <span className="text-amber-300">{kpis.pillar_counts?.['Power Endurance'] ?? 0}</span> · Str{' '}
            <span className="text-violet-300">{kpis.pillar_counts?.Strength ?? 0}</span>
          </div>
        </div>
      </div>

      {quickOpen && (
        <div className="rounded-2xl border border-sky-500/30 bg-[#111827] p-4">
          <div className="mb-2 flex items-center justify-between">
            <span className="text-xs font-semibold text-sky-300">
              Quick Watch Check-In (updates Mac &amp; iPhone sync bundle)
            </span>
          </div>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-6">
            <input
              type="date"
              value={qDate}
              onChange={(e) => setQDate(e.target.value)}
              className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-white"
            />
            <input
              type="number"
              min={0}
              max={16}
              placeholder="Sleep hr"
              value={qSleepHr}
              onChange={(e) => setQSleepHr(e.target.value)}
              className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-white"
            />
            <input
              type="number"
              min={0}
              max={59}
              placeholder="Sleep min"
              value={qSleepMin}
              onChange={(e) => setQSleepMin(e.target.value)}
              className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-white"
            />
            <input
              type="number"
              step={0.1}
              placeholder="HRV ms"
              value={qHrv}
              onChange={(e) => setQHrv(e.target.value)}
              className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-white"
            />
            <input
              type="number"
              placeholder="RHR bpm"
              value={qRhr}
              onChange={(e) => setQRhr(e.target.value)}
              className="rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1.5 text-xs text-white"
            />
            <div className="flex gap-1.5">
              <input
                type="number"
                step={0.1}
                placeholder="Wt kg"
                value={qWeight}
                onChange={(e) => setQWeight(e.target.value)}
                className="w-full rounded-lg border border-slate-700 bg-slate-950 px-2 py-1.5 text-xs text-white"
              />
              <button
                type="button"
                onClick={handleQuickWatchSave}
                disabled={qSaving}
                className="shrink-0 rounded-lg bg-sky-600 px-3 py-1.5 text-xs font-semibold text-white hover:bg-sky-500 disabled:opacity-50"
              >
                {qSaving ? '...' : 'Save'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Alerts */}
      {alerts.length > 0 && (
        <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
          {alerts.map((a, i) => (
            <div
              key={i}
              className={`flex items-start gap-3 rounded-xl border p-4 text-sm ${
                a.level === 'warning'
                  ? 'border-amber-500/30 bg-amber-500/10 text-amber-200'
                  : 'border-cyan-500/30 bg-cyan-500/10 text-cyan-200'
              }`}
            >
              {a.level === 'warning' ? (
                <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-400" />
              ) : (
                <Info className="mt-0.5 h-5 w-5 shrink-0 text-cyan-400" />
              )}
              <div>
                <div className="font-semibold">{a.title}</div>
                <div className="mt-0.5 text-xs opacity-90">{a.detail}</div>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Bevel-style Multi-Timeframe Overnight HRV / Resting HR / Sleep Score */}
      <BevelTrendsPanel
        series={health.series}
        baselines={baselines}
        latestDate={health.latest_date}
      />

      {/* Next Suggested Session + Dynamic Program Callout */}
      {nextProg && (
        <div className="rounded-2xl border border-emerald-500/30 bg-[#111827] p-5">
          <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 pb-3">
            <div>
              <h3 className="text-base font-semibold text-white">
                {today_suggestion?.exact_match ? "Today's Planned Session" : 'Next Planned Session'} —{' '}
                {nextProg.week_code} · {nextProg.weekday} ({nextProg.date})
              </h3>
              <p className="text-xs text-slate-400">
                {nextProg.session_type} → {findMethodMeta(nextProg.drill_type)?.label || nextProg.drill_type}
                {nextProg.rope_mode ? ` (${nextProg.rope_mode})` : ''}
              </p>
            </div>
            <div className="flex gap-2">
              <button
                onClick={onGoToProgram}
                className="rounded-xl border border-slate-700 bg-slate-800 px-3.5 py-2 text-xs font-semibold text-slate-200 hover:bg-slate-700"
              >
                Open My Program
              </button>
              <button
                onClick={onGoToCoach}
                className="flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3.5 py-2 text-xs font-semibold text-white hover:bg-emerald-500"
              >
                <Sparkles className="h-3.5 w-3.5" />
                Ask AI Coach
              </button>
            </div>
          </div>
          <p className="mt-3 text-xs text-slate-200">{nextProg.prescription_summary}</p>
          {nextProg.include_finger && nextProg.finger_prescription ? (
            <div className="mt-2 inline-block rounded-lg bg-amber-500/15 px-2.5 py-1 text-xs text-amber-300">
              + Finger: {nextProg.finger_prescription}
            </div>
          ) : null}
        </div>
      )}

      {/* Current Week Logged */}
      {currentPlan && currentPlan.actual_climbing && currentPlan.actual_climbing.length > 0 && (
        <div className="rounded-2xl border border-slate-800 bg-[#111827] p-5">
          <h3 className="text-sm font-semibold text-white">
            Logged Sessions — {currentPlan.week_code} ({currentPlan.date_range})
          </h3>
          <div className="mt-3 space-y-2">
            {currentPlan.actual_climbing.map((c, idx) => (
              <div key={idx} className="rounded-xl border border-slate-800 bg-slate-950/60 p-3 text-xs">
                <div className="flex flex-wrap items-center gap-2 font-medium text-slate-200">
                  <span>{c.weekday} ({c.date})</span>
                  <span className="rounded bg-slate-800 px-2 py-0.5 text-emerald-400">
                    {c.session_type || c.category}
                  </span>
                  {c.rope_mode && <span className="text-cyan-300">{c.rope_mode}</span>}
                  {c.feeling_strong && (
                    <span className="text-emerald-300">Strong {c.feeling_strong}/5</span>
                  )}
                  {c.sleep_ok !== null && c.sleep_ok !== undefined && (
                    <span className={c.sleep_ok ? 'text-sky-300' : 'text-orange-300'}>
                      {c.sleep_ok ? 'Sleep OK' : 'Sleep NOK'}
                    </span>
                  )}
                  {c.rpe && <span className="text-amber-300">RPE {c.rpe}</span>}
                  {c.peak_pump && <span className="text-rose-300">Pump {c.peak_pump}/10</span>}
                </div>
                {c.set_logs && c.set_logs.length > 0 ? (
                  <div className="mt-1.5 flex flex-wrap gap-1.5">
                    {c.set_logs.map((sl) => (
                      <span
                        key={sl.set_num}
                        className="rounded-lg border border-slate-800 bg-slate-900 px-2 py-0.5 text-[11px] text-slate-300"
                      >
                        <strong className="text-emerald-300">S{sl.set_num}</strong> {sl.grade || ''}
                        {sl.outcome ? ` · ${sl.outcome}` : ''}
                        {sl.comment ? ` — ${sl.comment}` : ''}
                      </span>
                    ))}
                  </div>
                ) : (
                  <p className="mt-1 whitespace-pre-line text-slate-400">{c.raw_notes}</p>
                )}
              </div>
            ))}
          </div>
        </div>
      )}

      {/* Recent Logs Split */}
      <div className="grid grid-cols-1 gap-6 lg:grid-cols-2">
        <div className="rounded-2xl border border-slate-800 bg-[#111827] p-5">
          <h3 className="mb-3 text-sm font-semibold text-white">Latest Climbing Sessions</h3>
          <div className="space-y-2.5">
            {recent_climbing.slice(0, 5).map((s) => (
              <div key={s.external_id} className="rounded-xl border border-slate-800/80 bg-slate-900/50 p-3">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-slate-200">
                    {s.date} · {s.week_code} ({s.weekday})
                  </span>
                  <div className="flex items-center gap-1.5">
                    {s.feeling_strong && (
                      <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-emerald-300">
                        Strong {s.feeling_strong}/5
                      </span>
                    )}
                    <span className="rounded bg-slate-800 px-2 py-0.5 text-cyan-300">
                      {s.session_type || s.category}
                    </span>
                  </div>
                </div>
                {s.set_logs && s.set_logs.length > 0 ? (
                  <div className="mt-1.5 flex flex-wrap gap-1">
                    {s.set_logs.slice(0, 4).map((sl) => (
                      <span
                        key={sl.set_num}
                        className="rounded bg-slate-950/80 px-1.5 py-0.5 text-[11px] text-slate-300"
                      >
                        S{sl.set_num}: {sl.grade || '-'} {sl.outcome ? `(${sl.outcome})` : ''}
                      </span>
                    ))}
                  </div>
                ) : (
                  <p className="mt-1 line-clamp-2 text-xs text-slate-400">{s.raw_notes}</p>
                )}
              </div>
            ))}
          </div>
        </div>

        <div className="rounded-2xl border border-slate-800 bg-[#111827] p-5">
          <h3 className="mb-3 text-sm font-semibold text-white">Latest Finger Training</h3>
          <div className="space-y-2.5">
            {recent_finger.slice(0, 5).map((f) => (
              <div key={f.external_id} className="rounded-xl border border-slate-800/80 bg-slate-900/50 p-3">
                <div className="flex items-center justify-between text-xs">
                  <span className="font-semibold text-slate-200">
                    {f.week_code} ({f.date}) · {f.protocol_type.replace('_', ' ')}
                  </span>
                  <span className="font-mono text-amber-300">
                    {f.weight_kg !== null ? `${f.weight_kg} kg (${f.pct_bw}% BW)` : 'rest/skip'}
                  </span>
                </div>
                <div className="mt-1 text-xs text-slate-400">
                  {f.edge_mm ? `${f.edge_mm}mm ${f.grip_type || ''} · ` : ''}
                  {f.sets && f.reps ? `${f.sets}×${f.reps}` : ''}
                  {f.feeling_strong ? ` · Feeling Strong ${f.feeling_strong}/5` : ''}
                  {f.is_deload ? ' · De-load' : ''}
                </div>
              </div>
            ))}
          </div>
        </div>
      </div>
    </div>
  );
};
