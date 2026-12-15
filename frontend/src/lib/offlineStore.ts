import type { SessionPillar } from '../types';

export interface OfflineFingerEntry {
  id: string;
  type: 'finger';
  date: string;
  week_code: string;
  protocol_type: string;
  grip_type: 'half crimp' | 'open hand' | '3-finger drag' | 'full crimp';
  edge_mm: number;
  sets: number;
  reps: number;
  weight_kg: number;
  hold_sec: number;
  rest_sec: number;
  rir_left: number | null;
  rir_right: number | null;
  feeling_strong: number;
  sleep_ok: boolean | null;
  watch_sleep_score?: number | null;
  is_deload: boolean;
  warmup_ok: boolean;
  adherence_status: 'planned' | 'modified' | 'changed' | 'extra';
  completed: boolean;
  notes: string;
  synced?: boolean;
  created_at: string;
}

export interface OfflineClimbingEntry {
  id: string;
  type: 'climbing';
  date: string;
  week_code: string;
  session_type: SessionPillar;
  drill_type: string;
  rope_mode: string;
  wall_angle: string;
  session_ending: string;
  location_style: string;
  duration_min: number;
  sets_count: number | null;
  rest_min: number | null;
  rpe: number;
  peak_pump: number;
  feeling_strong: number;
  sleep_ok: boolean | null;
  watch_sleep_score?: number | null;
  is_deload: boolean;
  warmup_ok: boolean;
  technique_cue: string;
  adherence_status: 'planned' | 'modified' | 'changed' | 'extra';
  deviation_reason: string;
  arc_minutes: number | null;
  green_circuit_max_hold: number | null;
  grades_summary: string;
  notes: string;
  synced?: boolean;
  created_at: string;
}

export type OfflineEntry = OfflineFingerEntry | OfflineClimbingEntry;

const STORAGE_KEY = 'climblog_offline_entries_v3';
const IDB_NAME = 'climblog_idb_v1';
const IDB_STORE = 'kv';

function openIdb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(IDB_STORE)) {
          db.createObjectStore(IDB_STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function idbGet<T>(key: string): Promise<T | null> {
  const db = await openIdb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readonly');
      const req = tx.objectStore(IDB_STORE).get(key);
      req.onsuccess = () => resolve((req.result as T) ?? null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

export async function idbSet(key: string, value: unknown): Promise<void> {
  const db = await openIdb();
  if (!db) return;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(IDB_STORE, 'readwrite');
      tx.objectStore(IDB_STORE).put(value, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export async function initPersistentStorage(): Promise<OfflineEntry[] | null> {
  try {
    await navigator.storage?.persist?.();
  } catch {
    // ignore
  }
  const current = loadOfflineEntries();
  if (current.length === 0) {
    const backedUp = await idbGet<OfflineEntry[]>(STORAGE_KEY);
    if (Array.isArray(backedUp) && backedUp.length > 0) {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(backedUp));
      return backedUp;
    }
  } else {
    void idbSet(STORAGE_KEY, current);
  }
  return null;
}

export function computeIsoWeekCode(dateStr: string): string {
  const parts = dateStr.split('-').map(Number);
  if (parts.length !== 3 || parts.some(isNaN)) return '';
  const d = new Date(Date.UTC(parts[0], parts[1] - 1, parts[2]));
  const dayNum = d.getUTCDay() || 7;
  d.setUTCDate(d.getUTCDate() + 4 - dayNum);
  const yearStart = new Date(Date.UTC(d.getUTCFullYear(), 0, 1));
  const weekNo = Math.ceil(((d.getTime() - yearStart.getTime()) / 86400000 + 1) / 7);
  const yy = String(d.getUTCFullYear()).slice(-2);
  const ww = String(weekNo).padStart(2, '0');
  return `wk${yy}${ww}`;
}

export function loadOfflineEntries(): OfflineEntry[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY) || localStorage.getItem('climblog_offline_entries_v2');
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveOfflineEntries(entries: OfflineEntry[]): void {
  localStorage.setItem(STORAGE_KEY, JSON.stringify(entries));
  void idbSet(STORAGE_KEY, entries);
}

export function addOfflineEntry(entry: OfflineEntry): OfflineEntry[] {
  const existing = loadOfflineEntries();
  const next = [entry, ...existing];
  saveOfflineEntries(next);
  return next;
}

export function updateOfflineEntry(updated: OfflineEntry): OfflineEntry[] {
  const existing = loadOfflineEntries();
  const idx = existing.findIndex((e) => e.id === updated.id);
  const cleanUpdated: OfflineEntry = { ...updated, synced: false };
  const next =
    idx >= 0
      ? existing.map((e, i) => (i === idx ? cleanUpdated : e))
      : [cleanUpdated, ...existing];
  saveOfflineEntries(next);
  return next;
}

export function deleteOfflineEntry(id: string): OfflineEntry[] {
  const next = loadOfflineEntries().filter((e) => e.id !== id);
  saveOfflineEntries(next);
  return next;
}

export function markAllSynced(): OfflineEntry[] {
  const next = loadOfflineEntries().map((e) => ({ ...e, synced: true }));
  saveOfflineEntries(next);
  return next;
}

export function buildExportPayloadJson(entries: OfflineEntry[]): string {
  return JSON.stringify(
    {
      schema: 'climblog-pwa-v3',
      exported_at: new Date().toISOString(),
      entries,
    },
    null,
    2
  );
}

export async function exportAndShareEntries(
  entries: OfflineEntry[]
): Promise<'shared' | 'downloaded' | 'cancelled'> {
  const now = new Date();
  const offsetMs = now.getTimezoneOffset() * 60000;
  const local = new Date(now.getTime() - offsetMs);
  const today = local.toISOString().slice(0, 10);
  const hhmmss = local.toISOString().slice(11, 19).replace(/:/g, '');
  const filename = `gym-log-${today}-${hhmmss}.json`;
  const payload = buildExportPayloadJson(entries);

  const file = new File([payload], filename, { type: 'application/json' });

  if (typeof navigator !== 'undefined' && navigator.share && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({
        title: 'Climbing & Finger Training Log',
        text: 'Save to iCloud Drive → training_tracker/inbox',
        files: [file],
      });
      return 'shared';
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        return 'cancelled';
      }
      throw err;
    }
  }

  const blob = new Blob([payload], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  URL.revokeObjectURL(url);
  return 'downloaded';
}

export const PUMP_SCALE_REF = [
  { level: 1, meaning: 'Very weak', feel: 'Fresh. Forearms feel completely normal.' },
  { level: 2, meaning: 'Light', feel: 'Mild warmth. No effect on climbing.' },
  { level: 3, meaning: 'Moderate', feel: 'Noticeable pump. Grip is fully solid.' },
  { level: 4, meaning: 'Moderately strong', feel: 'Forearms feel fuller; long climbs take more focus.' },
  { level: 5, meaning: 'Strong', feel: 'Clearly pumped. Rests start feeling useful.' },
  { level: 6, meaning: 'Strong–very strong', feel: 'Heavy pump. Small holds and clips feel harder.' },
  { level: 7, meaning: 'Very strong', feel: 'Deep pump. You need a good rest to keep going.' },
  { level: 8, meaning: 'Near-maximal', feel: 'Grip feels shaky; fingers start opening up.' },
  { level: 9, meaning: 'Almost falling', feel: 'Barely holding on; about to fall without a rest.' },
  { level: 10, meaning: 'Failure', feel: 'Max pump — pumped off the wall.' },
];
