import React, { useMemo, useState } from 'react';
import { BookOpen, ChevronDown, ChevronUp, Dumbbell, Flame, Zap } from 'lucide-react';
import {
  CartesianGrid,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { FINGER_EXERCISE_CATALOG, findFingerMeta } from '../lib/methodCatalog';
import type { FingerSession } from '../types';

interface FingerViewProps {
  sessions: FingerSession[];
}

type BucketId = 'tendon_neural' | 'muscle_hypertrophy' | 'legacy';

const LEGACY_LABELS: Record<string, string> = {
  one_arm_hang: '1-Arm Assisted Hang (Legacy)',
  test: 'Strength Benchmark Test (Legacy)',
  strength_hangs_10_5: 'Strength Hangs 10s/5s (Legacy)',
  short_repeaters: 'Short Repeaters 10s/30s (Legacy)',
  hang_on_30s: '30s Endurance Hang (Legacy)',
};

export const FingerView: React.FC<FingerViewProps> = ({ sessions }) => {
  const [bucket, setBucket] = useState<BucketId>('tendon_neural');
  const [selectedProtocol, setSelectedProtocol] = useState<string>('pickup_block');
  const [selectedVariantKey, setSelectedVariantKey] = useState<string>('');
  const [showFullDetails, setShowFullDetails] = useState<boolean>(false);
  const [showAllTable, setShowAllTable] = useState<boolean>(false);

  const chronological = useMemo(
    () => [...sessions].reverse().filter((s) => s.protocol_type !== 'rest_skip'),
    [sessions]
  );

  const catalogByBucket = useMemo(() => {
    return {
      tendon_neural: FINGER_EXERCISE_CATALOG.filter((e) => e.category === 'tendon_neural'),
      muscle_hypertrophy: FINGER_EXERCISE_CATALOG.filter((e) => e.category === 'muscle_hypertrophy'),
    };
  }, []);

  const eliteIds = useMemo(() => new Set(FINGER_EXERCISE_CATALOG.map((e) => e.id)), []);

  const legacyProtocols = useMemo(() => {
    const ids = new Set<string>();
    for (const s of chronological) {
      if (!eliteIds.has(s.protocol_type)) ids.add(s.protocol_type);
    }
    return Array.from(ids);
  }, [chronological, eliteIds]);

  const handleSelectBucket = (nextBucket: BucketId) => {
    setBucket(nextBucket);
    setSelectedVariantKey('');
    setShowFullDetails(false);
    if (nextBucket === 'tendon_neural') {
      setSelectedProtocol(catalogByBucket.tendon_neural[0]?.id || 'pickup_block');
    } else if (nextBucket === 'muscle_hypertrophy') {
      setSelectedProtocol(catalogByBucket.muscle_hypertrophy[0]?.id || 'dynamic_finger_curls');
    } else {
      setSelectedProtocol(legacyProtocols[0] || '');
    }
  };

  const activeMeta = useMemo(() => findFingerMeta(selectedProtocol), [selectedProtocol]);

  const protocolSessions = useMemo(
    () => chronological.filter((s) => s.protocol_type === selectedProtocol && s.weight_kg !== null),
    [chronological, selectedProtocol]
  );

  // Edge / grip sub-variants within the selected exercise (keeps 8mm vs 10mm cleanly separated)
  const variants = useMemo(() => {
    const map = new Map<string, { key: string; label: string; sessions: FingerSession[] }>();
    for (const s of protocolSessions) {
      const edgeStr = s.edge_mm ? `${s.edge_mm}mm` : 'No edge';
      const gripStr = s.grip_type || 'half crimp';
      const key = `${edgeStr}|${gripStr}`;
      if (!map.has(key)) {
        map.set(key, { key, label: `${edgeStr} · ${gripStr}`, sessions: [] });
      }
      map.get(key)!.sessions.push(s);
    }
    return Array.from(map.values()).sort((a, b) => b.sessions.length - a.sessions.length);
  }, [protocolSessions]);

  const activeVariant = useMemo(
    () => variants.find((v) => v.key === selectedVariantKey) || variants[0] || null,
    [variants, selectedVariantKey]
  );

  const chartSessions = activeVariant?.sessions || [];

  const chartData = useMemo(
    () =>
      chartSessions.map((s) => ({
        label: s.week_code || s.date,
        date: s.date,
        pct_bw: s.pct_bw,
        effective_load_kg: s.effective_load_kg,
        raw_weight_kg: s.weight_kg,
        volume: s.sets && s.reps ? `${s.sets}×${s.reps}` : '—',
      })),
    [chartSessions]
  );

  const stats = useMemo(() => {
    if (chartSessions.length === 0) return null;
    const best = chartSessions.reduce((a, b) =>
      (b.effective_load_kg || 0) > (a.effective_load_kg || 0) ? b : a
    );
    const latest = chartSessions[chartSessions.length - 1];
    const feels = chartSessions
      .map((x) => x.feeling_strong)
      .filter((x): x is number => x !== null);
    const avgFeel = feels.length
      ? (feels.reduce((a, b) => a + b, 0) / feels.length).toFixed(1)
      : '—';
    return { best, latest, avgFeel, count: chartSessions.length };
  }, [chartSessions]);

  const tableRows = useMemo(() => {
    if (showAllTable) return sessions;
    return [...chartSessions].reverse();
  }, [showAllTable, chartSessions, sessions]);

  const countForProto = (id: string) =>
    chronological.filter((s) => s.protocol_type === id && s.weight_kg !== null).length;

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
    <div className="space-y-5">
      <div>
        <h2 className="flex items-center gap-2 text-lg font-semibold text-white">
          <Dumbbell className="h-5 w-5 text-amber-400" />
          Finger Strength Lab
        </h2>
        <p className="text-xs text-slate-400">
          Split by physiology: build muscle size with{' '}
          <span className="text-rose-300">Forearm Muscle</span> blocks, then convert it into peak
          force with <span className="text-amber-300">Tendon &amp; Neural</span> work.
        </p>
      </div>

      {/* 2-Category Elite Bucket Tabs */}
      <div className="flex flex-wrap gap-2">
        <button
          onClick={() => handleSelectBucket('tendon_neural')}
          className={`flex items-center gap-2 rounded-xl border px-4 py-2 text-xs font-semibold transition ${
            bucket === 'tendon_neural'
              ? 'border-amber-400/70 bg-amber-500/15 text-amber-200'
              : 'border-slate-800 bg-slate-900 text-slate-400 hover:text-white'
          }`}
        >
          <Zap className="h-3.5 w-3.5" />
          Tendon &amp; Neural Force (3)
        </button>
        <button
          onClick={() => handleSelectBucket('muscle_hypertrophy')}
          className={`flex items-center gap-2 rounded-xl border px-4 py-2 text-xs font-semibold transition ${
            bucket === 'muscle_hypertrophy'
              ? 'border-rose-400/70 bg-rose-500/15 text-rose-200'
              : 'border-slate-800 bg-slate-900 text-slate-400 hover:text-white'
          }`}
        >
          <Flame className="h-3.5 w-3.5" />
          Forearm Muscle Hypertrophy (3)
        </button>
        {legacyProtocols.length > 0 && (
          <button
            onClick={() => handleSelectBucket('legacy')}
            className={`rounded-xl border px-3 py-2 text-xs font-medium transition ${
              bucket === 'legacy'
                ? 'border-slate-500 bg-slate-800 text-slate-100'
                : 'border-slate-800 bg-slate-950 text-slate-500 hover:text-slate-300'
            }`}
          >
            Benchmarks / Legacy ({legacyProtocols.reduce((acc, id) => acc + countForProto(id), 0)})
          </button>
        )}
      </div>

      {/* 3 Protocol Cards inside Selected Bucket */}
      {bucket !== 'legacy' ? (
        <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
          {catalogByBucket[bucket].map((ex) => {
            const active = selectedProtocol === ex.id;
            const n = countForProto(ex.id);
            return (
              <button
                key={ex.id}
                onClick={() => {
                  setSelectedProtocol(ex.id);
                  setSelectedVariantKey('');
                  setShowFullDetails(false);
                }}
                className={`rounded-2xl border p-4 text-left transition ${
                  active
                    ? bucket === 'tendon_neural'
                      ? 'border-amber-400/60 bg-amber-500/10'
                      : 'border-rose-400/60 bg-rose-500/10'
                    : 'border-slate-800 bg-[#111827] hover:border-slate-700'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <div className="text-sm font-semibold text-white">{ex.label}</div>
                  <span className="shrink-0 rounded-full bg-slate-900 px-2 py-0.5 text-[10px] font-semibold text-slate-300">
                    {n} logged
                  </span>
                </div>
                <div className="mt-1.5 text-[11px] text-slate-400">{ex.quickSpec.dose}</div>
              </button>
            );
          })}
        </div>
      ) : (
        <div className="flex flex-wrap gap-2">
          {legacyProtocols.map((id) => (
            <button
              key={id}
              onClick={() => {
                setSelectedProtocol(id);
                setSelectedVariantKey('');
              }}
              className={`rounded-xl border px-3 py-1.5 text-xs font-medium ${
                selectedProtocol === id
                  ? 'border-slate-400 bg-slate-800 text-white'
                  : 'border-slate-800 bg-slate-900 text-slate-400'
              }`}
            >
              {LEGACY_LABELS[id] || id} ({countForProto(id)})
            </button>
          ))}
        </div>
      )}

      {/* Compact 3-Line Quick Spec Card (+ Optional Full Details Toggle) */}
      {activeMeta && (
        <div className="rounded-2xl border border-slate-800 bg-[#111827] p-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div className="grid flex-1 grid-cols-1 gap-2 text-xs sm:grid-cols-3">
              <div className="rounded-xl border border-slate-800/80 bg-slate-950/60 p-2.5">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                  Target Load
                </div>
                <div className="mt-0.5 text-slate-100">{activeMeta.quickSpec.targetLoad}</div>
              </div>
              <div className="rounded-xl border border-slate-800/80 bg-slate-950/60 p-2.5">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                  Sets × Reps &amp; Rest
                </div>
                <div className="mt-0.5 text-slate-100">{activeMeta.quickSpec.dose}</div>
              </div>
              <div className="rounded-xl border border-slate-800/80 bg-slate-950/60 p-2.5">
                <div className="text-[10px] font-semibold uppercase tracking-wider text-slate-500">
                  Warmup Ramp
                </div>
                <div className="mt-0.5 text-slate-100">{activeMeta.quickSpec.warmup}</div>
              </div>
            </div>
            <button
              onClick={() => setShowFullDetails((v) => !v)}
              className="flex shrink-0 items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-xs font-medium text-cyan-300 hover:bg-slate-800"
            >
              <BookOpen className="h-3.5 w-3.5" />
              Full Details
              {showFullDetails ? (
                <ChevronUp className="h-3.5 w-3.5" />
              ) : (
                <ChevronDown className="h-3.5 w-3.5" />
              )}
            </button>
          </div>
          {showFullDetails && (
            <div className="mt-3 space-y-2 border-t border-slate-800 pt-3 text-xs text-slate-300">
              <p className="text-slate-100">{activeMeta.details.summary}</p>
              <div>
                <strong className="text-white">What it trains:</strong>{' '}
                {activeMeta.details.whatItTrains}
              </div>
              <div>
                <strong className="text-white">Picking weight:</strong>{' '}
                {activeMeta.details.howToPickLoadOrGrade}
              </div>
              <div>
                <strong className="text-white">Steps:</strong>
                <ul className="mt-1 list-disc space-y-0.5 pl-5">
                  {activeMeta.details.stepByStep.map((s, i) => (
                    <li key={i}>{s}</li>
                  ))}
                </ul>
              </div>
              <div>
                <strong className="text-white">When to stop:</strong>{' '}
                {activeMeta.details.whenToStop}
              </div>
              <div>
                <strong className="text-white">How to progress:</strong>{' '}
                {activeMeta.details.howToProgress}
              </div>
            </div>
          )}
        </div>
      )}

      {/* Edge / Grip sub-filter when multiple variants exist */}
      {variants.length > 1 && (
        <div className="flex flex-wrap items-center gap-2 text-xs">
          <span className="text-slate-400">Edge / Grip:</span>
          {variants.map((v) => (
            <button
              key={v.key}
              onClick={() => setSelectedVariantKey(v.key)}
              className={`rounded-lg border px-2.5 py-1 font-medium transition ${
                activeVariant?.key === v.key
                  ? 'border-cyan-400/60 bg-cyan-500/15 text-cyan-200'
                  : 'border-slate-800 bg-slate-900 text-slate-400 hover:text-white'
              }`}
            >
              {v.label} ({v.sessions.length})
            </button>
          ))}
        </div>
      )}

      {/* KPI Strip + Chart or Empty State */}
      {stats ? (
        <>
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
            <div className="rounded-2xl border border-slate-800 bg-[#111827] p-4">
              <div className="text-[11px] uppercase tracking-wider text-slate-400">Best Load</div>
              <div className="mt-1 text-2xl font-bold text-amber-300">
                {stats.best.weight_kg} kg
              </div>
              <div className="text-xs text-slate-400">
                {stats.best.pct_bw != null ? `${stats.best.pct_bw}% BW` : '—'} ({stats.best.week_code})
              </div>
            </div>
            <div className="rounded-2xl border border-slate-800 bg-[#111827] p-4">
              <div className="text-[11px] uppercase tracking-wider text-slate-400">Latest Session</div>
              <div className="mt-1 text-2xl font-bold text-white">{stats.latest.weight_kg} kg</div>
              <div className="text-xs text-slate-400">
                {stats.latest.pct_bw != null ? `${stats.latest.pct_bw}% BW` : '—'} ({stats.latest.date})
              </div>
            </div>
            <div className="rounded-2xl border border-slate-800 bg-[#111827] p-4">
              <div className="text-[11px] uppercase tracking-wider text-slate-400">
                Typical Sets × Reps
              </div>
              <div className="mt-1 text-2xl font-bold text-cyan-300">
                {stats.latest.sets && stats.latest.reps
                  ? `${stats.latest.sets}×${stats.latest.reps}`
                  : '—'}
              </div>
              <div className="text-xs text-slate-400">
                {stats.latest.hold_sec ? `${stats.latest.hold_sec}s hold` : '—'} · {stats.count}{' '}
                sessions
              </div>
            </div>
            <div className="rounded-2xl border border-slate-800 bg-[#111827] p-4">
              <div className="text-[11px] uppercase tracking-wider text-slate-400">
                Avg Feeling Strong
              </div>
              <div className="mt-1 text-2xl font-bold text-emerald-300">
                {stats.avgFeel}
                {stats.avgFeel !== '—' ? ' / 5' : ''}
              </div>
              <div className="text-xs text-slate-400">For this exercise</div>
            </div>
          </div>

          <div className="rounded-2xl border border-slate-800 bg-[#111827] p-5">
            <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
              <span className="text-sm font-semibold text-white">
                {activeMeta?.label || LEGACY_LABELS[selectedProtocol] || selectedProtocol}
                {activeVariant ? ` · ${activeVariant.label}` : ''} — Weight &amp; % Bodyweight Trend
              </span>
            </div>
            <div className="h-64">
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={chartData}>
                  <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
                  <XAxis dataKey="label" stroke="#64748b" fontSize={11} />
                  <YAxis yAxisId="left" stroke="#fbbf24" fontSize={11} unit="%" />
                  <YAxis
                    yAxisId="right"
                    orientation="right"
                    stroke="#38bdf8"
                    fontSize={11}
                    unit="kg"
                  />
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#0f172a',
                      borderColor: '#334155',
                      fontSize: 12,
                    }}
                  />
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
        </>
      ) : (
        <div className="rounded-2xl border border-dashed border-slate-700 bg-[#111827]/60 p-6 text-center text-xs text-slate-400">
          No sessions logged yet for{' '}
          <strong className="text-white">{activeMeta?.label || selectedProtocol}</strong> — ready to
          log inside <strong className="text-cyan-300">Log Session → + Add Finger Block</strong>.
        </div>
      )}

      {/* Sessions Table */}
      <div className="overflow-hidden rounded-2xl border border-slate-800 bg-[#111827]">
        <div className="flex items-center justify-between border-b border-slate-800 px-4 py-3 text-xs">
          <span className="font-semibold text-white">
            {showAllTable
              ? 'All Finger Sessions'
              : `Sessions for ${activeMeta?.label || LEGACY_LABELS[selectedProtocol] || selectedProtocol}`}
          </span>
          <label className="flex cursor-pointer items-center gap-2 text-slate-300">
            <input
              type="checkbox"
              checked={showAllTable}
              onChange={(e) => setShowAllTable(e.target.checked)}
              className="rounded border-slate-700 bg-slate-900"
            />
            Show all exercises
          </label>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="bg-slate-950/60 text-[10px] uppercase tracking-wider text-slate-400">
              <tr>
                <th className="px-4 py-2.5">Week / Date</th>
                <th className="px-4 py-2.5">Exercise</th>
                <th className="px-4 py-2.5">Edge / Grip</th>
                <th className="px-4 py-2.5">Sets × Reps</th>
                <th className="px-4 py-2.5">Load</th>
                <th className="px-4 py-2.5">% BW</th>
                <th className="px-4 py-2.5">Strong</th>
                <th className="px-4 py-2.5">Notes</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-800/70">
              {tableRows.map((s) => (
                <tr key={s.external_id} className="hover:bg-slate-900/40">
                  <td className="px-4 py-2.5 font-medium text-slate-200">
                    <div>{s.week_code}</div>
                    <div className="text-[11px] text-slate-500">{s.date}</div>
                  </td>
                  <td className="px-4 py-2.5 text-slate-200">
                    {findFingerMeta(s.protocol_type)?.label ||
                      LEGACY_LABELS[s.protocol_type] ||
                      s.protocol_type}
                  </td>
                  <td className="px-4 py-2.5 text-slate-300">
                    {s.edge_mm ? `${s.edge_mm}mm` : '—'} · {s.grip_type || '—'}
                  </td>
                  <td className="px-4 py-2.5 text-slate-300">
                    {s.sets && s.reps ? `${s.sets}×${s.reps}` : '—'}
                    {s.hold_sec ? ` (${s.hold_sec}s)` : ''}
                  </td>
                  <td className="px-4 py-2.5 font-semibold text-amber-300">
                    {s.weight_kg != null ? `${s.weight_kg} kg` : '—'}
                  </td>
                  <td className="px-4 py-2.5 text-slate-300">
                    {s.pct_bw != null ? `${s.pct_bw}%` : '—'}
                  </td>
                  <td className="px-4 py-2.5">{feelingBadge(s.feeling_strong)}</td>
                  <td className="max-w-xs px-4 py-2.5 text-slate-400">
                    <div className="line-clamp-2">{s.raw_notes || '—'}</div>
                  </td>
                </tr>
              ))}
              {tableRows.length === 0 && (
                <tr>
                  <td colSpan={8} className="px-4 py-6 text-center text-slate-500">
                    No matching sessions yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
};
