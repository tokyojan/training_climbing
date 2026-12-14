import type {
  AdaptPreview,
  AppSettings,
  ClimbingSession,
  CoachConversation,
  CoachMemoryItem,
  CoachStatus,
  DailyHealthRow,
  DashboardPayload,
  FingerSession,
  PlannedWeek,
  ProgramPayload,
  ProgramSession,
  ProgramWeek,
  PumpScaleRow,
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
    is_deload: number;
    week_notes?: string;
  }) =>
    requestJson<ProgramWeek>('/api/program/week', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    }),

  adaptProgram: (payload: { model: string; note: string; use_rule_fallback?: boolean }) =>
    requestJson<AdaptPreview>('/api/program/adapt', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ use_rule_fallback: true, ...payload }),
    }),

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
    requestJson<Record<string, unknown>>(`/api/sync?force=${force}`, { method: 'POST' }),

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
};
