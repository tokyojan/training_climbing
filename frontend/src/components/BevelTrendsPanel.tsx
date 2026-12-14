import React, { useMemo, useState } from 'react';
import { Activity, HeartPulse, Moon } from 'lucide-react';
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
import type { DailyHealthRow } from '../types';

interface BevelTrendsPanelProps {
  series: DailyHealthRow[];
  baselines: Record<string, number | null>;
  latestDate: string | null;
}

type MetricKey = 'hrv' | 'rhr' | 'sleep';
type TimeframeKey = '30D' | '3M' | '6M' | '1Y' | 'Max';

function addDays(iso: string, delta: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + delta);
  return d.toISOString().slice(0, 10);
}

interface ChartBucket {
  label: string;
  dateRange: string;
  value: number;
  trend: number | null;
  sleepHours?: number | null;
  favorable: boolean;
}

export const BevelTrendsPanel: React.FC<BevelTrendsPanelProps> = ({
  series,
  baselines,
  latestDate,
}) => {
  const [metric, setMetric] = useState<MetricKey>('hrv');
  const [timeframe, setTimeframe] = useState<TimeframeKey>('30D');

  const anchorDate = useMemo(() => {
    if (latestDate) return latestDate;
    return series.length > 0 ? series[series.length - 1].date : new Date().toISOString().slice(0, 10);
  }, [latestDate, series]);

  const metricRows = useMemo(() => {
    return series
      .map((r) => {
        const val =
          metric === 'hrv'
            ? r.hrv_effective_ms
            : metric === 'rhr'
            ? r.rhr_bpm
            : r.sleep_score;
        return {
          date: r.date,
          val,
          sleepHours: r.sleep_total_min !== null ? Number((r.sleep_total_min / 60).toFixed(2)) : null,
        };
      })
      .filter((r): r is { date: string; val: number; sleepHours: number | null } => r.val !== null);
  }, [series, metric]);

  const filtered = useMemo(() => {
    if (timeframe === 'Max') return metricRows;
    const daysBack =
      timeframe === '30D' ? 30 : timeframe === '3M' ? 90 : timeframe === '6M' ? 180 : 365;
    const cutoff = addDays(anchorDate, -daysBack);
    return metricRows.filter((r) => r.date >= cutoff);
  }, [metricRows, timeframe, anchorDate]);

  const baselineStats = useMemo(() => {
    if (metric === 'hrv') {
      const avg = baselines.hrv_60d_avg_ms ?? 58;
      const low = baselines.hrv_60d_low_ms ?? avg - 8;
      const high = baselines.hrv_60d_high_ms ?? avg + 8;
      return { avg, low, high, unit: 'ms', higherIsBetter: true };
    }
    if (metric === 'rhr') {
      const avg = baselines.rhr_60d_avg_bpm ?? 65;
      const low = baselines.rhr_60d_low_bpm ?? avg - 3;
      const high = baselines.rhr_60d_high_bpm ?? avg + 3;
      return { avg, low, high, unit: 'bpm', higherIsBetter: false };
    }
    const avg = baselines.sleep_score_60d_avg ?? 80;
    return { avg, low: 70, high: 95, unit: 'pts', higherIsBetter: true };
  }, [metric, baselines]);

  // Bevel-style bucketing: 30D=1d, 3M=3d, 6M=6d, 1Y=14d, Max=Monthly
  const chartData: ChartBucket[] = useMemo(() => {
    if (filtered.length === 0) return [];

    const isFavorable = (v: number) => {
      if (metric === 'hrv') return v >= baselineStats.low;
      if (metric === 'rhr') return v <= baselineStats.high;
      return v >= 70;
    };

    const rawBuckets: Array<{ label: string; dateRange: string; value: number; sleepHours?: number | null }> = [];

    if (timeframe === '30D') {
      for (const r of filtered) {
        rawBuckets.push({
          label: r.date.slice(5),
          dateRange: r.date,
          value: Number(r.val.toFixed(1)),
          sleepHours: r.sleepHours,
        });
      }
    } else if (timeframe === '3M' || timeframe === '6M' || timeframe === '1Y') {
      const bucketSize = timeframe === '3M' ? 3 : timeframe === '6M' ? 6 : 14;
      for (let i = 0; i < filtered.length; i += bucketSize) {
        const chunk = filtered.slice(i, i + bucketSize);
        const avgVal = chunk.reduce((a, c) => a + c.val, 0) / chunk.length;
        const hrs = chunk.map((c) => c.sleepHours).filter((x): x is number => x !== null);
        const avgHrs = hrs.length ? Number((hrs.reduce((a, b) => a + b, 0) / hrs.length).toFixed(2)) : null;
        rawBuckets.push({
          label: chunk[0].date.slice(5),
          dateRange: `${chunk[0].date} → ${chunk[chunk.length - 1].date}`,
          value: Number(avgVal.toFixed(1)),
          sleepHours: avgHrs,
        });
      }
    } else {
      // Max -> Monthly buckets (YYYY-MM)
      const byMonth = new Map<string, Array<{ date: string; val: number; sleepHours: number | null }>>();
      for (const r of filtered) {
        const ym = r.date.slice(0, 7);
        if (!byMonth.has(ym)) byMonth.set(ym, []);
        byMonth.get(ym)!.push(r);
      }
      for (const [ym, chunk] of byMonth.entries()) {
        const avgVal = chunk.reduce((a, c) => a + c.val, 0) / chunk.length;
        const hrs = chunk.map((c) => c.sleepHours).filter((x): x is number => x !== null);
        const avgHrs = hrs.length ? Number((hrs.reduce((a, b) => a + b, 0) / hrs.length).toFixed(2)) : null;
        rawBuckets.push({
          label: ym.slice(2),
          dateRange: `${ym} (${chunk.length}d)`,
          value: Number(avgVal.toFixed(1)),
          sleepHours: avgHrs,
        });
      }
    }

    // Add 4-point rolling trend line
    return rawBuckets.map((b, idx) => {
      const win = rawBuckets.slice(Math.max(0, idx - 3), idx + 1);
      const trend = Number((win.reduce((a, c) => a + c.value, 0) / win.length).toFixed(1));
      return {
        ...b,
        trend,
        favorable: isFavorable(b.value),
      };
    });
  }, [filtered, timeframe, metric, baselineStats]);

  const periodAvg = useMemo(() => {
    if (chartData.length === 0) return null;
    return Number((chartData.reduce((a, c) => a + c.value, 0) / chartData.length).toFixed(1));
  }, [chartData]);

  const latestVal = chartData.length > 0 ? chartData[chartData.length - 1] : null;
  const bucketDesc =
    timeframe === '30D'
      ? '1-day points'
      : timeframe === '3M'
      ? '3-day averages'
      : timeframe === '6M'
      ? '6-day averages'
      : timeframe === '1Y'
      ? '14-day averages'
      : 'Monthly averages (all data)';

  return (
    <div className="rounded-2xl border border-slate-800 bg-[#111827] p-5 space-y-4">
      {/* Header Row */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="flex items-center gap-2 text-base font-semibold text-white">
            {metric === 'hrv' && <Activity className="h-4 w-4 text-sky-400" />}
            {metric === 'rhr' && <HeartPulse className="h-4 w-4 text-sky-400" />}
            {metric === 'sleep' && <Moon className="h-4 w-4 text-sky-400" />}
            Recovery & Sleep Trends (Bevel Style)
          </h3>
          <p className="text-xs text-slate-400">
            Showing {bucketDesc} up to {anchorDate} · Shaded band = 60-day normal range
          </p>
        </div>

        {/* Timeframe Selector */}
        <div className="flex gap-1 rounded-xl border border-slate-800 bg-slate-900 p-1 text-xs">
          {(['30D', '3M', '6M', '1Y', 'Max'] as TimeframeKey[]).map((tf) => (
            <button
              key={tf}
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

      {/* Metric Tabs + Summary Strip */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-800 pb-3">
        <div className="flex flex-wrap gap-1.5 text-xs">
          {[
            { id: 'hrv', label: 'Overnight HRV (ms)' },
            { id: 'rhr', label: 'Resting Heart Rate (bpm)' },
            { id: 'sleep', label: 'Watch Sleep Score' },
          ].map((m) => (
            <button
              key={m.id}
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

        <div className="flex flex-wrap items-center gap-4 text-xs">
          <div>
            <span className="text-slate-400">Period Avg: </span>
            <span className="font-mono font-bold text-white">
              {periodAvg ?? '—'} {baselineStats.unit}
            </span>
          </div>
          <div>
            <span className="text-slate-400">60d Baseline: </span>
            <span className="font-mono text-slate-200">
              {baselineStats.low}–{baselineStats.high} {baselineStats.unit}
            </span>
          </div>
          {latestVal && (
            <span
              className={`rounded-lg px-2.5 py-0.5 font-semibold ${
                latestVal.favorable
                  ? 'bg-sky-500/20 text-sky-300'
                  : 'bg-orange-500/20 text-orange-300'
              }`}
            >
              Latest: {latestVal.value} {baselineStats.unit}{' '}
              {latestVal.favorable ? '(On Baseline)' : '(Strained)'}
            </span>
          )}
        </div>
      </div>

      {/* Chart */}
      <div className="h-72">
        <ResponsiveContainer width="100%" height="100%">
          <ComposedChart data={chartData}>
            <CartesianGrid strokeDasharray="3 3" stroke="#1e293b" />
            <XAxis dataKey="label" stroke="#64748b" fontSize={11} />
            <YAxis
              stroke="#64748b"
              fontSize={11}
              domain={metric === 'sleep' ? [30, 100] : ['auto', 'auto']}
            />
            <Tooltip
              contentStyle={{ backgroundColor: '#0f172a', borderColor: '#334155', fontSize: 12 }}
              formatter={(value: unknown, name: string) => [
                `${value} ${name === 'Trend' || name === 'Value' ? baselineStats.unit : ''}`,
                name,
              ]}
              labelFormatter={(_, payload) =>
                payload?.[0]?.payload?.dateRange || ''
              }
            />
            {/* Shaded 60d typical baseline band */}
            <ReferenceArea
              y1={baselineStats.low}
              y2={baselineStats.high}
              fill="#38bdf8"
              fillOpacity={0.08}
            />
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
                <Cell
                  key={idx}
                  fill={entry.favorable ? '#38bdf8' : '#fb923c'}
                  fillOpacity={0.85}
                />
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
          </ComposedChart>
        </ResponsiveContainer>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-400">
        <div className="flex items-center gap-4">
          <span className="flex items-center gap-1.5">
            <span className="inline-block h-2.5 w-2.5 rounded-sm bg-sky-400" />
            Blue = In / above healthy baseline
          </span>
          <span className="flex items-center gap-1.5">
            <span className="inline-block h-2.5 w-2.5 rounded-sm bg-orange-400" />
            Orange = Below healthy baseline
          </span>
          <span className="flex items-center gap-1.5">
            <span className="inline-block h-0.5 w-4 bg-slate-200" />
            White line = Rolling trend
          </span>
        </div>
        <span>Total Watch days stored: {metricRows.length}</span>
      </div>
    </div>
  );
};
