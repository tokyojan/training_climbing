import React from 'react';
import { CheckCircle2, Loader2 } from 'lucide-react';
import { findMethodMeta } from '../lib/methodCatalog';
import type { AdaptPreview } from '../types';
import { MarkdownContent } from './MarkdownContent';

interface AdaptationPreviewCardProps {
  preview: AdaptPreview;
  applying?: boolean;
  onApply: () => void;
  onDiscard: () => void;
}

export const AdaptationPreviewCard: React.FC<AdaptationPreviewCardProps> = ({
  preview,
  applying = false,
  onApply,
  onDiscard,
}) => {
  return (
    <div className="rounded-2xl border border-emerald-500/40 bg-slate-950/85 p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-2.5">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-semibold text-emerald-300">
            Proposed Plan Update ({preview.model_used})
          </span>
          {preview.duration_sec ? (
            <span className="rounded bg-slate-900 px-2 py-0.5 font-mono text-[10px] text-slate-400">
              {preview.duration_sec}s
            </span>
          ) : null}
        </div>
        <div className="flex gap-2">
          <button
            type="button"
            onClick={onDiscard}
            disabled={applying}
            className="rounded-lg border border-slate-700 px-3 py-1 text-xs text-slate-300 hover:text-white disabled:opacity-50"
          >
            Discard
          </button>
          <button
            type="button"
            onClick={onApply}
            disabled={applying}
            className="flex items-center gap-1.5 rounded-lg bg-emerald-600 px-3 py-1 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
          >
            {applying ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
            ) : (
              <CheckCircle2 className="h-3.5 w-3.5" />
            )}
            {applying ? 'Applying...' : 'Apply to My Program'}
          </button>
        </div>
      </div>

      {preview.insights_markdown && (
        <MarkdownContent content={preview.insights_markdown} className="text-xs" />
      )}

      <div className="grid grid-cols-1 gap-2.5 md:grid-cols-2">
        {preview.proposed_weeks.map((pw) => (
          <div
            key={pw.week_code}
            className="rounded-xl border border-slate-800 bg-slate-900/75 p-3 text-xs space-y-2"
          >
            <div className="flex flex-wrap items-center justify-between gap-1 border-b border-slate-800/80 pb-1.5">
              <div className="flex flex-wrap items-center gap-1.5 font-semibold text-white">
                <span className="font-mono">{pw.week_code}</span>
                {pw.date_range && pw.date_range !== pw.week_code ? (
                  <span className="text-[11px] font-normal text-slate-400">({pw.date_range})</span>
                ) : null}
                <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] font-medium text-slate-200">
                  {pw.phase_label}
                </span>
              </div>
              {pw.is_deload ? (
                <span className="rounded bg-cyan-500/20 px-1.5 py-0.5 text-[10px] font-bold text-cyan-200">
                  DE-LOAD
                </span>
              ) : null}
            </div>

            <div className="space-y-2 text-slate-300">
              {pw.sessions.map((s) => {
                const methodLabel = findMethodMeta(s.drill_type)?.label || s.drill_type;
                const isUpdated = s.change_type === 'updated';
                const isNew = s.change_type === 'new';
                const showPrev =
                  isUpdated &&
                  s.previous_summary &&
                  s.previous_summary.trim() !== (s.prescription_summary || '').trim();

                return (
                  <div
                    key={s.id}
                    className={`rounded-lg border p-2 ${
                      isUpdated
                        ? 'border-emerald-500/35 bg-emerald-500/5'
                        : isNew
                        ? 'border-cyan-500/35 bg-cyan-500/5'
                        : 'border-slate-800/80 bg-slate-950/40'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <strong className="text-emerald-300">{s.weekday}:</strong>
                        <span className="font-medium text-white">{s.session_type}</span>
                        <span className="text-slate-400">· {methodLabel}</span>
                        {s.rope_mode ? (
                          <span className="rounded bg-slate-800 px-1.5 py-0.5 text-[10px] text-slate-300">
                            {s.rope_mode}
                          </span>
                        ) : null}
                      </div>
                      {isUpdated && (
                        <span className="rounded bg-emerald-500/20 px-1.5 py-0.5 text-[9px] font-bold text-emerald-300">
                          UPDATED
                        </span>
                      )}
                      {isNew && (
                        <span className="rounded bg-cyan-500/20 px-1.5 py-0.5 text-[9px] font-bold text-cyan-200">
                          NEW
                        </span>
                      )}
                    </div>

                    <div className="mt-1 text-slate-200">{s.prescription_summary}</div>

                    {s.include_finger && s.finger_prescription ? (
                      <div className="mt-1 text-[11px] text-cyan-300">
                        + Finger: {s.finger_prescription}
                      </div>
                    ) : null}

                    {showPrev ? (
                      <div className="mt-1 text-[11px] text-slate-500 line-through">
                        Previously: {s.previous_summary}
                      </div>
                    ) : null}
                  </div>
                );
              })}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
};
