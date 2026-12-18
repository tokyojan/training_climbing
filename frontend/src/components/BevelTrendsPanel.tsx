import React, { useMemo, useState } from 'react';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Clock,
  Flame,
  HeartPulse,
  Layers,
  Moon,
  TrendingDown,
  TrendingUp,
} from 'lucide-react';
import {
  Bar,
  CartesianGrid,
  Cell,
  ComposedChart,
  Line,
  ReferenceArea,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { findMethodMeta } from '../lib/methodCatalog';
import type { DailyHealthRow, RecoveryInsights, RecoveryNightRow } from '../types';

interface BevelTrendsPanelProps {
  series: DailyHealthRow[];
  baselines: Record<string, number | null>;
  latestDate: string | null;
  recoveryInsights?: RecoveryInsights;
}

type MetricKey = 'battery' | 'stages' | 'deep' | 'hrv' | 'rhr';
type TimeframeKey = '30D' | '3M' | '6M' | '1Y' | 'Max';

function addDays(iso: string, delta: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + delta);
  return d.toISOString().slice(0, 10);
}

interface ChartBucket {
  label: string;
  dateRange: string;
  isSingleDay: boolean;
  value: number;
  trend: number | null;
  deepH: number;
  remH: number;
  coreH: number;
  awakeH: number;
  totalH: number | null;
  deepMin: number | null;
  remMin: number | null;
  coreMin: number | null;
  awakeMin: number | null;
  sleepScore: number | null;
  hrvMs: number | null;
  rhrBpm: number | null;
  batSys: number | null;
  batForearm: number | null;
  batFinger: number | null;
  verLabel: string | null;
  tone: 'peak' | 'good' | 'caution' | 'alert';
}

interface TooltipPayloadEntry {
  payload?: ChartBucket;
}

interface CustomTooltipProps {
  active?: boolean;
  payload?: TooltipPayloadEntry[];
  metric: MetricKey;
  nightsByDate: Map<string, RecoveryNightRow>;
}

const RecoveryChartTooltip: React.FC<CustomTooltipProps> = ({
  active,
  payload,
  metric,
  nightsByDate,
}) => {
  if (!active || !payload || payload.length === 0 || !payload[0]?.payload) {
    return null;
  }
  const b = payload[0].payload;
  const night = b.isSingleDay ? nightsByDate.get(b.dateRange) : undefined;
  const workout = night?.workout;

  return (
    <div className="max-w-xs rounded-xl border border-slate-700 bg-[#0b1120]/95 p-3 text-xs text-slate-200 shadow-xl">
      <div className="flex items-center justify-between gap-3 border-b border-slate-800 pb-1.5">
        <span className="font-mono font-semibold text-white">{b.dateRange}</span>
        {b.sleepScore !== null && (
          <span className="rounded bg-sky-500/20 px-1.5 py-0.5 text-[10px] font-bold text-sky-300">
            Sleep {Math.round(b.sleepScore)}/100
          </span>
        )}
      </div>

      <div className="mt-2 space-y-1">
        {metric === 'battery' && (
          <>
            <div className="flex justify-between gap-4">
              <span className="text-slate-300">Daily Battery:</span>
              <span className="font-mono font-semibold text-white">{b.value}%</span>
            </div>
            {b.trend !== null && (
              <div className="flex justify-between gap-4">
                <span className="text-slate-400">Rolling Avg:</span>
                <span className="font-mono">{b.trend}%</span>
              </div>
            )}
            <div className="grid grid-cols-3 gap-1.5 pt-1 font-mono text-[10px]">
              <span className="rounded bg-slate-900 px-1.5 py-0.5 text-center text-sky-300">
                Sys {b.batSys ?? '—'}%
              </span>
              <span className="rounded bg-slate-900 px-1.5 py-0.5 text-center text-amber-300">
                Arm {b.batForearm ?? '—'}%
              </span>
              <span className="rounded bg-slate-900 px-1.5 py-0.5 text-center text-violet-300">
                Fin {b.batFinger ?? '—'}%
              </span>
            </div>
            {b.verLabel && (
              <div className="pt-1 text-[10px] text-emerald-300">{b.verLabel}</div>
            )}
          </>
        )}

        {metric === 'stages' && (
          <>
            <div className="flex justify-between gap-4">
              <span className="text-slate-400">Total Sleep:</span>
              <span className="font-mono font-semibold text-white">
                {b.totalH !== null ? `${b.totalH.toFixed(2)}h` : '—'}
              </span>
            </div>
            <div className="flex justify-between gap-4">
              <span className="text-indigo-300">Deep (repair):</span>
              <span className="font-mono">{b.deepMin !== null ? `${Math.round(b.deepMin)} min` : '—'}</span>
            </div>
            <div className="flex justify-between gap-4">
              <span className="text-sky-300">REM:</span>
              <span className="font-mono">{b.remMin !== null ? `${Math.round(b.remMin)} min` : '—'}</span>
            </div>
            <div className="flex justify-between gap-4">
              <span className="text-slate-300">Core / Light:</span>
              <span className="font-mono">{b.coreMin !== null ? `${Math.round(b.coreMin)} min` : '—'}</span>
            </div>
            {b.awakeMin !== null && b.awakeMin > 0 && (
              <div className="flex justify-between gap-4">
                <span className="text-orange-300">Awake:</span>
                <span className="font-mono">{Math.round(b.awakeMin)} min</span>
              </div>
            )}
          </>
        )}

        {metric === 'deep' && (
          <>
            <div className="flex justify-between gap-4">
              <span className="text-indigo-300">Deep Sleep:</span>
              <span className="font-mono font-semibold text-white">{b.value} min</span>
            </div>
            {b.trend !== null && (
              <div className="flex justify-between gap-4">
                <span className="text-slate-400">Rolling Avg:</span>
                <span className="font-mono">{b.trend} min</span>
              </div>
            )}
            {b.totalH !== null && (
              <div className="flex justify-between gap-4">
                <span className="text-slate-400">Total Sleep:</span>
                <span className="font-mono">{b.totalH.toFixed(2)}h</span>
              </div>
            )}
          </>
        )}

        {metric === 'hrv' && (
          <>
            <div className="flex justify-between gap-4">
              <span className="text-sky-300">Overnight HRV:</span>
              <span className="font-mono font-semibold text-white">{b.value} ms</span>
            </div>
            {b.trend !== null && (
              <div className="flex justify-between gap-4">
                <span className="text-slate-400">Rolling Avg:</span>
                <span className="font-mono">{b.trend} ms</span>
              </div>
            )}
            {b.rhrBpm !== null && (
              <div className="flex justify-between gap-4">
                <span className="text-slate-400">Resting HR:</span>
                <span className="font-mono">{Math.round(b.rhrBpm)} bpm</span>
              </div>
            )}
            {b.deepMin !== null && (
              <div className="flex justify-between gap-4">
                <span className="text-indigo-300">Deep Sleep:</span>
                <span className="font-mono">{Math.round(b.deepMin)} min</span>
              </div>
            )}
          </>
        )}

        {metric === 'rhr' && (
          <>
            <div className="flex justify-between gap-4">
              <span className="text-emerald-300">Resting HR:</span>
              <span className="font-mono font-semibold text-white">{b.value} bpm</span>
            </div>
            {b.trend !== null && (
              <div className="flex justify-between gap-4">
                <span className="text-slate-400">Rolling Avg:</span>
                <span className="font-mono">{b.trend} bpm</span>
              </div>
            )}
            {b.hrvMs !== null && (
              <div className="flex justify-between gap-4">
                <span className="text-slate-400">Overnight HRV:</span>
                <span className="font-mono">{b.hrvMs.toFixed(1)} ms</span>
              </div>
            )}
          </>
        )}
      </div>

      {workout && (
        <div className="mt-2 border-t border-slate-800 pt-1.5 text-[11px] text-amber-200">
          <div className="font-semibold">
            {workout.session_type || 'Climb'}
            {workout.drill_type ? ` · ${findMethodMeta(workout.drill_type)?.label || workout.drill_type}` : ''}
          </div>
          <div className="text-slate-300">
            {workout.feeling_strong ? `Strong ${workout.feeling_strong}/5` : ''}
            {workout.rpe ? ` · RPE ${workout.rpe}` : ''}
            {workout.peak_pump ? ` · Pump ${workout.peak_pump}/10` : ''}
          </div>
        </div>
      )}
    </div>
  );
};

export const BevelTrendsPanel: React.FC<BevelTrendsPanelProps> = ({
  series,
  baselines,
  latestDate,
  recoveryInsights,
}) => {
  const [metric, setMetric] = useState<MetricKey>('battery');
  const [timeframe, setTimeframe] = useState<TimeframeKey>('30D');
  const [showAllNights, setShowAllNights] = useState(false);

  const anchorDate = useMemo(() => {
    if (latestDate) return latestDate;
    return series.length > 0 ? series[series.length - 1].date : new Date().toISOString().slice(0, 10);
  }, [latestDate, series]);

  const nightsByDate = useMemo(() => {
    const map = new Map<string, RecoveryNightRow>();
    for (const n of recoveryInsights?.recent_nights || []) {
      map.set(n.date, n);
    }
    return map;
  }, [recoveryInsights]);

  const metricRows = useMemo(() => {
    return series
      .map((r) => {
        const val =
          metric === 'battery'
            ? r.battery_score ?? null
            : metric === 'stages'
            ? r.sleep_total_min !== null
              ? r.sleep_total_min / 60.0
              : null
            : metric === 'deep'
            ? r.sleep_deep_min
            : metric === 'hrv'
            ? r.hrv_effective_ms
            : r.rhr_bpm;
        return {
          date: r.date,
          val,
          row: r,
        };
      })
      .filter((item): item is { date: string; val: number; row: DailyHealthRow } => item.val !== null);
  }, [series, metric]);

  const filtered = useMemo(() => {
    if (timeframe === 'Max') return metricRows;
    const daysBack =
      timeframe === '30D' ? 30 : timeframe === '3M' ? 90 : timeframe === '6M' ? 180 : 365;
    const cutoff = addDays(anchorDate, -daysBack);
    return metricRows.filter((r) => r.date >= cutoff);
  }, [metricRows, timeframe, anchorDate]);

  const baselineStats = useMemo(() => {
    if (metric === 'battery') {
      return { avg: 72, low: 60, high: 85, unit: '%' };
    }
    if (metric === 'stages') {
      const avgH = Number((((baselines.sleep_60d_avg_min ?? baselines.sleep_28d_avg_min ?? 420) as number) / 60).toFixed(2));
      return { avg: avgH, low: 6.5, high: 8.5, unit: 'h' };
    }
    if (metric === 'deep') {
      const avg = baselines.deep_60d_avg_min ?? 55;
      const low = baselines.deep_60d_low_min ?? Math.max(15, avg - 15);
      const high = baselines.deep_60d_high_min ?? avg + 15;
      return { avg, low, high, unit: 'min' };
    }
    if (metric === 'hrv') {
      const avg = baselines.hrv_60d_avg_ms ?? 45;
      const low = baselines.hrv_60d_low_ms ?? avg - 8;
      const high = baselines.hrv_60d_high_ms ?? avg + 8;
      return { avg, low, high, unit: 'ms' };
    }
    const avg = baselines.rhr_60d_avg_bpm ?? 66;
    const low = baselines.rhr_60d_low_bpm ?? avg - 3;
    const high = baselines.rhr_60d_high_bpm ?? avg + 3;
    return { avg, low, high, unit: 'bpm' };
  }, [metric, baselines]);

  const chartData: ChartBucket[] = useMemo(() => {
    if (filtered.length === 0) return [];

    const avgNullable = (vals: Array<number | null | undefined>): number | null => {
      const valid = vals.filter((v): v is number => v !== null && v !== undefined);
      if (valid.length === 0) return null;
      return Number((valid.reduce((a, b) => a + b, 0) / valid.length).toFixed(1));
    };

    const makeBucket = (
      label: string,
      dateRange: string,
      chunk: Array<{ date: string; val: number; row: DailyHealthRow }>,
      isSingleDay: boolean
    ) => {
      const avgVal = Number((chunk.reduce((a, c) => a + c.val, 0) / chunk.length).toFixed(metric === 'stages' ? 2 : 1));
      const deepMin = avgNullable(chunk.map((c) => c.row.sleep_deep_min));
      const remMin = avgNullable(chunk.map((c) => c.row.sleep_rem_min));
      const coreMin = avgNullable(chunk.map((c) => c.row.sleep_core_min));
      const awakeMin = avgNullable(chunk.map((c) => c.row.sleep_awake_min));
      const totMin = avgNullable(chunk.map((c) => c.row.sleep_total_min));
      const sleepScore = avgNullable(chunk.map((c) => c.row.sleep_score));
      const hrvMs = avgNullable(chunk.map((c) => c.row.hrv_effective_ms));
      const rhrBpm = avgNullable(chunk.map((c) => c.row.rhr_bpm));
      const batSys = avgNullable(chunk.map((c) => c.row.battery_systemic));
      const batForearm = avgNullable(chunk.map((c) => c.row.battery_forearm));
      const batFinger = avgNullable(chunk.map((c) => c.row.battery_finger));
      const verLabel = isSingleDay ? (chunk[0].row.verification_label ?? null) : null;

      // Fallback Core bar height when a Watch export only logged total minutes without stage breakdown
      let dH = deepMin !== null ? Number((deepMin / 60).toFixed(2)) : 0;
      let rH = remMin !== null ? Number((remMin / 60).toFixed(2)) : 0;
      let cH = coreMin !== null ? Number((coreMin / 60).toFixed(2)) : 0;
      const aH = awakeMin !== null ? Number((awakeMin / 60).toFixed(2)) : 0;
      const tH = totMin !== null ? Number((totMin / 60).toFixed(2)) : null;
      if (dH === 0 && rH === 0 && cH === 0 && tH !== null) {
        cH = tH;
      }

      return {
        label,
        dateRange,
        isSingleDay,
        value: avgVal,
        deepH: dH,
        remH: rH,
        coreH: cH,
        awakeH: aH,
        totalH: tH,
        deepMin,
        remMin,
        coreMin,
        awakeMin,
        sleepScore,
        hrvMs,
        rhrBpm,
        batSys,
        batForearm,
        batFinger,
        verLabel,
      };
    };

    const rawBuckets: Array<Omit<ChartBucket, 'trend' | 'tone'>> = [];

    if (timeframe === '30D') {
      for (const r of filtered) {
        rawBuckets.push(makeBucket(r.date.slice(5), r.date, [r], true));
      }
    } else if (timeframe === '3M' || timeframe === '6M' || timeframe === '1Y') {
      const bucketSize = timeframe === '3M' ? 3 : timeframe === '6M' ? 6 : 14;
      for (let i = 0; i < filtered.length; i += bucketSize) {
        const chunk = filtered.slice(i, i + bucketSize);
        rawBuckets.push(
          makeBucket(
            chunk[0].date.slice(5),
            chunk.length === 1 ? chunk[0].date : `${chunk[0].date} → ${chunk[chunk.length - 1].date}`,
            chunk,
            chunk.length === 1
          )
        );
      }
    } else {
      const byMonth = new Map<string, Array<{ date: string; val: number; row: DailyHealthRow }>>();
      for (const r of filtered) {
        const ym = r.date.slice(0, 7);
        if (!byMonth.has(ym)) byMonth.set(ym, []);
        byMonth.get(ym)!.push(r);
      }
      for (const [ym, chunk] of byMonth.entries()) {
        rawBuckets.push(makeBucket(ym.slice(2), `${ym} (${chunk.length}d)`, chunk, false));
      }
    }

    return rawBuckets.map((b, idx) => {
      const win = rawBuckets.slice(Math.max(0, idx - 3), idx + 1);
      const trend = Number((win.reduce((a, c) => a + c.value, 0) / win.length).toFixed(1));
      const prev1 = idx > 0 ? rawBuckets[idx - 1].value : null;
      const prev2 = idx > 1 ? rawBuckets[idx - 2].value : null;

      let tone: 'peak' | 'good' | 'caution' | 'alert' = 'good';
      if (metric === 'battery') {
        if (b.value >= 80) tone = 'peak';
        else if (b.value >= 60) tone = 'good';
        else if (b.value >= 40) tone = 'caution';
        else tone = 'alert';
      } else if (metric === 'deep') {
        if (b.value < baselineStats.low || (prev1 !== null && b.value <= prev1 * 0.58 && b.value < baselineStats.avg)) {
          tone = 'alert';
        } else if (b.value < baselineStats.avg * 0.85) {
          tone = 'caution';
        }
      } else if (metric === 'hrv') {
        const sliding2d = prev1 !== null && prev2 !== null && b.value < prev1 - 0.5 && prev1 < prev2 - 0.5;
        if (b.value < baselineStats.low) {
          tone = 'alert';
        } else if (sliding2d || b.value < baselineStats.avg - 0.35 * (baselineStats.high - baselineStats.low)) {
          tone = 'caution';
        }
      } else if (metric === 'rhr') {
        if (b.value > baselineStats.high + 1.0) {
          tone = 'alert';
        } else if (b.value > baselineStats.high) {
          tone = 'caution';
        }
      } else {
        if (b.value < 5.5) tone = 'alert';
        else if (b.value < 6.5) tone = 'caution';
      }

      return { ...b, trend, tone };
    });
  }, [filtered, timeframe, metric, baselineStats]);

  const yDomain = useMemo((): [number | 'auto', number | 'auto'] => {
    if (chartData.length === 0) return ['auto', 'auto'];
    if (metric === 'battery') return [0, 100];
    if (metric === 'stages') return [0, 'auto'];
    if (metric === 'deep') {
      const maxV = Math.max(...chartData.map((d) => d.value), baselineStats.high + 10);
      return [0, Math.ceil(maxV / 10) * 10];
    }
    const vals = chartData.map((d) => d.value);
    const lo = Math.min(...vals, baselineStats.low);
    const hi = Math.max(...vals, baselineStats.high);
    if (metric === 'hrv') {
      return [Math.max(5, Math.floor(lo - 5)), Math.ceil(hi + 5)];
    }
    return [Math.max(35, Math.floor(lo - 4)), Math.ceil(hi + 4)];
  }, [chartData, metric, baselineStats]);

  const periodAvg = useMemo(() => {
    if (chartData.length === 0) return null;
    const dec = metric === 'stages' ? 2 : 1;
    return Number((chartData.reduce((a, c) => a + c.value, 0) / chartData.length).toFixed(dec));
  }, [chartData, metric]);

  const verdictStyle =
    recoveryInsights?.verdict_level === 'red'
      ? {
          border: 'border-rose-500/40 bg-rose-500/10',
          badge: 'bg-rose-500/20 text-rose-200 border border-rose-500/40',
        }
      : recoveryInsights?.verdict_level === 'amber'
      ? {
          border: 'border-amber-500/40 bg-amber-500/10',
          badge: 'bg-amber-500/20 text-amber-200 border border-amber-500/40',
        }
      : {
          border: 'border-emerald-500/40 bg-emerald-500/10',
          badge: 'bg-emerald-500/20 text-emerald-200 border border-emerald-500/40',
        };

  const recentNights = recoveryInsights?.recent_nights || [];
  const displayedNights = showAllNights ? recentNights : recentNights.slice(0, 7);

  const signalCardStyle = (status: 'good' | 'caution' | 'alert') => {
    if (status === 'alert') return 'border-rose-500/35 bg-rose-500/5';
    if (status === 'caution') return 'border-amber-500/35 bg-amber-500/5';
    return 'border-slate-800 bg-slate-950/60';
  };

  const signalIcon = (id: string, status: 'good' | 'caution' | 'alert') => {
    const color =
      status === 'alert'
        ? 'text-rose-400'
        : status === 'caution'
        ? 'text-amber-400'
        : 'text-emerald-400';
    if (id === 'deep_sleep') return <Moon className={`h-4 w-4 ${color}`} />;
    if (id === 'rem_duration') return <Layers className={`h-4 w-4 ${color}`} />;
    if (id === 'hrv_trend') return <Activity className={`h-4 w-4 ${color}`} />;
    if (id === 'rhr_resp') return <HeartPulse className={`h-4 w-4 ${color}`} />;
    if (id === 'circadian_consistency') return <Clock className={`h-4 w-4 ${color}`} />;
    return <Flame className={`h-4 w-4 ${color}`} />;
  };

  const barColor = (tone: 'peak' | 'good' | 'caution' | 'alert') => {
    if (tone === 'peak') return '#34d399';
    if (tone === 'alert') return '#f43f5e';
    if (tone === 'caution') return '#f59e0b';
    return '#38bdf8';
  };

  const bucketDesc =
    timeframe === '30D'
      ? 'night-by-night'
      : timeframe === '3M'
      ? '3-day averages'
      : timeframe === '6M'
      ? '6-day averages'
      : timeframe === '1Y'
      ? '14-day averages'
      : 'monthly averages (all data)';

  return (
    <div className="rounded-2xl border border-slate-800 bg-[#111827] p-5 space-y-5">
      {/* 1. Current Recovery Verdict + Dual Readiness Scores */}
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="flex items-center gap-2 text-base font-semibold text-white">
              <Moon className="h-4 w-4 text-sky-400" />
              Sleep &amp; Recovery Intelligence
            </h3>
            <p className="text-xs text-slate-400">
              Separating overnight Watch recovery (sleep stages, HRV slope, RHR) from local forearm &amp; session readiness
              {anchorDate ? ` · Latest Watch sync: ${anchorDate}` : ''}
            </p>
          </div>
          {recoveryInsights?.has_data && (
            <span className={`rounded-xl px-3 py-1 text-xs font-bold ${verdictStyle.badge}`}>
              {recoveryInsights.verdict_badge}
            </span>
          )}
        </div>

        {recoveryInsights?.has_data && (
          <div className={`rounded-2xl border p-4 space-y-3 ${verdictStyle.border}`}>
            <div className="flex flex-col gap-3 lg:flex-row lg:items-start lg:justify-between">
              <div className="space-y-1.5 lg:max-w-2xl">
                <div className="text-sm font-semibold text-white">{recoveryInsights.headline}</div>
                <p className="text-xs leading-relaxed text-slate-200">{recoveryInsights.summary}</p>
              </div>

              <div className="grid grid-cols-2 gap-2.5 sm:min-w-[300px]">
                <div className="rounded-xl border border-slate-800/90 bg-slate-950/75 p-2.5 text-xs">
                  <div className="flex items-center justify-between gap-2 text-[11px] text-slate-400">
                    <span>Overnight Watch</span>
                    <span className="font-mono font-bold text-sky-300">
                      {recoveryInsights.systemic.score}/100
                    </span>
                  </div>
                  <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
                    <div
                      className="h-full rounded-full bg-sky-400 transition-all"
                      style={{ width: `${recoveryInsights.systemic.score}%` }}
                    />
                  </div>
                  <div className="mt-1 text-[11px] font-medium text-slate-200">
                    {recoveryInsights.systemic.status}
                  </div>
                  <div className="text-[10px] text-slate-400">{recoveryInsights.systemic.detail}</div>
                </div>

                <div className="rounded-xl border border-slate-800/90 bg-slate-950/75 p-2.5 text-xs">
                  <div className="flex items-center justify-between gap-2 text-[11px] text-slate-400">
                    <span>Forearm &amp; Local</span>
                    <span className="font-mono font-bold text-amber-300">
                      {recoveryInsights.local.score}/100
                    </span>
                  </div>
                  <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-slate-800">
                    <div
                      className={`h-full rounded-full transition-all ${
                        recoveryInsights.local.score >= 70
                          ? 'bg-emerald-400'
                          : recoveryInsights.local.score >= 50
                          ? 'bg-amber-400'
                          : 'bg-rose-400'
                      }`}
                      style={{ width: `${recoveryInsights.local.score}%` }}
                    />
                  </div>
                  <div className="mt-1 text-[11px] font-medium text-slate-200">
                    {recoveryInsights.local.status}
                  </div>
                  <div className="text-[10px] text-slate-400">{recoveryInsights.local.detail}</div>
                </div>
              </div>
            </div>

            {recoveryInsights.mismatch_alert && (
              <div className="flex items-start gap-2.5 rounded-xl border border-amber-500/40 bg-slate-950/70 p-3 text-xs text-amber-100">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-400" />
                <div>
                  <span className="font-semibold text-amber-300">
                    Hidden Fatigue Trap (Systemic vs. Local Mismatch):{' '}
                  </span>
                  {recoveryInsights.mismatch_alert}
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* 2. 6 Specific Diagnostic Signal Cards */}
      {recoveryInsights?.signals && recoveryInsights.signals.length > 0 && (
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2 lg:grid-cols-3">
          {recoveryInsights.signals.map((sig) => (
            <div
              key={sig.id}
              className={`flex flex-col justify-between rounded-xl border p-3.5 text-xs ${signalCardStyle(sig.status)}`}
            >
              <div>
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-slate-200">{sig.title}</span>
                  {signalIcon(sig.id, sig.status)}
                </div>
                <div className="mt-1.5 flex items-baseline justify-between gap-2">
                  <span className="text-lg font-bold text-white">{sig.value}</span>
                  <span className="text-[10px] font-mono text-slate-400">{sig.baseline}</span>
                </div>
                <div
                  className={`mt-0.5 text-[11px] font-medium ${
                    sig.status === 'alert'
                      ? 'text-rose-300'
                      : sig.status === 'caution'
                      ? 'text-amber-300'
                      : 'text-sky-300'
                  }`}
                >
                  {sig.delta}
                </div>
              </div>
              <p className="mt-2 border-t border-slate-800/80 pt-2 text-[11px] leading-relaxed text-slate-300">
                {sig.detail}
              </p>
            </div>
          ))}
        </div>
      )}

      {/* 3. Multi-Timeframe Charts (Sleep Stages, Deep Sleep, HRV, RHR) */}
      <div className="rounded-2xl border border-slate-800/90 bg-slate-950/50 p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex flex-wrap gap-1.5 text-xs">
            {[
              { id: 'battery', label: 'Daily Battery (%)' },
              { id: 'stages', label: 'Sleep Stages (Deep / REM / Core)' },
              { id: 'deep', label: 'Deep Sleep (min)' },
              { id: 'hrv', label: 'Overnight HRV (ms)' },
              { id: 'rhr', label: 'Resting HR (bpm)' },
            ].map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => setMetric(m.id as MetricKey)}
                className={`rounded-xl border px-3 py-1.5 font-medium transition ${
                  metric === m.id
                    ? 'border-sky-500/50 bg-sky-500/15 text-sky-300'
                    : 'border-slate-800 bg-slate-950 text-slate-400 hover:text-white'
                }`}
              >
                {m.label}
              </button>
            ))}
          </div>

          <div className="flex gap-1 rounded-xl border border-slate-800 bg-slate-900 p-1 text-xs">
            {(['30D', '3M', '6M', '1Y', 'Max'] as TimeframeKey[]).map((tf) => (
              <button
                key={tf}
                type="button"
                onClick={() => setTimeframe(tf)}
                className={`rounded-lg px-2.5 py-1 font-semibold transition ${
                  timeframe === tf
                    ? 'bg-sky-500/20 text-sky-300'
                    : 'text-slate-400 hover:text-white'
                }`}
              >
                {tf}
              </button>
            ))}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
          <span>
            Showing {bucketDesc} up to {anchorDate}
            {metric === 'battery'
              ? ' · Shaded band = Ready zone (60–85%)'
              : metric !== 'stages'
              ? ' · Shaded band = 60-day normal range'
              : ''}
          </span>
          <div className="flex flex-wrap items-center gap-3">
            <span>
              Period Avg:{' '}
              <strong className="font-mono text-white">
                {periodAvg ?? '—'} {baselineStats.unit}
              </strong>
            </span>
            <span>
              60d Norm:{' '}
              <strong className="font-mono text-slate-200">
                {metric === 'stages'
                  ? `${baselineStats.avg}h`
                  : `${baselineStats.low}–${baselineStats.high} ${baselineStats.unit}`}
              </strong>
            </span>
          </div>
        </div>

        <div className="h-72">
          <ResponsiveContainer width="100%" height="100%">
            <ComposedChart data={chartData}>
              <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
              <XAxis dataKey="label" stroke="#64748b" fontSize={11} />
              <YAxis stroke="#64748b" fontSize={11} domain={yDomain} />
              <Tooltip
                content={
                  <RecoveryChartTooltip metric={metric} nightsByDate={nightsByDate} />
                }
              />

              {metric === 'stages' ? (
                <>
                  <ReferenceLine
                    y={baselineStats.avg}
                    stroke="#94a3b8"
                    strokeDasharray="4 4"
                    label={{
                      value: `60d Avg ${baselineStats.avg}h`,
                      fill: '#94a3b8',
                      fontSize: 10,
                      position: 'insideTopRight',
                    }}
                  />
                  <Bar dataKey="deepH" stackId="sleep" fill="#818cf8" name="Deep (h)" maxBarSize={24} />
                  <Bar dataKey="remH" stackId="sleep" fill="#38bdf8" name="REM (h)" maxBarSize={24} />
                  <Bar dataKey="coreH" stackId="sleep" fill="#475569" name="Core (h)" maxBarSize={24} />
                  <Bar
                    dataKey="awakeH"
                    stackId="sleep"
                    fill="#fb923c"
                    name="Awake (h)"
                    radius={[4, 4, 0, 0]}
                    maxBarSize={24}
                  />
                </>
              ) : (
                <>
                  <ReferenceArea
                    y1={baselineStats.low}
                    y2={baselineStats.high}
                    fill="#38bdf8"
                    fillOpacity={0.09}
                  />
                  <ReferenceLine y={baselineStats.low} stroke="#38bdf8" strokeDasharray="2 4" strokeOpacity={0.45} />
                  <ReferenceLine y={baselineStats.high} stroke="#38bdf8" strokeDasharray="2 4" strokeOpacity={0.45} />
                  {periodAvg !== null && (
                    <ReferenceLine
                      y={periodAvg}
                      stroke="#94a3b8"
                      strokeDasharray="4 4"
                      label={{
                        value: `Avg ${periodAvg}`,
                        fill: '#94a3b8',
                        fontSize: 10,
                        position: 'insideTopRight',
                      }}
                    />
                  )}
                  <Bar dataKey="value" name="Value" radius={[4, 4, 0, 0]} maxBarSize={22}>
                    {chartData.map((entry, idx) => (
                      <Cell key={idx} fill={barColor(entry.tone)} fillOpacity={0.85} />
                    ))}
                  </Bar>
                  <Line
                    type="monotone"
                    dataKey="trend"
                    stroke="#e2e8f0"
                    strokeWidth={2}
                    dot={false}
                    name="Trend"
                  />
                </>
              )}
            </ComposedChart>
          </ResponsiveContainer>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
          {metric === 'stages' ? (
            <div className="flex flex-wrap items-center gap-4">
              <span className="flex items-center gap-1.5">
                <span className="inline-block h-2.5 w-2.5 rounded-sm bg-indigo-400" />
                Deep (tissue repair)
              </span>
              <span className="flex items-center gap-1.5">
                <span className="inline-block h-2.5 w-2.5 rounded-sm bg-sky-400" />
                REM (neural/skill)
              </span>
              <span className="flex items-center gap-1.5">
                <span className="inline-block h-2.5 w-2.5 rounded-sm bg-slate-500" />
                Core / Light
              </span>
              <span className="flex items-center gap-1.5">
                <span className="inline-block h-2.5 w-2.5 rounded-sm bg-orange-400" />
                Awake
              </span>
            </div>
          ) : (
            <div className="flex flex-wrap items-center gap-4">
              <span className="flex items-center gap-1.5">
                <span className="inline-block h-2.5 w-2.5 rounded-sm bg-sky-400" />
                Healthy / On Baseline
              </span>
              <span className="flex items-center gap-1.5">
                <span className="inline-block h-2.5 w-2.5 rounded-sm bg-amber-400" />
                Caution / Downward Trend
              </span>
              <span className="flex items-center gap-1.5">
                <span className="inline-block h-2.5 w-2.5 rounded-sm bg-rose-500" />
                Strained / Sharp Drop
              </span>
              <span className="flex items-center gap-1.5">
                <span className="inline-block h-0.5 w-4 bg-slate-200" />
                4-point trend
              </span>
            </div>
          )}
          <span>Total Watch days stored: {metricRows.length}</span>
        </div>
      </div>

      {/* 4. Night-by-Night Sleep Architecture & Training Impact */}
      {recentNights.length > 0 && (
        <div className="space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h4 className="text-xs font-semibold uppercase tracking-wider text-slate-300">
                Night-by-Night Sleep Architecture &amp; Training Impact
              </h4>
              <p className="text-[11px] text-slate-400">
                Spot stage collapses (like halved Deep sleep) or HRV slides alongside what you climbed each day.
              </p>
            </div>
            {recentNights.length > 7 && (
              <button
                type="button"
                onClick={() => setShowAllNights((v) => !v)}
                className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1 text-[11px] font-medium text-slate-200 hover:bg-slate-800"
              >
                {showAllNights ? 'Show 7 Nights' : `Show ${recentNights.length} Nights`}
              </button>
            )}
          </div>

          <div className="overflow-x-auto rounded-xl border border-slate-800">
            <table className="w-full min-w-[700px] border-collapse text-left text-xs">
              <thead className="bg-slate-900/90 text-[11px] uppercase text-slate-400">
                <tr>
                  <th className="px-3 py-2">Night</th>
                  <th className="px-3 py-2">Total / Score</th>
                  <th className="px-3 py-2">Sleep Stages (Deep · REM · Core)</th>
                  <th className="px-3 py-2">HRV</th>
                  <th className="px-3 py-2">RHR</th>
                  <th className="px-3 py-2">Battery / Watch vs. Feel</th>
                  <th className="px-3 py-2">Logged Training</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-800/80 bg-slate-950/40">
                {displayedNights.map((n) => {
                  const hrs = n.sleep_total_min !== null ? (n.sleep_total_min / 60).toFixed(2) : null;
                  const deepPct = n.deep_pct ?? 0;
                  const remPct = n.rem_pct ?? 0;
                  const corePct = n.core_pct ?? Math.max(0, 100 - deepPct - remPct);
                  const w = n.workout;

                  return (
                    <tr key={n.date} className="hover:bg-slate-900/50">
                      <td className="px-3 py-2 font-mono text-slate-200">
                        <div>{n.date}</div>
                        {n.bedtime_local && n.wake_local && (
                          <div className="text-[10px] text-slate-500">
                            {n.bedtime_local}→{n.wake_local}
                          </div>
                        )}
                      </td>
                      <td className="px-3 py-2">
                        <div className="flex items-center gap-1.5">
                          <span className="font-mono font-semibold text-white">
                            {hrs ? `${hrs}h` : '—'}
                          </span>
                          {n.sleep_score !== null && (
                            <span
                              className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                                n.sleep_score >= 85
                                  ? 'bg-emerald-500/20 text-emerald-300'
                                  : n.sleep_score >= 70
                                  ? 'bg-sky-500/20 text-sky-300'
                                  : 'bg-rose-500/20 text-rose-300'
                              }`}
                            >
                              {Math.round(n.sleep_score)}
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-3 py-2">
                        {n.sleep_deep_min !== null ? (
                          <div className="space-y-1">
                            <div className="flex h-2 w-40 overflow-hidden rounded-full bg-slate-800">
                              <div className="bg-indigo-400" style={{ width: `${deepPct}%` }} />
                              <div className="bg-sky-400" style={{ width: `${remPct}%` }} />
                              <div className="bg-slate-600" style={{ width: `${corePct}%` }} />
                            </div>
                            <div className="font-mono text-[10px] text-slate-300">
                              <span className="text-indigo-300">D {Math.round(n.sleep_deep_min)}m</span>
                              {' · '}
                              <span className="text-sky-300">
                                R {n.sleep_rem_min !== null ? `${Math.round(n.sleep_rem_min)}m` : '—'}
                              </span>
                              {n.sleep_awake_min !== null && n.sleep_awake_min >= 20 ? (
                                <span className="text-orange-300"> · Aw {Math.round(n.sleep_awake_min)}m</span>
                              ) : null}
                            </div>
                          </div>
                        ) : (
                          <span className="text-[11px] text-slate-500">Total only</span>
                        )}
                      </td>
                      <td className="px-3 py-2 font-mono">
                        {n.hrv_ms !== null ? (
                          <div className="flex items-center gap-1">
                            <span
                              className={
                                n.hrv_status === 'low'
                                  ? 'text-rose-300 font-semibold'
                                  : n.hrv_status === 'caution'
                                  ? 'text-amber-300'
                                  : 'text-slate-200'
                              }
                            >
                              {n.hrv_ms.toFixed(1)} ms
                            </span>
                            {n.hrv_delta_prev !== null && Math.abs(n.hrv_delta_prev) >= 0.5 && (
                              <span
                                className={`flex items-center text-[10px] ${
                                  n.hrv_delta_prev > 0 ? 'text-emerald-400' : 'text-amber-400'
                                }`}
                              >
                                {n.hrv_delta_prev > 0 ? (
                                  <TrendingUp className="h-3 w-3" />
                                ) : (
                                  <TrendingDown className="h-3 w-3" />
                                )}
                                {n.hrv_delta_prev > 0 ? `+${n.hrv_delta_prev}` : n.hrv_delta_prev}
                              </span>
                            )}
                          </div>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className="px-3 py-2 font-mono">
                        {n.rhr_bpm !== null ? (
                          <span className={n.rhr_status === 'high' ? 'text-amber-300 font-semibold' : 'text-slate-200'}>
                            {Math.round(n.rhr_bpm)}
                          </span>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td className="px-3 py-2">
                        <div className="flex flex-wrap items-center gap-1">
                          {n.battery_score !== undefined && (
                            <span
                              className={`rounded px-1.5 py-0.5 font-mono text-[10px] font-bold ${
                                n.battery_score >= 80
                                  ? 'bg-emerald-500/20 text-emerald-300'
                                  : n.battery_score >= 60
                                  ? 'bg-sky-500/20 text-sky-300'
                                  : n.battery_score >= 40
                                  ? 'bg-amber-500/20 text-amber-300'
                                  : 'bg-rose-500/20 text-rose-300'
                              }`}
                            >
                              {n.battery_score}%
                            </span>
                          )}
                          {n.verification_status === 'aligned_ready' && (
                            <span className="rounded bg-emerald-500/15 px-1.5 py-0.5 text-[10px] text-emerald-300">
                              Match ✓
                            </span>
                          )}
                          {n.verification_status === 'masked_fatigue' && (
                            <span className="rounded bg-amber-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-amber-300">
                              Watch High / Tired
                            </span>
                          )}
                          {n.verification_status === 'watch_dip_feel_good' && (
                            <span className="rounded bg-cyan-500/15 px-1.5 py-0.5 text-[10px] text-cyan-300">
                              Dip / Feel OK
                            </span>
                          )}
                          {n.verification_status === 'aligned_strained' && (
                            <span className="rounded bg-rose-500/20 px-1.5 py-0.5 text-[10px] font-semibold text-rose-300">
                              Strain Match
                            </span>
                          )}
                          {!n.checkin_sleep && !n.checkin_forearm && (
                            <span className="text-[10px] text-slate-500">No check-in</span>
                          )}
                        </div>
                      </td>
                      <td className="px-3 py-2">
                        {w ? (
                          <div className="flex flex-wrap items-center gap-1">
                            {w.session_type && (
                              <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] font-semibold text-cyan-200">
                                {w.session_type}
                              </span>
                            )}
                            {w.drill_type && (
                              <span className="text-[11px] text-slate-200">
                                {findMethodMeta(w.drill_type)?.label || w.drill_type}
                              </span>
                            )}
                            {w.feeling_strong && (
                              <span
                                className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                                  w.feeling_strong <= 2
                                    ? 'bg-rose-500/20 text-rose-300'
                                    : 'bg-emerald-500/20 text-emerald-300'
                                }`}
                              >
                                Strong {w.feeling_strong}/5
                              </span>
                            )}
                            {(w.rpe || w.peak_pump) && (
                              <span className="text-[10px] text-amber-300">
                                {w.rpe ? `RPE ${w.rpe}` : ''}
                                {w.rpe && w.peak_pump ? ' · ' : ''}
                                {w.peak_pump ? `Pump ${w.peak_pump}` : ''}
                              </span>
                            )}
                            {!w.session_type && w.finger_summary && (
                              <span className="text-[10px] text-slate-300">{w.finger_summary}</span>
                            )}
                          </div>
                        ) : (
                          <span className="inline-flex items-center gap-1 text-[11px] text-slate-500">
                            <CheckCircle2 className="h-3 w-3 text-slate-600" />
                            Rest / no climb logged
                          </span>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}
    </div>
  );
};
