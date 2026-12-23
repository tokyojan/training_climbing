import type { ClimbingHolidayConfig, ProgramSession, ProgramWeek, SessionPillar } from '../types';
import { computeIsoWeekCode, idbGet, idbSet } from './offlineStore';

export interface ExerciseDetails {
  summary: string;
  whatItTrains: string;
  howToPickLoadOrGrade: string;
  stepByStep: string[];
  whenToStop: string;
  howToProgress: string;
  commonMistakes: string[];
}

export interface MethodDefinition {
  id: string;
  label: string;
  source: string;
  doseHint: string;
  stopRule: string;
  ropeModes: string[];
  showArcSets?: boolean;
  showCircuitHold?: boolean;
  showSetsRest?: boolean;
  defaultSets?: number;
  defaultRestMin?: number;
  details: ExerciseDetails;
}

export interface FingerExerciseDefinition {
  id: string;
  category: 'tendon_neural' | 'muscle_hypertrophy';
  categoryLabel: string;
  loadMode: 'external_kg' | 'bw_plus_kg' | 'block_or_hang';
  label: string;
  source: string;
  doseHint: string;
  quickSpec: {
    targetLoad: string;
    dose: string;
    warmup: string;
  };
  details: ExerciseDetails;
}

export const CLIMBING_METHODS_BY_TYPE: Record<SessionPillar, MethodDefinition[]> = {
  Endurance: [
    {
      id: 'arc',
      label: 'ARC (Continuous Easy Climbing)',
      source: 'Aerobic Base Protocol',
      doseHint: '2 sets of 20–25 min easy climbing (RPE 4–6, Pump ≤ 3/10), rest 5–10 min between sets.',
      stopRule: 'Step to easier holds or stop if pump goes above 3–4/10.',
      ropeModes: ['Auto-Belay', 'Spray Wall', 'Top Rope', 'Lead', 'Traverse'],
      showArcSets: true,
      details: {
        summary: 'Long, continuous easy climbing that builds blood flow and recovery inside your forearms without getting pumped.',
        whatItTrains: 'Aerobic forearm recovery so you can shake out and recover faster on long sport routes.',
        howToPickLoadOrGrade: 'Pick easy terrain (5.9–5.10b or easy jugs on the spray wall) where you can breathe steadily and talk.',
        stepByStep: [
          'Warm up gently for 10–15 minutes first.',
          'Climb nonstop for 20–25 minutes (downclimb or traverse if needed, keep moving).',
          'Rest 5–10 minutes on the ground, then do Set 2.',
        ],
        whenToStop: 'If forearm pump reaches 4/10 or footwork gets sloppy, move to bigger holds or finish the set early.',
        howToProgress: 'Add 2–3 minutes per set first (up to 25–30 min) before making holds or wall angle harder.',
        commonMistakes: [
          'Climbing too hard so it turns into a pump workout instead of relaxed aerobic climbing.',
          'Rushing moves instead of practicing slow, quiet footwork.',
        ],
      },
    },
    {
      id: 'endurance_circles',
      label: 'Endurance Circles',
      source: 'Aerobic & Route Endurance Protocol',
      doseHint: '2–4 sets of 4–10 min continuous wall loops with 2–3 min rest.',
      stopRule: 'Keep effort light; never raise hold difficulty and set length together.',
      ropeModes: ['Spray Wall', 'Boulder', 'Traverse'],
      showArcSets: true,
      showSetsRest: true,
      defaultSets: 3,
      defaultRestMin: 3,
      details: {
        summary: 'Medium-length continuous wall loops that build base stamina when you prefer shorter sets than 25-min ARC.',
        whatItTrains: 'Local forearm aerobic endurance and smooth pacing across repeating moves.',
        howToPickLoadOrGrade: 'Pick a repeating 20–40 move loop where every move feels controlled and pump stays around 3/10.',
        stepByStep: [
          'Pick or mark a familiar loop on the wall.',
          'Climb continuously for 4–10 minutes at a relaxed pace.',
          'Rest 2–3 minutes on the ground and repeat for 2–4 sets.',
        ],
        whenToStop: 'Stop the set if pump rises above 4/10 or you have to rush moves.',
        howToProgress: 'Add 1–2 minutes per set or add 1 extra set before picking smaller holds.',
        commonMistakes: ['Turning an easy endurance loop into an all-out sprint.'],
      },
    },
    {
      id: 'continuous_endurance',
      label: 'Continuous Climbing (>10 min)',
      source: 'Aerobic & Route Endurance Protocol',
      doseHint: '1–2 sets of 10–20 min uninterrupted easy climbing, keeping pump ≤ 3/10.',
      stopRule: 'End the set if form fades or breathing gets heavy.',
      ropeModes: ['Auto-Belay', 'Spray Wall', 'Top Rope', 'Traverse'],
      showArcSets: true,
      details: {
        summary: 'A simpler, shorter entry into continuous aerobic climbing—ideal on busy walls or recovery days.',
        whatItTrains: 'Forearm capillary flow, relaxed gripping, and clean footwork.',
        howToPickLoadOrGrade: 'Stay 3–5 grades below your redpoint level so you never have to pull hard.',
        stepByStep: [
          'Warm up on easy routes for 10 minutes.',
          'Climb nonstop for 10–15 minutes using unhurried, controlled movement.',
          'Shake out on large holds while staying on the wall; rest 5 min if doing a 2nd set.',
        ],
        whenToStop: 'Stop if your grip starts feeling tight or pump rises above 3–4/10.',
        howToProgress: 'Gradually build one single continuous block from 10 to 20 minutes.',
        commonMistakes: ['Squeezing easy holds harder than needed out of habit.'],
      },
    },
    {
      id: 'threshold_intervals',
      label: 'Threshold Wall Intervals (1:1 Rest)',
      source: 'Threshold & Route Endurance Protocol',
      doseHint: '4–8 sets of 3–5 min steady climbing at RPE 7–8.5, resting 3–5 min (1:1 rest).',
      stopRule: 'Stop before hitting deep pump (≥8/10) or losing clean movement.',
      ropeModes: ['Spray Wall', 'Auto-Belay', 'Top Rope', 'Lead'],
      showSetsRest: true,
      defaultSets: 6,
      defaultRestMin: 4,
      details: {
        summary: 'Medium-hard climbing intervals right at the edge where your pump stays manageable.',
        whatItTrains: 'Clearing forearm pump while still moving cleanly on sustained routes.',
        howToPickLoadOrGrade: 'Choose terrain around 5.10c–5.11a where you reach a steady 5–6/10 pump by minute 3.',
        stepByStep: [
          'Climb steadily for 3–5 minutes without falling.',
          'Rest the exact same number of minutes (3–5 min) on the ground.',
          'Repeat for 4–8 sets.',
        ],
        whenToStop: 'Stop if pump reaches 8/10 before the end of a set or you slip off.',
        howToProgress: 'Grow from 4 sets up to 6–8 sets, or add 30 seconds per set.',
        commonMistakes: ['Climbing too hard so you fail after 90 seconds.'],
      },
    },
    {
      id: 'route_intervals',
      label: 'Route Intervals (High Volume)',
      source: 'Threshold & Route Endurance Protocol',
      doseHint: 'Climb routes 2–4 grades below max with 1:1 climb-to-rest (6–12 routes/hour).',
      stopRule: 'Step down a grade if pump goes past moderate (5/10).',
      ropeModes: ['Lead', 'Top Rope', 'Auto-Belay', 'Outdoor Lead'],
      showSetsRest: true,
      defaultSets: 8,
      defaultRestMin: 3,
      details: {
        summary: 'Repeating moderate routes with short equal rests to build all-day sport-climbing mileage.',
        whatItTrains: 'Pacing, smooth clipping, and aerobic recovery between routes.',
        howToPickLoadOrGrade: 'Pick routes 2–4 grades below your limit (5.10b–5.11a) that you can climb without falling.',
        stepByStep: [
          'Climb one route smoothly, focusing on relaxed breathing and clean clips.',
          'Rest for roughly the same time it took to climb (3–5 minutes).',
          'Repeat across 6–12 routes.',
        ],
        whenToStop: 'Stop or drop a grade if pump is still above 5/10 before starting the next route.',
        howToProgress: 'Add 2 routes per session or mix in slightly steeper 5.10d/5.11a climbs.',
        commonMistakes: ['Taking 15-minute breaks between easy routes, losing the endurance effect.'],
      },
    },
    {
      id: 'routes_3x5',
      label: '3×5 Equal Routes',
      source: 'Aerobic & Route Endurance Protocol',
      doseHint: '3 similar moderate routes in a row × 5 sets; rest = total climbing time.',
      stopRule: 'Keep pump light-to-moderate (4–6/10) across all sets.',
      ropeModes: ['Lead', 'Top Rope', 'Auto-Belay'],
      showSetsRest: true,
      defaultSets: 5,
      defaultRestMin: 4,
      details: {
        summary: 'A structured 15-route endurance block: 5 sets of 3 back-to-back moderate routes.',
        whatItTrains: 'High-volume route stamina and consistent movement under mild fatigue.',
        howToPickLoadOrGrade: 'Pick 3 routes you can climb smoothly without falling (e.g., 5.10b–5.10d).',
        stepByStep: [
          'Climb Route A, lower and immediately climb Route B and Route C.',
          'Rest for the total time the 3 routes took.',
          'Repeat up to 5 sets.',
        ],
        whenToStop: 'Stop after 3–4 sets if pump climbs past 6/10.',
        howToProgress: 'Start with 3 sets and build to 5 sets before raising the route grade.',
        commonMistakes: ['Picking routes too close to your redpoint grade on Set 1.'],
      },
    },
    {
      id: 'moves_300',
      label: '300 Moves Aerobic Volume',
      source: 'High-Volume Moves Protocol',
      doseHint: '3 sets of 100 easy moves with 10 min rest on vertical or slightly overhanging terrain.',
      stopRule: 'Use comfortable holds so movement stays smooth from move 1 to 100.',
      ropeModes: ['Spray Wall', 'Traverse', 'Auto-Belay'],
      showSetsRest: true,
      defaultSets: 3,
      defaultRestMin: 10,
      details: {
        summary: 'Count 100 easy hand moves per set for 3 sets—simple, measurable aerobic volume.',
        whatItTrains: 'Movement efficiency, relaxed grip, and stamina over high move counts.',
        howToPickLoadOrGrade: 'Pick large, comfortable holds on vertical or slightly overhanging terrain.',
        stepByStep: [
          'Climb smoothly while counting 100 hand moves (~4–6 minutes).',
          'Step off and rest 10 minutes.',
          'Complete 3 sets (300 moves total).',
        ],
        whenToStop: 'Switch to larger holds if you get pumped before move 70.',
        howToProgress: 'Shorten rest slightly (10 min → 7 min) or choose slightly smaller holds next block.',
        commonMistakes: ['Counting tiny hand bumps instead of full controlled moves.'],
      },
    },
    {
      id: 'easy_mileage',
      label: 'Easy Route Mileage / Recovery Day',
      source: '6-Pathway Coaching Framework',
      doseHint: '4–6 comfortable single routes keeping pump ≤ 4/10; focus on rests & breathing.',
      stopRule: 'No double laps or limit tries—finish feeling fresh.',
      ropeModes: ['Lead', 'Top Rope', 'Outdoor Lead', 'Auto-Belay'],
      showSetsRest: true,
      defaultSets: 5,
      defaultRestMin: 5,
      details: {
        summary: 'Controlled single routes for de-load weeks, travel re-entry, or practicing route flow without fatigue.',
        whatItTrains: 'Technique efficiency, relaxed gripping, and active recovery.',
        howToPickLoadOrGrade: 'Climb familiar single routes (5.10a–5.11a) well inside your comfort zone.',
        stepByStep: [
          'Warm up thoroughly with easy movement and mobility.',
          'Climb 4–6 single routes with generous 5–8 min rests.',
          'Practice finding rests and breathing calmly on every route.',
        ],
        whenToStop: 'End the session if pump goes above 4–5/10 or fatigue sets in.',
        howToProgress: 'Measure success by feeling stronger and fresher in the next workout.',
        commonMistakes: ['Turning a recovery/re-entry day into double laps or hard redpoints.'],
      },
    },
  ],
  'Power Endurance': [
    {
      id: 'double_laps',
      label: 'Double Laps (Route Doubles)',
      source: 'Route Power-Endurance Protocol',
      doseHint: '2 back-to-back laps on a familiar route (Lead or Top Rope); 2–4 sets, 8–10 min rest.',
      stopRule: 'Stop adding sets if movement drops or pump hits 9–10/10 early.',
      ropeModes: ['Lead', 'Top Rope', 'Mixed Lead + TR', 'Auto-Belay'],
      showSetsRest: true,
      defaultSets: 3,
      defaultRestMin: 9,
      details: {
        summary: 'Climb a route, lower immediately, and climb it a second time straight away to train climbing while deeply pumped.',
        whatItTrains: 'Power endurance—staying accurate and recovering at medium/poor rests when forearms are pumped.',
        howToPickLoadOrGrade: 'Pick a familiar route (5.10c–5.11b) where Lap 1 feels smooth (pump 4–5/10) and Lap 2 reaches 7–8/10 near the top.',
        stepByStep: [
          'Choose Lead or Top Rope (Top Rope lets you push safely when tired or trying harder grades).',
          'Climb Lap 1 cleanly, lower immediately, pull the rope, and start Lap 2 within 30–60 seconds.',
          'Rest a full 8–10 minutes on the ground before the next set (2–4 sets total).',
        ],
        whenToStop: 'Stop the session if you fall halfway up Lap 2 or feel clunky; never shorten the 8–10 min rest.',
        howToProgress: 'First complete 3–4 clean sets with pump ≤ 8/10, then try a half-grade harder route or worse rests.',
        commonMistakes: [
          'Picking an unfamiliar route where you waste energy guessing beta instead of pacing.',
          'Resting only 4–5 minutes instead of 8–10 minutes between sets.',
        ],
      },
    },
    {
      id: 'routes_2x4',
      label: 'Modified Double Laps (Hard + Easy Route)',
      source: 'Aerobic & Route Endurance Protocol',
      doseHint: '1 hard route + 1 easier recovery route back-to-back × 3–4 sets; rest 8–10 min.',
      stopRule: 'Pick an easier 2nd route so you regain grip control instead of failing early.',
      ropeModes: ['Mixed Lead + TR', 'Lead', 'Top Rope'],
      showSetsRest: true,
      defaultSets: 4,
      defaultRestMin: 8,
      details: {
        summary: 'Climb a hard route (e.g., 5.11b/c on top rope or lead) followed straight away by an easy route (5.10b) to practice recovering while pumped.',
        whatItTrains: 'Transitioning out of a crux into easier climbing and shaking out on the wall.',
        howToPickLoadOrGrade: 'Lap 1: near-project intensity (5.11b–5.12a). Lap 2: familiar 5.10b–5.10c.',
        stepByStep: [
          'Climb the hard route cleanly (or work through it on Top Rope).',
          'Lower and immediately climb the easier Lead/TR route next to it.',
          'Rest 8–10 minutes and repeat for 3–4 sets.',
        ],
        whenToStop: 'Stop if you cannot finish the easier recovery lap cleanly.',
        howToProgress: 'Increase the recovery lap grade from 5.10b to 5.10c/d before raising Lap 1.',
        commonMistakes: ['Picking a 2nd route that is also too hard, causing instant failure.'],
      },
    },
    {
      id: 'single_laps',
      label: 'Single Laps (Hard Route Attempts)',
      source: 'Aerobic & Route Endurance Protocol',
      doseHint: '3–4 hard single-lap attempts with full 8–12 min rests between tries.',
      stopRule: 'Stop when attempt quality drops; focus on pacing and rests.',
      ropeModes: ['Lead', 'Top Rope', 'Outdoor Lead'],
      showSetsRest: true,
      defaultSets: 4,
      defaultRestMin: 10,
      details: {
        summary: 'Full-effort single laps on hard routes near your redpoint limit with generous rests.',
        whatItTrains: 'Pacing, smooth clipping under pump, and executing hard sequences in one push.',
        howToPickLoadOrGrade: 'Routes around 5.11b–5.12a taking 2–4 minutes that demand smart pacing.',
        stepByStep: [
          'Warm up on 2 easy routes first.',
          'Give 3–4 committed single attempts, resting 8–12 minutes between tries.',
          'Focus on breathing and shaking out at every usable hold.',
        ],
        whenToStop: 'Stop once your power drops or you start rushing clips.',
        howToProgress: 'Aim for cleaner links and fewer hangs across the same routes.',
        commonMistakes: ['Jumping back on the wall after only 4 minutes of rest.'],
      },
    },
    {
      id: 'spray_circuit',
      label: 'Spray Wall Circuit (Redpoint Circle)',
      source: 'Spray Wall Benchmark Protocol',
      doseHint: '40–60 moves (benchmark circuit) for 4 sets (10–12m rest) or 4–6 sets (3–5m rest).',
      stopRule: 'Keep full rest between sets and log the highest hold # reached.',
      ropeModes: ['Spray Wall'],
      showSetsRest: true,
      showCircuitHold: true,
      defaultSets: 4,
      defaultRestMin: 10,
      details: {
        summary: 'A fixed 40–60 move benchmark circuit on the spray wall (with a mid-wall rest) to track progress hold-by-hold.',
        whatItTrains: 'Sustained forearm power endurance and recovering on medium holds on steep walls.',
        howToPickLoadOrGrade: 'Pick a marked circuit (e.g., Green #1–22 → Yellow rest → #23–48) taking ~3–5 minutes.',
        stepByStep: [
          'Climb Part 1 (15–25 moves), then take a timed 60–90s shakeout on the designated rest hold.',
          'Climb Part 2 to completion or near-failure.',
          'Rest 10–12 minutes (or 1:4 climb:rest) and repeat for 4 sets; record max hold # reached.',
        ],
        whenToStop: 'Stop early if you fail far short of Set 1 or need freshness for outdoor climbing.',
        howToProgress: 'Track max hold # (#38 → #42 → #44 finish) before moving the mid-rest to a smaller hold.',
        commonMistakes: ['Changing circuit holds every week so you cannot measure progress.'],
      },
    },
    {
      id: 'circuit_15_20',
      label: '15–20 Move Power-Endurance Circuit',
      source: 'Anaerobic Circuit Protocol',
      doseHint: '4–6 sets of a 15–20 move hard sequence with 3–5 min rest.',
      stopRule: 'Make a foothold easier if you fail before move 12.',
      ropeModes: ['Spray Wall', 'Boulder'],
      showSetsRest: true,
      showCircuitHold: true,
      defaultSets: 4,
      defaultRestMin: 5,
      details: {
        summary: 'Short, punchy 15–20 move steep sequences simulating a sustained sport-route crux section.',
        whatItTrains: 'Holding tension and pulling hard through 45–75 seconds of continuous climbing.',
        howToPickLoadOrGrade: 'Set a 15–20 move sequence where moves 12–20 feel very hard (Pump 7–9/10).',
        stepByStep: [
          'Climb the 15–20 moves continuously.',
          'Rest 3–5 minutes completely off the wall.',
          'Repeat for 4–6 sets.',
        ],
        whenToStop: 'Stop if you fall before move 10 on two sets in a row.',
        howToProgress: 'Add 2–4 moves to the end or swap one jug for a smaller edge.',
        commonMistakes: ['Making the first 5 moves too hard so it becomes a boulder problem instead of a circuit.'],
      },
    },
    {
      id: 'boulder_4x4_bible',
      label: 'Boulder 4×4 (Continuous 4 Reps per Boulder)',
      source: 'Continuous 4×4 Protocol',
      doseHint: '4 boulders (8–12 moves); climb each boulder 4× in a row without rest, then rest 3 min.',
      stopRule: 'Pick boulders 2–3 V-grades below max so all 4 reps are doable.',
      ropeModes: ['Boulder', 'Spray Wall'],
      showSetsRest: true,
      defaultSets: 4,
      defaultRestMin: 3,
      details: {
        summary: 'Climb one familiar boulder 4 times back-to-back with zero rest between reps, rest 3 min, then move to the next boulder (4 boulders total).',
        whatItTrains: 'High-intensity pump tolerance and keeping body tension when fatigued.',
        howToPickLoadOrGrade: 'Pick 4 boulders around V2–V4 (well below V5–V6 max) with 8–12 clean moves.',
        stepByStep: [
          'Climb Boulder 1 four times in a row with no rest between reps.',
          'Rest 3 minutes, then do Boulder 2 × 4 reps.',
          'Complete all 4 boulders (16 total climbs).',
        ],
        whenToStop: 'Switch to an easier boulder immediately if you fall on Rep 2.',
        howToProgress: 'Pick slightly steeper boulders next cycle while completing all 16 climbs.',
        commonMistakes: ['Picking limit boulders (V5+) and failing on Rep 2.'],
      },
    },
    {
      id: 'boulder_4x4_horst',
      label: 'Boulder 4×4 (1-Min Starts)',
      source: 'Timed 4×4 Protocol',
      doseHint: '4 boulders below limit; climb 4 reps starting every 60s, rest 4 min between boulders.',
      stopRule: '1-minute starts means rest = (60s minus climb time), not 60s rest.',
      ropeModes: ['Boulder', 'Spray Wall'],
      showSetsRest: true,
      defaultSets: 4,
      defaultRestMin: 4,
      details: {
        summary: 'Timed 30-minute power-endurance session: 4 reps of a boulder on 1-minute clock starts, then 4 min rest before the next boulder.',
        whatItTrains: 'Fast forearm recovery between short hard efforts.',
        howToPickLoadOrGrade: 'Pick 4 familiar boulders 2–3 grades below max taking ~20–30 seconds each.',
        stepByStep: [
          'Start Rep 1 at 0:00, Rep 2 at 1:00, Rep 3 at 2:00, Rep 4 at 3:00.',
          'Rest 4 minutes completely.',
          'Repeat for Boulders 2, 3, and 4 (~30 min total).',
        ],
        whenToStop: 'Pick an easier boulder if climb time passes 40s leaving <20s rest.',
        howToProgress: 'Complete all 16 reps cleanly before moving up one boulder grade.',
        commonMistakes: ['Resting a full 60s after finishing instead of starting every minute on the clock.'],
      },
    },
    {
      id: 'yoyo_routes',
      label: 'Route Yo-Yo (Lead + Downclimb + Top Rope)',
      source: 'Aerobic & Route Endurance Protocol',
      doseHint: 'Lead route, downclimb cleanly, then immediately top-rope a 2nd route (2–3 sets).',
      stopRule: 'Only do with an experienced belayer and safe downclimb holds.',
      ropeModes: ['Mixed Lead + TR', 'Lead'],
      showSetsRest: true,
      defaultSets: 3,
      defaultRestMin: 10,
      details: {
        summary: 'High-volume route endurance combo: lead up, downclimb, then fire straight up a second route on top rope.',
        whatItTrains: 'Downclimbing control, foot precision under fatigue, and deep stamina.',
        howToPickLoadOrGrade: 'Choose routes 2–3 grades below max with positive holds for safe downclimbing.',
        stepByStep: [
          'Lead Route A to the anchors.',
          'Downclimb smoothly to the ground while your belayer takes in slack.',
          'Immediately climb Route B on top rope, then rest 10 minutes.',
        ],
        whenToStop: 'Stop downclimbing and lower normally if your feet feel shaky.',
        howToProgress: 'Increase from 2 sets to 3 sets.',
        commonMistakes: ['Trying to downclimb blind overhanging cruxes.'],
      },
    },
    {
      id: 'route_chunking',
      label: 'Route Section Linking (Chunking)',
      source: 'Redpoint Linking Protocol',
      doseHint: 'Dial hard sections separately, rest well, then link overlapping halves (3–5 tries).',
      stopRule: 'Focus on rest efficiency and pacing across the crux link.',
      ropeModes: ['Lead', 'Top Rope', 'Outdoor Lead'],
      showSetsRest: true,
      defaultSets: 4,
      defaultRestMin: 8,
      details: {
        summary: 'Break a hard sport project into 2–3 overlapping sections and link longer pieces together.',
        whatItTrains: 'Redpoint execution—bridging rests and linking into or out of a crux.',
        howToPickLoadOrGrade: 'Use on your current indoor or outdoor project (5.11c–5.12c).',
        stepByStep: [
          'Learn the beta on the crux section while fresh.',
          'Rest 8–10 minutes, then climb from the rest *before* the crux all the way to the chains.',
          'Next try, start even lower so your links overlap.',
        ],
        whenToStop: 'Stop once you start falling on moves you already know well.',
        howToProgress: 'Link longer overlapping sections until ready for a full redpoint burn.',
        commonMistakes: ['Taking repeated hangdog burns with only 2 minutes of rest.'],
      },
    },
  ],
  Strength: [
    {
      id: 'moonboard',
      label: 'MoonBoard / Standardized Board',
      source: 'Standardized Board Protocol',
      doseHint: '6–10 quality tries across 2–3 hard problems (40°), resting ≥4 min between tries.',
      stopRule: 'Stop as soon as fingers feel tired or moves lose snap—never grind to exhaustion.',
      ropeModes: ['MoonBoard', 'Boulder'],
      showSetsRest: true,
      defaultSets: 8,
      defaultRestMin: 4,
      details: {
        summary: 'Short, powerful sessions on the 40° MoonBoard focused on maximal finger pulling and explosive body tension.',
        whatItTrains: 'Peak pulling power, contact strength, and hard-crux confidence for sport routes.',
        howToPickLoadOrGrade: 'Warm up on V3/V4 benchmarks, then pick 2–3 V5–V6/V7 problems that feel hard in 1–4 moves.',
        stepByStep: [
          'Do a thorough 20-minute warm-up (easy wall + light pickup pulls + 2–3 V4s).',
          'Take 3–4 focused tries per problem with a strict 4–5 minute rest timer between attempts.',
          'Finish while movement still feels sharp (~6–10 hard tries total).',
        ],
        whenToStop: 'End immediately when power drops or fingers feel tired.',
        howToProgress: 'Repeat the same benchmark problems next week—improve smoothness first before jumping grade.',
        commonMistakes: ['Trying every 60 seconds and turning a power session into an exhaustion workout.'],
      },
    },
    {
      id: 'prepared_limit',
      label: 'Prepared Limit Bouldering',
      source: 'Limit Bouldering Protocol',
      doseHint: '10 total tries across 2–3 pre-checked hard problems (3–6 moves); ≥4 min rest.',
      stopRule: 'Stop if power drops on two tries in a row.',
      ropeModes: ['Boulder', 'MoonBoard', 'Spray Wall'],
      showSetsRest: true,
      defaultSets: 10,
      defaultRestMin: 4,
      details: {
        summary: 'Work 2–3 pre-selected hard boulder problems (3–6 hard moves) with full 4+ minute rests.',
        whatItTrains: 'Peak strength and unlocking near-limit crux moves.',
        howToPickLoadOrGrade: 'Pick V6–V7 problems around or just above your limit with clear 3–6 move cruxes.',
        stepByStep: [
          'Warm up carefully through V4/V5.',
          'Commit to 2–3 problems you already previewed; give 3–5 maximal tries each.',
          'Rest at least 4 minutes between every serious attempt.',
        ],
        whenToStop: 'Stop after ~10 quality tries or when you stop making progress.',
        howToProgress: 'Link two crux moves together, then send from the start.',
        commonMistakes: ['Trying 10 random boulders instead of focusing on 2–3 hard ones.'],
      },
    },
    {
      id: 'max_bouldering',
      label: 'Maximum-Intensity Bouldering',
      source: 'Max Strength Bouldering Protocol',
      doseHint: '4–5 near-maximum problems (4–5 moves); 2–3 tries each; ≥3 min rest.',
      stopRule: 'End session when fresh pulling power declines.',
      ropeModes: ['Boulder', 'MoonBoard', 'Spray Wall'],
      showSetsRest: true,
      defaultSets: 10,
      defaultRestMin: 4,
      details: {
        summary: 'Slightly more variety than limit bouldering: 4–5 hard short problems, 2–3 quality tries each.',
        whatItTrains: 'Maximal strength, reading hard moves quickly, and high-output effort.',
        howToPickLoadOrGrade: 'Problems at V5–V6 that take 2–3 tries to figure out or send.',
        stepByStep: [
          'Warm up fully on easier climbs.',
          'Attempt 4–5 hard short problems, taking 2–3 committed tries each.',
          'Rest 3–5 minutes between tries.',
        ],
        whenToStop: 'End the session before you feel worn down.',
        howToProgress: 'Send a higher share of V6 problems within 3 tries.',
        commonMistakes: ['Turning 2–3 quality tries into 15 tired burns on one boulder.'],
      },
    },
    {
      id: 'boulder_pyramid',
      label: 'Bouldering Pyramid (3-2-1-2-3)',
      source: 'Max Strength Bouldering Protocol',
      doseHint: '5 difficulty steps (3/2/1/2/3 problems); max 2 tries each; ≥3 min rest.',
      stopRule: 'Keep full rests throughout—do not rush the second half.',
      ropeModes: ['Boulder'],
      showSetsRest: true,
      defaultSets: 11,
      defaultRestMin: 3,
      details: {
        summary: 'A structured 11-problem strength pyramid stepping up to 1 peak problem and stepping back down.',
        whatItTrains: 'Consistent strength execution and 1st/2nd-try efficiency.',
        howToPickLoadOrGrade: 'Example for V5–V6: 3×V3 → 2×V4 → 1×V5/V6 → 2×V4 → 3×V3.',
        stepByStep: [
          'Climb 3 base problems, 2 medium, 1 peak, then step back down (2 medium, 3 base).',
          'Take at most 2 tries per problem.',
          'Rest at least 3 minutes between tries.',
        ],
        whenToStop: 'Skip the down-pyramid if you feel fatigued after the peak.',
        howToProgress: 'Move the peak up one grade once all 11 problems go smoothly.',
        commonMistakes: ['Rushing the final 5 problems with 30-second rests.'],
      },
    },
    {
      id: 'themed_bouldering',
      label: 'Themed Bouldering (Grip or Style Focus)',
      source: 'Themed Strength Protocol',
      doseHint: '15 tries total across 3 problems (5–6 moves) matching one grip or style; ≥3 min rest.',
      stopRule: 'Keep your chosen movement/grip focus on every attempt.',
      ropeModes: ['Boulder', 'Spray Wall', 'MoonBoard'],
      showSetsRest: true,
      defaultSets: 15,
      defaultRestMin: 3,
      details: {
        summary: 'Pick one grip or style weakness (slopers, pinches, heel hooks, drop knees) and build a 3-problem strength session around it.',
        whatItTrains: 'Specific strength and movement skill on styles you find awkward outdoors.',
        howToPickLoadOrGrade: '3 problems around V4–V6 featuring your target hold type or angle.',
        stepByStep: [
          'Choose a clear theme (e.g., tufa pinches or steep pockets for your target crag).',
          'Take up to 5 focused tries on each of the 3 problems (15 tries max).',
          'Rest 3–4 minutes between tries.',
        ],
        whenToStop: 'End when grip precision fades.',
        howToProgress: 'Try the same theme on steeper terrain or smaller holds.',
        commonMistakes: ['Skipping the theme and defaulting to your favorite crimp style.'],
      },
    },
    {
      id: 'lockoff_tension',
      label: 'Lock-Off & Steep Body Tension',
      source: 'Steep Lock-Off Protocol',
      doseHint: '2–3s controlled pauses or feet-on steep problems (≥40°); 12–15 tries, ≥3 min rest.',
      stopRule: 'Use positive holds and keep shoulders active; stop if form breaks.',
      ropeModes: ['Boulder', 'Spray Wall', 'MoonBoard'],
      showSetsRest: true,
      defaultSets: 12,
      defaultRestMin: 3,
      details: {
        summary: 'Steep-wall strength practice holding 2–3 second pauses before grabbing holds or keeping feet glued on 40°+ overhangs.',
        whatItTrains: 'Shoulder lock-off strength, core-to-toe tension, and static control on steep rock.',
        howToPickLoadOrGrade: 'V3–V5 problems on steep 40° terrain with positive holds.',
        stepByStep: [
          'Hover your hand 2–3 seconds over each next hold before grabbing it (or climb with strict no-foot-cut tension).',
          'Take 3–4 tries across 3–5 problems (12–15 tries total).',
          'Rest ≥3 minutes between tries.',
        ],
        whenToStop: 'Stop if you swing off holds or rush the pause.',
        howToProgress: 'Use slightly smaller holds or steeper angles.',
        commonMistakes: ['Cutting feet unnecessarily instead of pressing through your toes.'],
      },
    },
    {
      id: 'crux_projecting',
      label: 'Outdoor / Lead Crux Projecting & Redpoint',
      source: '6-Pathway Coaching Framework',
      doseHint: '2–3 serious redpoint or crux-rehearsal tries with full 15–30 min rests.',
      stopRule: 'Stop when quality drops—never force an exhausted 4th project burn.',
      ropeModes: ['Outdoor Lead', 'Lead', 'Top Rope', 'Boulder'],
      showSetsRest: true,
      defaultSets: 3,
      defaultRestMin: 20,
      details: {
        summary: 'Full-rest projecting on your hardest outdoor or indoor sport routes to dial cruxes and execute clean redpoints.',
        whatItTrains: 'Maximal route execution, crux sequence mastery, and redpoint tactics.',
        howToPickLoadOrGrade: 'Your project grade (5.11c–5.12c outdoors, or hard indoor lead projects).',
        stepByStep: [
          'Warm up on 2 easy routes before tying into the project.',
          'Try 1: Hang quickdraws and dial crux moves + rests.',
          'Rest 20–30 minutes, then give 1–2 committed redpoint attempts.',
        ],
        whenToStop: 'Stop when coordination gets clunky or skin overheats.',
        howToProgress: 'Track fewer hangs per try, cleaner rests, and higher high-points.',
        commonMistakes: ['Resting only 10 minutes or skipping a proper warm-up on a cold crag morning.'],
      },
    },
  ],
  Conditioning: [
    {
      id: 'hip_thoracic_mobility',
      label: 'Hip, Thoracic & Climbing Yoga Flow (15–25 min)',
      source: 'Mobility & Prehab Protocol',
      doseHint: '15–25 min dynamic flow: 8–10 reps/side for hips + 45–60s thoracic openers.',
      stopRule: 'Move smoothly into comfortable range—never force sharp joint pinches.',
      ropeModes: ['Floor / Mat', 'Pre-Climb Warmup', 'Rest Day / Hotel'],
      showSetsRest: true,
      defaultSets: 1,
      defaultRestMin: 1,
      details: {
        summary: 'A climbing-focused yoga and mobility sequence that opens hips for high steps/turn-ins and unlocks the upper back for overhead reach.',
        whatItTrains: 'Active hip abduction/external rotation, ankle dorsiflexion, and thoracic extension/rotation.',
        howToPickLoadOrGrade: 'Bodyweight only; use a light band or wooden stick for shoulder pass-throughs if handy.',
        stepByStep: [
          'Dynamic hips: Cossack squats (8/side), deep frog rock-backs (10 reps), and 90/90 hip switches (8/side).',
          'Upper back & chest: kneeling thoracic arch on a bench/bed (8 slow breaths), open-book rotations (8/side), and slow pass-throughs (10 reps).',
          'Finish with 60s pigeon or butterfly hip opener per side with slow nasal breathing.',
        ],
        whenToStop: 'Ease off immediately if you feel pinching at the front of the hip or sharp shoulder discomfort.',
        howToProgress: 'Sink slightly deeper into Cossack squats and hold end-ranges actively for 2–3 seconds before adding range.',
        commonMistakes: ['Rushing through stretches while holding your breath instead of relaxing into each exhale.'],
      },
    },
    {
      id: 'forearm_antagonist_prehab',
      label: 'Forearm Extensors, Wrist & Finger Antagonists (10–12 min)',
      source: 'Elbow & Forearm Balance Protocol',
      doseHint: '3 sets × 15–20 controlled reps per movement, 45–60s rest (light-moderate burn).',
      stopRule: 'Keep weight light enough that every eccentric lowering phase lasts 3 full seconds.',
      ropeModes: ['Floor / Mat', 'Gym Floor', 'Hotel / Portable'],
      showSetsRest: true,
      defaultSets: 3,
      defaultRestMin: 1,
      details: {
        summary: 'Balances heavy gripping and crimping by strengthening the muscles that open the fingers, extend the wrists, and rotate the forearm.',
        whatItTrains: 'Extensor endurance, elbow-tendon resilience, and balanced wrist tracking under steep climbing loads.',
        howToPickLoadOrGrade: 'Use a 1–3 kg dumbbell/water bottle or light finger band—stop with 2–3 smooth reps left.',
        stepByStep: [
          'Eccentric reverse wrist curls: 3 × 15–20 reps (lift with help, lower slowly over 3s).',
          'Finger-extensor band openings: 3 × 20 reps with a crisp 1s spread hold.',
          'Pronator/supinator hammer rotations: 3 × 12 slow reps each way with elbow tucked at 90°.',
        ],
        whenToStop: 'Stop if you feel sharp pain on the outside or inside elbow bone; lower the load.',
        howToProgress: 'Add 2–3 reps up to 20 before nudging dumbbell weight up by 0.5–1 kg.',
        commonMistakes: ['Swinging heavy weights fast instead of slowing down the lowering phase.'],
      },
    },
    {
      id: 'shoulder_scapular_stability',
      label: 'Scapular Pulls, Rotator Cuff & Overhead Push Balance (15–20 min)',
      source: 'Shoulder Stability & Antagonist Protocol',
      doseHint: '3 sets × 8–12 crisp reps per exercise, 60–90s rest between sets.',
      stopRule: 'Keep ribs down and shoulder blades controlled—never shrug toward the ears.',
      ropeModes: ['Gym Floor', 'Pull-Up Bar + Band', 'Floor / Mat'],
      showSetsRest: true,
      defaultSets: 3,
      defaultRestMin: 1.5,
      details: {
        summary: 'Keeps shoulders solid on lock-offs and dynamic moves by pairing scapular control with pushing antagonists.',
        whatItTrains: 'Lower-trap/scapular upward rotation, external rotator cuff strength, and chest/shoulder push balance.',
        howToPickLoadOrGrade: 'Light band or bodyweight; choose push-up/press variations where the last 2 reps stay strict.',
        stepByStep: [
          'Scapular pull-ups (straight arms): 3 × 8–10 reps with a 2s pause at the top.',
          'Prone or band I-Y-T raises: 3 × 6–8 slow reps each position.',
          'External cuff rotations (elbow tucked): 3 × 12/side.',
          'Push-ups or overhead dumbbell press: 3 × 8–12 smooth reps.',
        ],
        whenToStop: 'Stop the set if your lower back arches excessively or shoulders roll forward.',
        howToProgress: 'Slow down the pause on scapular pulls or progress push-ups (floor → elevated feet / rings).',
        commonMistakes: ['Skipping rotator-cuff and pushing work until a shoulder starts feeling cranky.'],
      },
    },
    {
      id: 'climbing_core_tension',
      label: 'Climbing Core & Posterior-Chain Tension (15–20 min)',
      source: 'Steep Body-Tension Protocol',
      doseHint: '3–4 sets × 6–10 crisp reps or 20–30s high-tension holds, 60–90s rest.',
      stopRule: 'Stop the set as soon as your lower back sags or swings take over.',
      ropeModes: ['Pull-Up Bar', 'Floor / Mat', 'Gym Floor'],
      showSetsRest: true,
      defaultSets: 3,
      defaultRestMin: 1.5,
      details: {
        summary: 'Builds front-to-back body tension so your toes stay glued on steep overhangs and heel hooks pull harder.',
        whatItTrains: 'Anterior core anti-extension, anti-rotation stability, and hamstring/glute heel-hook drive.',
        howToPickLoadOrGrade: 'Pick the hardest progression you can control strictly for 6–10 reps or 25 seconds.',
        stepByStep: [
          'Hanging knee/toes-to-bar raises or front-lever tucks: 3 × 6–8 controlled reps (no kipping).',
          'Hollow-body hold (or dead-bug progression): 3 × 20–30s keeping low back pressed flat.',
          'Anti-rotation Pallof press (or side plank with leg lift): 3 × 10/side or 25s/side.',
          'Single-leg glute-hamstring bridge (feet on bench/wall): 3 × 8–10/side.',
        ],
        whenToStop: 'Cut the hold early if you lose neutral spine position or start holding your breath.',
        howToProgress: 'Extend lever arm gradually (bent knees → one leg out → straight legs) before adding sets.',
        commonMistakes: ['Doing 50 fast crunches instead of short, climbing-specific high-tension holds.'],
      },
    },
    {
      id: 'active_recovery_stretching',
      label: 'Evening Static Stretching & Breathing Reset (15–20 min)',
      source: 'Recovery & Down-Regulation Protocol',
      doseHint: '60–90s gentle static holds per muscle group + 5 min slow nasal breathing.',
      stopRule: 'Keep stretch intensity mild (4–5/10); never push into discomfort right before sleep.',
      ropeModes: ['Floor / Mat', 'Rest Day / Hotel'],
      showSetsRest: true,
      defaultSets: 1,
      defaultRestMin: 1,
      details: {
        summary: 'A calming end-of-day reset ideal for rest days, de-load weeks, and recovering from long-haul jet-lag.',
        whatItTrains: 'Tissue relaxation, soft-tissue range of motion, and parasympathetic down-regulation.',
        howToPickLoadOrGrade: 'No equipment required—floor, folded towel, or doorway works anywhere.',
        stepByStep: [
          'Forearm flexor & extensor wall/floor stretches: 60s each side.',
          'Doorway chest + kneeling lat stretch: 60–90s each side.',
          'Hamstring strap/towel stretch + figure-4 glute opener + calf stretch: 60–90s each side.',
          'Finish lying flat with 4s inhale / 6s exhale nasal breathing for 3–5 minutes.',
        ],
        whenToStop: 'Back off slightly if a muscle shakes or breathing stops feeling effortless.',
        howToProgress: 'Pair consistently with travel evenings and hard Power Endurance days; measure success by calmer morning HRV/rested feel.',
        commonMistakes: ['Turning a calming evening stretch into aggressive forced splits.'],
      },
    },
  ],
};

export const FINGER_EXERCISE_CATALOG: FingerExerciseDefinition[] = [
  {
    id: 'pickup_block',
    category: 'tendon_neural',
    categoryLabel: 'Tendon & Neural Force',
    loadMode: 'external_kg',
    label: 'Heavy Block Pulls (3–5s Recruitment)',
    source: 'Tendon & Neural Force Protocol',
    doseHint: '3–4 sets × 3–5 reps @ 3s pull (85–95% max), 3–4 min rest (1–2 RIR).',
    quickSpec: {
      targetLoad: '85–95% of 3s max (1–2 RIR, external kg)',
      dose: '3–4 sets × 3–5 reps · 3s hold · 3–4 min rest',
      warmup: 'Ramp: 50% × 4 → 70% × 3 → 82% × 2 (90–120s rest)',
    },
    details: {
      summary: 'Heavy floor-based edge pulls for fast motor-unit recruitment and tendon stiffness without shoulder fatigue.',
      whatItTrains: 'Peak neural drive, rate of force development, and tendon stiffness per hand.',
      howToPickLoadOrGrade: 'Pick a weight where the last rep leaves 1–2 clean reps in reserve with strict half-crimp form.',
      stepByStep: [
        'Warm up progressively over 3–4 light pulls up to ~82% of working load.',
        'Ramp smoothly off the floor and hold 3–5 seconds per hand.',
        'Rest 3–4 minutes between sets so force stays crisp.',
      ],
      whenToStop: 'Stop adding load if your middle knuckle opens or RIR drops below 1.',
      howToProgress: 'Add +0.5 to +1.0 kg once all working sets hit 2 RIR cleanly.',
      commonMistakes: ['Yanking off the floor instead of building tension smoothly over 1 second.'],
    },
  },
  {
    id: 'two_arm_hang',
    category: 'tendon_neural',
    categoryLabel: 'Tendon & Neural Force',
    loadMode: 'bw_plus_kg',
    label: 'Heavy Max Hangs (7–10s Isometric)',
    source: 'Tendon & Neural Force Protocol',
    doseHint: '4–5 sets × 1 rep × 7–10s hold on 20mm edge (85–95% max), 3–5 min rest.',
    quickSpec: {
      targetLoad: '85–95% max (BW + added kg, 1–3s in reserve)',
      dose: '4–5 sets × 1 rep · 7–10s hold · 3–5 min rest',
      warmup: '10–15 min easy climbing + 3 progressive light hangs',
    },
    details: {
      summary: 'Classic yielding isometric hang on a 20mm edge linking high finger load with active shoulders and core.',
      whatItTrains: 'Maximal isometric finger force, tendon stiffness, and upper-body tension transfer.',
      howToPickLoadOrGrade: 'Add or remove weight so a 10-second hold stops with 1–3 seconds in reserve.',
      stepByStep: [
        'Warm up shoulders with scapular pulls and progressive submaximal hangs.',
        'Hang 7–10 seconds with engaged shoulders and steady breathing.',
        'Rest a full 3–5 minutes between sets.',
      ],
      whenToStop: 'End the set if fingers unroll before 7 seconds or shoulders collapse.',
      howToProgress: 'Increase load by +1–2 kg only when 12+ seconds feels controlled.',
      commonMistakes: ['Cutting rest to 90 seconds, turning max strength into fatigue work.'],
    },
  },
  {
    id: 'submax_tendon_pulls',
    category: 'tendon_neural',
    categoryLabel: 'Tendon & Neural Force',
    loadMode: 'external_kg',
    label: 'Submaximal Tendon Pulls (40% Collagen Pulse)',
    source: 'High-Frequency Tendon Protocol',
    doseHint: '10 min session · 10s on / 50s off @ ~40% max (feet on ground or light block).',
    quickSpec: {
      targetLoad: '~40% of max (easy, pain-free light tension)',
      dose: '10 sets × 1 rep · 10s on / 50s off (10 min total)',
      warmup: '2–3 very light 5s squeezes (minimal warmup needed)',
    },
    details: {
      summary: 'Low-intensity submaximal loading that stimulates tendon and pulley remodeling with almost zero fatigue.',
      whatItTrains: 'Connective-tissue collagen signaling, tendon resilience, and finger comfort between hard sessions.',
      howToPickLoadOrGrade: 'Use roughly 40% of max load—feels easy with zero pump or strain.',
      stepByStep: [
        'Stand with feet on the floor under a hangboard or hold a light block.',
        'Pull smoothly for 10 seconds at ~40% effort, then rest 50 seconds.',
        'Repeat for 10 minutes; allow 6+ hours before any hard climbing session.',
      ],
      whenToStop: 'Stop immediately if any sharp joint discomfort occurs.',
      howToProgress: 'Stay consistent (3–5×/week in base blocks) before gently raising load.',
      commonMistakes: ['Pulling too hard (above 50%), which turns a recovery tendon pulse into fatigue.'],
    },
  },
  {
    id: 'dynamic_finger_curls',
    category: 'muscle_hypertrophy',
    categoryLabel: 'Forearm Muscle Hypertrophy',
    loadMode: 'external_kg',
    label: 'Dynamic Finger Curls (8–12r Full-ROM Flexors)',
    source: 'Forearm Hypertrophy Protocol',
    doseHint: '3–4 sets × 8–12 reps (2–3s slow eccentric unroll + curl), 2 min rest (1–2 RIR).',
    quickSpec: {
      targetLoad: 'Moderate load hitting 8–12 reps at 1–2 RIR',
      dose: '3–4 sets × 8–12 reps · 2–3s slow lower · 2 min rest',
      warmup: '2 light sets of 10 smooth rolls before working weight',
    },
    details: {
      summary: 'Full range-of-motion isotonic finger rolls with dumbbells, barbell, or loading pin for deep flexor muscle growth.',
      whatItTrains: 'Direct forearm flexor muscle cross-sectional size with lower acute pulley stress than crimping.',
      howToPickLoadOrGrade: 'Choose a weight where reps 10–12 feel slow and challenging while keeping full finger control.',
      stepByStep: [
        'Rest forearms on thighs/bench with wrists stable and hands open off the edge.',
        'Slowly let the bar/weight roll down to the distal fingertips over 2–3 seconds.',
        'Curl smoothly back up through a full finger close; pause briefly at the top.',
      ],
      whenToStop: 'End the set when grip unrolls abruptly instead of lowering under control.',
      howToProgress: 'Build from 8 reps to 12 reps cleanly, then add +1–2.5 kg.',
      commonMistakes: ['Dropping the weight too fast and skipping the slow eccentric unroll.'],
    },
  },
  {
    id: 'density_hangs',
    category: 'muscle_hypertrophy',
    categoryLabel: 'Forearm Muscle Hypertrophy',
    loadMode: 'bw_plus_kg',
    label: 'Density Hangs (25–40s Continuous to Failure)',
    source: 'Long-Duration Isometric Hypertrophy Protocol',
    doseHint: '3–4 sets × 25–40s continuous hang @ ~60–75% max on 20mm edge, 3 min rest.',
    quickSpec: {
      targetLoad: '~60–75% max (BW or assisted/added for 25–40s)',
      dose: '3–4 sets × 1 rep · 25–40s continuous · 3 min rest',
      warmup: '10 min light climbing + 2 easy 10s hangs',
    },
    details: {
      summary: 'Long continuous isometric hangs near muscular failure that drive deep blood-flow occlusion and structural density.',
      whatItTrains: 'Forearm muscle hypertrophy via high time-under-tension plus muscle-tendon junction resilience.',
      howToPickLoadOrGrade: 'Select a load/edge where you reach strong fatigue right between 25 and 40 seconds.',
      stepByStep: [
        'Engage shoulders cleanly on a 20mm+ edge with relaxed neck and steady breathing.',
        'Hold continuously with zero shaking out for 25–40 seconds.',
        'Rest 3 minutes between sets.',
      ],
      whenToStop: 'Step down cleanly when fingers begin to slowly slide open.',
      howToProgress: 'Add small weight once you hit 40 clean seconds on all sets.',
      commonMistakes: ['Going too heavy and failing under 15s, or holding breath during the hang.'],
    },
  },
  {
    id: 'repeaters_7_3',
    category: 'muscle_hypertrophy',
    categoryLabel: 'Forearm Muscle Hypertrophy',
    loadMode: 'block_or_hang',
    label: 'Heavy Hypertrophy Repeaters (7s:3s Block or Hangboard)',
    source: 'Intermittent Hypertrophy Protocol',
    doseHint: '4–5 sets × 6–7 reps (7s on / 3s off @ ~70–75% max), 2.5–3 min rest.',
    quickSpec: {
      targetLoad: '~70–75% max (1–2 RIR on final rep; block or hang)',
      dose: '4–5 sets × 6–7 reps · 7s on / 3s off · 2.5–3m rest',
      warmup: 'Ramp: 2 easy sets of 3×(7s/3s) at ~45–55% effort',
    },
    details: {
      summary: 'High time-under-tension 7s:3s intervals usable on either a portable 20mm block or a hangboard.',
      whatItTrains: 'Hypertrophic forearm pump (~170–210s total TUT) plus repeated high-tension grip endurance.',
      howToPickLoadOrGrade: 'Pick a load where rep 6–7 produces heavy forearm burn with 1–2 reps in reserve.',
      stepByStep: [
        'Tag Block or Hangboard in the logger so % bodyweight tracks accurately.',
        'Complete 6–7 cycles of 7 seconds pulling / 3 seconds light micro-release.',
        'Rest 2.5–3 minutes between sets.',
      ],
      whenToStop: 'Stop the set if grip posture breaks before rep 5.',
      howToProgress: 'Hit all 5 sets × 7 reps cleanly before adding +1–2 kg.',
      commonMistakes: ['Using max-hang weight and failing by rep 3 instead of accumulating tension.'],
    },
  },
];

export const FEELING_STRONG_SCALE = [
  { level: 1, label: 'Terrible', desc: 'Drained / struggling / low coordination' },
  { level: 2, label: 'Low', desc: 'Below normal / heavy / sluggish' },
  { level: 3, label: 'Normal', desc: 'Steady normal feeling' },
  { level: 4, label: 'Strong', desc: 'Snappy, controlled & high quality' },
  { level: 5, label: 'Top Shape', desc: 'Peak freshness, power & flow' },
];

export const TECHNIQUE_CUES = [
  'No specific cue',
  'Quiet / Precise Feet',
  'Find the Rest / Relax Arms',
  'Plan Then Climb (Thinkbox / Playbox)',
  'Route Reading & Rest Map',
  'Steady Breathing & Pace',
  'Section Linking',
];

export const WHITE_PAPER_PRINCIPLES = [
  'Three-Pillar Separation (R01/R31): Fresh Strength, Power Endurance / rest recovery, and low-pump Endurance are trained and tracked separately.',
  'Dose & Quality Protection (R11/R16/R24): Keep full rests—never shorten rests just to finish a workout label. Stop or simplify when movement quality drops.',
  'No Catch-Up Stacking (R23): Missed or changed sessions are never repaid by doubling the next workout.',
  'Outdoor Load Accounting (R14): Outdoor days count toward weekly load and adjust surrounding indoor intensity.',
  'Peaking & Taper (R25): Keep finger force and crisp moves while cutting total duration 40–60% in the final 1–2 weeks before your target goal trip.',
  'Jet-Lag Recovery (~7 Days): After international travel (≥3h timezone shift), allow ~7 days to recover—cap deep-pump Power Endurance early while keeping crisp finger recruitment and mobility.',
  'Finger Strength Retention (>7d Guard) & Priorities: Going >7 days without finger loading or MoonBoard/limit substitute risks strength loss. Prioritize P1 Anchor -> P2 Primary Climb -> P3 Conditioning/Mobility.',
];

export interface MethodSetConfig {
  itemLabel: string;
  defaultCount: number;
  outcomes: string[];
  gradeLabel: string;
  gradePlaceholder: string;
  secondaryGradeLabel?: string;
  secondaryGradePlaceholder?: string;
  hasDurationMin?: boolean;
  defaultDurationMin?: number;
  hasMaxHold?: boolean;
  hasMoves?: boolean;
  defaultMoves?: number;
  hasTries?: boolean;
  commentPlaceholder: string;
}

export function getMethodSetConfig(drillId: string): MethodSetConfig {
  switch (drillId) {
    case 'double_laps':
      return {
        itemLabel: 'Set',
        defaultCount: 3,
        outcomes: ['2/2 Clean', 'Fell Lap 2', 'Hung / Took'],
        gradeLabel: 'Route Grade',
        gradePlaceholder: 'e.g. 6b+',
        commentPlaceholder: 'How both laps felt (e.g. good mid-wall shake, pumped near top)',
      };
    case 'routes_2x4':
      return {
        itemLabel: 'Set',
        defaultCount: 3,
        outcomes: ['2/2 Clean', 'Hung Lap 1', 'Fell Lap 2'],
        gradeLabel: 'Hard Grade',
        gradePlaceholder: 'e.g. 6c',
        secondaryGradeLabel: 'Easy Lap Grade',
        secondaryGradePlaceholder: 'e.g. 6a+',
        commentPlaceholder: 'Recovery on easy lap or where forearm pump peaked',
      };
    case 'spray_circuit':
    case 'circuit_15_20':
      return {
        itemLabel: 'Set',
        defaultCount: 4,
        outcomes: ['Finished', 'Highpoint', 'Fell Early'],
        gradeLabel: 'Circuit / Difficulty',
        gradePlaceholder: 'e.g. Benchmark Circuit',
        hasMaxHold: true,
        commentPlaceholder: 'Where pump built up, rest hold quality, or feet notes',
      };
    case 'arc':
    case 'endurance_circles':
    case 'continuous_endurance':
      return {
        itemLabel: 'Set',
        defaultCount: drillId === 'continuous_endurance' ? 1 : drillId === 'endurance_circles' ? 3 : 2,
        outcomes: ['Pump ≤ 3', 'Pump 4+'],
        gradeLabel: 'Grade / Terrain',
        gradePlaceholder: 'e.g. 5.9–5.10a',
        hasDurationMin: true,
        defaultDurationMin: drillId === 'endurance_circles' ? 6 : drillId === 'continuous_endurance' ? 15 : 22,
        commentPlaceholder: 'Breathing, forearm comfort, footwork note for this set',
      };
    case 'moves_300':
      return {
        itemLabel: 'Set',
        defaultCount: 3,
        outcomes: ['Pump ≤ 3', 'Pump 4+'],
        gradeLabel: 'Terrain / Wall',
        gradePlaceholder: 'e.g. Vertical jugs',
        hasMoves: true,
        defaultMoves: 100,
        commentPlaceholder: 'Move flow and pacing across the 100 moves',
      };
    case 'boulder_4x4_bible':
    case 'boulder_4x4_horst':
      return {
        itemLabel: 'Boulder',
        defaultCount: 4,
        outcomes: ['4/4 Clean', '3/4 Reps', 'Fell Early'],
        gradeLabel: 'Boulder Grade',
        gradePlaceholder: 'e.g. V3',
        commentPlaceholder: 'Pump by rep 4 and rest timing on this boulder',
      };
    case 'moonboard':
    case 'prepared_limit':
    case 'max_bouldering':
    case 'boulder_pyramid':
    case 'themed_bouldering':
    case 'lockoff_tension':
      return {
        itemLabel: 'Boulder',
        defaultCount: drillId === 'boulder_pyramid' ? 5 : 3,
        outcomes: ['Flash', 'Sent', 'Project'],
        gradeLabel: 'Grade',
        gradePlaceholder: 'e.g. V5',
        hasTries: true,
        commentPlaceholder: 'Crux move, body tension, or what unlocked it',
      };
    case 'crux_projecting':
      return {
        itemLabel: 'Attempt',
        defaultCount: 3,
        outcomes: ['Sent / RP', 'Low Falls', 'Hung / Beta'],
        gradeLabel: 'Route Grade',
        gradePlaceholder: 'e.g. 7a',
        hasTries: true,
        commentPlaceholder: 'Highpoint, crux beta check, or rest efficiency',
      };
    case 'yoyo_routes':
      return {
        itemLabel: 'Set',
        defaultCount: 3,
        outcomes: ['Clean Yo-Yo', 'Stopped Downclimb', 'Fell'],
        gradeLabel: 'Lead Grade',
        gradePlaceholder: 'e.g. 6a+',
        secondaryGradeLabel: 'TR Grade',
        secondaryGradePlaceholder: 'e.g. 6b',
        commentPlaceholder: 'Downclimb control and top-rope lap feel',
      };
    case 'hip_thoracic_mobility':
    case 'active_recovery_stretching':
      return {
        itemLabel: 'Block',
        defaultCount: 1,
        outcomes: ['Completed', 'Partial / Light', 'Skipped'],
        gradeLabel: 'Focus Area',
        gradePlaceholder: 'e.g. Hips + Thoracic',
        hasDurationMin: true,
        defaultDurationMin: 20,
        commentPlaceholder: 'Tight spots, breathing calmness, or how loose you felt after',
      };
    case 'forearm_antagonist_prehab':
    case 'shoulder_scapular_stability':
    case 'climbing_core_tension':
      return {
        itemLabel: 'Exercise',
        defaultCount: 3,
        outcomes: ['Clean Sets', 'Reduced Load', 'Stopped Early'],
        gradeLabel: 'Movement / Load',
        gradePlaceholder: 'e.g. 3×15 Rev Wrist Curl (2kg)',
        commentPlaceholder: 'Form quality, tempo, or left/right balance',
      };
    default:
      return {
        itemLabel: 'Route',
        defaultCount: 4,
        outcomes: ['Clean / Sent', 'Hung / Worked', 'Fell'],
        gradeLabel: 'Grade',
        gradePlaceholder: 'e.g. 6b',
        commentPlaceholder: 'Key beta, clips, or how your forearms felt',
      };
  }
}

export function findMethodMeta(drillId: string | null | undefined): MethodDefinition | undefined {
  if (!drillId) return undefined;
  for (const list of Object.values(CLIMBING_METHODS_BY_TYPE)) {
    const found = list.find((m) => m.id === drillId);
    if (found) return found;
  }
  return undefined;
}

export function findFingerMeta(protoId: string | null | undefined): FingerExerciseDefinition | undefined {
  if (!protoId) return undefined;
  return FINGER_EXERCISE_CATALOG.find((f) => f.id === protoId);
}

const OFFLINE_PROGRAM_KEY = 'climblog_offline_program_v3';

export const DEFAULT_SEEDED_PROGRAM_WEEKS: ProgramWeek[] = [];

export function localTodayIso(): string {
  const now = new Date();
  const offsetMs = now.getTimezoneOffset() * 60000;
  return new Date(now.getTime() - offsetMs).toISOString().slice(0, 10);
}

function formatShortDateRange(startIso: string, endIso: string): string {
  const s = new Date(`${startIso}T00:00:00Z`);
  const e = new Date(`${endIso}T00:00:00Z`);
  const sMon = s.toLocaleString('en-US', { month: 'short', timeZone: 'UTC' });
  const eMon = e.toLocaleString('en-US', { month: 'short', timeZone: 'UTC' });
  const sDay = s.getUTCDate();
  const eDay = e.getUTCDate();
  return sMon === eMon ? `${sMon} ${sDay}–${eDay}` : `${sMon} ${sDay}–${eMon} ${eDay}`;
}

export function buildDefaultRollingProgramWeeks(
  refDateStr?: string,
  holidayCfg?: Partial<ClimbingHolidayConfig> | null
): ProgramWeek[] {
  const refIso = refDateStr || localTodayIso();
  const ref = new Date(`${refIso}T00:00:00Z`);
  const dayNum = ref.getUTCDay() || 7;
  const currentMonIso = addDaysIso(refIso, 1 - dayNum);
  const weeks: ProgramWeek[] = [];

  const tripStart =
    holidayCfg?.start_date && /^\d{4}-\d{2}-\d{2}$/.test(holidayCfg.start_date) && Number(holidayCfg.start_date.slice(0, 4)) >= 2020
      ? holidayCfg.start_date
      : null;
  const tripEnd =
    holidayCfg?.end_date && /^\d{4}-\d{2}-\d{2}$/.test(holidayCfg.end_date)
      ? holidayCfg.end_date
      : tripStart;
  const tripMonIso = tripStart
    ? addDaysIso(tripStart, 1 - (new Date(`${tripStart}T00:00:00Z`).getUTCDay() || 7))
    : null;
  const tripEndMonIso = tripEnd
    ? addDaysIso(tripEnd, 1 - (new Date(`${tripEnd}T00:00:00Z`).getUTCDay() || 7))
    : tripMonIso;
  const tripOffsetEnd = tripEndMonIso
    ? Math.max(4, Math.min(12, Math.round((new Date(`${tripEndMonIso}T00:00:00Z`).getTime() - new Date(`${currentMonIso}T00:00:00Z`).getTime()) / (7 * 86400000))))
    : 4;

  for (let offset = -1; offset <= tripOffsetEnd; offset++) {
    const monIso = addDaysIso(currentMonIso, offset * 7);
    const sunIso = addDaysIso(monIso, 6);
    const weekCode = computeIsoWeekCode(monIso);
    const isoWeekNum = Number(weekCode.slice(-2)) || 1;
    const isTripWeek = Boolean(tripMonIso && tripEndMonIso && monIso >= tripMonIso && monIso <= tripEndMonIso);
    const wksToTrip = tripMonIso
      ? Math.round((new Date(`${tripMonIso}T00:00:00Z`).getTime() - new Date(`${monIso}T00:00:00Z`).getTime()) / (7 * 86400000))
      : 99;
    const isTaper = wksToTrip === 1;
    const isSpecificity = wksToTrip === 2 || wksToTrip === 3;
    const isDeload = isTaper ? 1 : !isTripWeek && !isSpecificity && isoWeekNum % 4 === 0 ? 1 : 0;
    const phaseLabel = isTripWeek
      ? 'Goal Performance Trip'
      : isTaper
      ? 'Peaking Taper'
      : isSpecificity
      ? 'Specificity & Redpoint'
      : isDeload
      ? 'De-load / Recovery'
      : offset >= 3
      ? 'Specificity & Redpoint'
      : 'Aerobic Base & Power Endurance';

    const tueDate = addDaysIso(monIso, 1);
    const thuDate = addDaysIso(monIso, 3);
    const sunDate = sunIso;

    const sessions: ProgramSession[] = [
      {
        id: `prog-${weekCode}-tuesday`,
        week_code: weekCode,
        weekday: 'Tuesday',
        iso_weekday: 2,
        date: tueDate,
        is_deload: isDeload,
        session_type: 'Endurance',
        drill_type: 'arc',
        rope_mode: 'Auto-Belay',
        target_dose: isDeload
          ? 'De-load ARC: 2 sets × 15–20 min relaxed climbing (Pump ≤ 3/10).'
          : 'ARC 2 sets × 20–24 min continuous easy climbing (keep Pump ≤ 3/10).',
        prescription_summary: isDeload
          ? 'De-load ARC: 2 sets × 15–20 min relaxed climbing (keep Pump ≤ 3/10).'
          : 'ARC 2 sets × 20–24 min continuous easy climbing (keep Pump ≤ 3/10).',
        stop_rule: 'Step to easier holds immediately if pump exceeds 3–4/10.',
        technique_cue: 'Steady Breathing & Pace',
        include_finger: 1,
        finger_prescription: isDeload
          ? 'Pickup Block 2×3 @ comfortable load (10mm Half Crimp)'
          : 'Pickup Block 3×4 @ working load (10mm Half Crimp, RIR 1–2)',
        finger_protocol: 'pickup_block',
        finger_edge_mm: 10,
        finger_sets: isDeload ? 2 : 3,
        finger_reps: isDeload ? 3 : 4,
        finger_weight_kg: null,
        status: 'planned',
      },
      {
        id: `prog-${weekCode}-thursday`,
        week_code: weekCode,
        weekday: 'Thursday',
        iso_weekday: 4,
        date: thuDate,
        is_deload: isDeload,
        session_type: isDeload ? 'Endurance' : 'Power Endurance',
        drill_type: isDeload ? 'easy_mileage' : 'double_laps',
        rope_mode: 'Lead',
        target_dose: isDeload
          ? 'De-load: 4–5 comfortable single routes (Pump ≤ 4/10, no double laps).'
          : '2–3 Double-Lap sets on familiar routes (Lead or Top Rope, full 8–10 min rest).',
        prescription_summary: isDeload
          ? 'De-load: 4–5 comfortable single routes (Pump ≤ 4/10, no double laps).'
          : '2–3 Double-Lap sets on familiar routes (Lead or Top Rope, full 8–10 min rest).',
        stop_rule: isDeload
          ? 'Leave the gym feeling fresh.'
          : 'Stop adding sets if movement quality drops; keep full 8–10 min rests.',
        technique_cue: 'Find the Rest / Relax Arms',
        include_finger: 0,
        finger_prescription: null,
        finger_protocol: null,
        finger_edge_mm: null,
        finger_sets: null,
        finger_reps: null,
        finger_weight_kg: null,
        status: 'planned',
      },
      {
        id: `prog-${weekCode}-sunday`,
        week_code: weekCode,
        weekday: 'Sunday',
        iso_weekday: 7,
        date: sunDate,
        is_deload: isDeload,
        session_type: isDeload ? 'Endurance' : 'Strength',
        drill_type: isDeload ? 'easy_mileage' : 'crux_projecting',
        rope_mode: 'Outdoor Lead',
        target_dose: isDeload
          ? 'Easy outdoor or gym mileage; finish feeling fresher than you started.'
          : 'Projecting day: 2–3 serious attempts with full 15–20 min rests; stop while sharp.',
        prescription_summary: isDeload
          ? 'Easy outdoor or gym mileage; finish feeling fresher than you started.'
          : 'Projecting day: 2–3 serious attempts with full 15–20 min rests; stop while sharp.',
        stop_rule: isDeload ? 'Keep pump ≤ 4/10.' : 'Protect freshness; never force an exhausted extra burn.',
        technique_cue: 'Route Reading & Rest Map',
        include_finger: 0,
        finger_prescription: null,
        finger_protocol: null,
        finger_edge_mm: null,
        finger_sets: null,
        finger_reps: null,
        finger_weight_kg: null,
        status: 'planned',
      },
    ];

    weeks.push({
      week_code: weekCode,
      date_range: formatShortDateRange(monIso, sunIso),
      start_date: monIso,
      phase_label: phaseLabel,
      is_deload: isDeload,
      week_notes: isDeload ? 'Scheduled recovery & absorption week' : '',
      sessions,
    });
  }

  return weeks;
}

function encodeBase64UrlUtf8(str: string): string {
  const bytes = new TextEncoder().encode(str);
  let bin = '';
  for (let i = 0; i < bytes.length; i++) bin += String.fromCharCode(bytes[i]);
  return btoa(bin).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

function decodeBase64UrlUtf8(b64u: string): string {
  const b64 = b64u.replace(/-/g, '+').replace(/_/g, '/');
  const pad = b64.length % 4 ? '='.repeat(4 - (b64.length % 4)) : '';
  const bin = atob(b64 + pad);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

export function encodeProgramShareHash(weeks: ProgramWeek[]): string {
  const curWk = computeIsoWeekCode(localTodayIso());
  const upcoming = weeks.filter((w) => w.week_code >= curWk).slice(0, 4);
  const compact = (upcoming.length > 0 ? upcoming : weeks.slice(-4)).map((w) => ({
    ...w,
    actual_climbing: undefined,
    actual_finger: undefined,
  }));
  return `#plan=${encodeBase64UrlUtf8(JSON.stringify(compact))}`;
}

export function isCustomProgramLoaded(): boolean {
  try {
    const raw = localStorage.getItem(OFFLINE_PROGRAM_KEY);
    if (!raw) return false;
    const parsed = JSON.parse(raw);
    return parsed?.source === 'mac_sync';
  } catch {
    return false;
  }
}

export function loadOfflineProgram(): ProgramWeek[] {
  try {
    if (typeof window !== 'undefined' && window.location.hash.startsWith('#plan=')) {
      const encoded = window.location.hash.slice(6);
      const parsed = JSON.parse(decodeBase64UrlUtf8(encoded));
      const hashWeeks: ProgramWeek[] | null = Array.isArray(parsed)
        ? parsed
        : parsed && Array.isArray(parsed.weeks)
        ? parsed.weeks
        : null;
      if (hashWeeks && hashWeeks.length > 0) {
        saveOfflineProgram(hashWeeks, 'mac_sync');
        window.history.replaceState(null, '', window.location.pathname + window.location.search);
        return hashWeeks;
      }
    }
  } catch {
    // ignore invalid hash
  }

  try {
    const raw = localStorage.getItem(OFFLINE_PROGRAM_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      const savedWeeks: ProgramWeek[] | null = Array.isArray(parsed)
        ? parsed
        : parsed && Array.isArray(parsed.weeks)
        ? parsed.weeks
        : null;
      if (savedWeeks && savedWeeks.length > 0) {
        const curWk = computeIsoWeekCode(localTodayIso());
        if (savedWeeks.some((w) => w.week_code >= curWk)) {
          return savedWeeks;
        }
      }
    }
  } catch {
    // fall through
  }

  return buildDefaultRollingProgramWeeks();
}

export function saveOfflineProgram(weeks: ProgramWeek[], source: 'mac_sync' | 'default' = 'mac_sync'): void {
  const payload = { updated_at: new Date().toISOString(), source, weeks };
  localStorage.setItem(OFFLINE_PROGRAM_KEY, JSON.stringify(payload));
  void idbSet(OFFLINE_PROGRAM_KEY, payload);
}

export async function initPersistentProgram(): Promise<ProgramWeek[] | null> {
  if (isCustomProgramLoaded()) return null;
  const cached = await idbGet<{ source?: string; weeks?: ProgramWeek[] }>(OFFLINE_PROGRAM_KEY);
  if (cached && cached.source === 'mac_sync' && Array.isArray(cached.weeks) && cached.weeks.length > 0) {
    localStorage.setItem(OFFLINE_PROGRAM_KEY, JSON.stringify(cached));
    return cached.weeks;
  }
  return null;
}

export function findOfflineSuggestionForDate(weeks: ProgramWeek[], targetDate: string): {
  week: ProgramWeek | null;
  exact: ProgramSession | null;
  thisWeekSessions: ProgramSession[];
} {
  const allSessions = weeks.flatMap((w) => w.sessions || []);
  const exact = allSessions.find((s) => s.date === targetDate) || null;
  const week =
    weeks.find((w) => (w.sessions || []).some((s) => s.date === targetDate)) ||
    weeks.find((w) => targetDate >= w.start_date && targetDate <= addDaysIso(w.start_date, 6)) ||
    null;
  return {
    week,
    exact,
    thisWeekSessions: week?.sessions || [],
  };
}

function addDaysIso(iso: string, days: number): string {
  const d = new Date(`${iso}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}
