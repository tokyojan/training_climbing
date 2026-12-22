import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { computeClientDailyBattery } from '../src/lib/batteryEngine';
import {
  computeClientFingerAndJetlagStatus,
  DEFAULT_TRAVEL_MODE,
  recommendTravelSwaps,
} from '../src/lib/travelPriorityEngine';
import type { OfflineClimbingEntry, OfflineEntry, OfflineFingerEntry } from '../src/lib/offlineStore';
import type { ProgramSession } from '../src/types';

function makeFinger(overrides: Partial<OfflineFingerEntry> = {}): OfflineFingerEntry {
  return {
    id: 'f-1',
    type: 'finger',
    date: '2026-12-06',
    week_code: 'wk2649',
    protocol_type: 'pickup_block',
    grip_type: 'half crimp',
    edge_mm: 10,
    sets: 3,
    reps: 4,
    weight_kg: 32.5,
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
    notes: '',
    created_at: '2026-12-06T10:00:00Z',
    ...overrides,
  };
}

function makeClimb(overrides: Partial<OfflineClimbingEntry> = {}): OfflineClimbingEntry {
  return {
    id: 'c-1',
    type: 'climbing',
    date: '2026-12-14',
    week_code: 'wk2651',
    session_type: 'Strength',
    drill_type: 'moonboard',
    rope_mode: 'MoonBoard',
    wall_angle: 'Steep (30°+)',
    session_ending: 'Stopped while sharp',
    location_style: 'Gym',
    duration_min: 60,
    sets_count: null,
    rest_min: 4,
    rpe: 8,
    peak_pump: 3,
    feeling_strong: 4,
    sleep_ok: true,
    is_deload: false,
    warmup_ok: true,
    technique_cue: 'No specific cue',
    adherence_status: 'planned',
    deviation_reason: '',
    arc_minutes: null,
    green_circuit_max_hold: null,
    grades_summary: '',
    notes: '',
    created_at: '2026-12-14T18:00:00Z',
    ...overrides,
  };
}

describe('travel, jet-lag, finger detraining priority & conditioning', () => {
  it('flags >7d finger detraining overdue and resets on MoonBoard substitute', () => {
    const entriesNoBoard: OfflineEntry[] = [makeFinger()];
    const resOverdue = computeClientFingerAndJetlagStatus({
      entries: entriesNoBoard,
      travelMode: DEFAULT_TRAVEL_MODE,
      targetDate: '2026-12-16',
    });
    assert.equal(resOverdue.finger.status, 'overdue');
    assert.equal(resOverdue.finger.effective_days_since, 10);

    const entriesWithBoard: OfflineEntry[] = [makeFinger(), makeClimb()];
    const resFresh = computeClientFingerAndJetlagStatus({
      entries: entriesWithBoard,
      travelMode: DEFAULT_TRAVEL_MODE,
      targetDate: '2026-12-16',
    });
    assert.equal(resFresh.finger.status, 'on_track');
    assert.equal(resFresh.finger.effective_days_since, 2);
  });

  it('triggers 7-day jet-lag window after international arrival (acute -> realigning -> clear)', () => {
    const travel = {
      ...DEFAULT_TRAVEL_MODE,
      enabled: true,
      international_arrival_date: '2026-12-08',
    };
    const acute = computeClientFingerAndJetlagStatus({
      entries: [],
      travelMode: travel,
      targetDate: '2026-12-10',
    });
    assert.equal(acute.jetlag.active, true);
    assert.equal(acute.jetlag.day_index, 3);
    assert.equal(acute.jetlag.phase, 'acute');

    const realign = computeClientFingerAndJetlagStatus({
      entries: [],
      travelMode: travel,
      targetDate: '2026-12-13',
    });
    assert.equal(realign.jetlag.active, true);
    assert.equal(realign.jetlag.day_index, 6);
    assert.equal(realign.jetlag.phase, 'realigning');

    const clear = computeClientFingerAndJetlagStatus({
      entries: [],
      travelMode: travel,
      targetDate: '2026-12-15',
    });
    assert.equal(clear.jetlag.active, false);
  });

  it('swaps ARC without spray wall or auto-belay to boulder loops or hotel conditioning', () => {
    const ps: ProgramSession = {
      id: 'ps-arc',
      week_code: 'wk2652',
      weekday: 'Tuesday',
      iso_weekday: 2,
      date: '2026-12-22',
      is_deload: 0,
      session_type: 'Endurance',
      drill_type: 'arc',
      rope_mode: 'Spray Wall',
      target_dose: '2x20 min',
      prescription_summary: 'Easy ARC',
      stop_rule: 'Pump <= 3/10',
      technique_cue: 'Quiet feet',
      include_finger: 1,
      finger_prescription: '3x4 @ 32.5kg',
      finger_protocol: 'pickup_block',
      finger_edge_mm: 10,
      finger_sets: 3,
      finger_reps: 4,
      finger_weight_kg: 32.5,
      status: 'planned',
    };
    const travel = {
      ...DEFAULT_TRAVEL_MODE,
      enabled: true,
      equipment: {
        portable_finger_block: true,
        boulder_wall: true,
        moonboard_or_system_board: false,
        rope_lead_or_tr: false,
        auto_belay: false,
        spray_wall: false,
        pullup_bar_or_hangboard: true,
      },
    };
    const status = computeClientFingerAndJetlagStatus({
      entries: [],
      travelMode: travel,
      targetDate: '2026-12-22',
    });
    const swaps = recommendTravelSwaps(ps, travel, status.finger, status.jetlag);
    assert.ok(swaps.length >= 1);
    assert.equal(swaps[0].drill_type, 'continuous_endurance');
    assert.equal(swaps[0].rope_mode, 'Boulder');

    const hotel = {
      ...travel,
      equipment: {
        ...travel.equipment,
        boulder_wall: false,
        pullup_bar_or_hangboard: false,
      },
    };
    const hotelSwaps = recommendTravelSwaps(ps, hotel, status.finger, status.jetlag);
    assert.ok(hotelSwaps.some((s) => s.session_type === 'Conditioning' && s.preserves_finger_stimulus));
  });

  it('applies minimal gentle drain for Conditioning sessions in client battery', () => {
    const base = computeClientDailyBattery({
      healthByDate: {},
      entries: [],
      programWeeks: [],
      checkinsByDate: {},
      targetDate: '2026-12-22',
    });
    const withCond = computeClientDailyBattery({
      healthByDate: {},
      entries: [
        makeClimb({
          id: 'cond-1',
          date: '2026-12-22',
          week_code: 'wk2652',
          session_type: 'Conditioning',
          drill_type: 'hip_thoracic_mobility',
          rope_mode: 'Floor / Mat',
          rpe: 3,
          peak_pump: 1,
          duration_min: 20,
          notes: 'Yoga flow',
          created_at: '2026-12-22T09:00:00Z',
        }),
      ],
      programWeeks: [],
      checkinsByDate: {},
      targetDate: '2026-12-22',
    });
    assert.ok(base.today.forearm - withCond.today.forearm <= 3);
    assert.ok(base.today.finger - withCond.today.finger <= 2);
  });
});
