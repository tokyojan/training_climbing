export type SessionPillar = 'Endurance' | 'Power Endurance' | 'Strength' | 'Conditioning';

export interface DailyHealthRow {
  date: string;
  sleep_total_min: number | null;
  sleep_deep_min: number | null;
  sleep_rem_min: number | null;
  sleep_core_min: number | null;
  sleep_awake_min: number | null;
  sleep_score: number | null;
  sleep_source: string | null;
  bedtime_local: string | null;
  wake_local: string | null;
  hrv_ms: number | null;
  hrv_overnight_ms: number | null;
  hrv_effective_ms: number | null;
  hrv_60d_avg: number | null;
  hrv_60d_low: number | null;
  hrv_60d_high: number | null;
  rhr_bpm: number | null;
  rhr_60d_avg: number | null;
  rhr_60d_low: number | null;
  rhr_60d_high: number | null;
  resp_rate: number | null;
  body_mass_kg: number | null;
  body_fat_pct: number | null;
  lean_mass_kg: number | null;
  readiness_score: number | null;
  deep_60d_avg?: number | null;
  deep_60d_low?: number | null;
  deep_60d_high?: number | null;
  battery_score?: number;
  battery_systemic?: number;
  battery_forearm?: number;
  battery_finger?: number;
  battery_zone?: 'peak' | 'ready' | 'moderate' | 'recharge';
  checkin_sleep?: SleepFeeling | null;
  checkin_forearm?: ForearmFeeling | null;
  verification_status?: BatteryVerificationStatus;
  verification_label?: string;
}

export type SleepFeeling = 'nok' | 'ok' | 'great';
export type ForearmFeeling = 'sore' | 'normal' | 'fresh';
export type BatteryVerificationStatus =
  | 'aligned_ready'
  | 'masked_fatigue'
  | 'watch_dip_feel_good'
  | 'aligned_strained'
  | 'watch_only'
  | 'subjective_only'
  | 'unverified';

export interface DailyCheckinRow {
  date: string;
  sleep_feeling: SleepFeeling | null;
  forearm_feeling: ForearmFeeling | null;
  notes?: string;
  source?: string;
  updated_at?: string;
}

export interface BatteryTankScore {
  id: 'systemic' | 'forearm' | 'finger';
  label: string;
  score: number;
  recovery_window: string;
  detail: string;
}

export interface BatteryPlanMatch {
  status: 'green' | 'modify' | 'swap';
  session_label: string;
  advice: string;
}

export interface DailyBatteryDayPoint {
  date: string;
  score: number;
  morning_score: number;
  evening_score: number;
  overnight_recharge_pct: number;
  workout_drain_pct: number;
  systemic: number;
  forearm: number;
  finger: number;
  compound_overload?: boolean;
  overload_label?: string | null;
  sys_exertion_drain?: number;
  cns_carryover?: number;
  zone: 'peak' | 'ready' | 'moderate' | 'recharge';
  zone_label: string;
  zone_color: 'green' | 'emerald' | 'amber' | 'red';
  limiting_tank: 'systemic' | 'forearm' | 'finger';
  limiting_label: string;
  limiting_score: number;
  confidence: 'exact_watch' | 'estimated';
  acwr: number;
  has_workout: boolean;
  watch_sys_raw: number | null;
  checkin_sleep: SleepFeeling | null;
  checkin_forearm: ForearmFeeling | null;
  checkin_source: string | null;
  verification_status: BatteryVerificationStatus;
  verification_label: string;
  verification_detail: string;
}

export interface DailyBatteryToday extends DailyBatteryDayPoint {
  latest_watch_date: string | null;
  days_since_watch: number | null;
  tanks: BatteryTankScore[];
  plan_match: BatteryPlanMatch;
  checkin_today: {
    date: string;
    sleep_feeling: SleepFeeling | null;
    forearm_feeling: ForearmFeeling | null;
  };
  latest_verified: DailyBatteryDayPoint | null;
  verified_counts_30d: Record<
    'aligned_ready' | 'masked_fatigue' | 'watch_dip_feel_good' | 'aligned_strained',
    number
  >;
}

export interface DailyBatteryPayload {
  today: DailyBatteryToday;
  recent_days: DailyBatteryDayPoint[];
  recent_checkins?: Array<{
    date: string;
    sleep_feeling: SleepFeeling | null;
    forearm_feeling: ForearmFeeling | null;
    verification_status?: BatteryVerificationStatus;
    verification_label?: string;
  }>;
  methodology_short: string;
}

export interface FingerSession {
  external_id: string;
  date: string;
  week_code: string | null;
  source: string;
  protocol_type: string;
  grip_type: string | null;
  edge_mm: number | null;
  sets: number | null;
  reps: number | null;
  weight_kg: number | null;
  hold_sec: number | null;
  rest_sec: number | null;
  rir_left: number | null;
  rir_right: number | null;
  feeling_strong: number | null;
  sleep_ok: number | null;
  watch_sleep_score: number | null;
  watch_sleep_min?: number | null;
  watch_hrv_ms?: number | null;
  watch_rhr_bpm?: number | null;
  watch_readiness_score?: number | null;
  is_deload: number;
  warmup_ok: number;
  adherence_status: string | null;
  completed: number;
  raw_notes: string | null;
  body_mass_kg: number;
  effective_load_kg: number | null;
  pct_bw: number | null;
}

export interface WatchWorkout {
  external_id: string;
  date: string;
  start_time: string;
  activity_type: string;
  duration_min: number | null;
  active_kcal: number | null;
  hr_avg: number | null;
  hr_min: number | null;
  hr_max: number | null;
  temp_c: number | null;
  humidity_pct: number | null;
  timezone: string | null;
  indoor: number | null;
  hr_sample_count?: number | null;
  hr_start_delay_min?: number | null;
  hr_coverage_pct?: number | null;
  hr_max_gap_min?: number | null;
  hr_quality?: 'good' | 'partial' | 'poor' | 'missing' | null;
}

export interface ClimbingSetLog {
  set_num: number;
  grade: string;
  secondary_grade?: string;
  outcome: string;
  duration_min?: number | null;
  max_hold?: number | null;
  moves?: number | null;
  tries?: number | null;
  comment: string;
}

export interface ClimbingSession {
  external_id: string;
  date: string;
  week_code: string | null;
  weekday: string | null;
  source: string;
  session_type: SessionPillar | string | null;
  drill_type: string | null;
  rope_mode: string | null;
  wall_angle: string | null;
  session_ending: string | null;
  category: string;
  location_style: string | null;
  duration_min: number | null;
  rpe: number | null;
  peak_pump: number | null;
  feeling_strong: number | null;
  sleep_ok: number | null;
  watch_sleep_score: number | null;
  watch_sleep_min?: number | null;
  watch_hrv_ms?: number | null;
  watch_rhr_bpm?: number | null;
  watch_readiness_score?: number | null;
  is_deload: number;
  warmup_ok: number;
  technique_cue: string | null;
  sets_count: number | null;
  rest_min: number | null;
  adherence_status: string | null;
  deviation_reason: string | null;
  arc_minutes: number | null;
  green_circuit_max_hold: number | null;
  grades_summary: string | null;
  set_logs?: ClimbingSetLog[];
  raw_notes: string;
  watch_segments?: WatchWorkout[];
  watch_duration_min?: number | null;
  watch_hr_avg?: number | null;
  watch_hr_drift?: number | null;
  watch_hr_quality?: 'good' | 'partial' | 'poor' | 'missing' | null;
  watch_hr_warning?: string | null;
}

export interface PriorityStackItem {
  tier: 'P1' | 'P2' | 'P3';
  role: string;
  label: string;
  detail: string;
  urgent?: boolean;
  drill_id?: string | null;
}

export interface ConditioningAddon {
  drill_id: string;
  label: string;
  duration_min: string;
  reason: string;
}

export interface TravelEquipment {
  portable_finger_block: boolean;
  boulder_wall: boolean;
  moonboard_or_system_board: boolean;
  rope_lead_or_tr: boolean;
  auto_belay: boolean;
  spray_wall: boolean;
  pullup_bar_or_hangboard: boolean;
}

export interface TravelModeConfig {
  enabled: boolean;
  destination: string;
  international_arrival_date: string | null;
  timezone_shift_hours: number;
  equipment: TravelEquipment;
}

export interface JetLagStatus {
  active: boolean;
  arrival_date: string | null;
  day_index: number | null;
  days_remaining: number;
  phase: 'none' | 'acute' | 'realigning';
  source: string | null;
  summary: string;
  guidance: string;
}

export interface FingerPriorityStatus {
  status: 'on_track' | 'due_soon' | 'overdue';
  last_direct_date: string | null;
  days_since_direct: number | null;
  last_substitute_date: string | null;
  last_substitute_drill: string | null;
  days_since_substitute: number | null;
  effective_days_since: number | null;
  headline: string;
  action: string;
}

export interface TravelSwapOption {
  id: string;
  label: string;
  session_type: SessionPillar;
  drill_type: string;
  rope_mode: string;
  dose_summary: string;
  why_it_fits: string;
  preserves_finger_stimulus: boolean;
}

export interface TrainingPrioritiesPayload {
  jetlag_status: JetLagStatus;
  finger_priority: FingerPriorityStatus;
  travel_mode: TravelModeConfig;
  travel_swaps_by_session: Record<string, TravelSwapOption[]>;
}

export interface ClimbingHolidayConfig {
  thecrag_url: string;
  location: string;
  start_date: string;
  end_date: string;
  climbing_rhythm?: 'two_on_one_off' | 'every_day_light' | 'one_on_one_off' | 'ai_paces';
  stay_days?: number | null;
  effective_climbing_days: number;
  jetlag_on_arrival: boolean;
  target_onsight_grade: string;
  target_redpoint_grade: string;
  route_styles: string[];
  trip_focus: 'onsight_volume' | 'balanced' | 'redpoint_project';
  climate_conditions: 'hot_humid' | 'mild' | 'cool_crisp';
  has_portable_block: boolean;
  extra_notes: string;
  last_conversation_id?: number | null;
}

export interface CragPreview {
  valid_url: boolean;
  url: string;
  country: string;
  area: string;
  breadcrumb: string;
  page_title?: string;
  meta_description?: string;
  fetched_live?: boolean;
}

export interface HolidayPayload {
  config: ClimbingHolidayConfig;
  crag_preview: CragPreview;
  latest_report: CoachConversation | null;
}

export interface ProgramSession {
  id: string;
  week_code: string;
  weekday: string;
  iso_weekday: number;
  date: string;
  is_deload: number;
  session_type: SessionPillar;
  drill_type: string;
  rope_mode: string | null;
  target_dose: string | null;
  prescription_summary: string;
  stop_rule: string | null;
  technique_cue: string | null;
  include_finger: number;
  finger_prescription: string | null;
  finger_protocol: string | null;
  finger_edge_mm: number | null;
  finger_sets: number | null;
  finger_reps: number | null;
  finger_weight_kg: number | null;
  status: string;
  updated_by?: string;
  updated_at?: string;
  change_type?: 'updated' | 'unchanged' | 'new';
  previous_summary?: string | null;
  priority_stack?: PriorityStackItem[];
  conditioning_addon?: ConditioningAddon;
  travel_swaps?: TravelSwapOption[];
}

export interface ProgramWeek {
  week_code: string;
  date_range: string;
  start_date: string;
  phase_label: string;
  is_deload: number;
  week_notes: string;
  sessions: ProgramSession[];
  actual_climbing?: ClimbingSession[];
  actual_finger?: FingerSession[];
  changed?: boolean;
}

export interface TodaySuggestion {
  target_date: string;
  week_code: string;
  is_deload_week: boolean;
  exact_match: ProgramSession | null;
  next_upcoming: ProgramSession | null;
  this_week_sessions: ProgramSession[];
}

export interface WatchSyncReminder {
  needs_update: boolean;
  latest_watch_date: string | null;
  days_since_sync: number | null;
  workouts_missing_watch: number;
  unmatched_climbing_count: number;
  unmatched_finger_count: number;
  unmatched_dates: string[];
  title: string;
  reason: string;
  how_to_steps: string[];
}

export interface ProgramPayload {
  current_week_code: string;
  days_to_goal: number | null;
  goal_date: string | null;
  goal_label: string;
  weeks: ProgramWeek[];
  today_suggestion: TodaySuggestion;
  revisions: Array<{
    id: number;
    created_at: string;
    model_used: string | null;
    summary: string;
  }>;
  watch_reminder?: WatchSyncReminder;
  travel_mode?: TravelModeConfig;
  jetlag_status?: JetLagStatus;
  finger_priority?: FingerPriorityStatus;
  travel_swaps_by_session?: Record<string, TravelSwapOption[]>;
  climbing_holiday?: ClimbingHolidayConfig;
}

export interface AdaptPreview {
  model_used: string;
  used_llm: boolean;
  source_conversation_id?: number | null;
  duration_sec?: number;
  insights_markdown: string;
  proposed_weeks: ProgramWeek[];
}

export interface PlannedWeek {
  week_code: string;
  date_range: string;
  start_date: string;
  tuesday_plan: string;
  thursday_plan: string;
  weekend_plan: string;
  actual_climbing?: Array<{
    date: string;
    weekday: string;
    session_type?: string;
    drill_type?: string;
    rope_mode?: string;
    category: string;
    rpe: number | null;
    peak_pump: number | null;
    feeling_strong?: number | null;
    sleep_ok?: number | null;
    watch_sleep_score?: number | null;
    watch_hrv_ms?: number | null;
    arc_minutes: number | null;
    grades_summary?: string | null;
    set_logs?: ClimbingSetLog[];
    raw_notes: string;
  }>;
  actual_finger?: Array<{
    date: string;
    protocol_type: string;
    edge_mm: number | null;
    weight_kg: number | null;
    pct_bw: number | null;
    sets: number | null;
    reps: number | null;
    feeling_strong?: number | null;
    sleep_ok?: number | null;
    watch_sleep_score?: number | null;
    watch_hrv_ms?: number | null;
  }>;
}

export interface PumpScaleRow {
  level: number;
  meaning: string;
  description: string;
}

export interface CoachMemoryItem {
  id: number;
  category: string;
  content: string;
  created_at: string;
}

export interface RecoverySignalCard {
  id: string;
  title: string;
  status: 'good' | 'caution' | 'alert';
  value: string;
  baseline: string;
  delta: string;
  detail: string;
}

export interface RecoveryNightWorkout {
  session_type: string | null;
  drill_type: string | null;
  rope_mode: string | null;
  feeling_strong: number | null;
  rpe: number | null;
  peak_pump: number | null;
  watch_hr_avg: number | null;
  finger_summary: string | null;
}

export interface RecoveryNightRow {
  date: string;
  sleep_score: number | null;
  sleep_total_min: number | null;
  sleep_deep_min: number | null;
  sleep_rem_min: number | null;
  sleep_core_min: number | null;
  sleep_awake_min: number | null;
  deep_pct: number | null;
  rem_pct: number | null;
  core_pct: number | null;
  bedtime_local: string | null;
  wake_local: string | null;
  hrv_ms: number | null;
  hrv_delta_prev: number | null;
  hrv_status: 'good' | 'caution' | 'low';
  rhr_bpm: number | null;
  rhr_status: 'good' | 'high';
  resp_rate: number | null;
  workout: RecoveryNightWorkout | null;
  battery_score?: number;
  checkin_sleep?: SleepFeeling | null;
  checkin_forearm?: ForearmFeeling | null;
  verification_status?: BatteryVerificationStatus;
  verification_label?: string;
}

export interface RecoveryInsights {
  has_data: boolean;
  latest_date: string | null;
  verdict_level: 'green' | 'amber' | 'red';
  verdict_badge: string;
  headline: string;
  summary: string;
  mismatch_alert: string | null;
  systemic: { score: number; status: string; detail: string };
  local: { score: number; status: string; detail: string };
  signals: RecoverySignalCard[];
  recent_nights: RecoveryNightRow[];
}

export interface DashboardPayload {
  kpis: {
    current_week_code: string;
    days_to_goal: number | null;
    goal_date: string | null;
    goal_label: string;
    latest_body_mass_kg: number | null;
    avg_feeling_strong: number | null;
    pillar_counts: Record<SessionPillar, number>;
    latest_10mm_pickup: FingerSession | null;
    best_10mm_pickup: FingerSession | null;
    best_8mm_pickup: FingerSession | null;
    best_one_arm: FingerSession | null;
    total_finger_sessions: number;
    total_climbing_sessions: number;
    total_watch_climbing_workouts: number;
  };
  alerts: Array<{ level: string; title: string; detail: string }>;
  watch_reminder?: WatchSyncReminder;
  travel_mode?: TravelModeConfig;
  jetlag_status?: JetLagStatus;
  finger_priority?: FingerPriorityStatus;
  travel_swaps_by_session?: Record<string, TravelSwapOption[]>;
  climbing_holiday?: ClimbingHolidayConfig;
  health: {
    series: DailyHealthRow[];
    latest: DailyHealthRow | null;
    baselines: Record<string, number | null>;
    latest_date: string | null;
    days_since_sync: number | null;
  };
  recovery_insights?: RecoveryInsights;
  daily_battery?: DailyBatteryPayload;
  weekly: {
    current_week_code: string;
    days_to_goal: number | null;
    goal_date: string | null;
    goal_label: string;
    weekly_rollups: Array<{
      week_code: string;
      climbing_count: number;
      finger_count: number;
      arc_minutes: number;
      avg_rpe: number | null;
      max_pump: number | null;
      avg_feeling_strong: number | null;
      endurance_count: number;
      power_endurance_count: number;
      strength_count: number;
      conditioning_count?: number;
      is_deload: number;
      peak_pickup_kg: number | null;
      peak_pickup_pct_bw: number | null;
    }>;
    plan_vs_actual: PlannedWeek[];
  };
  today_suggestion: TodaySuggestion;
  recent_climbing: ClimbingSession[];
  recent_finger: FingerSession[];
  pump_scale: PumpScaleRow[];
  memories: CoachMemoryItem[];
}

export interface CoachModelOption {
  id: string;
  label: string;
  description: string;
  cli_model: string;
  effort: string;
}

export interface CoachModeOption {
  id: string;
  label: string;
  prompt: string;
}

export interface CoachStatus {
  agy_found: boolean;
  agy_path: string | null;
  authenticated: boolean;
  auth_detail?: string;
  available_models_raw: string;
  quota_lines?: string[];
  models: CoachModelOption[];
  modes: CoachModeOption[];
  setup_commands?: string[];
  message: string;
  watch_reminder?: WatchSyncReminder;
}

export interface StreamProgressState {
  stage: 'preparing' | 'launching' | 'thinking' | 'streaming';
  message: string;
  elapsed_sec: number;
  chars_received: number;
  streamed_text: string;
}

export interface CoachConversation {
  id: number;
  created_at: string;
  model_requested: string;
  model_resolved: string | null;
  mode: string;
  prompt_question: string | null;
  response_markdown: string;
  duration_sec: number | null;
}

export interface AppSettings {
  inbox_dir: string;
  icloud_inbox_dir: string;
  model_slug_carbon_high: string;
  model_slug_neon: string;
}

export interface SyncStatus {
  inbox_dir: string;
  icloud_inbox_dir: string;
  icloud_active: boolean;
  shared_bundle_path: string;
  auto_watch_interval_sec: number;
  last_ingested_at: string;
  last_ingested_summary: Array<{ file: string; summary: string }>;
}
