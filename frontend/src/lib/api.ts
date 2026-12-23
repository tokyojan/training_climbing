import type {
  AdaptPreview,
  AppSettings,
  ClimbingHolidayConfig,
  ClimbingSession,
  CoachConversation,
  CoachMemoryItem,
  CoachStatus,
  CragPreview,
  DailyBatteryPayload,
  DailyCheckinRow,
  DailyHealthRow,
  DashboardPayload,
  FingerSession,
  HolidayPayload,
  PlannedWeek,
  ProgramPayload,
  ProgramSession,
  ProgramWeek,
  PumpScaleRow,
  SyncStatus,
  TrainingPrioritiesPayload,
  TravelModeConfig,
  WatchWorkout,
} from '../types';

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const res = await fetch(url, init);
  if (!res.ok) {
    let detail = res.statusText;
    try {
      const body = await res.json();
      detail = body.detail || JSON.stringify(body);
    } catch {
      // ignore
    }
    throw new Error(detail || `HTTP ${res.status}`);
  }
  return res.json() as Promise<T>;
}

export interface SseProgressEvent {
  type: string;
  stage?: 'preparing' | 'launching' | 'thinking' | 'streaming';
  message?: string;
  delta?: string;
  elapsed_sec?: number;
  chars_received?: number;
  payload?: unknown;
}

async function streamRequest<TPayload>(
  url: string,
  body: unknown,
  onProgress: (ev: SseProgressEvent) => void,
  signal?: AbortSignal
): Promise<TPayload> {
  const res = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal,
  });

  if (!res.ok) {
    let detail = res.statusText;
    try {
      const errBody = await res.json();
      detail = errBody.detail || JSON.stringify(errBody);
    } catch {
      // ignore
    }
    throw new Error(detail || `HTTP ${res.status}`);
  }

  if (!res.body) {
    throw new Error('Streaming response body unavailable.');
  }

  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buffer = '';
  let finalPayload: TPayload | undefined;

  const processFrame = (frame: string) => {
    for (const rawLine of frame.split('\n')) {
      const line = rawLine.trim();
      if (!line.startsWith('data:')) continue;
      const jsonStr = line.slice(5).trim();
      if (!jsonStr) continue;
      const ev = JSON.parse(jsonStr) as SseProgressEvent;
      if (ev.type === 'error') {
        throw new Error(ev.message || 'AI Coach stream failed.');
      }
      if (ev.type === 'done') {
        finalPayload = ev.payload as TPayload;
      } else {
        onProgress(ev);
      }
    }
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true }).replace(/\r\n/g, '\n');
    const frames = buffer.split('\n\n');
    buffer = frames.pop() ?? '';
    for (const frame of frames) {
      if (frame.trim()) processFrame(frame);
    }
  }

  buffer += decoder.decode().replace(/\r\n/g, '\n');
  if (buffer.trim()) {
    for (const frame of buffer.split('\n\n')) {
      if (frame.trim()) processFrame(frame);
    }
  }

  if (finalPayload === undefined) {
    throw new Error('Stream ended before receiving final result.');
  }
  return finalPayload;
}

export const api = {
  getDashboard: () => requestJson<DashboardPayload>('/api/dashboard'),

  getHealthTrends: () =>
    requestJson<{
      series: DailyHealthRow[];
      latest: DailyHealthRow | null;
      baselines: Record<string, number | null>;
      latest_date: string | null;
      days_since_sync: number | null;
    }>('/api/health/trends'),

  getFinger: () => requestJson<{ sessions: FingerSession[] }>('/api/finger'),

  createFinger: (payload: Record<string, unknown>) =>
    requestJson<{ saved: number; external_id: string }>('/api/finger', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),

  getClimbing: () =>
    requestJson<{
      sessions: ClimbingSession[];
      climbing_workouts: WatchWorkout[];
      green_circuit_trend: Array<{
        date: string;
        week_code: string;
        max_hold: number;
        rpe: number | null;
        peak_pump: number | null;
      }>;
      schedule: PlannedWeek[];
      pump_scale: PumpScaleRow[];
    }>('/api/climbing'),

  createClimbing: (payload: Record<string, unknown>) =>
    requestJson<{ saved: number; external_id: string }>('/api/climbing', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),

  deletePwaEntry: (entryId: string) =>
    requestJson<{ finger_deleted: number; climbing_deleted: number }>(
      `/api/pwa-entry/${encodeURIComponent(entryId)}`,
      { method: 'DELETE' }
    ),

  getProgram: (date?: string) =>
    requestJson<ProgramPayload>(date ? `/api/program?date=${encodeURIComponent(date)}` : '/api/program'),

  updateProgramSession: (sessionId: string, payload: Partial<ProgramSession>) =>
    requestJson<ProgramSession>(`/api/program/session/${encodeURIComponent(sessionId)}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),

  upsertProgramWeek: (payload: {
    week_code: string;
    date_range?: string;
    start_date?: string;
    phase_label?: string;
    is_deload?: number;
    week_notes?: string;
  }) =>
    requestJson<ProgramWeek>('/api/program/week', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),

  adaptProgram: (payload: {
    model: string;
    note: string;
    conversation_id?: number | null;
    report_markdown?: string;
    use_rule_fallback?: boolean;
  }) =>
    requestJson<AdaptPreview>('/api/program/adapt', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ use_rule_fallback: true, ...payload }),
    }),

  adaptProgramStream: (
    payload: {
      model: string;
      note: string;
      conversation_id?: number | null;
      report_markdown?: string;
      use_rule_fallback?: boolean;
    },
    onProgress: (ev: SseProgressEvent) => void,
    signal?: AbortSignal
  ) =>
    streamRequest<AdaptPreview>(
      '/api/program/adapt/stream',
      { use_rule_fallback: true, ...payload },
      onProgress,
      signal
    ),

  applyProgramAdaptation: (payload: {
    proposed_weeks: ProgramWeek[];
    summary: string;
    model_used: string;
  }) =>
    requestJson<{ weeks_updated: number; sessions_updated: number }>('/api/program/apply', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),

  undoProgramAdaptation: () =>
    requestJson<{ restored: boolean; restored_from?: string; summary?: string; message?: string }>(
      '/api/program/undo',
      { method: 'POST' }
    ),

  runSync: (force = false) =>
    requestJson<{
      files_processed: number;
      climbing_upserted: number;
      finger_upserted: number;
      health_days_upserted?: number;
      workouts_upserted?: number;
      errors?: string[];
    }>(`/api/sync?force=${force}`, { method: 'POST' }),

  ingestHealth: (payload: Record<string, unknown>) =>
    requestJson<{ health_days_upserted: number; workouts_upserted: number }>('/api/health/ingest', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),

  getCheckins: () => requestJson<{ checkins: DailyCheckinRow[] }>('/api/checkins'),

  saveCheckin: (payload: {
    date: string;
    sleep_feeling?: string | null;
    forearm_feeling?: string | null;
    notes?: string;
  }) =>
    requestJson<{
      saved: boolean;
      checkin: DailyCheckinRow | null;
      daily_battery: DailyBatteryPayload;
    }>('/api/checkins', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),

  getSyncBundle: () =>
    requestJson<{
      schema: string;
      exported_at: string;
      weeks: ProgramWeek[];
      daily_health: DailyHealthRow[];
      daily_checkins?: DailyCheckinRow[];
      daily_battery?: DailyBatteryPayload;
      travel_mode?: TravelModeConfig;
    }>('/api/sync/bundle'),

  syncAppleNotes: () =>
    requestJson<{
      pulled: string[];
      climbing_upserted: number;
      finger_upserted: number;
      schedule_upserted: number;
    }>('/api/sync/apple-notes', { method: 'POST' }),

  uploadFiles: async (files: FileList | File[]) => {
    const form = new FormData();
    Array.from(files).forEach((f) => form.append('files', f));
    return requestJson<{ uploaded: string[]; sync_result: Record<string, unknown> }>(
      '/api/sync/upload',
      { method: 'POST', body: form }
    );
  },

  getCoachStatus: () => requestJson<CoachStatus>('/api/coach/status'),
  loginCoach: () => requestJson<{ started: boolean; message: string }>('/api/coach/login', { method: 'POST' }),
  getCoachContext: () => requestJson<{ context_markdown: string }>('/api/coach/context'),
  getCoachHistory: () => requestJson<{ conversations: CoachConversation[] }>('/api/coach/history'),

  askCoach: (payload: { model: string; mode: string; question: string }) =>
    requestJson<CoachConversation>('/api/coach/ask', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),

  askCoachStream: (
    payload: { model: string; mode: string; question: string },
    onProgress: (ev: SseProgressEvent) => void,
    signal?: AbortSignal
  ) => streamRequest<CoachConversation>('/api/coach/ask/stream', payload, onProgress, signal),

  getMemory: () => requestJson<{ memories: CoachMemoryItem[] }>('/api/coach/memory'),
  addMemory: (category: string, content: string) =>
    requestJson<CoachMemoryItem>('/api/coach/memory', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ category, content }),
    }),
  deleteMemory: (id: number) =>
    requestJson<{ deleted: boolean }>(`/api/coach/memory/${id}`, { method: 'DELETE' }),

  getSettings: () => requestJson<AppSettings>('/api/settings'),
  updateSettings: (payload: Partial<AppSettings>) =>
    requestJson<AppSettings>('/api/settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),

  saveSessionBatch: (entries: Array<Record<string, unknown>>) =>
    requestJson<{ saved_finger: number; saved_climbing: number; external_ids: string[] }>(
      '/api/session-batch',
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ entries }),
      }
    ),

  getTravelMode: () => requestJson<TrainingPrioritiesPayload>('/api/travel-mode'),
  updateTravelMode: (payload: Partial<TravelModeConfig>) =>
    requestJson<TrainingPrioritiesPayload>('/api/travel-mode', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),

  getHoliday: () => requestJson<HolidayPayload>('/api/holiday'),
  saveHoliday: (payload: Partial<ClimbingHolidayConfig>) =>
    requestJson<{ config: ClimbingHolidayConfig; crag_preview: CragPreview }>('/api/holiday', {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),
  previewHolidayPlan: (payload: Partial<ClimbingHolidayConfig>) =>
    requestJson<AdaptPreview>('/api/holiday/preview-plan', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),
  applyHolidayPlan: (payload: {
    holiday_config: Partial<ClimbingHolidayConfig>;
    proposed_weeks?: ProgramWeek[];
  }) =>
    requestJson<{
      applied_weeks: number;
      applied_sessions: number;
      preserved_logged_sessions: number;
      summary: string;
    }>('/api/holiday/apply-plan', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),
  analyzeHolidayStream: (
    payload: Partial<ClimbingHolidayConfig> & { model: string },
    onProgress: (ev: SseProgressEvent) => void,
    signal?: AbortSignal
  ) =>
    streamRequest<CoachConversation & { crag_preview?: CragPreview }>(
      '/api/holiday/analyze/stream',
      payload,
      onProgress,
      signal
    ),

  getSyncStatus: () => requestJson<SyncStatus>('/api/sync/status'),
};
