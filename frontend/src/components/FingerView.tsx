import React, { useEffect, useMemo, useState } from 'react';
import { BookOpen, ChevronDown, ChevronUp, Dumbbell } from 'lucide-react';
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { findFingerMeta } from '../lib/methodCatalog';
import type { FingerSession } from '../types';

interface FingerViewProps {
  sessions: FingerSession[];
}

interface ExerciseGroup {
  key: string;
  label: string;
  protocolType: string;
  edgeMm: number | null;
  gripType: string | null;
  sessions: FingerSession[];
}

export const FingerView: React.FC<FingerViewProps> = ({ sessions }) => {
  const [selectedKey, setSelectedKey] = useState<string>('');
  const [showAllTable, setShowAllTable] = useState<boolean>(false);
  const [showGuide, setShowGuide] = useState<boolean>(false);

  const chronological = useMemo(() => [...sessions].reverse(), [sessions]);

  // Separate exercises strictly by (protocol_type, edge_mm, grip_type) — never mix incompatible loads on one chart
  const exerciseGroups: ExerciseGroup[] = useMemo(() => {
    const map = new Map<string, ExerciseGroup>();
    for (const s of chronological) {
      if (s.protocol_type === 'rest_skip' || s.weight_kg === null) continue;
      const edgeStr = s.edge_mm ? `${s.edge_mm}mm` : '?mm';
      const gripStr = s.grip_type || 'half crimp';
      const key = `${s.protocol_type}|${edgeStr}|${gripStr}`;
      const protoMeta = findFingerMeta(s.protocol_type);
      const shortProto = protoMeta?.label.split(' (')[0] || s.protocol_type.replace('_', ' ');
      const label = `${shortProto} · ${edgeStr} · ${gripStr}`;
      if (!map.has(key)) {
        map.set(key, {
          key,
          label,
          protocolType: s.protocol_type,
          edgeMm: s.edge_mm,
          gripType: s.grip_type,
          sessions: [],
        });
      }
      map.get(key)!.sessions.push(s);
    }
    return Array.from(map.values()).sort((a, b) => b.sessions.length - a.sessions.length);
  }, [chronological]);

  useEffect(() => {
    if (exerciseGroups.length > 0 && !exerciseGroups.some((g) => g.key === selectedKey)) {
      setSelectedKey(exerciseGroups[0].key);
    }
  }, [exerciseGroups, selectedKey]);

  const activeGroup = useMemo(
    () => exerciseGroups.find((g) => g.key === selectedKey) || exerciseGroups[0] || null,
    [exerciseGroups, selectedKey]
  );

  const activeGuide = activeGroup ? findFingerMeta(activeGroup.protocolType) : undefined;

  const chartData = useMemo(() => {
    if (!activeGroup) return [];
    return activeGroup.sessions.map((s) => ({
      label: s.week_code || s.date,
      date: s.date,
      pct_bw: s.pct_bw,
      effective_load_kg: s.effective_load_kg,
      raw_weight_kg: s.weight_kg,
      volume: s.sets && s.reps ? `${s.sets}×${s.reps}` : '—',
      feeling_strong: s.feeling_strong,
    }));
  }, [activeGroup]);

  const groupStats = useMemo(() => {
    if (!activeGroup || activeGroup.sessions.length === 0) return null;
    const list = activeGroup.sessions;
    const best = list.reduce((a, b) =>
      (b.effective_load_kg || 0) > (a.effective_load_kg || 0) ? b : a
    );
    const latest = list[list.length - 1];
    const feels = list.map((x) => x.feeling_strong).filter((x): x is number => x !== null);
    const avgFeel = feels.length ? (feels.reduce((a, b) => a + b, 0) / feels.length).toFixed(1) : '—';
    return { best, latest, avgFeel, count: list.length };
  }, [activeGroup]);

  const tableRows = useMemo(() => {
    if (showAllTable || !activeGroup) return sessions;
    return [...activeGroup.sessions].reverse();
  }, [showAllTable, activeGroup, sessions]);

  const feelingBadge = (val: number | null) => {
    if (!val) return <span className="text-slate-500">—</span>;
    const cls =
      val >= 4
        ? 'bg-emerald-500/20 text-emerald-300'
        : val === 3
        ? 'bg-slate-800 text-slate-300'
        : 'bg-amber-500/20 text-amber-300';
    return <span className={`rounded px-2 py-0.5 font-semibold ${cls}`}>{val}/5</span>;
  };

  return (
    <div className="space-y-6">
      <div>
        <h2 className="flex items-center gap-2 text-lg font-semibold text-white">
          <Dumbbell className="h-5 w-5 text-amber-400" />
          Finger Strength Lab (Separated by Exercise & Edge)
        </h2>
        <p className="text-xs text-slate-400">
          Each exercise, edge depth, and grip is tracked on its own clean chart so loads are never mixed.
        </p>
      </div>

      {/* Exercise Selector Pills */}
      <div className="flex flex-wrap gap-2">
        {exerciseGroups.map((g) => (
          <button
            key={g.key}
            onClick={() => setSelectedKey(g.key)}
            className={`rounded-xl border px-3.5 py-2 text-xs font-semibold transition ${
              activeGroup?.key === g.key
                ? 'border-amber-400 bg-amber-500/20 text-amber-200'
                : 'border-slate-800 bg-slate-900 text-slate-400 hover:text-white'
            }`}
          >
            {g.label}{' '}
            <span className="ml-1 text-[10px] opacity-75">({g.sessions.length})</span>
          </button>
        ))}
      </div>

      {/* Exercise-Specific KPI Strip */}
      {groupStats && (
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
          <div className="rounded-2xl border border-slate-800 bg-[#111827] p-4">
            <div className="text-[11px] uppercase tracking-wider text-slate-400">Best Load</div>
            <div className="mt-1 text-2xl font-bold text-amber-300">
              {groupStats.best.weight_kg} kg
            </div>
            <div className="text-xs text-slate-400">
              {groupStats.best.pct_bw}% BW ({groupStats.best.week_code})
            </div>
          </div>
          <div className="rounded-2xl border border-slate-800 bg-[#111827] p-4">
            <div className="text-[11px] uppercase tracking-wider text-slate-400">Latest Session</div>
            <div className="mt-1 text-2xl font-bold text-white">
              {groupStats.latest.weight_kg} kg
            </div>
            <div className="text-xs text-slate-400">
              {groupStats.latest.pct_bw}% BW ({groupStats.latest.date})
            </div>
          </div>
          <div className="rounded-2xl border border-slate-800 bg-[#111827] p-4">
            <div className="text-[11px] uppercase tracking-wider text-slate-400">Typical Sets × Reps</div>
            <div className="mt-1 text-2xl font-bold text-cyan-300">
              {groupStats.latest.sets && groupStats.latest.reps
                ? `${groupStats.latest.sets}×${groupStats.latest.reps}`
                : '—'}
            </div>
            <div className="text-xs text-slate-400">
              {groupStats.latest.hold_sec ? `${groupStats.latest.hold_sec}s hold` : '—'} ·{' '}
              {groupStats.count} sessions
            </div>
          </div>
          <div className="rounded-2xl border border-slate-800 bg-[#111827] p-4">
            <div className="text-[11px] uppercase tracking-wider text-slate-400">Avg Feeling Strong</div>
            <div className="mt-1 text-2xl font-bold text-emerald-300">
              {groupStats.avgFeel}
              {groupStats.avgFeel !== '—' ? ' / 5' : ''}
            </div>
            <div className="text-xs text-slate-400">For this exercise</div>
          </div>
        </div>
      )}

      {/* Collapsible Exercise Guide */}
      {activeGuide && (
        <div className="rounded-2xl border border-slate-800 bg-[#111827] p-4 text-xs">
          <button
            onClick={() => setShowGuide((v) => !v)}
            className="flex w-full items-center justify-between text-left font-semibold text-cyan-300"
          >
            <span className="flex items-center gap-2">
              <BookOpen className="h-4 w-4" />
              How {activeGuide.label} Works (Details & Progression)
            </span>
            {showGuide ? <ChevronUp className="h-4 w-4" /> : <ChevronDown className="h-4 w-4" />}
          </button>
          {showGuide && (
            <div className="mt-3 space-y-2 border-t border-slate-800 pt-3 text-slate-300">
              <p className="text-slate-200">{activeGuide.details.summary}</p>
              <div><strong className="text-white">What it trains:</strong> {activeGuide.details.whatItTrains}</div>
              <div><strong className="text-white">Picking weight:</strong> {activeGuide.details.howToPickLoadOrGrade}</div>
              <div>
                <strong className="text-white">Steps:</strong>
                <ul className="mt-1 list-disc pl-5 space-y-0.5">
                  {activeGuide.details.stepByStep.map((s, i) => <li key={i}>{s}</li>)}
                </ul>
              </div>
              <div><strong className="text-white">When to stop:</strong> {activeGuide.details.whenToStop}</div>
              <div><strong className="text-white">How to progress:</strong> {activeGuide.details.howToProgress}</div>
            </div>
          )}
        </div>
      )}

      {/* Single-Exercise Progression Chart */}
      <div className="rounded-2xl border border-slate-800 bg-[#111827] p-5">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <span className="text-sm font-semibold text-white">
            {activeGroup?.label || 'Finger'} — Weight & % Bodyweight Trend
          </span>
        </div>
        <div className="h-72">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={chartData}>
              <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
              <XAxis dataKey="label" stroke="#64748b" fontSize={11} />
              <YAxis yAxisId="left" stroke="#fbbf24" fontSize={11} unit="%" />
              <YAxis yAxisId="right" orientation="right" stroke="#38bdf8" fontSize={11} unit="kg" />
              <Tooltip contentStyle={{ backgroundColor: '#0f172a', borderColor: '#334155', fontSize: 12 }} />
              <Line
                yAxisId="left"
                type="monotone"
                dataKey="pct_bw"
                stroke="#fbbf24"
                strokeWidth={2.5}
                dot={{ r: 3.5 }}
                name="% Bodyweight"
              />
              <Line
                yAxisId="right"
                type="monotone"
                dataKey="effective_load_kg"
                stroke="#38bdf8"
                strokeWidth={2}
                dot={{ r: 3 }}
                name="Effective Load (kg)"
              />
            </LineChart>
          </ResponsiveContainer>
        </div>
      </div>

      {/* Table with filter toggle */}
      <div className="overflow-hidden rounded-2xl border border-slate-800 bg-[#111827]">
        <div className="flex items-center justify-between border-b border-slate-800 px-4 py-3 text-xs">
          <span className="font-semibold text-white">
            {showAllTable ? 'All Finger Sessions' : `Sessions for ${activeGroup?.label || 'Selected Exercise'}`}
          </span>
          <label className="flex cursor-pointer items-center gap-2 text-slate-300">
            <input
              type="checkbox"
              checked={showAllTable}
              onChange={(e) => setShowAllTable(e.target.checked)}
              className="rounded border-slate-600 bg-slate-900"
            />
            Show all exercises in table
          </label>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-slate-800 bg-slate-900/70 text-slate-400">
              <tr>
                <th className="px-4 py-3">Week / Date</th>
                <th className="px-4 py-3">Exercise</th>
                <th className="px-4 py-3">Edge / Grip</th>
                <th className="px-4 py-3">Sets × Reps</th>
                <th className="px-4 py-3">Load</th>
                <th className="px-4 py-3">% BW</th>
                <th className="px-4 py-3">Strong</th>
                <th className="px-4 py-3">Sleep</th>
                <th className="px-4 py-3">Notes</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {tableRows.map((s) => (
                <tr key={s.external_id} className="hover:bg-slate-900/40">
                  <td className="whitespace-nowrap px-4 py-3 font-medium text-slate-200">
                    <div className="flex items-center gap-1.5">
                      <span>{s.week_code}</span>
                      {s.is_deload ? (
                        <span className="rounded bg-cyan-500/20 px-1.5 py-0.5 text-[10px] text-cyan-300">
                          De-load
                        </span>
                      ) : null}
                    </div>
                    <div className="text-[11px] text-slate-500">{s.date}</div>
                  </td>
                  <td className="whitespace-nowrap px-4 py-3">
                    <span className="rounded bg-slate-800 px-2 py-0.5 text-slate-300">
                      {findFingerMeta(s.protocol_type)?.label.split(' (')[0] || s.protocol_type}
                    </span>
                  </td>
                  <td className="whitespace-nowrap px-4 py-3 text-slate-300">
                    {s.edge_mm ? `${s.edge_mm}mm` : '—'} {s.grip_type || ''}
                  </td>
                  <td className="whitespace-nowrap px-4 py-3 text-slate-300">
                    {s.sets && s.reps ? `${s.sets}×${s.reps}` : '—'}
                    {s.hold_sec ? ` (${s.hold_sec}s)` : ''}
                  </td>
                  <td className="whitespace-nowrap px-4 py-3 font-mono text-amber-300">
                    {s.weight_kg !== null ? `${s.weight_kg} kg` : '—'}
                  </td>
                  <td className="whitespace-nowrap px-4 py-3 font-mono text-cyan-300">
                    {s.pct_bw !== null ? `${s.pct_bw}%` : '—'}
                  </td>
                  <td className="whitespace-nowrap px-4 py-3">{feelingBadge(s.feeling_strong)}</td>
                  <td className="whitespace-nowrap px-4 py-3 text-xs">
                    <div className="flex flex-wrap items-center gap-1.5">
                      {s.sleep_ok === 1 ? (
                        <span className="text-sky-300">OK</span>
                      ) : s.sleep_ok === 0 ? (
                        <span className="text-orange-300">NOK</span>
                      ) : null}
                      {s.watch_sleep_score ? (
                        <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[11px] text-sky-300">
                          Watch {s.watch_sleep_score}/100
                        </span>
                      ) : null}
                      {s.watch_hrv_ms ? (
                        <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[11px] text-emerald-300">
                          HRV {Math.round(s.watch_hrv_ms)}ms
                        </span>
                      ) : null}
                      {s.sleep_ok === null && !s.watch_sleep_score && !s.watch_hrv_ms && (
                        <span className="text-slate-600">—</span>
                      )}
                    </div>
                  </td>
                  <td className="max-w-md px-4 py-3 text-slate-400">
                    <div className="line-clamp-2">{s.raw_notes}</div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
