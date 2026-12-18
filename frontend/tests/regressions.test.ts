import assert from 'node:assert/strict';
import { beforeEach, describe, it } from 'node:test';
import {
  applyDoDifferentForTab,
  buildClimbingEntryFromForm,
  buildFingerEntryFromForm,
  buildWeekDeloadTogglePayload,
  climbingEntryToFormState,
  fingerEntryToFormState,
} from '../src/lib/loggerWorkflows';
import { getMethodSetConfig } from '../src/lib/methodCatalog';
import { computeClientDailyBattery } from '../src/lib/batteryEngine';
import {
  addOfflineEntry,
  buildExportPayloadJson,
  countUnsyncedChanges,
  deleteOfflineEntry,
  hasExportableChanges,
  loadDeletedOfflineEntries,
  loadOfflineCheckins,
  loadOfflineEntries,
  markAllSynced,
  saveOfflineCheckin,
  updateOfflineEntry,
  type OfflineClimbingEntry,
  type OfflineFingerEntry,
} from '../src/lib/offlineStore';
import type { DailyHealthRow } from '../src/types';

function installMemoryLocalStorage() {
  const store = new Map<string, string>();
  const mockStorage: Storage = {
    get length() {
      return store.size;
    },
    clear() {
      store.clear();
    },
    getItem(key: string) {
      return store.has(key) ? store.get(key)! : null;
    },
    key(index: number) {
      return Array.from(store.keys())[index] ?? null;
    },
    removeItem(key: string) {
      store.delete(key);
    },
    setItem(key: string, value: string) {
      store.set(key, String(value));
    },
  };
  Object.defineProperty(globalThis, 'localStorage', {
    value: mockStorage,
    configurable: true,
    writable: true,
  });
}

describe('Training Tracker regression tests', () => {
  beforeEach(() => {
    installMemoryLocalStorage();
  });

  it('builds a minimal deload toggle payload without overwriting week_notes (P1 #1)', () => {
    const payload = buildWeekDeloadTogglePayload('wk2704', 0);
    assert.deepEqual(payload, { week_code: 'wk2704', is_deload: 1 });
    assert.equal('week_notes' in payload, false);

    const undoPayload = buildWeekDeloadTogglePayload('wk2704', 1);
    assert.deepEqual(undoPayload, { week_code: 'wk2704', is_deload: 0 });
  });

  it('preserves session notes when editing a climbing entry with set_logs or legacy notes (P1 #2)', () => {
    const entryWithSets: OfflineClimbingEntry = {
      id: 'c-edit-notes-1',
      type: 'climbing',
      date: '2026-12-16',
      week_code: 'wk2651',
      session_type: 'Power Endurance',
      drill_type: 'double_laps',
      rope_mode: 'Lead',
      wall_angle: 'Overhang (10–30°)',
      session_ending: 'Completed all sets',
      location_style: 'Indoor Gym',
      venue_name: 'City Wall',
      indoor: true,
      duration_min: 75,
      sets_count: 2,
      rest_min: 10,
      rpe: 7,
      peak_pump: 7,
      feeling_strong: 3,
      sleep_ok: true,
      watch_sleep_score: 88,
      is_deload: false,
      warmup_ok: true,
      technique_cue: 'Find the Rest / Relax Arms',
      adherence_status: 'planned',
      deviation_reason: '',
      arc_minutes: null,
      green_circuit_max_hold: null,
      grades_summary: 'S1: 6b (2/2 Clean) · S2: 6b (2/2 Clean)',
      set_logs: [
        { set_num: 1, grade: '6b', outcome: '2/2 Clean', comment: 'Good pace' },
        { set_num: 2, grade: '6b', outcome: '2/2 Clean', comment: 'Solid shake' },
      ],
      notes: 'Crux felt solid after warm-up',
      synced: true,
      created_at: '2026-12-16T18:00:00.000Z',
    };

    addOfflineEntry(entryWithSets);
    const loadedForm = climbingEntryToFormState(entryWithSets, 8);
    assert.equal(loadedForm.notes, 'Crux felt solid after warm-up');

    const rebuilt = buildClimbingEntryFromForm(
      { ...loadedForm, rpe: 8 },
      {
        editingId: entryWithSets.id,
        prevEntry: entryWithSets,
        watchSleepScore: 88,
        showSetsRest: true,
        activeSetConfig: getMethodSetConfig('double_laps'),
        nowMs: Date.parse('2026-12-16T19:00:00.000Z'),
      }
    );
    updateOfflineEntry(rebuilt);

    const saved = loadOfflineEntries()[0] as OfflineClimbingEntry;
    assert.equal(saved.rpe, 8);
    assert.equal(saved.notes, 'Crux felt solid after warm-up');

    const exported = JSON.parse(buildExportPayloadJson(loadOfflineEntries()));
    assert.equal(exported.entries[0].notes, 'Crux felt solid after warm-up');

    // Legacy climbing entry without set_logs
    const legacyEntry: OfflineClimbingEntry = {
      ...entryWithSets,
      id: 'c-edit-notes-legacy',
      set_logs: undefined,
      grades_summary: '6b+',
      notes: 'Legacy session note',
    };
    const legacyForm = climbingEntryToFormState(legacyEntry, 8);
    assert.equal(legacyForm.notes, 'Legacy session note');
    assert.equal(legacyForm.setLogs[0].comment, '');
    const rebuiltLegacy = buildClimbingEntryFromForm(
      { ...legacyForm, rpe: 9 },
      {
        editingId: legacyEntry.id,
        prevEntry: legacyEntry,
        watchSleepScore: 88,
        showSetsRest: true,
        activeSetConfig: getMethodSetConfig('double_laps'),
        nowMs: Date.parse('2026-12-16T19:30:00.000Z'),
      }
    );
    assert.equal(rebuiltLegacy.notes, 'Legacy session note');
    assert.equal(rebuiltLegacy.rpe, 9);
  });

  it('creates deletion tombstones for synced phone logs and includes them in exports even when list becomes empty (P2 #3)', () => {
    const cEntry: OfflineClimbingEntry = {
      id: 'c-del-1',
      type: 'climbing',
      date: '2026-12-16',
      week_code: 'wk2651',
      session_type: 'Endurance',
      drill_type: 'arc',
      rope_mode: 'Spray Wall',
      wall_angle: 'Overhang (10–30°)',
      session_ending: 'Completed all sets',
      location_style: 'Indoor Gym',
      duration_min: 50,
      sets_count: 2,
      rest_min: 8,
      rpe: 5,
      peak_pump: 3,
      feeling_strong: 4,
      sleep_ok: true,
      is_deload: false,
      warmup_ok: true,
      technique_cue: '',
      adherence_status: 'planned',
      deviation_reason: '',
      arc_minutes: 40,
      green_circuit_max_hold: null,
      grades_summary: '6a',
      notes: 'Easy ARC',
      created_at: '2026-12-16T17:00:00.000Z',
    };
    const fEntry: OfflineFingerEntry = {
      id: 'f-del-1',
      type: 'finger',
      date: '2026-12-16',
      week_code: 'wk2651',
      protocol_type: 'pickup_block',
      grip_type: 'half crimp',
      edge_mm: 10,
      sets: 3,
      reps: 4,
      weight_kg: 32,
      hold_sec: 3,
      rest_sec: 180,
      rir_left: 2,
      rir_right: 2,
      feeling_strong: 4,
      sleep_ok: true,
      is_deload: false,
      warmup_ok: true,
      adherence_status: 'planned',
      completed: true,
      notes: 'Snappy pulls',
      created_at: '2026-12-16T16:30:00.000Z',
    };

    addOfflineEntry(cEntry);
    addOfflineEntry(fEntry);
    markAllSynced();
    assert.equal(countUnsyncedChanges(loadOfflineEntries(), loadDeletedOfflineEntries()), 0);

    deleteOfflineEntry('c-del-1');
    deleteOfflineEntry('f-del-1');

    const remaining = loadOfflineEntries();
    const tombstones = loadDeletedOfflineEntries();
    assert.equal(remaining.length, 0);
    assert.equal(tombstones.length, 2);
    assert.equal(countUnsyncedChanges(remaining, tombstones), 2);
    assert.equal(hasExportableChanges(remaining, tombstones), true);

    const exported = JSON.parse(buildExportPayloadJson(remaining, undefined, tombstones));
    assert.deepEqual(exported.entries, []);
    assert.deepEqual(exported.deleted_ids.sort(), ['c-del-1', 'f-del-1']);
    assert.equal(exported.deleted_entries.length, 2);

    markAllSynced();
    assert.equal(countUnsyncedChanges(loadOfflineEntries(), loadDeletedOfflineEntries()), 0);

    // Re-adding a deleted ID clears its tombstone
    addOfflineEntry(cEntry);
    assert.deepEqual(
      loadDeletedOfflineEntries().map((t) => t.id),
      ['f-del-1']
    );
  });

  it('isolates finger adherence state from climbing Do Different state (P2 #4)', () => {
    const afterClimbingDiff = applyDoDifferentForTab('climbing', {
      cAdherence: 'planned',
      cChangedMode: false,
      fAdherence: 'planned',
    });
    assert.equal(afterClimbingDiff.cAdherence, 'changed');
    assert.equal(afterClimbingDiff.cChangedMode, true);
    assert.equal(afterClimbingDiff.fAdherence, 'planned');

    const savedFinger = buildFingerEntryFromForm(
      {
        date: '2026-12-17',
        protocolType: 'pickup_block',
        gripType: 'half crimp',
        edgeMm: 10,
        weightKg: 32.5,
        sets: 3,
        reps: 4,
        holdSec: 3,
        restSec: 210,
        rirLeft: 2,
        rirRight: 2,
        feelingStrong: 3,
        sleepOk: true,
        isDeload: false,
        warmupOk: true,
        adherence: afterClimbingDiff.fAdherence,
        notes: 'Controlled pickups',
      },
      {
        completedSets: [true, true, true],
        nowMs: Date.parse('2026-12-17T18:00:00.000Z'),
      }
    );
    assert.equal(savedFinger.adherence_status, 'planned');

    const afterFingerDiff = applyDoDifferentForTab('finger', {
      cAdherence: 'planned',
      cChangedMode: false,
      fAdherence: 'planned',
    });
    assert.equal(afterFingerDiff.fAdherence, 'changed');
    assert.equal(afterFingerDiff.cAdherence, 'planned');
    assert.equal(afterFingerDiff.cChangedMode, false);

    const loadedModified = fingerEntryToFormState({
      ...savedFinger,
      adherence_status: 'modified',
    });
    assert.equal(loadedModified.adherence, 'modified');
  });

  it('computes weakest-link Daily Climbing Battery and catches high Watch score + fatigue mismatch', () => {
    const healthByDate: Record<string, DailyHealthRow> = {
      '2026-12-18': {
        date: '2026-12-18',
        sleep_total_min: 465,
        sleep_deep_min: 80,
        sleep_rem_min: 105,
        sleep_core_min: 280,
        sleep_awake_min: 8,
        sleep_score: 92,
        sleep_source: 'Apple Watch',
        bedtime_local: '23:00',
        wake_local: '06:55',
        hrv_ms: 52,
        hrv_overnight_ms: 54,
        hrv_effective_ms: 54,
        hrv_60d_avg: 48,
        hrv_60d_low: 38,
        hrv_60d_high: 58,
        rhr_bpm: 64,
        rhr_60d_avg: 65,
        rhr_60d_low: 62,
        rhr_60d_high: 68,
        resp_rate: 15,
        body_mass_kg: 72,
        body_fat_pct: null,
        lean_mass_kg: null,
        readiness_score: 88,
      },
    };
    const heavyPe: OfflineClimbingEntry = {
      id: 'c-pe-blowout',
      type: 'climbing',
      date: '2026-12-17',
      week_code: 'wk2651',
      session_type: 'Power Endurance',
      drill_type: 'double_laps',
      rope_mode: 'Lead',
      wall_angle: 'Overhang (10–30°)',
      session_ending: 'Fell / Exhausted',
      location_style: 'Indoor Gym',
      duration_min: 95,
      sets_count: 4,
      rest_min: 10,
      rpe: 10,
      peak_pump: 10,
      feeling_strong: 2,
      sleep_ok: true,
      is_deload: false,
      warmup_ok: true,
      technique_cue: '',
      adherence_status: 'planned',
      deviation_reason: '',
      arc_minutes: null,
      green_circuit_max_hold: null,
      grades_summary: '6b+',
      notes: 'Pumped off wall',
      created_at: '2026-12-17T20:00:00.000Z',
    };

    const batAfterBlowout = computeClientDailyBattery({
      healthByDate,
      entries: [heavyPe],
      programWeeks: [],
      checkinsByDate: {},
      targetDate: '2026-12-18',
    });
    assert.ok(batAfterBlowout.today.forearm < 65, `Expected depleted forearm tank, got ${batAfterBlowout.today.forearm}`);
    assert.ok(batAfterBlowout.today.score < 76, `Expected bottleneck to pull score below Watch 92, got ${batAfterBlowout.today.score}`);

    // 4-Quadrant Watch Verification: Watch High + Sleep NOK -> masked_fatigue
    const ckNok = saveOfflineCheckin('2026-12-18', { sleep_feeling: 'nok' });
    const batMasked = computeClientDailyBattery({
      healthByDate,
      entries: [heavyPe],
      programWeeks: [],
      checkinsByDate: ckNok,
      targetDate: '2026-12-18',
    });
    assert.equal(batMasked.today.verification_status, 'masked_fatigue');
    assert.ok(batMasked.today.score < batAfterBlowout.today.score);

    // 4-Quadrant Watch Verification: Watch High + Sleep OK -> aligned_ready
    const ckOk = saveOfflineCheckin('2026-12-18', { sleep_feeling: 'ok' });
    const batAligned = computeClientDailyBattery({
      healthByDate,
      entries: [],
      programWeeks: [],
      checkinsByDate: ckOk,
      targetDate: '2026-12-18',
    });
    assert.equal(batAligned.today.verification_status, 'aligned_ready');

    // 3 consecutive rest days monotonically recharge forearm and finger tanks
    const batDay3 = computeClientDailyBattery({
      healthByDate,
      entries: [heavyPe],
      programWeeks: [],
      checkinsByDate: {},
      targetDate: '2026-12-20',
    });
    assert.ok(batDay3.today.forearm > batAfterBlowout.today.forearm);
    assert.ok(batDay3.today.finger > batAfterBlowout.today.finger);
  });

  it('tracks offline 1-tap morning check-ins in sync counts, exports, and toggle clear', () => {
    saveOfflineCheckin('2026-12-18', { sleep_feeling: 'great' });
    assert.equal(countUnsyncedChanges([], [], loadOfflineCheckins()), 1);
    assert.equal(hasExportableChanges([], [], loadOfflineCheckins()), true);

    const exported = JSON.parse(buildExportPayloadJson([], undefined, [], loadOfflineCheckins()));
    assert.equal(exported.daily_checkins.length, 1);
    assert.equal(exported.daily_checkins[0].sleep_feeling, 'great');

    markAllSynced();
    assert.equal(countUnsyncedChanges([], [], loadOfflineCheckins()), 0);

    // Tapping identical value toggles it off and removes the empty row
    saveOfflineCheckin('2026-12-18', { sleep_feeling: 'great' }, { toggle: true });
    assert.equal(Object.keys(loadOfflineCheckins()).length, 0);
  });
});
