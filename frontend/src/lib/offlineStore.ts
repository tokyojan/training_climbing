import type {
  ClimbingHolidayConfig,
  ClimbingSetLog,
  DailyBatteryPayload,
  DailyCheckinRow,
  DailyHealthRow,
  ForearmFeeling,
  SessionPillar,
  SleepFeeling,
} from '../types';

export interface OfflineFingerEntry {
  id: string;
  session_group_id?: string;
  type: 'finger';
  date: string;
  week_code: string;
  protocol_type: string;
  implement?: 'block' | 'hangboard';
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
  updated_at?: string;
}

export interface OfflineClimbingEntry {
  id: string;
  session_group_id?: string;
  type: 'climbing';
  date: string;
  week_code: string;
  session_type: SessionPillar;
  drill_type: string;
  rope_mode: string;
  wall_angle: string;
  session_ending: string;
  location_style: string;
  venue_name?: string;
  indoor?: boolean;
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
  set_logs?: ClimbingSetLog[];
  notes: string;
  synced?: boolean;
  created_at: string;
  updated_at?: string;
}

export interface OfflineDeletedEntry {
  id: string;
  type?: 'finger' | 'climbing';
  date?: string;
  deleted_at: string;
  synced?: boolean;
}

export type OfflineEntry = OfflineFingerEntry | OfflineClimbingEntry;

const STORAGE_KEY = 'climblog_offline_entries_v3';
const DELETED_ENTRIES_KEY = 'climblog_deleted_entries_v1';
const OFFLINE_CHECKINS_KEY = 'climblog_daily_checkins_v1';
const OFFLINE_BATTERY_KEY = 'climblog_battery_snapshot_v1';
const OFFLINE_HEALTH_KEY = 'climblog_offline_health_v1';

export interface OfflineDailyCheckin {
  date: string;
  sleep_feeling: SleepFeeling | null;
  forearm_feeling: ForearmFeeling | null;
  notes?: string;
  updated_at: string;
  synced?: boolean;
}
const OFFLINE_MANUAL_HEALTH_KEY = 'climblog_manual_health_v1';
const OFFLINE_HOLIDAY_KEY = 'climblog_holiday_config_v1';
const LAST_VENUE_KEY = 'climblog_last_venues_v1';

export function loadHolidayConfig(): ClimbingHolidayConfig | null {
  try {
    const raw = localStorage.getItem(OFFLINE_HOLIDAY_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as ClimbingHolidayConfig) : null;
  } catch {
    return null;
  }
}

export function saveHolidayConfig(cfg: ClimbingHolidayConfig | null): void {
  try {
    if (!cfg) {
      localStorage.removeItem(OFFLINE_HOLIDAY_KEY);
      return;
    }
    localStorage.setItem(OFFLINE_HOLIDAY_KEY, JSON.stringify(cfg));
    void idbSet(OFFLINE_HOLIDAY_KEY, cfg);
  } catch {
    // ignore storage quota errors
  }
}

export interface ManualHealthRecord extends DailyHealthRow {
  synced?: boolean;
  updated_at?: string;
}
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
  let restoredEntries: OfflineEntry[] | null = null;
  if (current.length === 0) {
    const backedUp = await idbGet<OfflineEntry[]>(STORAGE_KEY);
    if (Array.isArray(backedUp) && backedUp.length > 0) {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(backedUp));
      restoredEntries = backedUp;
    }
  } else {
    void idbSet(STORAGE_KEY, current);
  }

  const curDeleted = loadDeletedOfflineEntries();
  if (curDeleted.length === 0) {
    const backedDeleted = await idbGet<OfflineDeletedEntry[]>(DELETED_ENTRIES_KEY);
    if (Array.isArray(backedDeleted) && backedDeleted.length > 0) {
      localStorage.setItem(DELETED_ENTRIES_KEY, JSON.stringify(backedDeleted));
    }
  } else {
    void idbSet(DELETED_ENTRIES_KEY, curDeleted);
  }

  const curCheckins = loadOfflineCheckins();
  if (Object.keys(curCheckins).length === 0) {
    const backedCheckins = await idbGet<Record<string, OfflineDailyCheckin>>(OFFLINE_CHECKINS_KEY);
    if (backedCheckins && typeof backedCheckins === 'object' && Object.keys(backedCheckins).length > 0) {
      localStorage.setItem(OFFLINE_CHECKINS_KEY, JSON.stringify(backedCheckins));
    }
  } else {
    void idbSet(OFFLINE_CHECKINS_KEY, curCheckins);
  }
  return restoredEntries;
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

export function loadDeletedOfflineEntries(): OfflineDeletedEntry[] {
  try {
    const raw = localStorage.getItem(DELETED_ENTRIES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

export function saveDeletedOfflineEntries(items: OfflineDeletedEntry[]): void {
  const capped = items.slice(0, 500);
  localStorage.setItem(DELETED_ENTRIES_KEY, JSON.stringify(capped));
  void idbSet(DELETED_ENTRIES_KEY, capped);
}

function clearDeletedOfflineId(id: string): void {
  const existing = loadDeletedOfflineEntries();
  if (!existing.some((d) => d.id === id)) return;
  saveDeletedOfflineEntries(existing.filter((d) => d.id !== id));
}

export function loadOfflineCheckins(): Record<string, OfflineDailyCheckin> {
  try {
    const raw = localStorage.getItem(OFFLINE_CHECKINS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, OfflineDailyCheckin>)
      : {};
  } catch {
    return {};
  }
}

export function saveOfflineCheckinsMap(map: Record<string, OfflineDailyCheckin>): void {
  const sortedKeys = Object.keys(map).sort().slice(-120);
  const trimmed: Record<string, OfflineDailyCheckin> = {};
  for (const k of sortedKeys) trimmed[k] = map[k];
  localStorage.setItem(OFFLINE_CHECKINS_KEY, JSON.stringify(trimmed));
  void idbSet(OFFLINE_CHECKINS_KEY, trimmed);
}

/**
 * Save or toggle a 1-tap morning check-in value. Passing the already-selected value clears that field to null.
 */
export function saveOfflineCheckin(
  dateStr: string,
  patch: {
    sleep_feeling?: SleepFeeling | null;
    forearm_feeling?: ForearmFeeling | null;
    notes?: string;
  },
  options?: { toggle?: boolean; synced?: boolean }
): Record<string, OfflineDailyCheckin> {
  const day = dateStr.trim().slice(0, 10);
  const map = { ...loadOfflineCheckins() };
  const prev = map[day];
  const toggle = options?.toggle ?? false;

  let nextSleep: SleepFeeling | null = prev?.sleep_feeling ?? null;
  if ('sleep_feeling' in patch) {
    const incoming = patch.sleep_feeling ?? null;
    nextSleep = toggle && incoming !== null && incoming === prev?.sleep_feeling ? null : incoming;
  }

  let nextForearm: ForearmFeeling | null = prev?.forearm_feeling ?? null;
  if ('forearm_feeling' in patch) {
    const incoming = patch.forearm_feeling ?? null;
    nextForearm = toggle && incoming !== null && incoming === prev?.forearm_feeling ? null : incoming;
  }

  const nextNotes = 'notes' in patch ? (patch.notes || '').trim() : (prev?.notes || '');

  if (nextSleep === null && nextForearm === null && !nextNotes) {
    delete map[day];
  } else {
    map[day] = {
      date: day,
      sleep_feeling: nextSleep,
      forearm_feeling: nextForearm,
      notes: nextNotes || undefined,
      updated_at: new Date().toISOString(),
      synced: options?.synced ?? false,
    };
  }
  saveOfflineCheckinsMap(map);
  return map;
}

export function mergeImportedCheckins(rows: DailyCheckinRow[]): Record<string, OfflineDailyCheckin> {
  const map = { ...loadOfflineCheckins() };
  for (const r of rows) {
    const day = String(r.date || '').trim().slice(0, 10);
    if (!day) continue;
    const prev = map[day];
    const incomingTs = r.updated_at || '';
    if (!prev || !prev.updated_at || incomingTs >= prev.updated_at || prev.synced) {
      map[day] = {
        date: day,
        sleep_feeling: r.sleep_feeling ?? null,
        forearm_feeling: r.forearm_feeling ?? null,
        notes: r.notes || undefined,
        updated_at: incomingTs || new Date().toISOString(),
        synced: true,
      };
    }
  }
  saveOfflineCheckinsMap(map);
  return map;
}

export function loadOfflineBatterySnapshot(): DailyBatteryPayload | null {
  try {
    const raw = localStorage.getItem(OFFLINE_BATTERY_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && parsed.today ? (parsed as DailyBatteryPayload) : null;
  } catch {
    return null;
  }
}

export function saveOfflineBatterySnapshot(payload: DailyBatteryPayload): void {
  localStorage.setItem(OFFLINE_BATTERY_KEY, JSON.stringify(payload));
  void idbSet(OFFLINE_BATTERY_KEY, payload);
}

export function countUnsyncedChanges(
  entries: OfflineEntry[],
  deletedEntries: OfflineDeletedEntry[] = loadDeletedOfflineEntries(),
  checkinsMap: Record<string, OfflineDailyCheckin> = loadOfflineCheckins()
): number {
  return (
    entries.filter((e) => !e.synced).length +
    deletedEntries.filter((d) => !d.synced).length +
    Object.values(checkinsMap).filter((c) => !c.synced).length
  );
}

export function hasExportableChanges(
  entries: OfflineEntry[],
  deletedEntries: OfflineDeletedEntry[] = loadDeletedOfflineEntries(),
  checkinsMap: Record<string, OfflineDailyCheckin> = loadOfflineCheckins()
): boolean {
  return (
    entries.length > 0 ||
    deletedEntries.length > 0 ||
    Object.keys(checkinsMap).length > 0
  );
}

export function addOfflineEntry(entry: OfflineEntry): OfflineEntry[] {
  clearDeletedOfflineId(entry.id);
  const existing = loadOfflineEntries();
  const next = [entry, ...existing];
  saveOfflineEntries(next);
  return next;
}

export function updateOfflineEntry(updated: OfflineEntry): OfflineEntry[] {
  clearDeletedOfflineId(updated.id);
  const existing = loadOfflineEntries();
  const idx = existing.findIndex((e) => e.id === updated.id);
  const cleanUpdated: OfflineEntry = {
    ...updated,
    synced: false,
    updated_at: new Date().toISOString(),
  };
  const next =
    idx >= 0
      ? existing.map((e, i) => (i === idx ? cleanUpdated : e))
      : [cleanUpdated, ...existing];
  saveOfflineEntries(next);
  return next;
}

export function deleteOfflineEntry(id: string): OfflineEntry[] {
  const existing = loadOfflineEntries();
  const target = existing.find((e) => e.id === id);
  const next = existing.filter((e) => e.id !== id);
  saveOfflineEntries(next);

  const tombstones = loadDeletedOfflineEntries().filter((d) => d.id !== id);
  const tombstone: OfflineDeletedEntry = {
    id,
    type: target?.type,
    date: target?.date,
    deleted_at: new Date().toISOString(),
    synced: false,
  };
  saveDeletedOfflineEntries([tombstone, ...tombstones]);
  return next;
}

export function markAllSynced(): OfflineEntry[] {
  const next = loadOfflineEntries().map((e) => ({ ...e, synced: true }));
  saveOfflineEntries(next);
  const deleted = loadDeletedOfflineEntries();
  if (deleted.length > 0) {
    saveDeletedOfflineEntries(deleted.map((d) => ({ ...d, synced: true })));
  }
  const checkins = loadOfflineCheckins();
  const ckKeys = Object.keys(checkins);
  if (ckKeys.length > 0) {
    const syncedMap: Record<string, OfflineDailyCheckin> = {};
    for (const k of ckKeys) {
      syncedMap[k] = { ...checkins[k], synced: true };
    }
    saveOfflineCheckinsMap(syncedMap);
  }
  return next;
}

export function buildExportPayloadJson(
  entries: OfflineEntry[],
  manualHealthMap?: Record<string, ManualHealthRecord>,
  deletedEntries?: OfflineDeletedEntry[],
  checkinsMap?: Record<string, OfflineDailyCheckin>
): string {
  const healthMap = manualHealthMap ?? loadManualHealthDays();
  const dailyHealth = Object.values(healthMap)
    .sort((a, b) => a.date.localeCompare(b.date))
    .map(({ synced: _s, updated_at: _u, ...rest }) => rest);
  const tombstones = (deletedEntries ?? loadDeletedOfflineEntries()).map(
    ({ synced: _s, ...rest }) => rest
  );
  const dailyCheckins = Object.values(checkinsMap ?? loadOfflineCheckins())
    .sort((a, b) => a.date.localeCompare(b.date))
    .map(({ synced: _s, ...rest }) => rest);
  return JSON.stringify(
    {
      schema: 'climblog-pwa-v3',
      exported_at: new Date().toISOString(),
      entries,
      deleted_ids: tombstones.map((t) => t.id),
      deleted_entries: tombstones,
      daily_checkins: dailyCheckins,
      daily_health: dailyHealth,
    },
    null,
    2
  );
}

export async function exportAndShareEntries(
  entries: OfflineEntry[],
  manualHealthMap?: Record<string, ManualHealthRecord>,
  deletedEntries?: OfflineDeletedEntry[],
  checkinsMap?: Record<string, OfflineDailyCheckin>
): Promise<'shared' | 'downloaded' | 'cancelled'> {
  const now = new Date();
  const offsetMs = now.getTimezoneOffset() * 60000;
  const local = new Date(now.getTime() - offsetMs);
  const today = local.toISOString().slice(0, 10);
  const hhmmss = local.toISOString().slice(11, 19).replace(/:/g, '');
  const filename = `gym-log-${today}-${hhmmss}.json`;
  const payload = buildExportPayloadJson(entries, manualHealthMap, deletedEntries, checkinsMap);

  const file = new File([payload], filename, { type: 'application/json' });

  if (typeof navigator !== 'undefined' && navigator.share && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({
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

function flexFloat(val: unknown): number | null {
  if (val === null || val === undefined || typeof val === 'boolean') return null;
  if (typeof val === 'number') return Number.isFinite(val) ? val : null;
  const s = String(val).trim();
  if (!s) return null;
  const hm = s.match(/^\s*(\d+)\s*h(?:ours?|rs?)?\s*(?:(\d+)\s*m(?:in(?:utes?)?)?)?\s*$/i);
  if (hm) {
    return Math.round((Number(hm[1]) * 60 + Number(hm[2] || 0)) * 10) / 10;
  }
  const normalized = s.replace(',', '.');
  const m = normalized.match(/[-+]?\d+(?:\.\d+)?/);
  if (!m) return null;
  const n = Number(m[0]);
  return Number.isFinite(n) ? n : null;
}

export function computeClientSleepScore(row: Partial<DailyHealthRow>): number | null {
  if (row.sleep_score !== null && row.sleep_score !== undefined) {
    return Math.round(Math.max(10, Math.min(100, row.sleep_score)));
  }
  const total = row.sleep_total_min;
  if (!total || total <= 0) return null;
  const durScore = Math.min(100, (total / 465) * 100);
  const deep = row.sleep_deep_min;
  const rem = row.sleep_rem_min;
  const stageScore =
    deep !== null && deep !== undefined && rem !== null && rem !== undefined
      ? Math.min(100, ((deep + rem) / total / 0.42) * 100)
      : durScore * 0.9;
  const awake = row.sleep_awake_min;
  const contScore =
    awake !== null && awake !== undefined && total + awake > 0
      ? Math.max(0, Math.min(100, ((total / (total + awake) - 0.75) / 0.22) * 100))
      : 88;
  const consScore = 85;
  const score = 0.5 * durScore + 0.25 * stageScore + 0.15 * contScore + 0.1 * consScore;
  return Math.round(Math.max(10, Math.min(100, score)));
}

function normalizeHealthRow(raw: Record<string, unknown>): DailyHealthRow | null {
  const dateStr = String(raw.date || '').trim().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(dateStr)) return null;
  let sleepTotal = flexFloat(raw.sleep_total_min);
  if (sleepTotal === null) {
    const hrs = flexFloat(raw.sleep_hours);
    const mins = flexFloat(raw.sleep_minutes ?? raw.sleep_min);
    if (hrs !== null || mins !== null) {
      sleepTotal = Math.round(((hrs ?? 0) * 60 + (mins ?? 0)) * 10) / 10;
    }
  }
  const minsOrHrs = (mk: string, hk: string) => {
    const m = flexFloat(raw[mk]);
    if (m !== null) return m;
    const h = flexFloat(raw[hk]);
    return h !== null ? Math.round(h * 60 * 10) / 10 : null;
  };
  const hrvMs = flexFloat(raw.hrv_ms);
  const hrvOvernight = flexFloat(raw.hrv_overnight_ms);
  const hrvEffective = flexFloat(raw.hrv_effective_ms) ?? hrvOvernight ?? hrvMs;
  const partial: DailyHealthRow = {
    date: dateStr,
    sleep_total_min: sleepTotal,
    sleep_deep_min: minsOrHrs('sleep_deep_min', 'sleep_deep_hours'),
    sleep_rem_min: minsOrHrs('sleep_rem_min', 'sleep_rem_hours'),
    sleep_core_min: minsOrHrs('sleep_core_min', 'sleep_core_hours'),
    sleep_awake_min: minsOrHrs('sleep_awake_min', 'sleep_awake_hours'),
    sleep_score: flexFloat(raw.sleep_score),
    sleep_source: String(raw.sleep_source || 'Watch Check-In'),
    bedtime_local: typeof raw.bedtime_local === 'string' ? raw.bedtime_local : null,
    wake_local: typeof raw.wake_local === 'string' ? raw.wake_local : null,
    hrv_ms: hrvMs,
    hrv_overnight_ms: hrvOvernight,
    hrv_effective_ms: hrvEffective,
    hrv_60d_avg: null,
    hrv_60d_low: null,
    hrv_60d_high: null,
    rhr_bpm: flexFloat(raw.rhr_bpm),
    rhr_60d_avg: null,
    rhr_60d_low: null,
    rhr_60d_high: null,
    resp_rate: flexFloat(raw.resp_rate),
    body_mass_kg: flexFloat(raw.body_mass_kg),
    body_fat_pct: flexFloat(raw.body_fat_pct),
    lean_mass_kg: flexFloat(raw.lean_mass_kg),
    readiness_score: flexFloat(raw.readiness_score),
  };
  partial.sleep_score = computeClientSleepScore(partial);
  return partial;
}

export function parseIncomingHealthPayload(parsed: unknown): DailyHealthRow[] {
  if (!parsed) return [];
  const out: DailyHealthRow[] = [];
  if (Array.isArray(parsed)) {
    for (const item of parsed) {
      if (item && typeof item === 'object') {
        const n = normalizeHealthRow(item as Record<string, unknown>);
        if (n) out.push(n);
      }
    }
    return out;
  }
  if (typeof parsed !== 'object') return [];
  const obj = parsed as Record<string, unknown>;
  const list = Array.isArray(obj.daily_health)
    ? obj.daily_health
    : Array.isArray(obj.days)
    ? obj.days
    : null;
  if (list) {
    for (const item of list) {
      if (item && typeof item === 'object') {
        const n = normalizeHealthRow(item as Record<string, unknown>);
        if (n) out.push(n);
      }
    }
    return out;
  }
  if (
    typeof obj.date === 'string' &&
    ('sleep_total_min' in obj ||
      'sleep_hours' in obj ||
      'sleep_score' in obj ||
      'hrv_ms' in obj ||
      'hrv_overnight_ms' in obj ||
      'rhr_bpm' in obj ||
      'body_mass_kg' in obj ||
      obj.schema === 'climblog-health-v1')
  ) {
    const n = normalizeHealthRow(obj);
    if (n) out.push(n);
    return out;
  }
  if (obj.data && typeof obj.data === 'object') {
    const metrics = (obj.data as { metrics?: Array<{ name?: string; data?: Array<Record<string, unknown>> }> }).metrics;
    if (Array.isArray(metrics)) {
      const byDay: Record<string, Record<string, unknown>> = {};
      for (const m of metrics) {
        const nm = String(m.name || '').toLowerCase();
        for (const pt of m.data || []) {
          const day = String(pt.date || '').slice(0, 10);
          if (!day) continue;
          const rec = byDay[day] || (byDay[day] = { date: day, sleep_source: 'Health Auto Export' });
          if (nm.includes('sleep')) {
            const deep = flexFloat(pt.deep);
            const rem = flexFloat(pt.rem);
            const core = flexFloat(pt.core);
            const asleep = flexFloat(pt.asleep);
            if (deep !== null) rec.sleep_deep_min = Math.round(deep * 60 * 10) / 10;
            if (rem !== null) rec.sleep_rem_min = Math.round(rem * 60 * 10) / 10;
            if (core !== null) rec.sleep_core_min = Math.round(core * 60 * 10) / 10;
            if (asleep !== null) rec.sleep_total_min = Math.round(asleep * 60 * 10) / 10;
          } else if (nm.includes('heart_rate_variability')) {
            rec.hrv_ms = flexFloat(pt.qty);
          } else if (nm.includes('resting_heart_rate')) {
            rec.rhr_bpm = flexFloat(pt.qty);
          } else if (nm.includes('respiratory_rate')) {
            rec.resp_rate = flexFloat(pt.qty);
          } else if (nm.includes('weight') || nm.includes('body_mass')) {
            rec.body_mass_kg = flexFloat(pt.qty);
          }
        }
      }
      for (const rec of Object.values(byDay)) {
        const n = normalizeHealthRow(rec);
        if (n) out.push(n);
      }
    }
  }
  return out;
}

export function loadOfflineHealth(): Record<string, DailyHealthRow> {
  try {
    const raw = localStorage.getItem(OFFLINE_HEALTH_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, DailyHealthRow>)
      : {};
  } catch {
    return {};
  }
}

export function saveOfflineHealthDays(days: DailyHealthRow[]): Record<string, DailyHealthRow> {
  const map = { ...loadOfflineHealth() };
  for (const d of days) {
    if (!d.date) continue;
    const prev = map[d.date];
    const merged: DailyHealthRow = {
      ...prev,
      ...Object.fromEntries(Object.entries(d).filter(([, v]) => v !== null && v !== undefined)),
    } as DailyHealthRow;
    if (merged.sleep_score === null || merged.sleep_score === undefined) {
      merged.sleep_score = computeClientSleepScore(merged);
    }
    map[d.date] = merged;
  }
  const sortedKeys = Object.keys(map).sort().slice(-120);
  const trimmed: Record<string, DailyHealthRow> = {};
  for (const k of sortedKeys) trimmed[k] = map[k];
  localStorage.setItem(OFFLINE_HEALTH_KEY, JSON.stringify(trimmed));
  void idbSet(OFFLINE_HEALTH_KEY, trimmed);
  return trimmed;
}

export function loadManualHealthDays(): Record<string, ManualHealthRecord> {
  try {
    const raw = localStorage.getItem(OFFLINE_MANUAL_HEALTH_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed)
      ? (parsed as Record<string, ManualHealthRecord>)
      : {};
  } catch {
    return {};
  }
}

export function saveManualHealthMap(map: Record<string, ManualHealthRecord>): void {
  localStorage.setItem(OFFLINE_MANUAL_HEALTH_KEY, JSON.stringify(map));
  void idbSet(OFFLINE_MANUAL_HEALTH_KEY, map);
}

export function recordManualHealthDay(
  input: {
    date: string;
    sleep_total_min?: number | null;
    sleep_score?: number | null;
    hrv_ms?: number | null;
    rhr_bpm?: number | null;
    body_mass_kg?: number | null;
  },
  synced = false
): {
  healthMap: Record<string, DailyHealthRow>;
  manualMap: Record<string, ManualHealthRecord>;
  row: ManualHealthRecord;
} {
  const dateStr = input.date.trim().slice(0, 10);
  const existingHealth = loadOfflineHealth()[dateStr];
  const merged: ManualHealthRecord = {
    date: dateStr,
    sleep_total_min: input.sleep_total_min ?? existingHealth?.sleep_total_min ?? null,
    sleep_deep_min: existingHealth?.sleep_deep_min ?? null,
    sleep_rem_min: existingHealth?.sleep_rem_min ?? null,
    sleep_core_min: existingHealth?.sleep_core_min ?? null,
    sleep_awake_min: existingHealth?.sleep_awake_min ?? null,
    sleep_score: input.sleep_score ?? (input.sleep_total_min != null ? null : existingHealth?.sleep_score ?? null),
    sleep_source: 'Watch Check-In',
    bedtime_local: existingHealth?.bedtime_local ?? null,
    wake_local: existingHealth?.wake_local ?? null,
    hrv_ms: input.hrv_ms ?? existingHealth?.hrv_ms ?? null,
    hrv_overnight_ms: existingHealth?.hrv_overnight_ms ?? null,
    hrv_effective_ms: input.hrv_ms ?? existingHealth?.hrv_overnight_ms ?? existingHealth?.hrv_ms ?? null,
    hrv_60d_avg: existingHealth?.hrv_60d_avg ?? null,
    hrv_60d_low: existingHealth?.hrv_60d_low ?? null,
    hrv_60d_high: existingHealth?.hrv_60d_high ?? null,
    rhr_bpm: input.rhr_bpm ?? existingHealth?.rhr_bpm ?? null,
    rhr_60d_avg: existingHealth?.rhr_60d_avg ?? null,
    rhr_60d_low: existingHealth?.rhr_60d_low ?? null,
    rhr_60d_high: existingHealth?.rhr_60d_high ?? null,
    resp_rate: existingHealth?.resp_rate ?? null,
    body_mass_kg: input.body_mass_kg ?? existingHealth?.body_mass_kg ?? null,
    body_fat_pct: existingHealth?.body_fat_pct ?? null,
    lean_mass_kg: existingHealth?.lean_mass_kg ?? null,
    readiness_score: existingHealth?.readiness_score ?? null,
    synced,
    updated_at: new Date().toISOString(),
  };
  merged.sleep_score = computeClientSleepScore(merged);

  const manualMap = { ...loadManualHealthDays(), [dateStr]: merged };
  const sortedKeys = Object.keys(manualMap).sort().slice(-120);
  const trimmedManual: Record<string, ManualHealthRecord> = {};
  for (const k of sortedKeys) trimmedManual[k] = manualMap[k];
  saveManualHealthMap(trimmedManual);

  const healthMap = saveOfflineHealthDays([merged]);
  return { healthMap, manualMap: trimmedManual, row: merged };
}

export function markAllManualHealthSynced(): Record<string, ManualHealthRecord> {
  const cur = loadManualHealthDays();
  const next: Record<string, ManualHealthRecord> = {};
  for (const [k, v] of Object.entries(cur)) {
    next[k] = { ...v, synced: true };
  }
  saveManualHealthMap(next);
  return next;
}

export async function initPersistentHealth(): Promise<{
  health: Record<string, DailyHealthRow> | null;
  manual: Record<string, ManualHealthRecord> | null;
}> {
  let restoredHealth: Record<string, DailyHealthRow> | null = null;
  let restoredManual: Record<string, ManualHealthRecord> | null = null;

  const current = loadOfflineHealth();
  if (Object.keys(current).length === 0) {
    const backedUp = await idbGet<Record<string, DailyHealthRow>>(OFFLINE_HEALTH_KEY);
    if (backedUp && typeof backedUp === 'object' && Object.keys(backedUp).length > 0) {
      localStorage.setItem(OFFLINE_HEALTH_KEY, JSON.stringify(backedUp));
      restoredHealth = backedUp;
    }
  } else {
    void idbSet(OFFLINE_HEALTH_KEY, current);
  }

  const curManual = loadManualHealthDays();
  if (Object.keys(curManual).length === 0) {
    const backedManual = await idbGet<Record<string, ManualHealthRecord>>(OFFLINE_MANUAL_HEALTH_KEY);
    if (backedManual && typeof backedManual === 'object' && Object.keys(backedManual).length > 0) {
      localStorage.setItem(OFFLINE_MANUAL_HEALTH_KEY, JSON.stringify(backedManual));
      restoredManual = backedManual;
    }
  } else {
    void idbSet(OFFLINE_MANUAL_HEALTH_KEY, curManual);
  }

  return { health: restoredHealth, manual: restoredManual };
}

export function parseJsonLenient(raw: string): unknown {
  let txt = raw.trim();
  while (txt.startsWith('{{') && txt.endsWith('}}')) {
    txt = txt.slice(1, -1).trim();
  }
  txt = txt.replace(/"([A-Za-z0-9_]+)"\s*:\s*(?=[,}])/g, '"$1": null');
  return JSON.parse(txt);
}

export function consumeUrlHealthHash(): DailyHealthRow[] {
  if (typeof window === 'undefined') return [];
  const h = window.location.hash || '';
  if (!h.startsWith('#health=')) return [];
  try {
    const rawParam = h.slice(8).trim();
    let jsonStr = '';
    if (rawParam.startsWith('%7B') || rawParam.startsWith('{') || rawParam.startsWith('[')) {
      jsonStr = decodeURIComponent(rawParam);
    } else {
      const cleanParam = decodeURIComponent(rawParam).replace(/\s+/g, '');
      const b64 = cleanParam.replace(/-/g, '+').replace(/_/g, '/');
      const pad = b64.length % 4 ? '='.repeat(4 - (b64.length % 4)) : '';
      const bin = atob(b64 + pad);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
      jsonStr = new TextDecoder().decode(bytes);
    }
    const parsed = parseJsonLenient(jsonStr);
    const days = parseIncomingHealthPayload(parsed);
    if (days.length > 0) {
      saveOfflineHealthDays(days);
      window.history.replaceState(null, '', window.location.pathname + window.location.search);
    }
    return days;
  } catch {
    return [];
  }
}

export function loadLastVenues(): { indoor: string; outdoor: string } {
  try {
    const raw = localStorage.getItem(LAST_VENUE_KEY);
    if (!raw) return { indoor: '', outdoor: '' };
    const parsed = JSON.parse(raw);
    return {
      indoor: typeof parsed?.indoor === 'string' ? parsed.indoor : '',
      outdoor: typeof parsed?.outdoor === 'string' ? parsed.outdoor : '',
    };
  } catch {
    return { indoor: '', outdoor: '' };
  }
}

export function saveLastVenue(indoor: boolean, name: string): void {
  const trimmed = name.trim();
  if (!trimmed) return;
  const cur = loadLastVenues();
  const next = indoor ? { ...cur, indoor: trimmed } : { ...cur, outdoor: trimmed };
  localStorage.setItem(LAST_VENUE_KEY, JSON.stringify(next));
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
