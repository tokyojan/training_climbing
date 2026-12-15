import React, { useEffect, useState } from 'react';
import { Copy, FolderSync, Loader2, NotebookPen, Upload, X, CheckCircle2, AlertCircle } from 'lucide-react';
import { api } from '../lib/api';
import type { AppSettings, SyncStatus } from '../types';

interface SyncModalProps {
  open: boolean;
  onClose: () => void;
  onSynced: () => Promise<void>;
}

const SHORTCUT_TEMPLATE = JSON.stringify(
  {
    schema: 'climblog-health-v1',
    date: 'YYYY-MM-DD',
    sleep_hours: 7.5,
    hrv_ms: 58,
    rhr_bpm: 49,
    body_mass_kg: 70.0,
  },
  null,
  2
);

export const SyncModal: React.FC<SyncModalProps> = ({ open, onClose, onSynced }) => {
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [syncStatus, setSyncStatus] = useState<SyncStatus | null>(null);
  const [icloudPath, setIcloudPath] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [statusMsg, setStatusMsg] = useState<string | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [dragActive, setDragActive] = useState(false);

  useEffect(() => {
    if (!open) return;
    Promise.all([api.getSettings(), api.getSyncStatus()])
      .then(([s, st]) => {
        setSettings(s);
        setSyncStatus(st);
        setIcloudPath(s.icloud_inbox_dir || st.icloud_inbox_dir || '');
      })
      .catch((e) => setErrorMsg(String(e)));
  }, [open]);

  if (!open) return null;

  const handleScanInbox = async (force = false) => {
    setBusy('scan');
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const res = await api.runSync(force);
      setStatusMsg(
        `Scanned inbox: ${res.files_processed} file(s) processed, ${res.climbing_upserted} climbing & ${res.finger_upserted} finger records upserted.`
      );
      await onSynced();
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  const handleAppleNotes = async () => {
    setBusy('notes');
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const res = await api.syncAppleNotes();
      if (res.pulled.length === 0) {
        setStatusMsg('No matching notes ("Training for climbing" / "Finger training") returned from Notes.app.');
      } else {
        setStatusMsg(
          `Pulled from macOS Notes (${res.pulled.join(', ')}): ${res.climbing_upserted} climbing & ${res.finger_upserted} finger records synced.`
        );
        await onSynced();
      }
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  const handleUpload = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setBusy('upload');
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const res = await api.uploadFiles(files);
      setStatusMsg(`Uploaded & ingested: ${res.uploaded.join(', ')}`);
      await onSynced();
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  const handlePasteClipboard = async () => {
    setBusy('clipboard');
    setErrorMsg(null);
    setStatusMsg(null);
    try {
      const txt = await navigator.clipboard.readText();
      if (!txt || !txt.trim().startsWith('{') && !txt.trim().startsWith('[')) {
        setErrorMsg('Clipboard does not contain exported gym-log JSON.');
        return;
      }
      const parsed = JSON.parse(txt);
      const hasEntries =
        Array.isArray(parsed) ||
        (parsed && (Array.isArray(parsed.entries) || parsed.type === 'finger' || parsed.type === 'climbing'));
      const hasHealth =
        parsed &&
        !Array.isArray(parsed) &&
        (parsed.schema === 'climblog-health-v1' ||
          'daily_health' in parsed ||
          'days' in parsed ||
          'data' in parsed ||
          ('date' in parsed && ('sleep_total_min' in parsed || 'sleep_hours' in parsed || 'hrv_ms' in parsed)));
      if (!hasEntries && !hasHealth) {
        setErrorMsg('Clipboard JSON is missing workout entries or Apple Watch health data.');
        return;
      }
      const prefix = hasEntries ? 'gym-log-clipboard' : 'health-clipboard';
      const fname = `${prefix}-${Date.now()}.json`;
      const file = new File([txt], fname, { type: 'application/json' });
      const res = await api.uploadFiles([file]);
      setStatusMsg(`Imported from clipboard (${res.uploaded.join(', ')})!`);
      await onSynced();
    } catch (e) {
      setErrorMsg(
        e instanceof Error
          ? `Clipboard paste failed: ${e.message}`
          : 'Could not read clipboard. Copy JSON in ClimbLog first.'
      );
    } finally {
      setBusy(null);
    }
  };

  const handleSaveIcloudPath = async () => {
    setBusy('settings');
    setErrorMsg(null);
    try {
      const updated = await api.updateSettings({ icloud_inbox_dir: icloudPath });
      setSettings(updated);
      setStatusMsg('Saved iCloud Drive watched folder path. Click "Scan Inbox Now" to ingest files from it.');
    } catch (e) {
      setErrorMsg(e instanceof Error ? e.message : String(e));
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm">
      <div className="w-full max-w-2xl rounded-2xl border border-slate-800 bg-[#111827] p-6 shadow-2xl">
        <div className="flex items-center justify-between border-b border-slate-800 pb-4">
          <div>
            <h2 className="text-lg font-semibold text-white">Sync & Inbox Manager</h2>
            <p className="text-xs text-slate-400">
              Ingest iPhone PWA <code className="text-emerald-400">gym-log-*.json</code>, Apple Health exports, or Apple Notes
            </p>
          </div>
          <button
            onClick={onClose}
            className="rounded-lg p-1.5 text-slate-400 hover:bg-slate-800 hover:text-white"
          >
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="mt-5 space-y-5">
          {/* Drag and Drop Upload */}
          <label
            onDragOver={(e) => {
              e.preventDefault();
              setDragActive(true);
            }}
            onDragLeave={() => setDragActive(false)}
            onDrop={(e) => {
              e.preventDefault();
              setDragActive(false);
              handleUpload(e.dataTransfer.files);
            }}
            className={`flex cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed p-6 text-center transition ${
              dragActive
                ? 'border-emerald-400 bg-emerald-500/10'
                : 'border-slate-700 bg-slate-900/60 hover:border-slate-500'
            }`}
          >
            <Upload className="mb-2 h-7 w-7 text-emerald-400" />
            <span className="text-sm font-medium text-slate-200">
              Drop files here or click to upload
            </span>
            <span className="mt-1 text-xs text-slate-400">
              Supports <code>gym-log-*.json</code> (iPhone PWA), <code>health-data.zip</code>, incremental health JSON, <code>.textClipping</code>, <code>.md</code>
            </span>
            <input
              type="file"
              multiple
              className="hidden"
              onChange={(e) => handleUpload(e.target.files)}
            />
          </label>

          {/* Action Buttons */}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
            <button
              onClick={() => handleScanInbox(false)}
              disabled={busy !== null}
              className="flex items-center justify-center gap-2 rounded-xl bg-emerald-600 px-3 py-2.5 text-xs font-semibold text-white hover:bg-emerald-500 disabled:opacity-50"
            >
              {busy === 'scan' ? <Loader2 className="h-4 w-4 animate-spin" /> : <FolderSync className="h-4 w-4" />}
              Scan Inbox
            </button>

            <button
              onClick={handlePasteClipboard}
              disabled={busy !== null}
              className="flex items-center justify-center gap-2 rounded-xl border border-emerald-500/40 bg-emerald-500/10 px-3 py-2.5 text-xs font-semibold text-emerald-300 hover:bg-emerald-500/20 disabled:opacity-50"
            >
              {busy === 'clipboard' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Copy className="h-4 w-4" />}
              Paste Phone JSON
            </button>

            <button
              onClick={handleAppleNotes}
              disabled={busy !== null}
              className="flex items-center justify-center gap-2 rounded-xl border border-slate-700 bg-slate-800 px-3 py-2.5 text-xs font-semibold text-slate-100 hover:bg-slate-700 disabled:opacity-50"
            >
              {busy === 'notes' ? <Loader2 className="h-4 w-4 animate-spin" /> : <NotebookPen className="h-4 w-4 text-cyan-400" />}
              Pull Apple Notes
            </button>
          </div>

          {/* Local & iCloud Drive Paths */}
          <div className="rounded-xl border border-slate-800 bg-slate-900/70 p-4 space-y-3">
            <div>
              <div className="text-xs font-medium uppercase tracking-wider text-slate-400">
                Local Inbox Folder
              </div>
              <code className="mt-1 block truncate rounded bg-slate-950 px-2.5 py-1.5 text-xs text-slate-300">
                {settings?.inbox_dir || 'data/inbox'}
              </code>
            </div>

            <div>
              <div className="flex items-center justify-between gap-2">
                <label className="text-xs font-medium uppercase tracking-wider text-slate-400">
                  Shared iCloud Drive Folder (Auto-watched every {syncStatus?.auto_watch_interval_sec ?? 10}s)
                </label>
                {syncStatus?.icloud_active ? (
                  <span className="rounded bg-emerald-500/15 px-2 py-0.5 text-[10px] font-semibold text-emerald-300">
                    Active
                  </span>
                ) : (
                  <span className="rounded bg-slate-800 px-2 py-0.5 text-[10px] text-slate-400">
                    Not linked
                  </span>
                )}
              </div>
              <div className="mt-1 flex gap-2">
                <input
                  type="text"
                  value={icloudPath}
                  onChange={(e) => setIcloudPath(e.target.value)}
                  placeholder="~/Library/Mobile Documents/com~apple~CloudDocs/training_tracker/inbox"
                  className="flex-1 rounded-lg border border-slate-700 bg-slate-950 px-3 py-1.5 text-xs text-slate-200 placeholder:text-slate-600 focus:border-emerald-500 focus:outline-none"
                />
                <button
                  onClick={handleSaveIcloudPath}
                  disabled={busy !== null}
                  className="rounded-lg bg-slate-800 px-3 py-1.5 text-xs font-medium text-slate-200 hover:bg-slate-700"
                >
                  Save
                </button>
              </div>
              {syncStatus?.last_ingested_at ? (
                <div className="mt-1.5 text-[11px] text-slate-400">
                  Last auto-sync: <span className="font-mono text-slate-300">{syncStatus.last_ingested_at}</span>
                </div>
              ) : null}
            </div>

            <div className="border-t border-slate-800 pt-2.5 text-[11px] text-slate-300 space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="font-semibold text-sky-300">Apple Watch → iOS Morning Shortcut JSON</span>
                <button
                  onClick={async () => {
                    await navigator.clipboard.writeText(SHORTCUT_TEMPLATE);
                    setStatusMsg('Copied Apple Watch Shortcut JSON template to clipboard.');
                  }}
                  className="rounded bg-slate-800 px-2 py-0.5 text-[10px] font-medium text-cyan-300 hover:bg-slate-700"
                >
                  Copy Template
                </button>
              </div>
              <p className="text-slate-400">
                Save <code>health-YYYY-MM-DD.json</code> into <code>iCloud Drive/training_tracker/inbox</code> from iOS Shortcuts or Health Auto Export to sync Watch Sleep, HRV & RHR automatically to Mac, and sync <code>iphone-sync-bundle.json</code> back to your phone.
              </p>
            </div>
          </div>

          {statusMsg && (
            <div className="flex items-start gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-3 text-xs text-emerald-300">
              <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{statusMsg}</span>
            </div>
          )}

          {errorMsg && (
            <div className="flex items-start gap-2 rounded-xl border border-rose-500/30 bg-rose-500/10 p-3 text-xs text-rose-300">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0" />
              <span>{errorMsg}</span>
            </div>
          )}
        </div>
      </div>
    </div>
  );
};
