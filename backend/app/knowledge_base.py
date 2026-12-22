"""Plain-English climbing & finger training catalog, detailed guides, and 6-Pathway evidence rules."""

from __future__ import annotations

from typing import Any

TRAINING_PRINCIPLES: list[tuple[str, str]] = [
    (
        "pathway",
        "Active Pathway: V4–V6 Sport Climbing (consistent V5 / projecting V6 boulder capacity; 5.12a–5.12c outdoor sport target; fixed Tue finger+endurance/board, Thu indoor lead/PE, Weekend outdoor lead).",
    ),
    (
        "rule",
        "Three-Pillar Separation (R01/R31): Keep fresh hard-move Strength, sustained Power Endurance / rest recovery, and low-pump Endurance distinct. Boulder capacity informs fresh crux moves, not lead pacing or linking.",
    ),
    (
        "rule",
        "Dose & Quality Protection (R11/R16/R24): Preserve complete source doses and rests—never shorten rests just to finish a workout label. Simplify or stop when movement quality drops.",
    ),
    (
        "rule",
        "No Catch-Up Stacking (R23): Missed or interrupted sessions are never repaid by doubling subsequent workload.",
    ),
    (
        "rule",
        "Outdoor Load Accounting (R14): Outdoor days count in weekly load and modify surrounding indoor intensity before performance days.",
    ),
    (
        "rule",
        "Peaking & Taper (R25): Maintain finger force and crisp moves while shifting toward goal-route styles; taper 1–2 weeks prior by cutting duration 40–60% while keeping intensity sharp.",
    ),
    (
        "rule",
        "Jet-Lag Recovery Window (~7 Days): After international travel (>=3h timezone shift), allow ~7 days for circadian & autonomic recovery—cap deep-pump Power Endurance early in the week while keeping crisp, low-volume finger recruitment and mobility.",
    ),
    (
        "rule",
        "Finger Strength Retention (<7-Day Window) & Workout Priority: Going >7 days without high-recruitment finger loading risks finger strength loss unless substituted by MoonBoard or steep small-edge limit bouldering. Prioritize P1 Anchor (Finger Force) -> P2 Primary Climb -> P3 Conditioning/Mobility.",
    ),
]

TECHNIQUE_MENTAL_CUES: list[dict[str, str]] = [
    {"id": "none", "label": "No specific cue", "cue": "Climb naturally and focus on smooth movement."},
    {"id": "ninja_feet", "label": "Quiet / Precise Feet", "cue": "Watch each foothold until your shoe settles; avoid scraping or re-adjusting."},
    {"id": "find_rests", "label": "Find the Rest / Relax Arms", "cue": "Spot shakeout stances early and straighten your arms whenever possible."},
    {"id": "thinkbox_playbox", "label": "Plan Then Climb (Thinkbox / Playbox)", "cue": "Plan the sequence on the ground; climb with one simple focus cue."},
    {"id": "route_reading", "label": "Route Reading & Rest Map", "cue": "Map out the crux, clipping stances, and rest quality before leaving the ground."},
    {"id": "breathing_pacing", "label": "Steady Breathing & Pace", "cue": "Keep calm breathing and steady climbing rhythm to delay forearm pump."},
    {"id": "section_chunking", "label": "Section Linking", "cue": "Learn hard sections one by one, rest well, then link them smoothly."},
]

CLIMBING_METHOD_CATALOG: dict[str, list[dict[str, Any]]] = {
    "Endurance": [
        {
            "id": "arc",
            "label": "ARC (Continuous Easy Climbing)",
            "source": "Aerobic Base Protocol",
            "dose_hint": "2 sets of 20–25 min (or 30 min straight) at easy effort (RPE 4–6, Pump 2–3/10).",
            "stop_rule": "Stop or move to easier holds immediately if pump goes above 3–4/10.",
            "default_rope_modes": ["Auto-Belay", "Spray Wall", "Top Rope", "Lead", "Traverse"],
            "details": {
                "summary": "Long, continuous easy climbing that builds blood flow and recovery inside your forearms without getting pumped.",
                "whatItTrains": "Aerobic capacity in the forearm muscles so you recover faster on small holds and shakes during long sport routes.",
                "howToPickLoadOrGrade": "Pick terrain well below your limit (roughly 5.9–5.10b or easy jugs/edges on the spray wall) where you can breathe steadily and talk.",
                "stepByStep": [
                    "Warm up gently for 10–15 minutes before starting.",
                    "Climb continuously for 20–25 minutes without stepping off the wall (downclimb or traverse if needed).",
                    "Rest 5–10 minutes on the ground between sets, then repeat for Set 2.",
                ],
                "whenToStop": "If forearm pump reaches 4/10 or your footwork gets sloppy, step onto bigger holds or end the set early.",
                "howToProgress": "Add 2–3 minutes per set first (up to 25–30 min) before slightly increasing wall angle or hold difficulty.",
                "commonMistakes": [
                    "Climbing too hard so it turns into a pump session instead of relaxed aerobic work.",
                    "Rushing moves instead of practicing slow, accurate feet and straight arms.",
                ],
            },
        },
        {
            "id": "endurance_circles",
            "label": "Endurance Circles",
            "source": "Aerobic & Route Endurance Protocol",
            "dose_hint": "2 or more sets of 4–10 min continuous wall loops with 2–3 min rest.",
            "stop_rule": "Keep effort easy; never make holds harder and sets longer in the same week.",
            "default_rope_modes": ["Spray Wall", "Boulder", "Traverse"],
            "details": {
                "summary": "Medium-length continuous wall loops that build base stamina when you don't want 25-minute nonstop sets.",
                "whatItTrains": "Local forearm aerobic endurance and smooth pacing across repeating sequences.",
                "howToPickLoadOrGrade": "Choose a repeating loop on a spray wall or circuit board where every move feels controlled and pump stays around 3/10.",
                "stepByStep": [
                    "Pick or mark a 20–40 move loop you know well.",
                    "Climb continuously for 4–10 minutes at a relaxed pace.",
                    "Rest 2–3 minutes on the ground and repeat for 2–4 sets.",
                ],
                "whenToStop": "End the set if pump climbs above 4/10 or you have to rush moves to stay on.",
                "howToProgress": "Add 1–2 minutes per set or add an extra set before choosing smaller holds.",
                "commonMistakes": [
                    "Turning an easy endurance circle into an all-out power-endurance sprint.",
                ],
            },
        },
        {
            "id": "continuous_endurance",
            "label": "Continuous Climbing (>10 min)",
            "source": "Aerobic & Route Endurance Protocol",
            "dose_hint": "1 or more sets of >10 min nonstop easy climbing, keeping pump ≤ 3/10.",
            "stop_rule": "Stop the set if form fades or breathing gets heavy.",
            "default_rope_modes": ["Auto-Belay", "Spray Wall", "Top Rope", "Traverse"],
            "details": {
                "summary": "A simpler, shorter entry into continuous aerobic climbing—great on busy walls or recovery weeks.",
                "whatItTrains": "Forearm capillary density, relaxed gripping, and efficient footwork.",
                "howToPickLoadOrGrade": "Stay 3–5 grades below your redpoint level so you never fight for holds.",
                "stepByStep": [
                    "Warm up on easy routes or traverses for 10 minutes.",
                    "Climb nonstop for 10–15 minutes using smooth, unhurried movement.",
                    "Shake out on large holds while staying on the wall; rest 5 min if doing a second set.",
                ],
                "whenToStop": "Stop if you feel grip starting to open or pump rising above 3–4/10.",
                "howToProgress": "Gradually extend the single continuous block from 10 to 20 minutes.",
                "commonMistakes": [
                    "Over-gripping easy holds out of habit instead of relaxing your hands.",
                ],
            },
        },
        {
            "id": "threshold_intervals",
            "label": "Threshold Wall Intervals (1:1 Rest)",
            "source": "Threshold & Route Endurance Protocol",
            "dose_hint": "4–8 sets of 3–5 min steady climbing at RPE 7–8.5, resting 3–5 min (1:1 rest).",
            "stop_rule": "Stop before hitting heavy pump (≥8/10) or losing movement control.",
            "default_rope_modes": ["Spray Wall", "Auto-Belay", "Top Rope", "Lead"],
            "details": {
                "summary": "Medium-hard climbing intervals right at the edge of where your pump stays manageable.",
                "whatItTrains": "Your ability to clear lactic buildup while still moving cleanly on sustained terrain.",
                "howToPickLoadOrGrade": "Choose routes or spray-wall terrain around 5.10c–5.11a where you feel a steady 5–6/10 pump by minute 3.",
                "stepByStep": [
                    "Climb steadily for 3–5 minutes without falling.",
                    "Rest the exact same number of minutes (3–5 min) on the ground.",
                    "Repeat for 4–8 sets depending on how strong you feel.",
                ],
                "whenToStop": "End the session if pump hits 8/10 before the end of a set or you slip off.",
                "howToProgress": "Increase from 4 sets up to 6–8 sets, or add 30 seconds per set.",
                "commonMistakes": [
                    "Climbing too fast or picking terrain that causes failure in 90 seconds.",
                ],
            },
        },
        {
            "id": "route_intervals",
            "label": "Route Intervals (High Volume)",
            "source": "Threshold & Route Endurance Protocol",
            "dose_hint": "Climb routes 2–4 grades below max with 1:1 climb-to-rest (6–12 routes/hour).",
            "stop_rule": "Drop a grade if pump exceeds moderate (5/10).",
            "default_rope_modes": ["Lead", "Top Rope", "Auto-Belay", "Outdoor Lead"],
            "details": {
                "summary": "Repeating moderate routes with short equal rests to build all-day sport-climbing mileage.",
                "whatItTrains": "Pacing, clipping efficiency, and aerobic recovery between routes.",
                "howToPickLoadOrGrade": "Pick routes 2–4 letter grades below your limit (e.g., 5.10b–5.11a) that you can climb cleanly.",
                "stepByStep": [
                    "Climb one route smoothly, focusing on relaxed breathing and clean clips.",
                    "Rest for the same time it took to climb (roughly 3–5 minutes).",
                    "Repeat across 6–12 routes (or alternate belaying with your partner).",
                ],
                "whenToStop": "Stop or step down a grade if pump stays above 5/10 at the start of the next route.",
                "howToProgress": "Add 2 routes per session or mix in slightly steeper 5.10d/5.11a routes.",
                "commonMistakes": [
                    "Taking long 15-minute chats between easy routes, losing the endurance effect.",
                ],
            },
        },
        {
            "id": "routes_3x5",
            "label": "3×5 Equal Routes",
            "source": "Aerobic & Route Endurance Protocol",
            "dose_hint": "3 similar moderate routes in a row × 5 sets; rest = climbing time.",
            "stop_rule": "Keep pump light-to-moderate (4–6/10) across all 5 sets.",
            "default_rope_modes": ["Lead", "Top Rope", "Auto-Belay"],
            "details": {
                "summary": "A structured 15-route endurance block made of 5 rounds of 3 back-to-back moderate climbs.",
                "whatItTrains": "High-volume route stamina and consistent movement under mild fatigue.",
                "howToPickLoadOrGrade": "Pick three routes you can climb comfortably without falling (e.g., 5.10b–5.10d).",
                "stepByStep": [
                    "Climb Route A, lower and immediately pull the rope for Route B and Route C.",
                    "Rest for the total time the 3 routes took.",
                    "Repeat for up to 5 rounds.",
                ],
                "whenToStop": "Stop after 3–4 rounds if grip starts feeling tired or pump climbs past 6/10.",
                "howToProgress": "Start with 3 rounds and build to 5 rounds before raising the route grade.",
                "commonMistakes": [
                    "Picking routes that are too close to your redpoint grade for round 1.",
                ],
            },
        },
        {
            "id": "moves_300",
            "label": "300 Moves Aerobic Volume",
            "source": "High-Volume Moves Protocol",
            "dose_hint": "3 sets of 100 easy moves with 10 min rest on vertical or slightly overhanging wall.",
            "stop_rule": "Use positive holds so movement stays smooth from move 1 to 100.",
            "default_rope_modes": ["Spray Wall", "Traverse", "Auto-Belay"],
            "details": {
                "summary": "Count 100 easy hand moves per set for 3 sets—simple, measurable aerobic volume.",
                "whatItTrains": "Movement economy, low-pump stamina, and quiet footwork over high move counts.",
                "howToPickLoadOrGrade": "Pick large, comfortable holds on vertical or slightly overhanging terrain.",
                "stepByStep": [
                    "Climb smoothly while counting hand moves up to 100 (or ~4–6 minutes).",
                    "Step off and rest a full 10 minutes.",
                    "Complete 3 sets (300 moves total).",
                ],
                "whenToStop": "Switch to bigger holds if you start feeling pumped before move 70.",
                "howToProgress": "Shorten rest slightly (10 min → 7 min) or choose slightly smaller holds next cycle.",
                "commonMistakes": [
                    "Counting rushed tiny bumps instead of full controlled climbing moves.",
                ],
            },
        },
        {
            "id": "easy_mileage",
            "label": "Easy Route Mileage / Recovery Day",
            "source": "6-Pathway Coaching Framework",
            "dose_hint": "4–6 comfortable single routes keeping pump ≤ 4/10; focus on rests & breathing.",
            "stop_rule": "No double laps or pushing to failure—leave the gym feeling fresh.",
            "default_rope_modes": ["Lead", "Top Rope", "Outdoor Lead", "Auto-Belay"],
            "details": {
                "summary": "Controlled single routes for de-load weeks, travel re-entry, or practicing route flow without deep fatigue.",
                "whatItTrains": "Skill efficiency, relaxed gripping, and active recovery.",
                "howToPickLoadOrGrade": "Climb familiar single routes (e.g., 5.10a–5.11a) well inside your comfort zone.",
                "stepByStep": [
                    "Warm up thoroughly with easy movement and mobility.",
                    "Climb 4–6 single routes with generous 5–8 min rests.",
                    "Practice finding rests and breathing calmly on every route.",
                ],
                "whenToStop": "End the session if pump goes above 4–5/10 or fatigue sets in.",
                "howToProgress": "Keep this as a recovery/re-entry tool; measure success by feeling stronger the next day.",
                "commonMistakes": [
                    "Turning a recovery/re-entry day into double laps or limit tries.",
                ],
            },
        },
    ],
    "Power Endurance": [
        {
            "id": "double_laps",
            "label": "Double Laps (Route Doubles)",
            "source": "Route Power-Endurance Protocol",
            "dose_hint": "2 back-to-back laps on a familiar route (Lead or Top Rope); 2–4 sets, 8–10 min rest.",
            "stop_rule": "Stop adding sets if movement quality drops or pump reaches 9–10/10 early.",
            "default_rope_modes": ["Lead", "Top Rope", "Mixed Lead + TR", "Auto-Belay"],
            "details": {
                "summary": "Climb a route, lower immediately, and climb it a second time straight away to train climbing while deeply pumped.",
                "whatItTrains": "Power endurance—staying accurate and recovering at medium/poor rests when your forearms are full.",
                "howToPickLoadOrGrade": "Pick a familiar route (~5.10c–5.11b) where Lap 1 feels smooth (pump 4–5/10) and Lap 2 pushes you to 7–8/10 near the chains.",
                "stepByStep": [
                    "Choose whether you're doing Lead or Top Rope (Top Rope allows safer pushing if tired or unfamiliar).",
                    "Climb Lap 1 cleanly, lower immediately, pull the rope (or clip in), and start Lap 2 within 30–60 seconds.",
                    "Rest a full 8–10 minutes on the ground before the next Double Lap set (2–4 sets total).",
                ],
                "whenToStop": "Stop the session if you fail halfway up Lap 2 or feel clunky/uncoordinated; never shorten the 8–10 min rest.",
                "howToProgress": "First aim to complete 3–4 clean sets with pump ≤ 8/10, then move one half-grade harder or pick routes with worse rests.",
                "commonMistakes": [
                    "Using an unfamiliar route where you waste energy guessing beta instead of pacing.",
                    "Resting only 4–5 minutes between sets instead of 8–10 minutes.",
                ],
            },
        },
        {
            "id": "routes_2x4",
            "label": "Modified Double Laps (Hard + Easy Recovery Route)",
            "source": "Aerobic & Route Endurance Protocol",
            "dose_hint": "1 hard route + 1 easier recovery route back-to-back × 3–4 sets; rest 8–10 min.",
            "stop_rule": "Pick a second route easy enough that you regain grip control instead of failing early.",
            "default_rope_modes": ["Mixed Lead + TR", "Lead", "Top Rope"],
            "details": {
                "summary": "Climb a harder route (e.g., 5.11b/c on top rope or lead) followed immediately by an easy route (5.10b) to practice recovering on the wall.",
                "whatItTrains": "Transitioning from a crux into easier terrain and shaking out while pumped.",
                "howToPickLoadOrGrade": "Lap 1: near-onsight or project intensity (5.11b–5.12a). Lap 2: familiar 5.10b–5.10c.",
                "stepByStep": [
                    "Climb the harder route cleanly (or work through it on Top Rope).",
                    "Lower and immediately climb the easier Lead/TR route right next to it.",
                    "Rest 8–10 minutes and repeat 3–4 sets.",
                ],
                "whenToStop": "Stop if you can't finish the easy recovery lap cleanly.",
                "howToProgress": "Raise the grade of the recovery lap from 5.10b to 5.10c/d before making Lap 1 harder.",
                "commonMistakes": [
                    "Picking a second route that is also too hard, causing instant failure.",
                ],
            },
        },
        {
            "id": "single_laps",
            "label": "Single Laps (Hard Route Attempts)",
            "source": "Aerobic & Route Endurance Protocol",
            "dose_hint": "3–4 hard single-lap route attempts with full 8–12 min rests between tries.",
            "stop_rule": "Stop when quality drops; focus on redpoint pacing and rests.",
            "default_rope_modes": ["Lead", "Top Rope", "Outdoor Lead"],
            "details": {
                "summary": "Full-effort single laps on hard routes near your redpoint limit with generous rests.",
                "whatItTrains": "Pacing, clipping under pump, and executing hard sequences in one continuous push.",
                "howToPickLoadOrGrade": "Routes around 5.11b–5.12a that take 2–4 minutes and require real pacing.",
                "stepByStep": [
                    "Warm up on 2 easy routes first.",
                    "Give 3–4 committed attempts on hard single routes, resting 8–12 minutes between tries.",
                    "Focus on breathing and shaking out at every usable rest.",
                ],
                "whenToStop": "Stop once your power drops or you start rushing clips.",
                "howToProgress": "Aim for cleaner links and fewer takes across the same routes.",
                "commonMistakes": [
                    "Rushing back onto the wall after 4 minutes of rest.",
                ],
            },
        },
        {
            "id": "spray_circuit",
            "label": "Spray Wall Circuit (Redpoint Circle)",
            "source": "Spray Wall Benchmark Protocol",
            "dose_hint": "40–60 moves (benchmark circuit) for 4–6 sets (3–5m rest) or 2–4 max sets (10–12m rest).",
            "stop_rule": "Keep full rest between sets and log the highest hold # reached.",
            "default_rope_modes": ["Spray Wall"],
            "details": {
                "summary": "A fixed 40–60 move benchmark circuit on the spray wall (with a mid-wall shakeout) to measure progress hold-by-hold.",
                "whatItTrains": "Sustained forearm power endurance and recovering at medium-quality rests on steep terrain.",
                "howToPickLoadOrGrade": "Pick a marked circuit (e.g., Green #1–22 → Yellow shake → #23–48) taking ~3–5 minutes total.",
                "stepByStep": [
                    "Climb Part 1 (15–25 moves), take a timed 60–90s shakeout on the designated rest hold.",
                    "Climb Part 2 to completion or near-failure.",
                    "Rest 10–12 minutes (or 1:4 climb:rest ratio) and repeat for 4 sets; record max hold # per rep.",
                ],
                "whenToStop": "Stop early if you fail much earlier than Set 1 or need to protect freshness for an outdoor day.",
                "howToProgress": "Track your max hold # (e.g., #38 → #42 → #44 complete) before moving the mid-rest to a worse hold.",
                "commonMistakes": [
                    "Changing the circuit holds every week so you can't tell if footwork or fitness improved.",
                ],
            },
        },
        {
            "id": "circuit_15_20",
            "label": "15–20 Move Power-Endurance Circuit",
            "source": "Anaerobic Circuit Protocol",
            "dose_hint": "4–6 sets of a defined 15–20 move hard sequence with 3–5 min rest.",
            "stop_rule": "Adjust a foothold if failure happens before move 12.",
            "default_rope_modes": ["Spray Wall", "Boulder"],
            "details": {
                "summary": "Short, punchy 15–20 move steep sequences that simulate a sustained sport-route crux section.",
                "whatItTrains": "Anaerobic power endurance—holding tension and pulling hard through 45–75 seconds of continuous climbing.",
                "howToPickLoadOrGrade": "Create a 15–20 move sequence where moves 12–20 feel hard (Pump 7–9/10).",
                "stepByStep": [
                    "Climb the 15–20 move circuit continuously without chalking excessively.",
                    "Rest 3–5 minutes completely off the wall.",
                    "Repeat for 4–6 sets.",
                ],
                "whenToStop": "Stop if you fall before move 10 on two consecutive sets.",
                "howToProgress": "Add 2–4 moves to the end or swap one jug for a smaller edge.",
                "commonMistakes": [
                    "Making the opening 5 moves too hard so it becomes a 5-move boulder instead of 15–20 moves.",
                ],
            },
        },
        {
            "id": "boulder_4x4_bible",
            "label": "Boulder 4×4 (Continuous 4 Reps per Boulder)",
            "source": "Continuous 4×4 Protocol",
            "dose_hint": "4 boulders (8–12 moves); climb the same boulder 4× in a row without rest, then rest 3 min.",
            "stop_rule": "Choose boulders 2–3 V-grades below max so all 4 reps are climbable.",
            "default_rope_modes": ["Boulder", "Spray Wall"],
            "details": {
                "summary": "Repeat one familiar boulder 4 times back-to-back with zero rest between reps, rest 3 min, then move to the next boulder (4 boulders total).",
                "whatItTrains": "High-intensity forearm pump tolerance and maintaining body tension when fatigued.",
                "howToPickLoadOrGrade": "Pick 4 boulders around V2–V4 (well below your V5–V6 max) with 8–12 clean moves.",
                "stepByStep": [
                    "Climb Boulder 1 four times in a row, immediately starting the next rep after dropping/downclimbing.",
                    "Rest 3 minutes, then do Boulder 2 × 4 reps.",
                    "Complete all 4 boulders (16 total climbs).",
                ],
                "whenToStop": "Lower the grade immediately if you fall on Rep 2.",
                "howToProgress": "Pick slightly steeper or longer boulders next cycle while keeping all 16 climbs clean.",
                "commonMistakes": [
                    "Picking limit boulders (V5+) and failing after 1.5 reps.",
                ],
            },
        },
        {
            "id": "boulder_4x4_horst",
            "label": "Boulder 4×4 (1-Min Starts)",
            "source": "Timed 4×4 Protocol",
            "dose_hint": "4 boulders below limit; climb 4 times starting every 60s, rest 4 min between boulders.",
            "stop_rule": "Remember: 1-minute starts means rest is (60s minus climb time), not 60s rest.",
            "default_rope_modes": ["Boulder", "Spray Wall"],
            "details": {
                "summary": "A timed 30-minute power-endurance block: 4 reps of a boulder on 1-minute intervals, then 4 minutes rest between the 4 boulders.",
                "whatItTrains": "Fast recovery between short hard efforts.",
                "howToPickLoadOrGrade": "Choose 4 familiar boulders 2–3 grades below your max that take ~20–30 seconds each.",
                "stepByStep": [
                    "Start Rep 1 at 0:00, Rep 2 at 1:00, Rep 3 at 2:00, Rep 4 at 3:00.",
                    "Rest 4 minutes completely.",
                    "Repeat for Boulders 2, 3, and 4 (~30 min total).",
                ],
                "whenToStop": "Swap to an easier boulder if climb time exceeds 40s leaving too little rest.",
                "howToProgress": "Complete all 16 reps cleanly before nudging boulder difficulty up one grade.",
                "commonMistakes": [
                    "Resting a full 60s after finishing instead of starting every minute on the clock.",
                ],
            },
        },
        {
            "id": "yoyo_routes",
            "label": "Route Yo-Yo (Lead + Downclimb + Top Rope)",
            "source": "Aerobic & Route Endurance Protocol",
            "dose_hint": "Lead route, downclimb cleanly, then immediately top-rope a second route (2–3 sets).",
            "stop_rule": "Only use with an experienced belayer and safe downclimb terrain.",
            "default_rope_modes": ["Mixed Lead + TR", "Lead"],
            "details": {
                "summary": "A high-volume route endurance combo: lead up, downclimb, then fire straight up a second route on top rope.",
                "whatItTrains": "Downclimbing control, foot precision under fatigue, and deep stamina.",
                "howToPickLoadOrGrade": "Choose routes 2–3 grades below max with positive holds for safe downclimbing.",
                "stepByStep": [
                    "Lead Route A to the anchors.",
                    "Downclimb smoothly to the ground (belayer takes in slack).",
                    "Immediately climb Route B on top rope, then rest 10 minutes.",
                ],
                "whenToStop": "Stop downclimbing and lower normally if your feet feel shaky.",
                "howToProgress": "Increase from 2 sets to 3 sets.",
                "commonMistakes": [
                    "Trying to downclimb blind overhanging cruxes instead of choosing suitable terrain.",
                ],
            },
        },
        {
            "id": "route_chunking",
            "label": "Route Section Linking (Chunking)",
            "source": "Redpoint Linking Protocol",
            "dose_hint": "Rehearse hard sections separately, rest well, then link overlapping chunks (3–5 tries).",
            "stop_rule": "Keep focus on rest efficiency and smooth pacing across the crux link.",
            "default_rope_modes": ["Lead", "Top Rope", "Outdoor Lead"],
            "details": {
                "summary": "Break a hard sport project into 2–3 overlapping halves/sections and link longer pieces together.",
                "whatItTrains": "Redpoint execution—bridging rests and linking from one crux into the next.",
                "howToPickLoadOrGrade": "Use on your current indoor/outdoor project (5.11c–5.12c).",
                "stepByStep": [
                    "Dial the beta on the crux section while fresh.",
                    "Rest 8–10 minutes, then climb from the rest *before* the crux all the way to the chains.",
                    "Next try, start even lower so links overlap.",
                ],
                "whenToStop": "Stop once you start punting moves you already dialed.",
                "howToProgress": "Link longer overlapping halves until ready for a full ground-to-anchor redpoint.",
                "commonMistakes": [
                    "Doing endless hangdog burns with 2 minutes of rest instead of resting 10 minutes between links.",
                ],
            },
        },
    ],
    "Strength": [
        {
            "id": "moonboard",
            "label": "MoonBoard / Standardized Board",
            "source": "Standardized Board Protocol",
            "dose_hint": "6–10 quality tries across 2–3 selected problems (40°), resting ≥4 min between tries.",
            "stop_rule": "Stop as soon as your fingers feel tired or moves lose snap—never grind to failure.",
            "default_rope_modes": ["MoonBoard", "Boulder"],
            "details": {
                "summary": "Short, powerful board sessions on the 40° MoonBoard focused on maximal finger recruitment and explosive body tension.",
                "whatItTrains": "Maximum pulling power, contact strength, and hard-crux confidence for sport routes.",
                "howToPickLoadOrGrade": "Warm up on V3/V4 benchmarks, then pick 2–3 V5–V6/V7 problems that feel hard in 1–4 moves.",
                "stepByStep": [
                    "Do a thorough 20-minute warm-up (easy wall + light pickup block pulls + 2–3 V4s).",
                    "Take 3–4 maximal-focus tries per problem with a strict 4–5 minute timer between attempts.",
                    "End the session while movement still feels crisp (~6–10 hard tries total).",
                ],
                "whenToStop": "End immediately if you feel your power dropping or fingers losing snap.",
                "howToProgress": "Repeat the same benchmark problems next week—improve execution smoothness first before jumping a grade.",
                "commonMistakes": [
                    "Taking rapid-fire tries every 60 seconds and turning a power session into an exhaustion fest.",
                ],
            },
        },
        {
            "id": "prepared_limit",
            "label": "Prepared Limit Bouldering",
            "source": "Limit Bouldering Protocol",
            "dose_hint": "10 total tries across 2–3 pre-checked hard problems (3–6 moves); ≥4 min rest.",
            "stop_rule": "Stop if power drops on two consecutive attempts.",
            "default_rope_modes": ["Boulder", "MoonBoard", "Spray Wall"],
            "details": {
                "summary": "Work 2–3 pre-selected hard boulder problems (3–6 hard moves) with full 4+ minute rests.",
                "whatItTrains": "Peak neuromuscular strength and solving near-limit crux moves.",
                "howToPickLoadOrGrade": "Pick V6–V7 problems (around or just above your current limit) with clear 3–6 move cruxes.",
                "stepByStep": [
                    "Warm up carefully up to V4/V5.",
                    "Pick 2–3 problems you already previewed; give 3–5 high-effort tries each.",
                    "Rest at least 4 minutes between every serious attempt.",
                ],
                "whenToStop": "Stop after ~10 quality attempts or when you stop making progress.",
                "howToProgress": "Link two isolated crux moves together, then send from the start.",
                "commonMistakes": [
                    "Browsing 10 random boulders instead of committing to 2–3 hard ones.",
                ],
            },
        },
        {
            "id": "max_bouldering",
            "label": "Maximum-Intensity Bouldering",
            "source": "Max Strength Bouldering Protocol",
            "dose_hint": "4–5 near-maximum problems (4–5 moves); 2–3 tries each; ≥3 min rest.",
            "stop_rule": "End session when fresh recruitment declines.",
            "default_rope_modes": ["Boulder", "MoonBoard", "Spray Wall"],
            "details": {
                "summary": "Slightly more variety than limit bouldering: 4–5 hard 4–5 move problems, 2–3 quality attempts each.",
                "whatItTrains": "Maximal strength, reading hard moves fast, and high-output effort.",
                "howToPickLoadOrGrade": "Problems at V5–V6 that take 2–3 tries to unlock or send.",
                "stepByStep": [
                    "Warm up fully on easier problems.",
                    "Attempt 4–5 hard short problems, taking 2–3 committed tries each.",
                    "Rest 3–5 minutes between tries.",
                ],
                "whenToStop": "End the session before you feel worn down.",
                "howToProgress": "Increase the percentage of V6 problems sent within 3 tries.",
                "commonMistakes": [
                    "Turning 2–3 quality tries into 15 desperate burns on one problem.",
                ],
            },
        },
        {
            "id": "boulder_pyramid",
            "label": "Bouldering Pyramid (3-2-1-2-3)",
            "source": "Max Strength Bouldering Protocol",
            "dose_hint": "5 difficulty steps (3/2/1/2/3 problems); max 2 tries per problem; ≥3 min rest.",
            "stop_rule": "Keep full rests throughout—do not rush the second half.",
            "default_rope_modes": ["Boulder"],
            "details": {
                "summary": "A structured 11-problem strength pyramid stepping up in difficulty to a single peak problem and stepping back down.",
                "whatItTrains": "Consistent strength execution across grades and flashing/2nd-go efficiency.",
                "howToPickLoadOrGrade": "Example for V5–V6: 3×V3 → 2×V4 → 1×V5/V6 → 2×V4 → 3×V3.",
                "stepByStep": [
                    "Climb 3 problems at base grade, 2 at medium, 1 at peak grade, then step back down (2 medium, 3 base).",
                    "Allow at most 2 tries per problem.",
                    "Rest at least 3 minutes between tries.",
                ],
                "whenToStop": "Skip the down-pyramid if you feel fatigued after the peak.",
                "howToProgress": "Shift the peak of the pyramid up by one grade once all 11 problems go cleanly.",
                "commonMistakes": [
                    "Rushing the final 5 problems with 30-second rests.",
                ],
            },
        },
        {
            "id": "themed_bouldering",
            "label": "Themed Bouldering (Grip or Style Focus)",
            "source": "Themed Strength Protocol",
            "dose_hint": "15 total tries across 3 problems (5–6 moves) matching a target grip or style; ≥3 min rest.",
            "stop_rule": "Keep an intentional technique/grip cue on every single attempt.",
            "default_rope_modes": ["Boulder", "Spray Wall", "MoonBoard"],
            "details": {
                "summary": "Pick one grip or movement weakness (e.g., slopers, pinches, heel hooks, drop knees) and build a 3-problem strength session around it.",
                "whatItTrains": "Targeted strength and movement skill on styles you find awkward outdoors.",
                "howToPickLoadOrGrade": "3 problems around V4–V6 featuring your chosen hold type or wall angle.",
                "stepByStep": [
                    "Pick a clear theme (e.g., tufa pinches or steep pockets for your target crag).",
                    "Take up to 5 focused tries on each of the 3 problems (15 tries max).",
                    "Rest 3–4 minutes between tries.",
                ],
                "whenToStop": "End when grip precision fades.",
                "howToProgress": "Apply the same theme on a steeper angle or smaller holds.",
                "commonMistakes": [
                    "Skipping the theme and defaulting to your favorite crimp style.",
                ],
            },
        },
        {
            "id": "lockoff_tension",
            "label": "Lock-Off & Steep Body Tension",
            "source": "Steep Lock-Off Protocol",
            "dose_hint": "2–3s controlled lock-offs or feet-on steep problems (≥40°); 12–15 tries, ≥3 min rest.",
            "stop_rule": "Use positive holds and keep shoulders engaged; stop if form breaks.",
            "default_rope_modes": ["Boulder", "Spray Wall", "MoonBoard"],
            "details": {
                "summary": "Steep-wall strength practice holding 2–3 second pauses before grabbing holds or keeping feet glued on 40°+ overhangs.",
                "whatItTrains": "Shoulder lock-off strength, core-to-toe tension, and static control on steep limestone.",
                "howToPickLoadOrGrade": "V3–V5 problems on steep 40° terrain with positive holds.",
                "stepByStep": [
                    "Hover your hand 2–3 seconds over the next hold before touching it (or climb with strict no-foot-cut tension).",
                    "Take 3–4 tries across 3–5 problems (12–15 tries total).",
                    "Rest ≥3 minutes between tries.",
                ],
                "whenToStop": "Stop if you start swinging off holds or rushing the pause.",
                "howToProgress": "Use slightly smaller holds or steeper wall angle.",
                "commonMistakes": [
                    "Cutting feet unnecessarily instead of driving through the toes.",
                ],
            },
        },
        {
            "id": "crux_projecting",
            "label": "Outdoor / Lead Crux Projecting & Redpoint",
            "source": "6-Pathway Coaching Framework",
            "dose_hint": "2–3 serious redpoint or crux-rehearsal attempts with full 15–30 min rests.",
            "stop_rule": "Stop when quality drops—never force an exhausted 4th project burn.",
            "default_rope_modes": ["Outdoor Lead", "Lead", "Top Rope", "Boulder"],
            "details": {
                "summary": "Full-rest projecting on your hardest outdoor or indoor sport routes to dial cruxes and execute clean redpoint attempts.",
                "whatItTrains": "Maximal route execution, crux sequence mastery, and redpoint tactics.",
                "howToPickLoadOrGrade": "Your project grade (5.11c–5.12c outdoors, or hard indoor lead projects).",
                "stepByStep": [
                    "Warm up on 2 easy routes before tying into the project.",
                    "Attempt 1: Hang quickdraws and dial crux beta + rests.",
                    "Rest 20–30 minutes, then give 1–2 committed redpoint attempts.",
                ],
                "whenToStop": "Stop when coordination gets clunky or skin overheats.",
                "howToProgress": "Track fewer hangs per try, cleaner rests, and higher high-points.",
                "commonMistakes": [
                    "Resting only 10 minutes or skipping a proper warm-up on a cold crag morning.",
                ],
            },
        },
    ],
    "Conditioning": [
        {
            "id": "hip_thoracic_mobility",
            "label": "Hip, Thoracic & Climbing Yoga Flow (15–25 min)",
            "source": "Mobility & Prehab Protocol",
            "dose_hint": "15–25 min dynamic flow: 8–10 reps/side for hips + 45–60s thoracic openers.",
            "stop_rule": "Move smoothly into comfortable range—never force sharp joint pinches.",
            "default_rope_modes": ["Floor / Mat", "Pre-Climb Warmup", "Rest Day / Hotel"],
            "details": {
                "summary": "A climbing-focused yoga and mobility sequence that opens hips for high steps/turn-ins and unlocks the upper back for overhead reach.",
                "whatItTrains": "Active hip abduction/external rotation, ankle dorsiflexion, and thoracic extension/rotation.",
                "howToPickLoadOrGrade": "Bodyweight only; use a light band or wooden stick for shoulder pass-throughs if handy.",
                "stepByStep": [
                    "Dynamic hips: Cossack squats (8/side), deep frog rock-backs (10 reps), and 90/90 hip switches (8/side).",
                    "Upper back & chest: kneeling thoracic arch on a bench/bed (8 slow breaths), open-book rotations (8/side), and slow pass-throughs (10 reps).",
                    "Finish with 60s pigeon or butterfly hip opener per side while breathing slowly through the nose.",
                ],
                "whenToStop": "Ease off immediately if you feel pinching at the front of the hip or sharp shoulder discomfort.",
                "howToProgress": "Sink slightly deeper into Cossack squats and hold end-ranges actively for 2–3 seconds before adding range.",
                "commonMistakes": [
                    "Rushing through stretches while holding your breath instead of relaxing into each exhale.",
                ],
            },
        },
        {
            "id": "forearm_antagonist_prehab",
            "label": "Forearm Extensors, Wrist & Finger Antagonists (10–12 min)",
            "source": "Elbow & Forearm Balance Protocol",
            "dose_hint": "3 sets × 15–20 controlled reps per movement, 45–60s rest (light-moderate burn).",
            "stop_rule": "Keep weight light enough that every eccentric lowering phase lasts 3 full seconds.",
            "default_rope_modes": ["Floor / Mat", "Gym Floor", "Hotel / Portable"],
            "details": {
                "summary": "Balances heavy gripping and crimping by strengthening the muscles that open the fingers, extend the wrists, and rotate the forearm.",
                "whatItTrains": "Extensor endurance, elbow-tendon resilience, and balanced wrist tracking under steep climbing loads.",
                "howToPickLoadOrGrade": "Use a 1–3 kg dumbbell/water bottle or light finger band—stop with 2–3 smooth reps left.",
                "stepByStep": [
                    "Eccentric reverse wrist curls: 3 × 15–20 reps (lift with help, lower slowly over 3s).",
                    "Finger-extensor band openings: 3 × 20 reps with a crisp 1s spread hold.",
                    "Pronator/supinator hammer rotations: 3 × 12 slow reps each way with elbow tucked at 90°.",
                ],
                "whenToStop": "Stop if you feel sharp pain on the outside or inside elbow bone; lower the load.",
                "howToProgress": "Add 2–3 reps up to 20 before nudging dumbbell weight up by 0.5–1 kg.",
                "commonMistakes": [
                    "Swinging heavy weights fast instead of slowing down the lowering phase.",
                ],
            },
        },
        {
            "id": "shoulder_scapular_stability",
            "label": "Scapular Pulls, Rotator Cuff & Overhead Push Balance (15–20 min)",
            "source": "Shoulder Stability & Antagonist Protocol",
            "dose_hint": "3 sets × 8–12 crisp reps per exercise, 60–90s rest between sets.",
            "stop_rule": "Keep ribs down and shoulder blades controlled—never shrug toward the ears.",
            "default_rope_modes": ["Gym Floor", "Pull-Up Bar + Band", "Floor / Mat"],
            "details": {
                "summary": "Keeps shoulders solid on lock-offs and dynamic moves by pairing scapular control with pushing antagonists.",
                "whatItTrains": "Lower-trap/scapular upward rotation, external rotator cuff strength, and chest/shoulder push balance.",
                "howToPickLoadOrGrade": "Light band or bodyweight; choose push-up/press variations where the last 2 reps stay strict.",
                "stepByStep": [
                    "Scapular pull-ups (straight arms): 3 × 8–10 reps with a 2s pause at the top.",
                    "Prone or band I-Y-T raises: 3 × 6–8 slow reps each position.",
                    "External cuff rotations (elbow tucked): 3 × 12/side.",
                    "Push-ups or overhead dumbbell press: 3 × 8–12 smooth reps.",
                ],
                "whenToStop": "Stop the set if your lower back arches excessively or shoulders roll forward.",
                "howToProgress": "Slow down the pause on scapular pulls or progress push-ups (floor → elevated feet / rings).",
                "commonMistakes": [
                    "Skipping rotator-cuff and pushing work until a shoulder starts feeling cranky.",
                ],
            },
        },
        {
            "id": "climbing_core_tension",
            "label": "Climbing Core & Posterior-Chain Tension (15–20 min)",
            "source": "Steep Body-Tension Protocol",
            "dose_hint": "3–4 sets × 6–10 crisp reps or 20–30s high-tension holds, 60–90s rest.",
            "stop_rule": "Stop the set as soon as your lower back sags or swings take over.",
            "default_rope_modes": ["Pull-Up Bar", "Floor / Mat", "Gym Floor"],
            "details": {
                "summary": "Builds front-to-back body tension so your toes stay glued on steep overhangs and heel hooks pull harder.",
                "whatItTrains": "Anterior core anti-extension, anti-rotation stability, and hamstring/glute heel-hook drive.",
                "howToPickLoadOrGrade": "Pick the hardest progression you can control strictly for 6–10 reps or 25 seconds.",
                "stepByStep": [
                    "Hanging knee/toes-to-bar raises or front-lever tucks: 3 × 6–8 controlled reps (no kipping).",
                    "Hollow-body hold (or dead-bug progression): 3 × 20–30s keeping low back pressed flat.",
                    "Anti-rotation Pallof press (or side plank with leg lift): 3 × 10/side or 25s/side.",
                    "Single-leg glute-hamstring bridge (feet on bench/wall): 3 × 8–10/side.",
                ],
                "whenToStop": "Cut the hold early if you lose neutral spine position or start holding your breath.",
                "howToProgress": "Extend lever arm gradually (bent knees → one leg out → straight legs) before adding sets.",
                "commonMistakes": [
                    "Doing 50 fast crunches instead of short, climbing-specific high-tension holds.",
                ],
            },
        },
        {
            "id": "active_recovery_stretching",
            "label": "Evening Static Stretching & Breathing Reset (15–20 min)",
            "source": "Recovery & Down-Regulation Protocol",
            "dose_hint": "60–90s gentle static holds per muscle group + 5 min slow nasal breathing.",
            "stop_rule": "Keep stretch intensity mild (4–5/10); never push into discomfort right before sleep.",
            "default_rope_modes": ["Floor / Mat", "Rest Day / Hotel"],
            "details": {
                "summary": "A calming end-of-day reset ideal for rest days, de-load weeks, and recovering from long-haul jet-lag.",
                "whatItTrains": "Tissue relaxation, soft-tissue range of motion, and parasympathetic (rest-and-digest) down-regulation.",
                "howToPickLoadOrGrade": "No equipment required—floor, folded towel, or doorway works anywhere.",
                "stepByStep": [
                    "Forearm flexor & extensor wall/floor stretches: 60s each side.",
                    "Doorway chest + kneeling lat stretch: 60–90s each side.",
                    "Hamstring strap/towel stretch + figure-4 glute opener + calf stretch: 60–90s each side.",
                    "Finish lying flat with 4s inhale / 6s exhale nasal breathing for 3–5 minutes.",
                ],
                "whenToStop": "Back off slightly if a muscle shakes or breathing stops feeling effortless.",
                "howToProgress": "Pair consistently with travel evenings and hard Power Endurance days; measure success by calmer morning HRV/rested feel.",
                "commonMistakes": [
                    "Turning a calming evening stretch into aggressive forced splits.",
                ],
            },
        },
    ],
}

FINGER_EXERCISE_CATALOG: list[dict[str, Any]] = [
    {
        "id": "pickup_block",
        "label": "Pickup Block (No-Hang)",
        "source": "No-Hang Pickup Protocol",
        "dose_hint": "3–4 sets × 3–5 reps @ 3s pull, 3–4 min rest between sets (1–2 RIR).",
        "details": {
            "summary": "Unilateral floor-based pulling on a portable edge block—zero shoulder/bodyweight strain and ideal before climbing.",
            "whatItTrains": "Maximal finger flexor strength per hand while keeping total systemic fatigue very low.",
            "howToPickLoadOrGrade": "Pick a weight where your last rep feels hard (1–2 reps in reserve) with strict half-crimp form.",
            "stepByStep": [
                "Warm up gradually with 3–4 light pulls (e.g., 20 kg → 25 kg → 30 kg).",
                "Perform 3–4 reps of 3-second clean pulls per hand (1 set).",
                "Rest 3–4 minutes between sets.",
            ],
            "whenToStop": "Stop adding weight if your DIP/PIP joint angle opens up or RIR drops to 0.",
            "howToProgress": "Add +0.5 to +1.0 kg once all sets feel like 2 RIR with crisp form.",
            "commonMistakes": [
                "Yanking off the floor instead of ramping tension smoothly over 1 second.",
            ],
        },
    },
    {
        "id": "one_arm_hang",
        "label": "1-Arm Assisted Hang (Pulley)",
        "source": "Unilateral Max Hang Protocol",
        "dose_hint": "4 sets × 1 rep × 7–10s hold with counterweight pulley, 4–5 min rest.",
        "details": {
            "summary": "Single-arm hang on a 20–22mm edge using a pulley counterweight to dial exact load.",
            "whatItTrains": "High-intensity unilateral finger strength and shoulder engagement.",
            "howToPickLoadOrGrade": "Subtract counterweight so you can hold 7–10s cleanly with 1–2s in reserve.",
            "stepByStep": [
                "Warm up shoulders (scapular retractions) and progressive light hangs.",
                "Hang 7–10 seconds per arm with active shoulder and bent-or-straight controlled posture.",
                "Rest 4–5 minutes between sets.",
            ],
            "whenToStop": "Stop if shoulder sags or form breaks before 7 seconds.",
            "howToProgress": "Remove 1–2 kg of counterweight assistance after 2–3 clean weeks.",
            "commonMistakes": [
                "Hanging passively on a relaxed shoulder instead of engaging scapular muscles.",
            ],
        },
    },
    {
        "id": "two_arm_hang",
        "label": "2-Arm Max Hang",
        "source": "Bilateral Max Hang Protocol",
        "dose_hint": "4–5 sets × 1 rep × 10s hold on 20mm edge, 3 min rest (1–3s in reserve).",
        "details": {
            "summary": "Classic two-arm weighted hang on a 20mm hangboard edge for 10 seconds.",
            "whatItTrains": "Maximal isometric finger strength in half-crimp or open-hand grip.",
            "howToPickLoadOrGrade": "Add weight (harness/belt) so 10 seconds leaves 1–3 seconds in reserve.",
            "stepByStep": [
                "Warm up with 15 minutes of climbing or progressive submaximal hangs.",
                "Hang 10 seconds with steady shoulders and clean grip.",
                "Rest a full 3 minutes between sets.",
            ],
            "whenToStop": "End if fingers slip before 10s or you lose half-crimp alignment.",
            "howToProgress": "Raise load slightly (or move to a shallower edge) only when 13+ seconds feels doable.",
            "commonMistakes": [
                "Shortening rest to 90 seconds, which turns max strength into fatigue training.",
            ],
        },
    },
    {
        "id": "strength_hangs_10_5",
        "label": "Strength Hangs (10s on / 5s off)",
        "source": "Hangboard Endurance Protocol",
        "dose_hint": "4–5 sets × 4–5 reps (10s hang / 5s rest), 1–2 min between sets.",
        "details": {
            "summary": "Short-rest cluster hangs (10s on, 5s off) bridging max strength and local strength-endurance.",
            "whatItTrains": "Sustained force output across short hold sequences.",
            "howToPickLoadOrGrade": "Use bodyweight or light added weight (~80–85% max) in half crimp.",
            "stepByStep": [
                "Complete 4–5 reps of 10s hanging / 5s shaking off.",
                "Rest 1–2 minutes between sets.",
                "Perform 4–5 sets total.",
            ],
            "whenToStop": "Stop if you can't hold the full 10s on rep 4.",
            "howToProgress": "Move from 4 reps/sets up to 5 before adding small weight.",
            "commonMistakes": [
                "Using max-hang weight and failing on rep 2.",
            ],
        },
    },
    {
        "id": "repeaters_7_3",
        "label": "Repeaters (7s on / 3s off)",
        "source": "Intermittent Repeater Protocol",
        "dose_hint": "4–5 sets × 7 reps (7s hang / 3s rest), 2–3 min between sets.",
        "details": {
            "summary": "Classic 7:3 intermittent repeaters for local forearm endurance on a hangboard.",
            "whatItTrains": "Local capillary endurance and ability to repeatedly contract and briefly release holds.",
            "howToPickLoadOrGrade": "Choose load/assistance where the 7th rep feels hard but doable.",
            "stepByStep": [
                "Hang 7s, rest 3s, repeat 7 times (70s total per set).",
                "Rest 2–3 minutes between sets.",
                "Complete 4–5 sets.",
            ],
            "whenToStop": "Stop the set if form opens before rep 6.",
            "howToProgress": "Keep reps clean across all sets before adding 1–2 kg.",
            "commonMistakes": [
                "Starting too heavy and turning it into a max-strength test.",
            ],
        },
    },
    {
        "id": "short_repeaters",
        "label": "Short Repeaters (10s on / 30s off)",
        "source": "Long-Rest Repeater Protocol",
        "dose_hint": "3–5 sets × 6 reps (10s hang / 30s rest), 1 min between sets.",
        "details": {
            "summary": "Beginner/intermediate-friendly repeaters with generous 30s rests between 10s hangs.",
            "whatItTrains": "Controlled grip stamina while alternating half-crimp and open-hand.",
            "howToPickLoadOrGrade": "Bodyweight or light assistance on a comfortable 20mm+ edge.",
            "stepByStep": [
                "Hang 10s, rest 30s × 6 reps.",
                "Rest 1 minute between sets (alternate half-crimp & open-hand).",
                "Complete 3–5 sets.",
            ],
            "whenToStop": "Stop if shoulders fatigue or form slips.",
            "howToProgress": "Build from 3 sets to 5 sets cleanly before adding weight.",
            "commonMistakes": [
                "Using full crimp with locked thumb.",
            ],
        },
    },
    {
        "id": "hang_on_30s",
        "label": "Hang On (30s Endurance Hang)",
        "source": "Hangboard Endurance Protocol",
        "dose_hint": "Up to 8 sets × 30s continuous hang, 3 min rest.",
        "details": {
            "summary": "Long 30-second continuous hangs building steady grip stamina and shoulder posture.",
            "whatItTrains": "Isometric endurance and relaxed grip efficiency.",
            "howToPickLoadOrGrade": "Pick a load/edge you can hold for 30s with a slight reserve.",
            "stepByStep": [
                "Hang continuously for 30 seconds on an active shoulder.",
                "Rest 3 minutes.",
                "Repeat for 4–8 sets.",
            ],
            "whenToStop": "End the set before form breaks.",
            "howToProgress": "Increase load slightly only once 40s feels comfortable.",
            "commonMistakes": [
                "Holding your breath during the 30-second hang.",
            ],
        },
    },
    {
        "id": "test",
        "label": "Strength Benchmark Test",
        "source": "Max Force Benchmark Protocol",
        "dose_hint": "Progressive ramp up to max 7–10s hold or 3s max pickup, 4–5 min rest.",
        "details": {
            "summary": "Periodic benchmark to measure your 100% finger load on a consistent edge and grip.",
            "whatItTrains": "Measures peak force (% bodyweight) so training loads stay calibrated.",
            "howToPickLoadOrGrade": "Start at 60% and add 2–5 kg per attempt with 4–5 min full rests.",
            "stepByStep": [
                "Warm up completely over 15–20 minutes.",
                "Make 3–5 progressive single attempts, resting 4–5 min between max tries.",
                "Record exact edge mm, grip, body mass, and max clean load.",
            ],
            "whenToStop": "Stop as soon as you find your cleanest max attempt—don't retry repeatedly after failing.",
            "howToProgress": "Retest only every 6–8 weeks when refreshed.",
            "commonMistakes": [
                "Testing while fatigued or comparing 8mm scores against 10mm scores.",
            ],
        },
    },
]

DRILL_BY_ID: dict[str, dict[str, Any]] = {
    item["id"]: {**item, "session_type": stype}
    for stype, items in CLIMBING_METHOD_CATALOG.items()
    for item in items
}
