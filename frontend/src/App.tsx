import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Activity,
  Brain,
  Calendar,
  Dumbbell,
  FolderSync,
  Loader2,
  Moon,
  Mountain,
  Smartphone,
} from 'lucide-react';
import { api } from './lib/api';
import type {
  ClimbingSession,
  DashboardPayload,
  FingerSession,
  PlannedWeek,
  ProgramSession,
  PumpScaleRow,
  SyncStatus,
  WatchWorkout,
} from './types';
import { DashboardView } from './components/DashboardView';
import { ProgramView } from './components/ProgramView';
import { FingerView } from './components/FingerView';
import { ClimbingView } from './components/ClimbingView';
import { CoachView } from './components/CoachView';
import { MobileLoggerPWA } from './components/MobileLoggerPWA';
import { SyncModal } from './components/SyncModal';

type NavTab = 'overview' | 'program' | 'coach' | 'finger' | 'climbing' | 'logger';

export const App: React.FC = () => {
  const isStandalonePwa = import.meta.env.VITE_STANDALONE_PWA === 'true';

  const [tab, setTab] = useState<NavTab>(() => {
    if (typeof window !== 'undefined' && window.location.pathname.includes('/logger')) {
      return 'logger';
    }
    return 'overview';
  });

  const [dashboard, setDashboard] = useState<DashboardPayload | null>(null);
  const [fingerSessions, setFingerSessions] = useState<FingerSession[]>([]);
  const [climbingData, setClimbingData] = useState<{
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
  } | null>(null);

  const [preselectedSession, setPreselectedSession] = useState<ProgramSession | null>(null);
  const [loading, setLoading] = useState(!isStandalonePwa);
  const [error, setError] = useState<string | null>(null);
  const [syncOpen, setSyncOpen] = useState(false);
  const [syncStatus, setSyncStatus] = useState<SyncStatus | null>(null);
  const lastIngestedRef = useRef<string>('');

  const refreshAll = useCallback(
    async (silent = false) => {
      if (isStandalonePwa) return;
      if (!silent) setLoading(true);
      setError(null);
      try {
        const [dash, fin, clm, st] = await Promise.all([
          api.getDashboard(),
          api.getFinger(),
          api.getClimbing(),
          api.getSyncStatus().catch(() => null),
        ]);
        setDashboard(dash);
        setFingerSessions(fin.sessions);
        setClimbingData(clm);
        if (st) {
          setSyncStatus(st);
          lastIngestedRef.current = st.last_ingested_at || '';
        }
      } catch (e) {
        if (!silent) setError(e instanceof Error ? e.message : String(e));
      } finally {
        if (!silent) setLoading(false);
      }
    },
    [isStandalonePwa]
  );

  useEffect(() => {
    void refreshAll(false);
  }, [refreshAll]);

  useEffect(() => {
    if (isStandalonePwa) return;
    const pollSync = async () => {
      try {
        const st = await api.getSyncStatus();
        setSyncStatus(st);
        if (st.last_ingested_at && st.last_ingested_at !== lastIngestedRef.current) {
          lastIngestedRef.current = st.last_ingested_at;
          await refreshAll(true);
        }
      } catch {
        // ignore transient polling failure
      }
    };
    const timer = window.setInterval(() => void pollSync(), 12000);
    const onFocus = () => void pollSync();
    window.addEventListener('focus', onFocus);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener('focus', onFocus);
    };
  }, [isStandalonePwa, refreshAll]);

  if (isStandalonePwa) {
    return (
      <div className="pwa-safe-container bg-[#0b0f17]">
        <MobileLoggerPWA isStandalonePwa={true} />
      </div>
    );
  }

  return (
    <div className="min-h-screen bg-[#0b0f17] text-slate-100">
      <header className="sticky top-0 z-30 border-b border-slate-800/80 bg-[#0b0f17]/90 backdrop-blur-md">
        <div className="mx-auto flex max-w-7xl flex-wrap items-center justify-between gap-3 px-4 py-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-500/15 text-emerald-400">
              <Mountain className="h-5 w-5" />
            </div>
            <div>
              <div className="text-sm font-bold tracking-tight text-white">
                Climbing & Finger AI Coach
              </div>
              <div className="text-[11px] text-slate-400">
                Dynamic Program + Conditioning + Gemini 4 Carbon / Neon
              </div>
            </div>
          </div>

          <nav className="flex flex-wrap items-center gap-1 rounded-xl border border-slate-800 bg-slate-900/80 p-1 text-xs">
            {[
              { id: 'overview', label: 'Overview', icon: Activity },
              { id: 'program', label: 'My Program', icon: Calendar },
              { id: 'coach', label: 'AI Coach', icon: Brain },
              { id: 'finger', label: 'Finger Lab', icon: Dumbbell },
              { id: 'climbing', label: 'Climbing', icon: Mountain },
              { id: 'logger', label: 'Log Session', icon: Smartphone },
            ].map((item) => {
              const Icon = item.icon;
              return (
                <button
                  key={item.id}
                  onClick={() => setTab(item.id as NavTab)}
                  className={`flex items-center gap-1.5 rounded-lg px-3 py-1.5 font-medium transition ${
                    tab === item.id
                      ? 'bg-emerald-500/20 text-emerald-300'
                      : 'text-slate-400 hover:text-white'
                  }`}
                >
                  <Icon className="h-3.5 w-3.5" />
                  {item.label}
                </button>
              );
            })}
          </nav>

          <div className="flex items-center gap-2">
            {dashboard?.watch_reminder?.needs_update && (
              <button
                type="button"
                onClick={() => setSyncOpen(true)}
                title={dashboard.watch_reminder.reason}
                className="flex items-center gap-1.5 rounded-xl border border-amber-500/40 bg-amber-500/15 px-2.5 py-1.5 text-[11px] font-semibold text-amber-200 hover:bg-amber-500/25"
              >
                <Moon className="h-3.5 w-3.5 text-amber-400" />
                {dashboard.watch_reminder.workouts_missing_watch > 0
                  ? `Watch Update (${dashboard.watch_reminder.workouts_missing_watch})`
                  : `Watch Update (${dashboard.watch_reminder.days_since_sync ?? '?'}d)`}
              </button>
            )}
            {syncStatus?.icloud_active && (
              <span
                title={`Watching ${syncStatus.icloud_inbox_dir} every ${syncStatus.auto_watch_interval_sec}s`}
                className="hidden items-center gap-1.5 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-2.5 py-1.5 text-[11px] font-medium text-emerald-300 sm:flex"
              >
                <span className="h-1.5 w-1.5 animate-pulse rounded-full bg-emerald-400" />
                iCloud Auto-Sync
              </span>
            )}
            <button
              onClick={() => setSyncOpen(true)}
              className="flex items-center gap-1.5 rounded-xl border border-slate-700 bg-slate-800 px-3 py-1.5 text-xs font-semibold text-slate-100 hover:bg-slate-700"
            >
              <FolderSync className="h-3.5 w-3.5 text-emerald-400" />
              Sync / Inbox
            </button>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl px-4 py-6">
        {loading && !dashboard ? (
          <div className="flex h-64 flex-col items-center justify-center gap-3 text-slate-400">
            <Loader2 className="h-7 w-7 animate-spin text-emerald-400" />
            <span className="text-sm">Loading training logs & Apple Watch baseline...</span>
          </div>
        ) : error ? (
          <div className="rounded-2xl border border-rose-500/30 bg-rose-500/10 p-6 text-sm text-rose-200">
            Failed to connect to local FastAPI backend: {error}
          </div>
        ) : (
          <>
            {tab === 'overview' && dashboard && (
              <DashboardView
                data={dashboard}
                onGoToCoach={() => setTab('coach')}
                onGoToProgram={() => setTab('program')}
                onOpenSync={() => setSyncOpen(true)}
                onRefresh={() => refreshAll(true)}
                onLogSession={(ps) => {
                  setPreselectedSession(ps);
                  setTab('logger');
                }}
              />
            )}
            {tab === 'program' && (
              <ProgramView
                onLogSession={(ps) => {
                  setPreselectedSession(ps);
                  setTab('logger');
                }}
                onOpenSync={() => setSyncOpen(true)}
                onOpenOverview={() => setTab('overview')}
                onProgramUpdated={() => void refreshAll(true)}
              />
            )}
            {tab === 'coach' && (
              <CoachView
                onOpenSync={() => setSyncOpen(true)}
                onGoToProgram={() => setTab('program')}
                onProgramUpdated={() => void refreshAll(true)}
              />
            )}
            {tab === 'finger' && <FingerView sessions={fingerSessions} />}
            {tab === 'climbing' && climbingData && (
              <ClimbingView
                sessions={climbingData.sessions}
                climbingWorkouts={climbingData.climbing_workouts}
                greenCircuit={climbingData.green_circuit_trend}
                schedule={climbingData.schedule}
                pumpScale={climbingData.pump_scale}
              />
            )}
            {tab === 'logger' && (
              <MobileLoggerPWA
                isStandalonePwa={false}
                onDirectSaved={refreshAll}
                preselectedProgramSession={preselectedSession}
              />
            )}
          </>
        )}
      </main>

      <SyncModal open={syncOpen} onClose={() => setSyncOpen(false)} onSynced={refreshAll} />
    </div>
  );
};

export default App;
