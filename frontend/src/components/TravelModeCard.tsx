import React, { useEffect, useMemo, useState } from 'react';
import {
  ArrowRightLeft,
  ChevronDown,
  ChevronUp,
  Dumbbell,
  Plane,
  RefreshCw,
} from 'lucide-react';
import { api } from '../lib/api';
import { localTodayIso } from '../lib/methodCatalog';
import { saveTravelModeConfig, TRAVEL_EQUIPMENT_LABELS } from '../lib/travelPriorityEngine';
import type {
  FingerPriorityStatus,
  JetLagStatus,
  ProgramSession,
  TravelEquipment,
  TravelModeConfig,
  TravelSwapOption,
} from '../types';

const MONTHS = [
  'Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun',
  'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec',
];

function addDays(iso: string, delta: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + delta);
  return d.toISOString().slice(0, 10);
}

function daysInMonth(year: number, month1Based: number): number {
  return new Date(Date.UTC(year, month1Based, 0)).getUTCDate();
}

export interface StructuredDateSelectProps {
  value: string | null;
  onChange: (nextIso: string | null) => void;
  label?: string;
  showQuickChips?: boolean;
  quickPreset?: 'arrival' | 'future';
  minYear?: number;
  maxYear?: number;
  disabled?: boolean;
}

/**
 * Year / Month / Day buffered dropdown date picker.
 * Prevents browsers from emitting corrupted intermediate years (e.g. 0026-01-08) while typing.
 */
export const StructuredDateSelect: React.FC<StructuredDateSelectProps> = ({
  value,
  onChange,
  label,
  showQuickChips = false,
  quickPreset = 'arrival',
  minYear,
  maxYear,
  disabled = false,
}) => {
  const curYear = new Date().getFullYear();
  const yMin = minYear ?? curYear - 1;
  const yMax = maxYear ?? curYear + 3;
  const years = useMemo(() => {
    const out: number[] = [];
    for (let y = yMin; y <= yMax; y++) out.push(y);
    return out;
  }, [yMin, yMax]);

  const parsed = useMemo(() => {
    if (!value || !/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
    const y = Number(value.slice(0, 4));
    const m = Number(value.slice(5, 7));
    const d = Number(value.slice(8, 10));
    if (y < 2020 || y > 2100 || m < 1 || m > 12 || d < 1 || d > 31) return null;
    return { y, m, d };
  }, [value]);

  const [draftY, setDraftY] = useState<string>(parsed ? String(parsed.y) : '');
  const [draftM, setDraftM] = useState<string>(parsed ? String(parsed.m) : '');
  const [draftD, setDraftD] = useState<string>(parsed ? String(parsed.d) : '');

  useEffect(() => {
    setDraftY(parsed ? String(parsed.y) : '');
    setDraftM(parsed ? String(parsed.m) : '');
    setDraftD(parsed ? String(parsed.d) : '');
  }, [parsed?.y, parsed?.m, parsed?.d]);

  const maxDay =
    draftY && draftM ? daysInMonth(Number(draftY), Number(draftM)) : 31;

  const commit = (ny: string, nm: string, nd: string) => {
    setDraftY(ny);
    setDraftM(nm);
    setDraftD(nd);
    if (!ny && !nm && !nd) {
      onChange(null);
      return;
    }
    if (ny && nm && nd) {
      const yNum = Number(ny);
      const mNum = Number(nm);
      const dNum = Math.min(Number(nd), daysInMonth(yNum, mNum));
      const iso = `${yNum}-${String(mNum).padStart(2, '0')}-${String(dNum).padStart(2, '0')}`;
      setDraftD(String(dNum));
      onChange(iso);
    }
  };

  const todayIso = localTodayIso();

  return (
    <div className="space-y-1.5">
      {label && <label className="block text-[11px] font-medium text-slate-300">{label}</label>}
      <div className="grid grid-cols-3 gap-1.5">
        <select
          aria-label={label ? `${label} Year` : 'Year'}
          disabled={disabled}
          value={draftY}
          onChange={(e) => {
            const ny = e.target.value;
            if (!ny) commit('', '', '');
            else commit(ny, draftM || String(new Date().getMonth() + 1), draftD || String(new Date().getDate()));
          }}
          className="rounded-xl border border-slate-700 bg-slate-950 px-2 py-2 text-xs text-slate-100 disabled:opacity-50"
        >
          <option value="">Year</option>
          {years.map((y) => (
            <option key={y} value={String(y)}>
              {y}
            </option>
          ))}
        </select>
        <select
          aria-label={label ? `${label} Month` : 'Month'}
          disabled={disabled}
          value={draftM}
          onChange={(e) => {
            const nm = e.target.value;
            if (!nm) commit('', '', '');
            else commit(draftY || String(curYear), nm, draftD || '1');
          }}
          className="rounded-xl border border-slate-700 bg-slate-950 px-2 py-2 text-xs text-slate-100 disabled:opacity-50"
        >
          <option value="">Month</option>
          {MONTHS.map((mName, idx) => (
            <option key={mName} value={String(idx + 1)}>
              {mName}
            </option>
          ))}
        </select>
        <select
          aria-label={label ? `${label} Day` : 'Day'}
          disabled={disabled}
          value={draftD}
          onChange={(e) => {
            const nd = e.target.value;
            if (!nd) commit('', '', '');
            else commit(draftY || String(curYear), draftM || String(new Date().getMonth() + 1), nd);
          }}
          className="rounded-xl border border-slate-700 bg-slate-950 px-2 py-2 text-xs text-slate-100 disabled:opacity-50"
        >
          <option value="">Day</option>
          {Array.from({ length: maxDay }, (_, i) => i + 1).map((d) => (
            <option key={d} value={String(d)}>
              {d}
            </option>
          ))}
        </select>
      </div>
      {showQuickChips && (
        <div className="flex flex-wrap gap-1.5">
          {quickPreset === 'arrival' ? (
            <>
              <button
                type="button"
                disabled={disabled}
                onClick={() => onChange(todayIso)}
                className="rounded-lg border border-slate-700 bg-slate-900 px-2 py-0.5 text-[10px] font-medium text-slate-200 hover:bg-slate-800"
              >
                Today
              </button>
              <button
                type="button"
                disabled={disabled}
                onClick={() => onChange(addDays(todayIso, -1))}
                className="rounded-lg border border-slate-700 bg-slate-900 px-2 py-0.5 text-[10px] font-medium text-slate-200 hover:bg-slate-800"
              >
                Yesterday
              </button>
              <button
                type="button"
                disabled={disabled}
                onClick={() => onChange(addDays(todayIso, -2))}
                className="rounded-lg border border-slate-700 bg-slate-900 px-2 py-0.5 text-[10px] font-medium text-slate-200 hover:bg-slate-800"
              >
                2d ago
              </button>
              <button
                type="button"
                disabled={disabled}
                onClick={() => onChange(addDays(todayIso, -3))}
                className="rounded-lg border border-slate-700 bg-slate-900 px-2 py-0.5 text-[10px] font-medium text-slate-200 hover:bg-slate-800"
              >
                3d ago
              </button>
            </>
          ) : null}
          {value && (
            <button
              type="button"
              disabled={disabled}
              onClick={() => onChange(null)}
              className="rounded-lg border border-rose-500/30 bg-rose-500/10 px-2 py-0.5 text-[10px] font-medium text-rose-200 hover:bg-rose-500/20"
            >
              Clear
            </button>
          )}
        </div>
      )}
    </div>
  );
};

interface TravelModeCardProps {
  travelMode: TravelModeConfig;
  jetlagStatus: JetLagStatus;
  fingerPriority: FingerPriorityStatus;
  thisWeekSessions: ProgramSession[];
  travelSwapsBySession?: Record<string, TravelSwapOption[]>;
  onRefresh: () => Promise<void>;
  onLogSession?: (session: ProgramSession) => void;
}

export const TravelModeCard: React.FC<TravelModeCardProps> = ({
  travelMode,
  jetlagStatus,
  fingerPriority,
  thisWeekSessions,
  travelSwapsBySession,
  onRefresh,
  onLogSession,
}) => {
  const isActive = Boolean(travelMode.enabled || jetlagStatus.active);
  const [expanded, setExpanded] = useState<boolean>(isActive);
  const [destDraft, setDestDraft] = useState<string>(travelMode.destination || '');
  const [saving, setSaving] = useState<boolean>(false);
  const [feedback, setFeedback] = useState<string | null>(null);

  useEffect(() => {
    setDestDraft(travelMode.destination || '');
  }, [travelMode.destination]);

  useEffect(() => {
    if (isActive) setExpanded(true);
  }, [isActive]);

  const persist = async (next: TravelModeConfig, msg?: string) => {
    setSaving(true);
    setFeedback(null);
    try {
      const res = await api.updateTravelMode(next);
      saveTravelModeConfig(res.travel_mode);
      if (msg) setFeedback(msg);
      await onRefresh();
    } catch (e) {
      setFeedback(e instanceof Error ? e.message : 'Failed to update Traveling Mode');
    } finally {
      setSaving(false);
    }
  };

  const applyPreset = (preset: 'boulder_only' | 'hotel' | 'home') => {
    if (preset === 'home') {
      void persist(
        {
          enabled: false,
          destination: '',
          international_arrival_date: null,
          timezone_shift_hours: 0,
          equipment: {
            portable_finger_block: true,
            boulder_wall: true,
            moonboard_or_system_board: true,
            rope_lead_or_tr: true,
            auto_belay: true,
            spray_wall: true,
            pullup_bar_or_hangboard: true,
          },
        },
        'Reset to home gym setup.'
      );
      return;
    }
    if (preset === 'boulder_only') {
      void persist(
        {
          ...travelMode,
          enabled: true,
          equipment: {
            portable_finger_block: true,
            boulder_wall: true,
            moonboard_or_system_board: true,
            rope_lead_or_tr: false,
            auto_belay: false,
            spray_wall: false,
            pullup_bar_or_hangboard: true,
          },
        },
        'Switched to Boulder Gym Only preset.'
      );
      return;
    }
    void persist(
      {
        ...travelMode,
        enabled: true,
        equipment: {
          portable_finger_block: true,
          boulder_wall: false,
          moonboard_or_system_board: false,
          rope_lead_or_tr: false,
          auto_belay: false,
          spray_wall: false,
          pullup_bar_or_hangboard: false,
        },
      },
      'Switched to Hotel / Portable Block preset.'
    );
  };

  const handleSwapInPlan = async (session: ProgramSession, swap: TravelSwapOption) => {
    setSaving(true);
    setFeedback(null);
    try {
      await api.updateProgramSession(session.id, {
        session_type: swap.session_type,
        drill_type: swap.drill_type,
        rope_mode: swap.rope_mode,
        prescription_summary: swap.dose_summary,
        status: 'modified',
      });
      setFeedback(`Updated ${session.weekday} to ${swap.label}.`);
      await onRefresh();
    } catch (e) {
      setFeedback(e instanceof Error ? e.message : 'Could not update session.');
    } finally {
      setSaving(false);
    }
  };

  const upcomingSwaps = thisWeekSessions
    .filter((s) => s.status !== 'completed')
    .slice(0, 3)
    .map((s) => ({
      session: s,
      swaps: travelSwapsBySession?.[s.id] || s.travel_swaps || [],
    }))
    .filter((item) => item.swaps.length > 0);

  return (
    <div
      className={`rounded-2xl border p-4 transition ${
        isActive
          ? 'border-cyan-500/40 bg-cyan-500/5'
          : 'border-slate-800 bg-[#111827]'
      }`}
    >
      {/* Compact 1-Line Header Bar */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2.5">
          <span
            className={`flex h-7 w-7 items-center justify-center rounded-lg ${
              isActive ? 'bg-cyan-500/20 text-cyan-300' : 'bg-slate-800 text-slate-400'
            }`}
          >
            <Plane className="h-4 w-4" />
          </span>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-sm font-semibold text-white">
                Traveling Mode: {travelMode.enabled ? 'ON' : 'OFF'}
              </span>
              {travelMode.destination && travelMode.enabled && (
                <span className="rounded-full bg-slate-800 px-2 py-0.5 text-[10px] text-slate-200">
                  {travelMode.destination}
                </span>
              )}
              {jetlagStatus.active && (
                <span className="rounded-full border border-amber-500/40 bg-amber-500/15 px-2 py-0.5 text-[10px] font-semibold text-amber-200">
                  Jet-Lag Day {jetlagStatus.day_index}/7
                </span>
              )}
              {fingerPriority.status !== 'on_track' && (
                <span className="flex items-center gap-1 rounded-full border border-rose-500/40 bg-rose-500/15 px-2 py-0.5 text-[10px] font-semibold text-rose-200">
                  <Dumbbell className="h-2.5 w-2.5" />
                  Finger P1 ({fingerPriority.effective_days_since ?? '7+'}d)
                </span>
              )}
            </div>
            {!expanded && (
              <p className="text-[11px] text-slate-400">
                Away from your home gym or landed internationally? Expand to set jet-lag arrival date, available equipment, and 1-tap swaps.
              </p>
            )}
          </div>
        </div>

        <div className="flex items-center gap-2">
          <button
            type="button"
            disabled={saving}
            onClick={() => void persist({ ...travelMode, enabled: !travelMode.enabled })}
            className={`rounded-xl border px-3 py-1.5 text-xs font-semibold transition ${
              travelMode.enabled
                ? 'border-cyan-400/50 bg-cyan-500/20 text-cyan-200'
                : 'border-slate-700 bg-slate-900 text-slate-300 hover:bg-slate-800'
            }`}
          >
            {travelMode.enabled ? 'Turn OFF' : 'Enable'}
          </button>
          <button
            type="button"
            onClick={() => setExpanded((v) => !v)}
            className="flex items-center gap-1 rounded-xl border border-slate-700 bg-slate-900 px-2.5 py-1.5 text-xs text-slate-300 hover:text-white"
          >
            {expanded ? 'Hide' : 'Configure'}
            {expanded ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
          </button>
        </div>
      </div>

      {/* Expanded Travel Controls */}
      {expanded && (
        <div className="mt-4 space-y-4 border-t border-slate-800/80 pt-4">
          {feedback && (
            <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-1.5 text-xs text-emerald-200">
              {feedback}
            </div>
          )}

          {/* Presets */}
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-[11px] text-slate-400">Quick presets:</span>
            <button
              type="button"
              disabled={saving}
              onClick={() => applyPreset('boulder_only')}
              className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1 text-xs text-slate-200 hover:bg-slate-800"
            >
              Boulder Gym Only
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() => applyPreset('hotel')}
              className="rounded-lg border border-slate-700 bg-slate-900 px-2.5 py-1 text-xs text-slate-200 hover:bg-slate-800"
            >
              Hotel / Portable Block
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={() => applyPreset('home')}
              className="flex items-center gap-1 rounded-lg border border-slate-700 bg-slate-950 px-2.5 py-1 text-xs text-slate-400 hover:text-white"
            >
              <RefreshCw className="h-3 w-3" />
              Back Home (Reset)
            </button>
          </div>

          <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
            {/* Destination */}
            <div className="space-y-1.5">
              <label className="block text-[11px] font-medium text-slate-300">
                Destination / Current City
              </label>
              <div className="flex gap-2">
                <input
                  type="text"
                  value={destDraft}
                  onChange={(e) => setDestDraft(e.target.value)}
                  onBlur={() => {
                    if (destDraft.trim() !== (travelMode.destination || '')) {
                      void persist({ ...travelMode, destination: destDraft.trim() });
                    }
                  }}
                  placeholder="e.g. Visiting gym, work trip"
                  className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100 placeholder:text-slate-600"
                />
                <button
                  type="button"
                  disabled={saving}
                  onClick={() => void persist({ ...travelMode, destination: destDraft.trim() }, 'Saved destination.')}
                  className="shrink-0 rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-xs text-slate-200 hover:bg-slate-800"
                >
                  Save
                </button>
              </div>
            </div>

            {/* Structured Arrival Date Picker (no intermediate year bugs!) */}
            <StructuredDateSelect
              label="International Arrival Date (triggers 7-day jet-lag window)"
              value={travelMode.international_arrival_date}
              disabled={saving}
              showQuickChips
              quickPreset="arrival"
              onChange={(iso) =>
                void persist(
                  {
                    ...travelMode,
                    enabled: iso ? true : travelMode.enabled,
                    international_arrival_date: iso,
                  },
                  iso ? `Jet-lag window set from ${iso}.` : 'Cleared arrival date.'
                )
              }
            />
          </div>

          {jetlagStatus.active && (
            <div className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-100">
              <strong>{jetlagStatus.summary}</strong> — {jetlagStatus.guidance}
            </div>
          )}

          {/* Equipment Toggles */}
          <div>
            <div className="mb-1.5 text-[11px] font-medium text-slate-300">
              Available Equipment Where You Are
            </div>
            <div className="flex flex-wrap gap-2">
              {TRAVEL_EQUIPMENT_LABELS.map(({ key, label }) => {
                const on = Boolean(travelMode.equipment[key]);
                return (
                  <button
                    key={key}
                    type="button"
                    disabled={saving}
                    onClick={() =>
                      void persist({
                        ...travelMode,
                        equipment: { ...travelMode.equipment, [key]: !on },
                      })
                    }
                    className={`rounded-lg border px-2.5 py-1.5 text-xs font-medium transition ${
                      on
                        ? 'border-emerald-500/50 bg-emerald-500/15 text-emerald-200'
                        : 'border-slate-800 bg-slate-950 text-slate-500 hover:text-slate-300'
                    }`}
                  >
                    {on ? '✓ ' : ''}
                    {label}
                  </button>
                );
              })}
            </div>
          </div>

          {/* 1-Tap Swaps for This Week */}
          {travelMode.enabled && upcomingSwaps.length > 0 && (
            <div className="space-y-2 border-t border-slate-800 pt-3">
              <div className="flex items-center gap-1.5 text-xs font-semibold text-cyan-300">
                <ArrowRightLeft className="h-3.5 w-3.5" />
                1-Tap Workout Swaps for This Week
              </div>
              <div className="grid grid-cols-1 gap-2 md:grid-cols-2">
                {upcomingSwaps.map(({ session, swaps }) => (
                  <div
                    key={session.id}
                    className="rounded-xl border border-slate-800 bg-slate-950/70 p-3 text-xs"
                  >
                    <div className="mb-1.5 font-semibold text-white">
                      {session.weekday} ({session.date}) · {session.session_type}
                    </div>
                    <div className="space-y-1.5">
                      {swaps.slice(0, 2).map((sw) => (
                        <div
                          key={sw.id}
                          className="flex items-start justify-between gap-2 rounded-lg border border-slate-800/80 bg-slate-900/60 p-2"
                        >
                          <div>
                            <div className="font-medium text-slate-100">{sw.label}</div>
                            <div className="text-[11px] text-slate-400">{sw.dose_summary}</div>
                          </div>
                          <div className="flex shrink-0 flex-col gap-1">
                            <button
                              type="button"
                              disabled={saving}
                              onClick={() => void handleSwapInPlan(session, sw)}
                              className="rounded-md bg-cyan-500/20 px-2 py-0.5 text-[10px] font-semibold text-cyan-200 hover:bg-cyan-500/30"
                            >
                              Swap Plan
                            </button>
                            {onLogSession && (
                              <button
                                type="button"
                                onClick={() =>
                                  onLogSession({
                                    ...session,
                                    session_type: sw.session_type,
                                    drill_type: sw.drill_type,
                                    rope_mode: sw.rope_mode,
                                    prescription_summary: sw.dose_summary,
                                  })
                                }
                                className="rounded-md bg-emerald-500/20 px-2 py-0.5 text-[10px] font-semibold text-emerald-200 hover:bg-emerald-500/30"
                              >
                                Log Now
                              </button>
                            )}
                          </div>
                        </div>
                      ))}
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
};
