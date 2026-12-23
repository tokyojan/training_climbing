import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  CalendarRange,
  ChevronDown,
  ChevronUp,
  Compass,
  ExternalLink,
  Loader2,
  MapPin,
  Save,
  Sparkles,
  Square,
  Sun,
} from 'lucide-react';
import { api } from '../lib/api';
import { saveHolidayConfig } from '../lib/offlineStore';
import type {
  AdaptPreview,
  ClimbingHolidayConfig,
  CoachConversation,
  CoachStatus,
  CragPreview,
  StreamProgressState,
} from '../types';
import { AdaptationPreviewCard } from './AdaptationPreviewCard';
import { MarkdownContent } from './MarkdownContent';
import { StructuredDateSelect } from './TravelModeCard';

interface ClimbingHolidayPanelProps {
  coachStatus: CoachStatus | null;
  onProgramUpdated?: () => Promise<void>;
  collapsible?: boolean;
}

const ROUTE_STYLE_OPTIONS = [
  'Steep Tufas & Jugs',
  'Vertical / Technical Edges',
  'Overhanging Pockets',
  'Long Sustained Pitches (30m+)',
  'Bouldery Cruxes',
];

const RHYTHM_OPTIONS: Array<{ value: NonNullable<ClimbingHolidayConfig['climbing_rhythm']>; label: string }> = [
  { value: 'two_on_one_off', label: '2 days on / 1 rest day' },
  { value: 'every_day_light', label: 'Climb every day (light pacing)' },
  { value: 'one_on_one_off', label: '1 day on / 1 rest day' },
  { value: 'ai_paces', label: 'Let AI pace rest days' },
];

const DEFAULT_CONFIG: ClimbingHolidayConfig = {
  thecrag_url: '',
  location: '',
  start_date: '',
  end_date: '',
  climbing_rhythm: 'two_on_one_off',
  stay_days: null,
  effective_climbing_days: 5,
  jetlag_on_arrival: false,
  target_onsight_grade: '6a+–6b+',
  target_redpoint_grade: '6c–7a+',
  route_styles: ['Steep Tufas & Jugs', 'Long Sustained Pitches (30m+)'],
  trip_focus: 'balanced',
  climate_conditions: 'mild',
  has_portable_block: true,
  extra_notes: '',
};

function computeStayPreview(startDate: string, endDate: string, rhythm: string): { stayDays: number | null; climbingDays: number | null } {
  if (!startDate || !endDate || !/^\d{4}-\d{2}-\d{2}$/.test(startDate) || !/^\d{4}-\d{2}-\d{2}$/.test(endDate)) {
    return { stayDays: null, climbingDays: null };
  }
  const sd = new Date(`${startDate}T00:00:00Z`).getTime();
  const ed = new Date(`${endDate}T00:00:00Z`).getTime();
  if (ed < sd) return { stayDays: null, climbingDays: null };
  const stayDays = Math.max(1, Math.min(60, Math.round((ed - sd) / 86400000) + 1));
  const climbingDays =
    rhythm === 'every_day_light'
      ? stayDays
      : rhythm === 'one_on_one_off'
      ? Math.max(1, Math.ceil(stayDays / 2))
      : rhythm === 'ai_paces'
      ? Math.max(1, Math.round(stayDays * 0.68))
      : Math.max(1, Math.ceil((stayDays * 2) / 3));
  return { stayDays, climbingDays: Math.min(stayDays, climbingDays) };
}

function extractSlugLocation(rawUrl: string): string {
  try {
    const u = new URL(rawUrl.trim());
    if (!u.hostname.includes('thecrag.com')) return '';
    const parts = u.pathname.split('/').filter(Boolean);
    const idx = parts.indexOf('climbing');
    const geo = (idx >= 0 ? parts.slice(idx + 1) : parts).filter(
      (p) => !['routes', 'areas', 'area', 'map', 'beta', 'logbook', 'topos'].includes(p.toLowerCase()) && !/^\d+$/.test(p)
    );
    return geo
      .map((g) => decodeURIComponent(g).replace(/[-_]+/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase()))
      .slice(0, 3)
      .join(' · ');
  } catch {
    return '';
  }
}

export const ClimbingHolidayPanel: React.FC<ClimbingHolidayPanelProps> = ({
  coachStatus,
  onProgramUpdated,
  collapsible = false,
}) => {
  const [cfg, setCfg] = useState<ClimbingHolidayConfig>(DEFAULT_CONFIG);
  const [expanded, setExpanded] = useState<boolean>(!collapsible);
  const [cragPreview, setCragPreview] = useState<CragPreview | null>(null);
  const [selectedModel, setSelectedModel] = useState<string>('carbon_high');
  const [report, setReport] = useState<CoachConversation | null>(null);
  const [saving, setSaving] = useState(false);
  const [previewingMacro, setPreviewingMacro] = useState(false);
  const [macroMode, setMacroMode] = useState(false);
  const [analyzing, setAnalyzing] = useState(false);
  const [progress, setProgress] = useState<StreamProgressState | null>(null);
  const [elapsedTick, setElapsedTick] = useState(0);
  const [converting, setConverting] = useState(false);
  const [adaptPreview, setAdaptPreview] = useState<AdaptPreview | null>(null);
  const [applyingPlan, setApplyingPlan] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  const stayCalc = useMemo(
    () => computeStayPreview(cfg.start_date, cfg.end_date, cfg.climbing_rhythm || 'two_on_one_off'),
    [cfg.start_date, cfg.end_date, cfg.climbing_rhythm]
  );

  const daysUntilTrip = useMemo(() => {
    if (!cfg.start_date || !/^\d{4}-\d{2}-\d{2}$/.test(cfg.start_date)) return null;
    const now = new Date();
    const todayUtc = Date.UTC(now.getFullYear(), now.getMonth(), now.getDate());
    const targetUtc = new Date(`${cfg.start_date}T00:00:00Z`).getTime();
    return Math.round((targetUtc - todayUtc) / 86400000);
  }, [cfg.start_date]);

  useEffect(() => {
    api
      .getHoliday()
      .then((res) => {
        if (res.config) {
          setCfg(res.config);
          saveHolidayConfig(res.config);
          if (collapsible && !res.config.start_date) setExpanded(true);
        }
        setCragPreview(res.crag_preview || null);
        setReport(res.latest_report || null);
      })
      .catch((e) => setErr(e instanceof Error ? e.message : String(e)));
    return () => abortRef.current?.abort();
  }, [collapsible]);

  useEffect(() => {
    if (!analyzing) {
      setElapsedTick(0);
      return;
    }
    const id = window.setInterval(() => setElapsedTick((s) => s + 1), 1000);
    return () => window.clearInterval(id);
  }, [analyzing]);

  const models = coachStatus?.models?.length
    ? coachStatus.models
    : [
        {
          id: 'carbon_high',
          label: 'Gemini 4 Carbon',
          description: 'Deepest trip pacing & tactics analysis (~2–3.5 min).',
          cli_model: '',
          effort: 'high',
        },
        {
          id: 'neon',
          label: 'Gemini 4 Neon',
          description: 'Fast, sharp holiday plan (~15–35s).',
          cli_model: '',
          effort: 'high',
        },
      ];

  const handleToggleStyle = (style: string) => {
    setCfg((prev) => {
      const exists = prev.route_styles.includes(style);
      return {
        ...prev,
        route_styles: exists
          ? prev.route_styles.filter((s) => s !== style)
          : [...prev.route_styles, style],
      };
    });
  };

  const handleSave = async () => {
    setSaving(true);
    setErr(null);
    setMsg(null);
    try {
      const res = await api.saveHoliday(cfg);
      setCfg(res.config);
      saveHolidayConfig(res.config);
      setCragPreview(res.crag_preview);
      setMsg(
        res.config.start_date
          ? 'Trip target saved — Overview countdown updated! Click "Preview & Rebuild Plan to Trip" to re-anchor your weekly program.'
          : 'Climbing holiday details saved.'
      );
      if (onProgramUpdated) await onProgramUpdated();
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setSaving(false);
    }
  };

  const handlePreviewMacroPlan = async () => {
    setPreviewingMacro(true);
    setErr(null);
    setMsg(null);
    try {
      const preview = await api.previewHolidayPlan(cfg);
      setMacroMode(true);
      setAdaptPreview(preview);
      setExpanded(true);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setPreviewingMacro(false);
    }
  };

  const handleAnalyze = async () => {
    abortRef.current?.abort();
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    setAnalyzing(true);
    setErr(null);
    setMsg(null);
    setAdaptPreview(null);
    setElapsedTick(0);
    setProgress({
      stage: 'preparing',
      message: 'Reading crag details and your current readiness...',
      elapsed_sec: 0,
      chars_received: 0,
      streamed_text: '',
    });

    try {
      const res = await api.analyzeHolidayStream(
        { ...cfg, model: selectedModel },
        (ev) => {
          setProgress((prev) => {
            const base: StreamProgressState = prev ?? {
              stage: 'preparing',
              message: 'Connecting...',
              elapsed_sec: 0,
              chars_received: 0,
              streamed_text: '',
            };
            if (ev.type === 'stage') {
              return {
                ...base,
                stage: ev.stage || base.stage,
                message: ev.message || base.message,
                elapsed_sec: ev.elapsed_sec ?? base.elapsed_sec,
              };
            }
            if (ev.type === 'delta') {
              return {
                ...base,
                stage: 'streaming',
                message: 'Writing your custom Climbing Holiday strategy...',
                elapsed_sec: ev.elapsed_sec ?? base.elapsed_sec,
                chars_received: ev.chars_received ?? base.chars_received,
                streamed_text: base.streamed_text + (ev.delta || ''),
              };
            }
            return base;
          });
        },
        ctrl.signal
      );
      setReport(res);
      if (res.crag_preview) setCragPreview(res.crag_preview);
      setMsg(`Holiday strategy built with ${res.model_requested} (${res.duration_sec?.toFixed(1) ?? '?'}s).`);
    } catch (e) {
      if ((e as { name?: string })?.name === 'AbortError') {
        setMsg('Holiday analysis cancelled.');
      } else {
        setErr(e instanceof Error ? e.message : String(e));
      }
    } finally {
      setAnalyzing(false);
      setProgress(null);
      abortRef.current = null;
    }
  };

  const handleConvertToProgram = async () => {
    if (!report) return;
    setConverting(true);
    setErr(null);
    setMsg(null);
    try {
      const preview = await api.adaptProgramStream(
        {
          model: selectedModel,
          note: `Incorporate this Climbing Holiday strategy (${cfg.location || 'Crag Trip'}, ${cfg.effective_climbing_days} climbing days).`,
          conversation_id: report.id,
          report_markdown: report.response_markdown,
          use_rule_fallback: true,
        },
        () => {
          // progress handled cleanly via converting spinner
        }
      );
      setAdaptPreview(preview);
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setConverting(false);
    }
  };

  const handleApplyPlan = async () => {
    if (!adaptPreview) return;
    setApplyingPlan(true);
    setErr(null);
    try {
      if (macroMode) {
        const res = await api.applyHolidayPlan({
          holiday_config: cfg,
          proposed_weeks: adaptPreview.proposed_weeks,
        });
        setAdaptPreview(null);
        setMacroMode(false);
        setMsg(
          `Rebuilt ${res.applied_weeks} week(s) (${res.applied_sessions} sessions) around ${cfg.location || 'your trip'}. Backup saved for Undo.`
        );
      } else {
        const res = await api.applyProgramAdaptation({
          proposed_weeks: adaptPreview.proposed_weeks,
          summary: `Climbing Holiday Plan: ${cfg.location || 'Crag Trip'}`,
          model_used: adaptPreview.model_used,
        });
        setAdaptPreview(null);
        setMsg(`Applied ${res.sessions_updated} sessions across ${res.weeks_updated} week(s) to My Program.`);
      }
      if (onProgramUpdated) await onProgramUpdated();
    } catch (e) {
      setErr(e instanceof Error ? e.message : String(e));
    } finally {
      setApplyingPlan(false);
    }
  };

  return (
    <div className="space-y-4">
      <div className="rounded-2xl border border-amber-500/25 bg-[#111827] p-5 space-y-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="flex flex-wrap items-center gap-2 text-base font-semibold text-white">
              <Sun className="h-5 w-5 text-amber-400" />
              Climbing Holiday Mode (Plan Anchor)
              {cfg.start_date && (
                <span className="rounded-full border border-amber-500/40 bg-amber-500/15 px-2.5 py-0.5 text-[11px] font-semibold text-amber-200">
                  {cfg.location || 'Trip'} · {cfg.start_date}
                  {daysUntilTrip !== null ? ` (${daysUntilTrip >= 0 ? `${daysUntilTrip}d away` : 'past'})` : ''}
                </span>
              )}
            </h3>
            {!expanded && (
              <p className="mt-0.5 text-xs text-slate-400">
                {cfg.start_date
                  ? `${stayCalc.stayDays ? `${stayCalc.stayDays}d stay (~${stayCalc.climbingDays}d climbing)` : 'Configured'} · OS ${cfg.target_onsight_grade} / RP ${cfg.target_redpoint_grade}`
                  : 'Set your target trip dates and route styles to dynamically anchor your whole training plan.'}
              </p>
            )}
            {expanded && (
              <p className="mt-0.5 text-xs text-slate-400">
                Your trip dates dynamically drive your countdown, Build → De-load → Specificity → Taper wave, and AI Coach goal memory.
              </p>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {cfg.start_date && (
              <button
                type="button"
                onClick={handlePreviewMacroPlan}
                disabled={previewingMacro || saving}
                className="flex items-center gap-1.5 rounded-xl bg-amber-500 px-3 py-2 text-xs font-bold text-slate-950 hover:bg-amber-400 disabled:opacity-50"
              >
                {previewingMacro ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <CalendarRange className="h-3.5 w-3.5" />}
                Preview &amp; Rebuild Plan to Trip
              </button>
            )}
            {expanded && (
              <button
                type="button"
                onClick={handleSave}
                disabled={saving}
                className="flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-900 px-3 py-2 text-xs font-medium text-slate-200 hover:bg-slate-800 disabled:opacity-50"
              >
                {saving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Save className="h-3.5 w-3.5" />}
                Save Trip Target
              </button>
            )}
            {collapsible && (
              <button
                type="button"
                onClick={() => setExpanded((v) => !v)}
                className="flex items-center gap-1 rounded-xl border border-slate-700 bg-slate-900 px-2.5 py-2 text-xs text-slate-300 hover:text-white"
              >
                {expanded ? 'Hide' : 'Edit Trip'}
                {expanded ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
              </button>
            )}
          </div>
        </div>

        {expanded && (<>

        {/* Trip & theCrag inputs */}
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2">
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-300">theCrag URL</label>
            <div className="flex gap-2">
              <input
                type="url"
                value={cfg.thecrag_url}
                onChange={(e) => {
                  const val = e.target.value;
                  setCfg((prev) => {
                    const slugLoc = !prev.location.trim() ? extractSlugLocation(val) : '';
                    return { ...prev, thecrag_url: val, location: slugLoc || prev.location };
                  });
                }}
                placeholder="https://www.thecrag.com/en/climbing/spain/siurana"
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100 placeholder:text-slate-600"
              />
              {cragPreview?.valid_url && (
                <a
                  href={cragPreview.url}
                  target="_blank"
                  rel="noreferrer"
                  className="flex shrink-0 items-center justify-center rounded-xl border border-slate-700 bg-slate-900 px-3 text-cyan-300 hover:bg-slate-800"
                  title="Open on theCrag"
                >
                  <ExternalLink className="h-4 w-4" />
                </a>
              )}
            </div>
            {cragPreview?.breadcrumb && (
              <div className="mt-1 flex items-center gap-1 text-[11px] text-cyan-300">
                <MapPin className="h-3 w-3" />
                Detected area: {cragPreview.breadcrumb}
              </div>
            )}
          </div>

          <div>
            <label className="mb-1 block text-xs font-medium text-slate-300">Location / Sector Name</label>
            <input
              type="text"
              value={cfg.location}
              onChange={(e) => setCfg((prev) => ({ ...prev, location: e.target.value }))}
              placeholder="e.g. Siurana, Spain or Kalymnos Limestone Sectors"
              className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100 placeholder:text-slate-600"
            />
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <StructuredDateSelect
              label="Start Date"
              value={cfg.start_date || null}
              showQuickChips
              quickPreset="future"
              onChange={(iso) => setCfg((prev) => ({ ...prev, start_date: iso || '' }))}
            />
            <StructuredDateSelect
              label="End Date"
              value={cfg.end_date || null}
              showQuickChips
              quickPreset="future"
              onChange={(iso) => setCfg((prev) => ({ ...prev, end_date: iso || '' }))}
            />
          </div>

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-300">Climbing Rhythm</label>
              <select
                value={cfg.climbing_rhythm || 'two_on_one_off'}
                onChange={(e) =>
                  setCfg((prev) => ({
                    ...prev,
                    climbing_rhythm: e.target.value as ClimbingHolidayConfig['climbing_rhythm'],
                  }))
                }
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100"
              >
                {RHYTHM_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </div>
            <div className="flex items-end">
              <div className="w-full rounded-xl border border-slate-800 bg-slate-950/70 px-3 py-2 text-xs text-slate-300">
                {stayCalc.stayDays ? (
                  <span>
                    <strong className="text-amber-300">{stayCalc.stayDays} days</strong> total stay → ~
                    <strong className="text-emerald-300">{stayCalc.climbingDays} days</strong> on rock
                  </span>
                ) : (
                  <span className="text-slate-500">Pick Start &amp; End dates to calculate stay length</span>
                )}
              </div>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-2">
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-300">Onsight / Volume Grade</label>
              <input
                type="text"
                value={cfg.target_onsight_grade}
                onChange={(e) => setCfg((prev) => ({ ...prev, target_onsight_grade: e.target.value }))}
                placeholder="e.g. 6a+–6b+"
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100"
              />
            </div>
            <div>
              <label className="mb-1 block text-xs font-medium text-slate-300">Target Redpoint Grade</label>
              <input
                type="text"
                value={cfg.target_redpoint_grade}
                onChange={(e) => setCfg((prev) => ({ ...prev, target_redpoint_grade: e.target.value }))}
                placeholder="e.g. 6c–7a+"
                className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100"
              />
            </div>
          </div>
        </div>

        {/* Route Styles (Personal Target) */}
        <div>
          <label className="mb-0.5 block text-xs font-medium text-slate-300">
            Styles You Want to Climb (Training Target)
          </label>
          <p className="mb-2 text-[11px] text-slate-500">
            Drives your pre-trip training blocks; AI separately checks what styles exist at the crag from your theCrag link.
          </p>
          <div className="flex flex-wrap gap-2">
            {ROUTE_STYLE_OPTIONS.map((style) => {
              const active = cfg.route_styles.includes(style);
              return (
                <button
                  key={style}
                  type="button"
                  onClick={() => handleToggleStyle(style)}
                  className={`rounded-lg border px-2.5 py-1.5 text-xs font-medium transition ${
                    active
                      ? 'border-amber-500/50 bg-amber-500/15 text-amber-200'
                      : 'border-slate-800 bg-slate-950 text-slate-400 hover:text-white'
                  }`}
                >
                  {style}
                </button>
              );
            })}
          </div>
        </div>

        {/* Focus, Climate, Toggles */}
        <div className="grid grid-cols-1 gap-4 md:grid-cols-3">
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-300">Trip Focus</label>
            <select
              value={cfg.trip_focus}
              onChange={(e) =>
                setCfg((prev) => ({
                  ...prev,
                  trip_focus: e.target.value as ClimbingHolidayConfig['trip_focus'],
                }))
              }
              className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100"
            >
              <option value="onsight_volume">Onsight &amp; Volume</option>
              <option value="balanced">Balanced Onsight + Projecting</option>
              <option value="redpoint_project">Redpoint Project Focus</option>
            </select>
          </div>
          <div>
            <label className="mb-1 block text-xs font-medium text-slate-300">Expected Conditions</label>
            <select
              value={cfg.climate_conditions}
              onChange={(e) =>
                setCfg((prev) => ({
                  ...prev,
                  climate_conditions: e.target.value as ClimbingHolidayConfig['climate_conditions'],
                }))
              }
              className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100"
            >
              <option value="hot_humid">Hot &amp; Humid</option>
              <option value="mild">Mild / Ideal</option>
              <option value="cool_crisp">Cool / Crisp Friction</option>
            </select>
          </div>
          <div className="flex flex-col justify-end gap-2">
            <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-200">
              <input
                type="checkbox"
                checked={cfg.jetlag_on_arrival}
                onChange={(e) => setCfg((prev) => ({ ...prev, jetlag_on_arrival: e.target.checked }))}
                className="accent-amber-500"
              />
              Long-haul flight (allow 7-day jet-lag pacing)
            </label>
            <label className="flex cursor-pointer items-center gap-2 text-xs text-slate-200">
              <input
                type="checkbox"
                checked={cfg.has_portable_block}
                onChange={(e) => setCfg((prev) => ({ ...prev, has_portable_block: e.target.checked }))}
                className="accent-emerald-500"
              />
              Packing 10mm portable finger block
            </label>
          </div>
        </div>

        <div>
          <label className="mb-1 block text-xs font-medium text-slate-300">
            Specific Routes / Partner / Logistics Notes
          </label>
          <textarea
            rows={2}
            value={cfg.extra_notes}
            onChange={(e) => setCfg((prev) => ({ ...prev, extra_notes: e.target.value }))}
            placeholder="e.g. Climbing with one partner, morning shade only, aiming to tick 3 classic 6c/7a lines..."
            className="w-full rounded-xl border border-slate-700 bg-slate-950 px-3 py-2 text-xs text-slate-100 placeholder:text-slate-600"
          />
        </div>

        {/* Model Selector (Strictly Gemini 4 Carbon / Neon — high setting hidden) */}
        <div className="border-t border-slate-800 pt-4">
          <div className="mb-2 text-xs font-semibold uppercase tracking-wider text-slate-400">
            Choose AI Coach Model
          </div>
          <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
            {models.map((m) => (
              <button
                key={m.id}
                type="button"
                onClick={() => setSelectedModel(m.id)}
                className={`rounded-xl border p-3 text-left transition ${
                  selectedModel === m.id
                    ? 'border-amber-500 bg-amber-500/10'
                    : 'border-slate-800 bg-slate-950 hover:border-slate-700'
                }`}
              >
                <div className="text-xs font-bold text-white">{m.label}</div>
                <div className="mt-0.5 text-[11px] text-slate-400">{m.description}</div>
              </button>
            ))}
          </div>

          <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
            <span className="text-[11px] text-slate-400">
              Uses your local Antigravity subscription tokens + live readiness &amp; finger %BW context.
            </span>
            <div className="flex items-center gap-2">
              {analyzing && (
                <button
                  type="button"
                  onClick={() => abortRef.current?.abort()}
                  className="flex items-center gap-1.5 rounded-xl border border-rose-500/40 bg-rose-500/10 px-3 py-2 text-xs font-semibold text-rose-300 hover:bg-rose-500/20"
                >
                  <Square className="h-3.5 w-3.5" />
                  Cancel
                </button>
              )}
              <button
                type="button"
                onClick={handleAnalyze}
                disabled={analyzing || (coachStatus !== null && !coachStatus.authenticated)}
                className="flex items-center gap-1.5 rounded-xl bg-amber-500 px-4 py-2 text-xs font-bold text-slate-950 hover:bg-amber-400 disabled:opacity-50"
              >
                {analyzing ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Compass className="h-3.5 w-3.5" />}
                {analyzing ? `Analyzing (${elapsedTick}s)...` : 'Analyze & Build Holiday Strategy'}
              </button>
            </div>
          </div>
        </div>
        </>)}

        {msg && (
          <div className="rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3 py-2 text-xs text-emerald-200">
            {msg}
          </div>
        )}
        {err && (
          <div className="rounded-xl border border-rose-500/30 bg-rose-500/10 px-3 py-2 text-xs text-rose-200">
            {err}
          </div>
        )}
      </div>

      {/* Macro Rebuild Plan Preview (1-click holiday wave) */}
      {adaptPreview && macroMode && (
        <AdaptationPreviewCard
          preview={adaptPreview}
          applying={applyingPlan}
          onApply={handleApplyPlan}
          onDiscard={() => {
            setAdaptPreview(null);
            setMacroMode(false);
          }}
        />
      )}

      {/* Live Streaming Progress */}
      {analyzing && progress && (
        <div className="rounded-2xl border border-amber-500/30 bg-[#111827] p-5 space-y-3">
          <div className="flex items-center justify-between text-xs">
            <span className="flex items-center gap-2 font-semibold text-amber-300">
              <Loader2 className="h-4 w-4 animate-spin" />
              {progress.message}
            </span>
            <span className="font-mono text-slate-400">{elapsedTick}s</span>
          </div>
          {progress.streamed_text && (
            <div className="max-h-80 overflow-y-auto rounded-xl border border-slate-800 bg-slate-950/70 p-4 text-xs">
              <MarkdownContent content={progress.streamed_text} />
            </div>
          )}
        </div>
      )}

      {/* Saved / Latest Holiday Report */}
      {report && !analyzing && (
        <div className="rounded-2xl border border-slate-800 bg-[#111827] p-5 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-3">
            <div>
              <div className="flex items-center gap-2 text-sm font-semibold text-white">
                <Sparkles className="h-4 w-4 text-amber-400" />
                {report.prompt_question || 'Climbing Holiday Strategy'}
              </div>
              <div className="text-[11px] text-slate-400">
                {report.model_requested} · {report.created_at.slice(0, 16).replace('T', ' ')}
                {report.duration_sec ? ` · ${report.duration_sec}s` : ''}
              </div>
            </div>
            <button
              type="button"
              onClick={handleConvertToProgram}
              disabled={converting}
              className="flex items-center gap-1.5 rounded-xl bg-emerald-600 px-3 py-2 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
            >
              {converting ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Sparkles className="h-3.5 w-3.5" />}
              Turn This Into My Program Weeks
            </button>
          </div>
          <MarkdownContent content={report.response_markdown} />
          {adaptPreview && !macroMode && (
            <AdaptationPreviewCard
              preview={adaptPreview}
              applying={applyingPlan}
              onApply={handleApplyPlan}
              onDiscard={() => setAdaptPreview(null)}
            />
          )}
        </div>
      )}
    </div>
  );
};
