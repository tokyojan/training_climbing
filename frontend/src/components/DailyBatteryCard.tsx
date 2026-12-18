import React, { useState } from 'react';
import {
  AlertTriangle,
  BatteryCharging,
  BatteryFull,
  BatteryLow,
  BatteryMedium,
  CheckCircle2,
  Dumbbell,
  Flame,
  Info,
  Moon,
  ShieldAlert,
  ShieldCheck,
  Zap,
} from 'lucide-react';
import { api } from '../lib/api';
import type { DailyBatteryPayload, ForearmFeeling, SleepFeeling } from '../types';

interface DailyBatteryCardProps {
  battery: DailyBatteryPayload;
  onCheckinSaved: () => Promise<void>;
  onOpenSync?: () => void;
}

export const DailyBatteryCard: React.FC<DailyBatteryCardProps> = ({
  battery,
  onCheckinSaved,
  onOpenSync,
}) => {
  const [saving, setSaving] = useState(false);
  const [showInfo, setShowInfo] = useState(false);

  const t = battery.today;
  const ck = t.checkin_today;

  const zoneColors =
    t.zone === 'peak'
      ? {
          border: 'border-emerald-500/45',
          bg: 'from-emerald-950/35 via-[#111827] to-[#111827]',
          bar: 'bg-emerald-400',
          badge: 'bg-emerald-500/20 text-emerald-200 border border-emerald-500/40',
          text: 'text-emerald-300',
        }
      : t.zone === 'ready'
      ? {
          border: 'border-sky-500/45',
          bg: 'from-sky-950/30 via-[#111827] to-[#111827]',
          bar: 'bg-sky-400',
          badge: 'bg-sky-500/20 text-sky-200 border border-sky-500/40',
          text: 'text-sky-300',
        }
      : t.zone === 'moderate'
      ? {
          border: 'border-amber-500/45',
          bg: 'from-amber-950/30 via-[#111827] to-[#111827]',
          bar: 'bg-amber-400',
          badge: 'bg-amber-500/20 text-amber-200 border border-amber-500/40',
          text: 'text-amber-300',
        }
      : {
          border: 'border-rose-500/45',
          bg: 'from-rose-950/35 via-[#111827] to-[#111827]',
          bar: 'bg-rose-400',
          badge: 'bg-rose-500/20 text-rose-200 border border-rose-500/40',
          text: 'text-rose-300',
        };

  const BatteryIcon =
    t.score >= 80
      ? BatteryFull
      : t.score >= 60
      ? BatteryCharging
      : t.score >= 40
      ? BatteryMedium
      : BatteryLow;

  const tankBarColor = (score: number) => {
    if (score >= 78) return 'bg-emerald-400';
    if (score >= 60) return 'bg-sky-400';
    if (score >= 45) return 'bg-amber-400';
    return 'bg-rose-400';
  };

  const tankIcon = (id: 'systemic' | 'forearm' | 'finger') => {
    if (id === 'systemic') return <Moon className="h-3.5 w-3.5 text-sky-400" />;
    if (id === 'forearm') return <Flame className="h-3.5 w-3.5 text-amber-400" />;
    return <Dumbbell className="h-3.5 w-3.5 text-violet-400" />;
  };

  const handleSleepTap = async (val: SleepFeeling) => {
    setSaving(true);
    try {
      const next = ck.sleep_feeling === val ? '' : val;
      await api.saveCheckin({ date: t.date, sleep_feeling: next });
      await onCheckinSaved();
    } finally {
      setSaving(false);
    }
  };

  const handleForearmTap = async (val: ForearmFeeling) => {
    setSaving(true);
    try {
      const next = ck.forearm_feeling === val ? '' : val;
      await api.saveCheckin({ date: t.date, forearm_feeling: next });
      await onCheckinSaved();
    } finally {
      setSaving(false);
    }
  };

  const verTarget =
    t.verification_status !== 'unverified' && t.verification_status !== 'subjective_only'
      ? t
      : t.latest_verified ?? t;

  const verStyle =
    verTarget.verification_status === 'aligned_ready'
      ? {
          cls: 'border-emerald-500/35 bg-emerald-500/10 text-emerald-200',
          icon: <ShieldCheck className="h-4 w-4 shrink-0 text-emerald-400" />,
        }
      : verTarget.verification_status === 'masked_fatigue'
      ? {
          cls: 'border-amber-500/40 bg-amber-500/10 text-amber-200',
          icon: <ShieldAlert className="h-4 w-4 shrink-0 text-amber-400" />,
        }
      : verTarget.verification_status === 'aligned_strained'
      ? {
          cls: 'border-rose-500/40 bg-rose-500/10 text-rose-200',
          icon: <AlertTriangle className="h-4 w-4 shrink-0 text-rose-400" />,
        }
      : verTarget.verification_status === 'watch_dip_feel_good'
      ? {
          cls: 'border-cyan-500/35 bg-cyan-500/10 text-cyan-200',
          icon: <Zap className="h-4 w-4 shrink-0 text-cyan-400" />,
        }
      : {
          cls: 'border-slate-700 bg-slate-900/70 text-slate-300',
          icon: <Info className="h-4 w-4 shrink-0 text-sky-400" />,
        };

  const planStyle =
    t.plan_match.status === 'green'
      ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-100'
      : t.plan_match.status === 'modify'
      ? 'border-amber-500/35 bg-amber-500/10 text-amber-100'
      : 'border-rose-500/35 bg-rose-500/10 text-rose-100';

  const filledSegments = Math.round((t.score / 100) * 10);

  return (
    <div
      className={`rounded-2xl border bg-gradient-to-br p-5 space-y-4 ${zoneColors.border} ${zoneColors.bg}`}
    >
      {/* Header Row */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div className="space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <BatteryIcon className={`h-5 w-5 ${zoneColors.text}`} />
            <h3 className="text-base font-semibold text-white">Daily Climbing Battery</h3>
            <span className={`rounded-lg px-2.5 py-0.5 text-[11px] font-bold ${zoneColors.badge}`}>
              {t.zone_label}
            </span>
            <span className="rounded-lg border border-slate-700 bg-slate-900/80 px-2 py-0.5 text-[10px] font-medium text-slate-300">
              {t.confidence === 'exact_watch'
                ? 'Watch + Logs'
                : t.days_since_watch !== null
                ? `Estimated · Watch ${t.days_since_watch}d ago`
                : 'Estimated from Logs'}
            </span>
            <button
              type="button"
              onClick={() => setShowInfo((v) => !v)}
              className="rounded-md border border-slate-700/80 bg-slate-900 px-1.5 py-0.5 text-[10px] text-slate-400 hover:text-white"
            >
              {showInfo ? 'Hide Science' : 'How it works'}
            </button>
          </div>

          <div className="flex flex-wrap items-center gap-4">
            <div className="flex items-baseline gap-1.5">
              <span className={`font-mono text-4xl font-extrabold tracking-tight ${zoneColors.text}`}>
                {t.score}%
              </span>
              {t.has_workout && t.workout_drain_pct > 0 && (
                <span className="text-xs text-slate-400">
                  (AM {t.morning_score}% → Now {t.score}%)
                </span>
              )}
            </div>

            {/* 10-segment battery meter */}
            <div className="flex items-center gap-1 rounded-xl border border-slate-700/80 bg-slate-950/80 p-1.5">
              {Array.from({ length: 10 }, (_, idx) => (
                <div
                  key={idx}
                  className={`h-5 w-3.5 rounded-sm transition-all ${
                    idx < filledSegments ? zoneColors.bar : 'bg-slate-800/90'
                  }`}
                />
              ))}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-[11px]">
            <span className="rounded-md bg-emerald-500/15 px-2 py-0.5 font-mono text-emerald-300">
              Recharge +{t.overnight_recharge_pct}%
            </span>
            <span className="rounded-md bg-rose-500/15 px-2 py-0.5 font-mono text-rose-300">
              {t.has_workout ? 'Today' : 'Last'} Drain −{t.workout_drain_pct}%
            </span>
            <span className="rounded-md bg-slate-900 px-2 py-0.5 text-slate-300">
              Limiting tank: <strong className="text-white">{t.limiting_label}</strong> ({t.limiting_score}%)
            </span>
            {t.acwr > 0 && (
              <span
                className={`rounded-md px-2 py-0.5 font-mono ${
                  t.acwr > 1.35
                    ? 'bg-amber-500/15 text-amber-300'
                    : 'bg-slate-900 text-slate-300'
                }`}
              >
                Load Ratio (7d/28d): {t.acwr.toFixed(2)}
              </span>
            )}
          </div>
        </div>

        {/* Optional 1-Tap Morning Check-In */}
        <div className="w-full rounded-xl border border-slate-700/80 bg-slate-950/75 p-3 text-xs lg:w-auto lg:min-w-[300px]">
          <div className="flex items-center justify-between gap-2">
            <span className="font-semibold text-white">1-Tap Morning Check-In</span>
            <span className="text-[10px] text-slate-400">
              Optional · {t.date}
            </span>
          </div>
          <p className="mt-0.5 text-[10px] text-slate-400">
            Cross-checks Apple Watch scores for HRV masking &amp; light sleep.
          </p>

          <div className="mt-2.5 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] text-slate-300">Sleep / Energy</span>
              <div className="grid grid-cols-3 gap-1">
                {(
                  [
                    { id: 'nok', label: 'NOK', active: 'border-rose-400 bg-rose-500/20 text-rose-200' },
                    { id: 'ok', label: 'OK', active: 'border-sky-400 bg-sky-500/20 text-sky-200' },
                    { id: 'great', label: 'Great', active: 'border-emerald-400 bg-emerald-500/20 text-emerald-200' },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    disabled={saving}
                    onClick={() => void handleSleepTap(opt.id)}
                    className={`rounded-lg border px-2.5 py-1 text-[11px] font-semibold transition ${
                      ck.sleep_feeling === opt.id
                        ? opt.active
                        : 'border-slate-800 bg-slate-900 text-slate-400 hover:text-white'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex items-center justify-between gap-2">
              <span className="text-[11px] text-slate-300">Forearms / Fingers</span>
              <div className="grid grid-cols-3 gap-1">
                {(
                  [
                    { id: 'sore', label: 'Sore', active: 'border-amber-400 bg-amber-500/20 text-amber-200' },
                    { id: 'normal', label: 'Normal', active: 'border-slate-400 bg-slate-600/30 text-slate-100' },
                    { id: 'fresh', label: 'Fresh', active: 'border-emerald-400 bg-emerald-500/20 text-emerald-200' },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    type="button"
                    disabled={saving}
                    onClick={() => void handleForearmTap(opt.id)}
                    className={`rounded-lg border px-2 py-1 text-[11px] font-semibold transition ${
                      ck.forearm_feeling === opt.id
                        ? opt.active
                        : 'border-slate-800 bg-slate-900 text-slate-400 hover:text-white'
                    }`}
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>
      </div>

      {showInfo && (
        <div className="rounded-xl border border-slate-700/80 bg-slate-950/80 p-3 text-[11px] leading-relaxed text-slate-300">
          <div className="font-semibold text-white">3-System Weakest-Link Formula</div>
          <p className="mt-1">{battery.methodology_short}</p>
          <p className="mt-1 text-slate-400">
            Unlike generic wearable scores that average everything together, a depleted Forearm or Finger tank pulls your Battery down even when Watch Sleep Score looks high. Comparing your optional 1-tap check-in against Watch overnight metrics flags HRV masking, light-sleep overestimates, and single-night sensor noise.
          </p>
        </div>
      )}

      {/* 3 Sub-Tank Bars */}
      <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
        {t.tanks.map((tank) => (
          <div
            key={tank.id}
            className="rounded-xl border border-slate-800/90 bg-slate-950/65 p-3 text-xs"
          >
            <div className="flex items-center justify-between gap-2">
              <span className="flex items-center gap-1.5 font-semibold text-slate-100">
                {tankIcon(tank.id)}
                {tank.label}
              </span>
              <span className="font-mono text-sm font-bold text-white">{tank.score}%</span>
            </div>
            <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-slate-800">
              <div
                className={`h-full rounded-full transition-all ${tankBarColor(tank.score)}`}
                style={{ width: `${tank.score}%` }}
              />
            </div>
            <div className="mt-1.5 flex items-center justify-between gap-2 text-[10px] text-slate-400">
              <span>{tank.detail}</span>
              <span className="shrink-0 font-mono text-slate-500">{tank.recovery_window}</span>
            </div>
          </div>
        ))}
      </div>

      {/* Bottom Row: Today's Plan Match + 4-Quadrant Watch Verification */}
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
        <div className={`flex items-start gap-2.5 rounded-xl border p-3 text-xs ${planStyle}`}>
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
          <div>
            <div className="font-semibold">
              Plan Match · {t.plan_match.session_label}
            </div>
            <div className="mt-0.5 opacity-90">{t.plan_match.advice}</div>
          </div>
        </div>

        <div className={`flex items-start justify-between gap-2 rounded-xl border p-3 text-xs ${verStyle.cls}`}>
          <div className="flex items-start gap-2.5">
            {verStyle.icon}
            <div>
              <div className="font-semibold">
                {verTarget.verification_label}
                {verTarget.date !== t.date ? ` (${verTarget.date})` : ''}
              </div>
              <div className="mt-0.5 opacity-90">{verTarget.verification_detail}</div>
            </div>
          </div>
          {t.confidence === 'estimated' && onOpenSync && (
            <button
              type="button"
              onClick={onOpenSync}
              className="shrink-0 rounded-lg border border-slate-600 bg-slate-900 px-2.5 py-1 text-[10px] font-semibold text-slate-200 hover:bg-slate-800"
            >
              Sync Watch
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
