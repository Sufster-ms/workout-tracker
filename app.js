const STORAGE_KEY_LEGACY = 'workout_tracker_v1';
const META_KEY = 'workout_tracker_meta';
function profileStorageKey(profileId) { return 'workout_tracker_v1__' + profileId; }
function getMeta() {
  try {
    const raw = localStorage.getItem(META_KEY);
    if (raw) {
      const m = JSON.parse(raw);
      if (m && Array.isArray(m.profiles) && m.profiles.length > 0 && m.current) return m;
    }
  } catch {}
  return { current: 'me', profiles: [{ id: 'me', name: 'Me' }] };
}
function saveMeta(m) { localStorage.setItem(META_KEY, JSON.stringify(m)); }
function currentStorageKey() { return profileStorageKey(getMeta().current); }
const KG_TO_LBS = 2.20462262;
const KM_TO_MI  = 0.621371192;

const state = {
  units: 'metric',
  entries: [],
  program: null,
  currentWeek: 1,
  plan: null,             // view-alias bound to program[currentWeek-1].days; not persisted
  activeWorkout: null,    // { weekNum, dayIdx, date }
  unlockedBadges: {},
  weeklyGoal: 4,
  weights: [],            // [{ date: 'YYYY-MM-DD', kg: number }]
};

let timer = { running: false, remaining: 90, intervalId: null, target: 90 };
let modalState = { type: 'strength', sets: [{ weight: '', reps: '' }], exerciseName: '', distance: '', durationText: '', repsHint: '' };
let editExerciseContext = null;
let editDayContext = null;

const BADGES = [
  { id: 'first',   icon: '🌱', name: 'First Step',   desc: 'Logged your first workout' },
  { id: 'week1',   icon: '🔥', name: 'On Fire',      desc: 'Hit a 7-day streak' },
  { id: 'week4',   icon: '⚡', name: 'Unstoppable',  desc: 'Hit a 30-day streak' },
  { id: 'four',    icon: '📅', name: 'Solid Week',   desc: '4 workouts in a single week' },
  { id: 'six',     icon: '💪', name: 'Iron Will',    desc: '6 workouts in a single week' },
  { id: 'pr1',     icon: '🏆', name: 'New Heights',  desc: 'Set your first PR' },
  { id: 'pr10',    icon: '👑', name: 'PR Machine',   desc: 'Set 10 personal records' },
  { id: 'logs50',  icon: '📊', name: 'Half Century', desc: 'Logged 50 workout days' },
  { id: 'logs100', icon: '🎯', name: 'Centurion',    desc: 'Logged 100 workout days' },
];

// Shared day templates (deep-cloned per week when seeded into state.program)
const WALK_DAY = {
  title: 'Walk + Jog', subtitle: 'Zone 2 cardio',
  sections: [{ title: 'Cardio', exercises: [
    { name: 'Warm-up walk', type: 'cardio', durationMin: 5, homeAlternative: 'Same' },
    { name: 'Incline walk (4 km/h · incline 8-10)', type: 'cardio', durationMin: 25, homeAlternative: 'Outdoor walk on hilly terrain · brisk pace' },
    { name: 'Run/walk finisher (2 min run · 2 min walk)', type: 'cardio', durationMin: 4, homeAlternative: 'Same · outdoor or treadmill' },
  ]}]
};

// PDF-original cardio templates · used in weeks 1-2 only (Foundation introduction)
const ZONE2_DAY = {
  title: 'Zone 2 Cardio', subtitle: 'Conversational pace · 45-60 min',
  sections: [{ title: 'Cardio', meta: 'Modality: walk, cycle, swim, or row · HR 60-70% max · talk test', exercises: [
    { name: 'Zone 2 cardio (talk-test pace)', type: 'cardio', durationMin: 50, homeAlternative: 'Brisk walk, stationary bike, or row · conversational pace' },
  ]}]
};
const Z2_VO2_DAY = {
  title: 'Zone 2 + VO2 Max', subtitle: 'Z2 warm-up + 4×4 high-intensity intervals',
  sections: [
    { title: 'Warm-up', exercises: [
      { name: 'Zone 2 cardio (talk-test pace)', type: 'cardio', durationMin: 35, homeAlternative: 'Walk, bike, or row · conversational pace' },
    ]},
    { title: 'VO2 Max intervals', meta: '4 rounds · 4 min hard @ RPE 9 · 3 min easy between', exercises: [
      { name: 'VO2 Max interval', type: 'strength', sets: 4, reps: '4 min hard @ RPE 9 · 3 min easy', homeAlternative: 'Same modality · push the pace · 4 min hard / 3 min easy' },
    ]},
  ]
};
const RECOVERY_DAY = {
  title: 'Active Recovery', subtitle: 'Walk · foam roll · stretch',
  sections: [
    { title: 'Cardio', exercises: [
      { name: 'Easy walk or yoga', type: 'cardio', durationMin: 30, homeAlternative: 'Outdoor walk or any home yoga flow' },
    ]},
    { title: 'Recovery work', exercises: [
      { name: 'Foam rolling', type: 'strength', sets: 1, reps: '10 min', homeAlternative: 'Foam roller or massage ball' },
      { name: 'Stretching (hip flexors, hamstrings, shoulders)', type: 'strength', sets: 1, reps: '5-10 min', homeAlternative: 'Same' },
    ]},
  ]
};

const SAT_PHYSIO_DAY = {
  title: 'Walk + Physio', subtitle: 'Zone 2 cardio · physio leg work',
  sections: [
    { title: 'Cardio', exercises: [
      { name: 'Warm-up walk', type: 'cardio', durationMin: 5, homeAlternative: 'Same' },
      { name: 'Incline walk (4 km/h · incline 8-10)', type: 'cardio', durationMin: 25, homeAlternative: 'Outdoor walk on hilly terrain · brisk pace' },
    ]},
    { title: 'Physio leg work', meta: '60s rest between sets', exercises: [
      { name: 'Walking Lunges', type: 'strength', sets: 3, reps: '10/leg', homeAlternative: 'Same · bodyweight or light dumbbells' },
      { name: 'Calf Raises', type: 'strength', sets: 3, reps: '15-20', homeAlternative: 'Single-leg calf raise for progression' },
      { name: 'Hip Thrusts or Glute Bridges', type: 'strength', sets: 3, reps: '12', homeAlternative: 'Glute bridge · single-leg for progression' },
      { name: 'One Leg Body Lift', type: 'strength', sets: 3, reps: '10 each side', homeAlternative: 'Same · bodyweight on floor' },
    ]},
  ],
};

const METCON_DAY = {
  title: 'Metcon Circuit', subtitle: 'Conditioning · replaces VO2 day',
  sections: [{ title: 'Circuit', exercises: [
    { name: 'Mountain Climbers', type: 'strength', sets: 4, reps: '20', homeAlternative: 'Same' },
    { name: 'Burpees', type: 'strength', sets: 4, reps: '6', homeAlternative: 'Same' },
    { name: 'Plank', type: 'strength', sets: 3, reps: '1 min', homeAlternative: 'Same' },
    { name: 'Sit-ups', type: 'strength', sets: 4, reps: '15', homeAlternative: 'Same' },
    { name: 'Kettlebell Swings', type: 'strength', sets: 4, reps: '15', homeAlternative: 'Dumbbell swings (single dumbbell, both hands)' },
    { name: 'Toe Touches', type: 'strength', sets: 4, reps: '10', homeAlternative: 'Same' },
    { name: '1-Mile Run (as fast as possible)', type: 'cardio', durationMin: 10, homeAlternative: 'Run outdoors or treadmill — push the pace' },
  ]}]
};

const REST_DAY = { title: 'Rest', subtitle: 'Light walk · mobility · stretching only', sections: [] };

// Phase 1 · Foundation (Weeks 1-2): RPE 7, learn movements, 3 sets
const LOWER_W1_2 = { title: 'Lower Body', subtitle: 'Foundation · RPE 7',
  sections: [{ title: 'Strength', meta: '60-90s rest · 2-3 min on compounds', exercises: [
    { name: 'Barbell Back Squat', type: 'strength', sets: 3, reps: '8 @ RPE 7', homeAlternative: 'Goblet squat with kettlebell or dumbbell' },
    { name: 'Romanian Deadlift', type: 'strength', sets: 3, reps: '10 @ RPE 7', homeAlternative: 'Single-leg RDL with dumbbell or kettlebell' },
    { name: 'Bulgarian Split Squat', type: 'strength', sets: 3, reps: '8 each leg', homeAlternative: 'Same with dumbbells (rear foot elevated on couch)' },
    { name: 'Leg Curl', type: 'strength', sets: 3, reps: '12', homeAlternative: 'Nordic curl (bodyweight) or stability ball curl' },
    { name: 'Farmer Carry', type: 'strength', sets: 3, reps: '30m', homeAlternative: 'Same with dumbbells or kettlebells' },
    { name: 'Dead Hang', type: 'strength', sets: 3, reps: 'max hold', homeAlternative: 'Pull-up bar, tree branch, or park bars' },
  ]}]
};
const UPPER_W1_2 = { title: 'Upper Body', subtitle: 'Foundation · RPE 7',
  sections: [{ title: 'Strength', meta: '60-90s rest · 2-3 min on compounds', exercises: [
    { name: 'Barbell Bench Press', type: 'strength', sets: 3, reps: '8 @ RPE 7', homeAlternative: 'Push-ups (weighted vest) or dumbbell floor press' },
    { name: 'Barbell Bent-Over Row', type: 'strength', sets: 3, reps: '8 @ RPE 7', homeAlternative: 'Dumbbell row · single-arm · bench-supported' },
    { name: 'Overhead Press', type: 'strength', sets: 3, reps: '10 @ RPE 7', homeAlternative: 'Dumbbell or kettlebell press · standing' },
    { name: 'Lat Pulldown', type: 'strength', sets: 3, reps: '10', homeAlternative: 'Pull-ups or band-assisted pull-ups' },
    { name: 'Face Pulls', type: 'strength', sets: 3, reps: '15', homeAlternative: 'Band pull-aparts' },
    { name: 'Dead Hang', type: 'strength', sets: 3, reps: 'max hold', homeAlternative: 'Pull-up bar, tree branch, or park bars' },
  ]}]
};
const FULL_W1_2 = { title: 'Full Body', subtitle: 'Foundation · compounds + balance',
  sections: [{ title: 'Strength', meta: '60-90s rest', exercises: [
    { name: 'Goblet Squat', type: 'strength', sets: 3, reps: '10', homeAlternative: 'Same (kettlebell or dumbbell)' },
    { name: 'Dumbbell Bench Press', type: 'strength', sets: 3, reps: '10', homeAlternative: 'Push-ups or floor press' },
    { name: 'Single-Arm Dumbbell Row', type: 'strength', sets: 3, reps: '10 each', homeAlternative: 'Same' },
    { name: 'Hip Thrust', type: 'strength', sets: 3, reps: '12', homeAlternative: 'Glute bridge (single-leg for progression)' },
    { name: 'Single-Leg Balance', type: 'strength', sets: 3, reps: '30s each leg', homeAlternative: 'Same · eyes closed for progression' },
    { name: 'Turkish Get-Up', type: 'strength', sets: 3, reps: '3 each side', homeAlternative: 'Same · use any weight (dumbbell, kettlebell, water bottle)' },
  ]}]
};

// Phase 1 · Foundation (Weeks 3-4): more volume, 4 sets · Week 4 is deload (-40% weight)
const LOWER_W3_4 = { title: 'Lower Body', subtitle: 'Foundation · increased volume · RPE 7',
  sections: [{ title: 'Strength', meta: '60-90s rest · 2-3 min on compounds', exercises: [
    { name: 'Barbell Back Squat', type: 'strength', sets: 4, reps: '8 @ RPE 7', homeAlternative: 'Goblet squat with kettlebell or dumbbell' },
    { name: 'Romanian Deadlift', type: 'strength', sets: 4, reps: '8 @ RPE 7', homeAlternative: 'Single-leg RDL with dumbbell or kettlebell' },
    { name: 'Bulgarian Split Squat', type: 'strength', sets: 3, reps: '10 each leg', homeAlternative: 'Same with dumbbells' },
    { name: 'Leg Curl', type: 'strength', sets: 3, reps: '12', homeAlternative: 'Nordic curl or stability ball curl' },
    { name: 'Farmer Carry (heavier)', type: 'strength', sets: 4, reps: '30m', homeAlternative: 'Heavier dumbbells/kettlebells' },
    { name: 'Dead Hang', type: 'strength', sets: 4, reps: 'max hold', homeAlternative: 'Pull-up bar, tree branch, or park bars' },
  ]}]
};
const UPPER_W3_4 = { title: 'Upper Body', subtitle: 'Foundation · increased volume · RPE 7',
  sections: [{ title: 'Strength', meta: '60-90s rest · 2-3 min on compounds', exercises: [
    { name: 'Barbell Bench Press', type: 'strength', sets: 4, reps: '8 @ RPE 7', homeAlternative: 'Push-ups (weighted vest) or dumbbell floor press' },
    { name: 'Barbell Bent-Over Row', type: 'strength', sets: 4, reps: '8 @ RPE 7', homeAlternative: 'Dumbbell row · single-arm · bench-supported' },
    { name: 'Overhead Press', type: 'strength', sets: 3, reps: '10 @ RPE 7', homeAlternative: 'Dumbbell or kettlebell press · standing' },
    { name: 'Lat Pulldown', type: 'strength', sets: 3, reps: '12', homeAlternative: 'Pull-ups or band-assisted pull-ups' },
    { name: 'Face Pulls', type: 'strength', sets: 3, reps: '15', homeAlternative: 'Band pull-aparts' },
    { name: 'Plate Pinch', type: 'strength', sets: 3, reps: '20s each hand', homeAlternative: 'Pinch a heavy book or two stacked plates between fingers' },
  ]}]
};
const FULL_W3_4 = { title: 'Full Body', subtitle: 'Foundation · variation',
  sections: [{ title: 'Strength', meta: '60-90s rest', exercises: [
    { name: 'Front Squat or Goblet Squat', type: 'strength', sets: 3, reps: '10', homeAlternative: 'Goblet squat with kettlebell' },
    { name: 'Incline Dumbbell Press', type: 'strength', sets: 3, reps: '10', homeAlternative: 'Decline push-ups (feet elevated) or floor press at angle' },
    { name: 'Cable Row', type: 'strength', sets: 3, reps: '12', homeAlternative: 'Resistance band row · seated or standing' },
    { name: 'Glute Bridge', type: 'strength', sets: 3, reps: '15', homeAlternative: 'Same · single-leg for progression' },
    { name: 'Single-Leg Balance (eyes closed)', type: 'strength', sets: 3, reps: 'max each leg', homeAlternative: 'Same' },
    { name: 'Dead Hang', type: 'strength', sets: 3, reps: 'max hold', homeAlternative: 'Pull-up bar, tree branch, or park bars' },
  ]}]
};

// Phase 2 · Build (Weeks 5-6): RPE 8, lower reps, heavier
const LOWER_W5_6 = { title: 'Lower Body', subtitle: 'Build · RPE 8',
  sections: [{ title: 'Strength', meta: '2-3 min rest on compounds', exercises: [
    { name: 'Barbell Back Squat', type: 'strength', sets: 4, reps: '6 @ RPE 8', homeAlternative: 'Goblet squat with kettlebell or dumbbell' },
    { name: 'Conventional Deadlift', type: 'strength', sets: 4, reps: '5 @ RPE 8', homeAlternative: 'Single-leg RDL with heavy dumbbell' },
    { name: 'Walking Lunges (weighted)', type: 'strength', sets: 3, reps: '10 each leg', homeAlternative: 'Same with dumbbells' },
    { name: 'Nordic Curl', type: 'strength', sets: 3, reps: '6', homeAlternative: 'Same (anchor feet under couch)' },
    { name: 'Farmer Carry (heavy)', type: 'strength', sets: 4, reps: '40m', homeAlternative: 'Heavy dumbbells/kettlebells' },
    { name: 'Dead Hang', type: 'strength', sets: 4, reps: 'max hold', homeAlternative: 'Pull-up bar, tree branch, or park bars' },
  ]}]
};
const UPPER_W5_6 = { title: 'Upper Body', subtitle: 'Build · RPE 8',
  sections: [{ title: 'Strength', meta: '2-3 min rest on compounds', exercises: [
    { name: 'Barbell Bench Press', type: 'strength', sets: 4, reps: '6 @ RPE 8', homeAlternative: 'Push-ups (weighted vest) or dumbbell floor press' },
    { name: 'Weighted Pull-ups', type: 'strength', sets: 4, reps: '6 @ RPE 8', homeAlternative: 'Pull-ups with backpack, or band-assisted, or lat pulldown' },
    { name: 'Standing Overhead Press', type: 'strength', sets: 4, reps: '8 @ RPE 8', homeAlternative: 'Dumbbell or kettlebell press · standing' },
    { name: 'Dumbbell Row', type: 'strength', sets: 3, reps: '10 each', homeAlternative: 'Same' },
    { name: 'Face Pulls', type: 'strength', sets: 3, reps: '15', homeAlternative: 'Band pull-aparts' },
    { name: 'Towel Hang', type: 'strength', sets: 3, reps: 'max hold', homeAlternative: 'Towel draped over pull-up bar or sturdy branch' },
  ]}]
};
const FULL_W5_6 = { title: 'Full Body', subtitle: 'Build · compounds + skill',
  sections: [{ title: 'Strength', meta: '60-90s rest', exercises: [
    { name: 'Trap Bar Deadlift', type: 'strength', sets: 3, reps: '8 @ RPE 7', homeAlternative: 'Single-leg RDL with heavy dumbbells' },
    { name: 'Dumbbell Bench Press', type: 'strength', sets: 3, reps: '10', homeAlternative: 'Push-ups or floor press' },
    { name: 'Single-Arm Row', type: 'strength', sets: 3, reps: '10 each', homeAlternative: 'Same' },
    { name: 'Hip Thrust (heavy)', type: 'strength', sets: 3, reps: '12', homeAlternative: 'Glute bridge · single-leg for progression' },
    { name: 'Turkish Get-Up', type: 'strength', sets: 3, reps: '3 each (moderate weight)', homeAlternative: 'Same' },
    { name: 'Single-Leg Balance Circuit', type: 'strength', sets: 3, reps: '30s each surface (floor, pillow, cushion)', homeAlternative: 'Same · use household surfaces' },
  ]}]
};

// Phase 2 · Build (Weeks 7-8): peak volume · Week 8 is deload + retest
const LOWER_W7_8 = { title: 'Lower Body', subtitle: 'Build · peak volume',
  sections: [{ title: 'Strength', meta: '2-3 min rest on compounds', exercises: [
    { name: 'Barbell Back Squat', type: 'strength', sets: 4, reps: '6 @ RPE 8', homeAlternative: 'Goblet squat with kettlebell' },
    { name: 'Romanian Deadlift', type: 'strength', sets: 4, reps: '6 @ RPE 8', homeAlternative: 'Single-leg RDL with dumbbell or kettlebell' },
    { name: 'Leg Press (or Bulgarian Split Squat)', type: 'strength', sets: 3, reps: '12', homeAlternative: 'Bulgarian split squat with dumbbells' },
    { name: 'Leg Curl', type: 'strength', sets: 3, reps: '12', homeAlternative: 'Nordic curl or stability ball curl' },
    { name: 'Farmer Carry (target: bodyweight total)', type: 'strength', sets: 4, reps: '40m', homeAlternative: 'Heavy dumbbells/kettlebells · combined ≈ bodyweight' },
    { name: 'Weighted Dead Hang', type: 'strength', sets: 3, reps: 'max', homeAlternative: 'Dead hang with weighted vest or loaded backpack' },
  ]}]
};
const UPPER_W7_8 = { title: 'Upper Body', subtitle: 'Build · peak volume',
  sections: [{ title: 'Strength', meta: '2-3 min rest on compounds', exercises: [
    { name: 'Barbell Bench Press', type: 'strength', sets: 4, reps: '6 @ RPE 8', homeAlternative: 'Push-ups (weighted vest) or dumbbell floor press' },
    { name: 'Weighted Pull-ups', type: 'strength', sets: 4, reps: '5 @ RPE 8', homeAlternative: 'Pull-ups with backpack, or band-assisted' },
    { name: 'Push Press', type: 'strength', sets: 3, reps: '8 @ RPE 8', homeAlternative: 'Dumbbell push press · standing · use leg drive' },
    { name: 'Cable Row', type: 'strength', sets: 3, reps: '12', homeAlternative: 'Resistance band row · seated or standing' },
    { name: 'Lateral Raises', type: 'strength', sets: 3, reps: '15', homeAlternative: 'Same with light dumbbells' },
    { name: 'Dead Hang', type: 'strength', sets: 4, reps: 'max hold', homeAlternative: 'Pull-up bar, tree branch, or park bars' },
  ]}]
};
const FULL_W7 = FULL_W5_6; // Week 7 reuses Week 5-6 Friday pattern
const FULL_W8_RETEST = { title: 'Full Body · Retest', subtitle: 'Deload · retest 4 markers, then light circuit',
  sections: [
    { title: '1. Retest (before workout)', meta: 'Record results · compare to baseline', exercises: [
      { name: 'Grip strength test', type: 'strength', sets: 1, reps: 'max', homeAlternative: 'Hand grip dynamometer or hold a heavy dumbbell to failure' },
      { name: 'Dead hang test', type: 'strength', sets: 1, reps: 'max time', homeAlternative: 'Pull-up bar or tree branch' },
      { name: 'Sit-rise test (SRT)', type: 'strength', sets: 1, reps: 'score 0-10', homeAlternative: 'Same · sit and rise from floor without hand/knee support' },
      { name: 'Single-leg balance test', type: 'strength', sets: 1, reps: 'max time each', homeAlternative: 'Same · eyes closed' },
    ]},
    { title: '2. Light circuit', meta: '3 rounds · RPE 6 · recovery focus', exercises: [
      { name: 'Goblet Squat', type: 'strength', sets: 3, reps: '10', homeAlternative: 'Same' },
      { name: 'Push-ups', type: 'strength', sets: 3, reps: '10', homeAlternative: 'Same' },
      { name: 'Rows', type: 'strength', sets: 3, reps: '10', homeAlternative: 'Dumbbell rows or band rows' },
      { name: 'Glute Bridge', type: 'strength', sets: 3, reps: '10', homeAlternative: 'Same' },
    ]},
  ],
};

// Phase 3 · Peak (Weeks 9-10): RPE 8-9, chase PRs
const LOWER_W9_10 = { title: 'Lower Body', subtitle: 'Peak · RPE 8-9',
  sections: [{ title: 'Strength', meta: '2-3 min rest on compounds', exercises: [
    { name: 'Barbell Back Squat', type: 'strength', sets: 5, reps: '5 @ RPE 8-9', homeAlternative: 'Goblet squat with kettlebell or dumbbell' },
    { name: 'Conventional Deadlift', type: 'strength', sets: 4, reps: '4 @ RPE 9', homeAlternative: 'Single-leg RDL with heavy dumbbells' },
    { name: 'Bulgarian Split Squat (heavy)', type: 'strength', sets: 3, reps: '8 each', homeAlternative: 'Same with heavy dumbbells' },
    { name: 'Nordic Curl', type: 'strength', sets: 3, reps: '8', homeAlternative: 'Same' },
    { name: 'Heavy Farmer Carry', type: 'strength', sets: 3, reps: '50m', homeAlternative: 'Heaviest dumbbells/kettlebells available' },
    { name: 'Weighted Dead Hang', type: 'strength', sets: 3, reps: 'max', homeAlternative: 'Dead hang with weighted vest or loaded backpack' },
  ]}]
};
const UPPER_W9_10 = { title: 'Upper Body', subtitle: 'Peak · RPE 8-9',
  sections: [{ title: 'Strength', meta: '2-3 min rest on compounds', exercises: [
    { name: 'Barbell Bench Press', type: 'strength', sets: 5, reps: '5 @ RPE 8-9', homeAlternative: 'Push-ups (weighted vest) or dumbbell floor press' },
    { name: 'Weighted Pull-ups', type: 'strength', sets: 5, reps: '4 @ RPE 8-9', homeAlternative: 'Pull-ups with heavy backpack' },
    { name: 'Strict Overhead Press', type: 'strength', sets: 4, reps: '6 @ RPE 8', homeAlternative: 'Dumbbell strict press · standing · no leg drive' },
    { name: 'Pendlay Row', type: 'strength', sets: 4, reps: '6 @ RPE 8', homeAlternative: 'Dumbbell row · single-arm · full reset each rep' },
    { name: 'Face Pulls', type: 'strength', sets: 3, reps: '15', homeAlternative: 'Band pull-aparts' },
    { name: 'Towel Hang', type: 'strength', sets: 4, reps: 'max', homeAlternative: 'Towel draped over pull-up bar' },
  ]}]
};
const FULL_W9_10 = { title: 'Full Body', subtitle: 'Peak · compounds',
  sections: [{ title: 'Strength', meta: '60-90s rest', exercises: [
    { name: 'Trap Bar Deadlift', type: 'strength', sets: 4, reps: '5 @ RPE 8', homeAlternative: 'Single-leg RDL with heavy dumbbells' },
    { name: 'Incline Dumbbell Press', type: 'strength', sets: 4, reps: '8', homeAlternative: 'Decline push-ups or floor press at angle' },
    { name: 'Single-Arm Row', type: 'strength', sets: 4, reps: '8 each', homeAlternative: 'Same' },
    { name: 'Hip Thrust (heavy)', type: 'strength', sets: 4, reps: '10', homeAlternative: 'Glute bridge · single-leg or weighted' },
    { name: 'Turkish Get-Up (heavy)', type: 'strength', sets: 3, reps: '3 each', homeAlternative: 'Same · heavier weight' },
    { name: 'Balance · eyes closed', type: 'strength', sets: 3, reps: 'max each leg', homeAlternative: 'Same' },
  ]}]
};

// Phase 3 · Peak (Weeks 11-12): final push · Week 12 is deload + final retest
const LOWER_W11_12 = { title: 'Lower Body', subtitle: 'Peak · RPE 9 · PR attempts',
  sections: [{ title: 'Strength', meta: '2-3 min rest on compounds', exercises: [
    { name: 'Barbell Back Squat', type: 'strength', sets: 5, reps: '5 @ RPE 9', homeAlternative: 'Goblet squat with kettlebell' },
    { name: 'Deadlift (heaviest of program)', type: 'strength', sets: 3, reps: '3 @ RPE 9', homeAlternative: 'Single-leg RDL with heaviest dumbbells' },
    { name: 'Walking Lunges (heavy)', type: 'strength', sets: 3, reps: '10 each', homeAlternative: 'Same with heavy dumbbells' },
    { name: 'Leg Curl', type: 'strength', sets: 3, reps: '12', homeAlternative: 'Nordic curl' },
    { name: 'Farmer Carry (PR attempt)', type: 'strength', sets: 3, reps: '50m', homeAlternative: 'Heaviest dumbbells/kettlebells' },
    { name: 'Dead Hang (PR attempt)', type: 'strength', sets: 1, reps: 'max', homeAlternative: 'Pull-up bar or sturdy branch' },
  ]}]
};
const UPPER_W11_12 = { title: 'Upper Body', subtitle: 'Peak · RPE 9 · PR attempts',
  sections: [{ title: 'Strength', meta: '2-3 min rest on compounds', exercises: [
    { name: 'Bench Press', type: 'strength', sets: 5, reps: '5 @ RPE 9', homeAlternative: 'Push-ups (weighted vest) or dumbbell floor press' },
    { name: 'Weighted Pull-ups', type: 'strength', sets: 4, reps: '4 @ RPE 9', homeAlternative: 'Pull-ups with heavy backpack' },
    { name: 'Overhead Press', type: 'strength', sets: 4, reps: '5 @ RPE 9', homeAlternative: 'Dumbbell strict press · standing' },
    { name: 'Row variation', type: 'strength', sets: 4, reps: '6', homeAlternative: 'Dumbbell row · single-arm · bench-supported' },
    { name: 'Dead Hang (PR attempt)', type: 'strength', sets: 1, reps: 'max', homeAlternative: 'Pull-up bar' },
    { name: 'Plate Pinch', type: 'strength', sets: 3, reps: 'max hold', homeAlternative: 'Pinch heavy book or weight plate' },
  ]}]
};
const FULL_W11 = FULL_W9_10; // Week 11 reuses Week 9-10 Friday pattern
const FULL_W12_RETEST = { title: 'Full Body · Final Retest', subtitle: 'Week 12 · final retest + celebratory',
  sections: [
    { title: '1. Final retest', meta: 'All 4 markers · compare to baseline + week 8', exercises: [
      { name: 'Grip strength test', type: 'strength', sets: 1, reps: 'max', homeAlternative: 'Hand grip dynamometer or hold heavy dumbbell to failure' },
      { name: 'Dead hang test', type: 'strength', sets: 1, reps: 'max time', homeAlternative: 'Pull-up bar or tree branch' },
      { name: 'Sit-rise test (SRT)', type: 'strength', sets: 1, reps: 'score 0-10', homeAlternative: 'Same' },
      { name: 'Single-leg balance test', type: 'strength', sets: 1, reps: 'max time each', homeAlternative: 'Same · eyes closed' },
    ]},
    { title: '2. Celebratory workout', meta: 'Light · set next 12-week targets', exercises: [
      { name: 'Goblet Squat', type: 'strength', sets: 3, reps: '10', homeAlternative: 'Same' },
      { name: 'Push-ups', type: 'strength', sets: 3, reps: '10', homeAlternative: 'Same' },
      { name: 'Rows', type: 'strength', sets: 3, reps: '10', homeAlternative: 'Dumbbell rows or band rows' },
      { name: 'Plank', type: 'strength', sets: 3, reps: '1 min', homeAlternative: 'Same' },
    ]},
  ],
};

// The 12-week program assembled. Each week has a 7-day structure:
// Mon=Lower · Tue=Walk · Wed=Upper · Thu=Metcon · Fri=Full · Sat=Walk · Sun=Rest
const LONGEVITY_PROGRAM = [
  { label: 'Phase 1 · Foundation · PDF original', notes: 'Full longevity program · learn the movements · RPE 7 · 3 sets', deload: false,
    days: [LOWER_W1_2, ZONE2_DAY, UPPER_W1_2, Z2_VO2_DAY, FULL_W1_2, RECOVERY_DAY, REST_DAY] },
  { label: 'Phase 1 · Foundation · PDF original', notes: 'Same as week 1 · cement the patterns + Z2/VO2 base', deload: false,
    days: [LOWER_W1_2, ZONE2_DAY, UPPER_W1_2, Z2_VO2_DAY, FULL_W1_2, RECOVERY_DAY, REST_DAY] },
  { label: 'Phase 1 · Foundation', notes: 'More volume · 4 sets · RPE 7', deload: false,
    days: [LOWER_W3_4, WALK_DAY, UPPER_W3_4, METCON_DAY, FULL_W3_4, SAT_PHYSIO_DAY, REST_DAY] },
  { label: 'Phase 1 · DELOAD', notes: 'Reduce all working weights by 40% · same reps · recovery week', deload: true,
    days: [LOWER_W3_4, WALK_DAY, UPPER_W3_4, METCON_DAY, FULL_W3_4, SAT_PHYSIO_DAY, REST_DAY] },
  { label: 'Phase 2 · Build', notes: 'Bump intensity to RPE 8 · heavier weights', deload: false,
    days: [LOWER_W5_6, WALK_DAY, UPPER_W5_6, METCON_DAY, FULL_W5_6, SAT_PHYSIO_DAY, REST_DAY] },
  { label: 'Phase 2 · Build', notes: 'Continue RPE 8 · add weight where possible', deload: false,
    days: [LOWER_W5_6, WALK_DAY, UPPER_W5_6, METCON_DAY, FULL_W5_6, SAT_PHYSIO_DAY, REST_DAY] },
  { label: 'Phase 2 · Build', notes: 'Peak volume of phase 2', deload: false,
    days: [LOWER_W7_8, WALK_DAY, UPPER_W7_8, METCON_DAY, FULL_W7, SAT_PHYSIO_DAY, REST_DAY] },
  { label: 'Phase 2 · DELOAD + Retest', notes: 'Reduce weights 40% · retest 4 markers on Friday', deload: true,
    days: [LOWER_W7_8, WALK_DAY, UPPER_W7_8, METCON_DAY, FULL_W8_RETEST, SAT_PHYSIO_DAY, REST_DAY] },
  { label: 'Phase 3 · Peak', notes: 'Highest intensity · RPE 8-9 · chase PRs', deload: false,
    days: [LOWER_W9_10, WALK_DAY, UPPER_W9_10, METCON_DAY, FULL_W9_10, SAT_PHYSIO_DAY, REST_DAY] },
  { label: 'Phase 3 · Peak', notes: 'Continue RPE 8-9', deload: false,
    days: [LOWER_W9_10, WALK_DAY, UPPER_W9_10, METCON_DAY, FULL_W9_10, SAT_PHYSIO_DAY, REST_DAY] },
  { label: 'Phase 3 · Peak', notes: 'Final push · PR attempts on compounds', deload: false,
    days: [LOWER_W11_12, WALK_DAY, UPPER_W11_12, METCON_DAY, FULL_W11, SAT_PHYSIO_DAY, REST_DAY] },
  { label: 'Phase 3 · DELOAD + Final Retest', notes: 'Reduce weights 40% · final retest + set next 12-week goals', deload: true,
    days: [LOWER_W11_12, WALK_DAY, UPPER_W11_12, METCON_DAY, FULL_W12_RETEST, SAT_PHYSIO_DAY, REST_DAY] },
];

const DEFAULT_PLAN = LONGEVITY_PROGRAM[0].days; // backward compat for any legacy paths

function isoDow() {
  const d = new Date(todayDate() + 'T12:00:00');
  const j = d.getDay();
  return j === 0 ? 7 : j;
}
function getActiveWorkout() {
  const a = state.activeWorkout;
  if (!a || a.date !== todayDate()) return null;
  return state.program[a.weekNum - 1]?.days[a.dayIdx] || null;
}
function startWorkout(weekNum, dayIdx) {
  state.activeWorkout = { weekNum, dayIdx, date: todayDate() };
  save();
}
function endActiveWorkout() {
  state.activeWorkout = null;
  save();
}
function moveDay(idx, delta) {
  const target = idx + delta;
  if (target < 0 || target >= state.plan.length) return;
  if (state.activeWorkout && state.activeWorkout.weekNum === state.currentWeek) {
    if (state.activeWorkout.dayIdx === idx) state.activeWorkout.dayIdx = target;
    else if (state.activeWorkout.dayIdx === target) state.activeWorkout.dayIdx = idx;
  }
  const [d] = state.plan.splice(idx, 1);
  state.plan.splice(target, 0, d);
  save();
}
function pickTargetSection(dayIdx, type) {
  const day = state.plan[dayIdx];
  let target = type === 'cardio'
    ? day.sections.find(s => /cardio/i.test(s.title))
    : day.sections.find(s => !/cardio/i.test(s.title));
  if (!target) target = day.sections[0];
  if (!target) {
    day.sections.push({ title: type === 'cardio' ? 'Cardio' : 'Strength', exercises: [] });
    target = day.sections[day.sections.length - 1];
  }
  return target;
}
function addExerciseToDay(dayIdx, exercise) {
  pickTargetSection(dayIdx, exercise.type).exercises.push(exercise);
}
function moveExercise(fromDay, fromSec, fromEx, toDay) {
  if (fromDay === toDay) return;
  const ex = state.plan[fromDay].sections[fromSec].exercises[fromEx];
  state.plan[fromDay].sections[fromSec].exercises.splice(fromEx, 1);
  addExerciseToDay(toDay, ex);
  save();
}
function addNewDay() {
  const title = prompt('Name this day:', `Custom Day ${state.plan.length + 1}`);
  if (!title || !title.trim()) return;
  state.plan.push({
    title: title.trim(),
    subtitle: '',
    sections: [{ title: 'Strength', exercises: [] }],
  });
  save();
  renderPlan();
}
function resetWeekToDefault() {
  const wk = state.currentWeek;
  const src = LONGEVITY_PROGRAM[wk - 1] || LONGEVITY_PROGRAM[0];
  state.program[wk - 1] = JSON.parse(JSON.stringify(src));
  state.plan = state.program[wk - 1].days;
  if (state.activeWorkout && state.activeWorkout.weekNum === wk) state.activeWorkout = null;
  save();
}
function resetProgramToDefault() {
  state.program = JSON.parse(JSON.stringify(LONGEVITY_PROGRAM));
  state.currentWeek = 1;
  state.plan = state.program[0].days;
  state.activeWorkout = null;
  save();
}
// Backward-compat alias used by older handlers
const resetPlanToDefault = resetWeekToDefault;

function applyDayToAllWeeks(dayIdx) {
  const day = state.plan[dayIdx];
  if (!day) return;
  const otherCount = state.program.length - 1;
  const dayName = day.title || `Day ${dayIdx + 1}`;
  if (!confirm(`Copy "Day ${dayIdx + 1} · ${dayName}" from Week ${state.currentWeek} to the same day in all ${otherCount} other weeks?\n\nThis replaces whatever's currently on that day in every other week. Your logged workouts are kept.`)) return;
  const template = JSON.parse(JSON.stringify(day));
  state.program.forEach((week, wi) => {
    if (wi === state.currentWeek - 1) return;
    week.days[dayIdx] = JSON.parse(JSON.stringify(template));
  });
  save();
  if (typeof toast === 'function') toast(`Applied "${dayName}" to all ${state.program.length} weeks`);
  renderPlan();
}
function todaysCompletedNames() {
  const today = todayDate();
  const names = new Set();
  state.entries
    .filter(e => e.date === today)
    .forEach(e => names.add(e.exerciseName.toLowerCase()));
  return names;
}

function workoutDateSet() {
  return new Set(state.entries.map(e => e.date));
}
function addDays(dateStr, n) {
  const d = new Date(dateStr + 'T12:00:00');
  d.setDate(d.getDate() + n);
  return dateStrFromDate(d);
}
function getStreakInfo() {
  const dates = workoutDateSet();
  const today = todayDate();

  let cursor = today;
  if (!dates.has(today)) cursor = addDays(today, -1);

  const usedFreezesByWeek = new Map();
  let current = 0;
  while (true) {
    if (dates.has(cursor)) {
      current++;
      cursor = addDays(cursor, -1);
      continue;
    }
    const wk = mondayOf(cursor);
    const used = usedFreezesByWeek.get(wk) || 0;
    if (used < 1 && current > 0) {
      usedFreezesByWeek.set(wk, used + 1);
      cursor = addDays(cursor, -1);
      continue;
    }
    break;
  }

  const sorted = [...dates].sort();
  let longest = 0, run = 0, prev = null;
  for (const d of sorted) {
    if (prev && (new Date(d) - new Date(prev)) / 86400000 === 1) run++;
    else run = 1;
    if (run > longest) longest = run;
    prev = d;
  }

  if (current > longest) longest = current;

  const thisWeekKey = mondayOf(today);
  const freezesUsedThisWeek = usedFreezesByWeek.get(thisWeekKey) || 0;
  const freezeAvailable = freezesUsedThisWeek < 1;

  return { current, longest, freezeAvailable, freezesUsedThisWeek };
}
function getWeeklyProgress() {
  const today = todayDate();
  const thisMon = mondayOf(today);
  const nextMon = addDays(thisMon, 7);
  const days = new Set();
  state.entries
    .filter(e => e.date >= thisMon && e.date < nextMon)
    .forEach(e => days.add(e.date));
  return { done: days.size, goal: state.weeklyGoal || 4 };
}
function maxWeeklyDays() {
  const byWeek = {};
  state.entries.forEach(e => {
    const wk = mondayOf(e.date);
    (byWeek[wk] = byWeek[wk] || new Set()).add(e.date);
  });
  return Math.max(0, ...Object.values(byWeek).map(s => s.size));
}
function totalWorkoutDays() {
  return workoutDateSet().size;
}
function lastSessionForExercise(name, excludeId) {
  if (!name) return null;
  const key = name.toLowerCase();
  return state.entries
    .filter(e => e.exerciseName.toLowerCase() === key && e.id !== excludeId)
    .sort((a, b) => b.timestamp - a.timestamp)[0] || null;
}
function lastWorkoutDate(excludeToday) {
  const today = todayDate();
  const dates = [...workoutDateSet()].sort().reverse();
  return dates.find(d => !excludeToday || d !== today) || null;
}
function lastWorkoutEntries() {
  const d = lastWorkoutDate(true);
  if (!d) return [];
  return state.entries.filter(e => e.date === d).sort((a, b) => a.timestamp - b.timestamp);
}
function detectPR(entry) {
  const key = entry.exerciseName.toLowerCase();
  const priors = state.entries.filter(e =>
    e.exerciseName.toLowerCase() === key && e.id !== entry.id && e.type === entry.type
  );
  if (entry.type === 'strength') {
    const newMax = Math.max(0, ...(entry.sets || []).map(s => s.weight || 0));
    if (newMax <= 0) return false;
    const priorMax = Math.max(0, ...priors.flatMap(e => (e.sets || []).map(s => s.weight || 0)));
    return newMax > priorMax;
  } else {
    const newDist = entry.distance || 0;
    if (newDist <= 0) return false;
    const priorMax = Math.max(0, ...priors.map(e => e.distance || 0));
    return newDist > priorMax;
  }
}
function checkAchievements() {
  const unlocked = state.unlockedBadges || {};
  const newly = [];
  const total = totalWorkoutDays();
  const { longest } = getStreakInfo();
  const prCount = state.entries.filter(e => e.isPR).length;
  const maxWk = maxWeeklyDays();
  const conds = {
    first:   total >= 1,
    week1:   longest >= 7,
    week4:   longest >= 30,
    four:    maxWk >= 4,
    six:     maxWk >= 6,
    pr1:     prCount >= 1,
    pr10:    prCount >= 10,
    logs50:  total >= 50,
    logs100: total >= 100,
  };
  for (const [id, cond] of Object.entries(conds)) {
    if (cond && !unlocked[id]) {
      unlocked[id] = { date: todayDate(), ts: Date.now() };
      const b = BADGES.find(x => x.id === id);
      if (b) newly.push(b);
    }
  }
  state.unlockedBadges = unlocked;
  return newly;
}
function getHeatmapData(weeks) {
  const today = todayDate();
  const todayMon = mondayOf(today);
  const dates = workoutDateSet();
  const grid = [];
  for (let w = weeks - 1; w >= 0; w--) {
    const wkStart = addDays(todayMon, -w * 7);
    const col = [];
    for (let d = 0; d < 7; d++) {
      const dateStr = addDays(wkStart, d);
      col.push({
        date: dateStr,
        active: dates.has(dateStr),
        future: dateStr > today,
      });
    }
    grid.push(col);
  }
  return grid;
}
function repeatLastWorkout() {
  const entries = lastWorkoutEntries();
  if (entries.length === 0) {
    toast('No previous workout to repeat');
    return;
  }
  const date = entries[0].date;
  const human = formatDate(date);
  if (!confirm(`Copy ${entries.length} exercise(s) from ${human} to today, using the same weights and reps? You can edit by deleting and re-logging.`)) return;
  const ts = Date.now();
  let i = 0;
  entries.forEach(e => {
    const copy = { ...e, id: uid(), date: todayDate(), timestamp: ts + (i++) };
    if (e.sets) copy.sets = e.sets.map(s => ({ ...s }));
    delete copy.isPR;
    state.entries.push(copy);
  });
  save();
  switchTab('today');
}
function toast(msg, durationMs) {
  let t = document.getElementById('toast');
  if (!t) {
    t = document.createElement('div');
    t.id = 'toast';
    t.className = 'toast';
    document.body.appendChild(t);
  }
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(t._hideTimer);
  t._hideTimer = setTimeout(() => t.classList.remove('show'), durationMs || 2800);
}
function confettiBurst() {
  const colors = ['#22d3ee', '#4ade80', '#fbbf24', '#f87171', '#a78bfa', '#0ea5e9'];
  const container = document.createElement('div');
  container.className = 'confetti-container';
  document.body.appendChild(container);
  for (let i = 0; i < 40; i++) {
    const p = document.createElement('div');
    p.className = 'confetti';
    p.style.background = colors[i % colors.length];
    p.style.left = (50 + (Math.random() - 0.5) * 80) + '%';
    p.style.animationDelay = (Math.random() * 0.25) + 's';
    p.style.animationDuration = (1.1 + Math.random() * 0.9) + 's';
    p.style.transform = `rotate(${Math.random() * 360}deg)`;
    container.appendChild(p);
  }
  setTimeout(() => container.remove(), 2600);
}
function celebrate(isPR, newBadges) {
  if (isPR) {
    confettiBurst();
    toast('🔥 New PR!');
  }
  newBadges.forEach((b, i) => {
    setTimeout(() => {
      if (!isPR && i === 0) confettiBurst();
      toast(`${b.icon} ${b.name} unlocked!`);
    }, (isPR ? 600 : 0) + i * 1200);
  });
}

// ===== Weight tracking =====
function addOrUpdateWeight(kg, dateStr) {
  if (!kg || kg <= 0) return;
  const date = dateStr || todayDate();
  const existing = state.weights.findIndex(w => w.date === date);
  if (existing >= 0) {
    state.weights[existing] = { date, kg };
  } else {
    state.weights.push({ date, kg });
  }
  state.weights.sort((a, b) => a.date.localeCompare(b.date));
}
function getLatestWeight() {
  if (!state.weights || state.weights.length === 0) return null;
  return state.weights[state.weights.length - 1];
}
function getWeightOnDate(dateStr) {
  return state.weights.find(w => w.date === dateStr) || null;
}
function deleteWeight(dateStr) {
  state.weights = state.weights.filter(w => w.date !== dateStr);
}
function getWeightTrend(daysBack) {
  // Returns the change vs the entry closest to `daysBack` days ago. Null if not enough data.
  if (!state.weights || state.weights.length < 2) return null;
  const latest = state.weights[state.weights.length - 1];
  const targetDate = addDays(latest.date, -daysBack);
  // Find the entry closest to targetDate but no later than latest.date
  let chosen = state.weights[0];
  for (const w of state.weights) {
    if (w.date <= targetDate || chosen.date < targetDate) chosen = w;
    if (w.date >= targetDate) break;
  }
  if (chosen.date === latest.date) return null;
  return { from: chosen.kg, to: latest.kg, deltaKg: latest.kg - chosen.kg, days: daysBack };
}
function openWeightLogModal() {
  const todays = getWeightOnDate(todayDate());
  const latest = getLatestWeight();
  const prefill = todays ? displayWeight(todays.kg) : (latest ? displayWeight(latest.kg) : '');
  const content = document.getElementById('weight-log-modal-content');
  let history = '';
  if (state.weights.length > 0) {
    const recent = state.weights.slice(-6).reverse();
    history = `<div style="margin-top: 16px;">
      <div style="font-size: 12px; color: var(--muted); text-transform: uppercase; letter-spacing: 0.5px; margin-bottom: 6px;">Recent</div>
      ${recent.map(w => `<div class="weight-history-row">
        <span>${esc(formatDate(w.date))}</span>
        <span style="font-weight: 600;">${displayWeight(w.kg)} ${weightUnit()}</span>
        <button class="delete-btn" onclick="deleteWeightHandler('${esc(w.date)}')" aria-label="Delete">✕</button>
      </div>`).join('')}
    </div>`;
  }
  content.innerHTML = `
    <div class="modal-header">
      <h2>Log Weight</h2>
      <button class="close" onclick="closeWeightLogModal()">✕</button>
    </div>
    <div class="field">
      <label>${todays ? 'Update today\'s weight' : 'Today\'s weight'} (${weightUnit()})</label>
      <input type="number" inputmode="decimal" step="0.1" id="weight-input" value="${esc(prefill)}" placeholder="e.g. ${state.units === 'metric' ? '75.5' : '165.0'}" autofocus />
    </div>
    <div class="edit-actions">
      <button class="btn" onclick="saveWeightLog()">${todays ? 'Update' : 'Save'}</button>
      ${todays ? `<button class="btn danger" onclick="deleteWeightHandler('${todayDate()}'); closeWeightLogModal();">Delete today's</button>` : ''}
    </div>
    ${history}
  `;
  document.getElementById('weight-log-modal').classList.add('open');
  setTimeout(() => document.getElementById('weight-input')?.focus(), 50);
}
function closeWeightLogModal() {
  document.getElementById('weight-log-modal').classList.remove('open');
}
function saveWeightLog() {
  const input = document.getElementById('weight-input');
  if (!input) return;
  const kg = parseWeight(input.value);
  if (kg == null || kg <= 0) { alert('Enter a valid weight'); return; }
  addOrUpdateWeight(kg);
  save();
  closeWeightLogModal();
  if (typeof toast === 'function') toast(`⚖️ Logged ${displayWeight(kg)} ${weightUnit()}`);
  renderToday();
}
function deleteWeightHandler(dateStr) {
  if (!confirm(`Delete weight entry for ${formatDate(dateStr)}?`)) return;
  deleteWeight(dateStr);
  save();
  openWeightLogModal();
  renderToday();
}

function resetStateToDefaults() {
  state.units = 'metric';
  state.entries = [];
  state.program = null;
  state.currentWeek = 1;
  state.plan = null;
  state.activeWorkout = null;
  state.unlockedBadges = {};
  state.weeklyGoal = 4;
  state.weights = [];
}

function load() {
  resetStateToDefaults();
  // First-time migration: legacy single-key storage → current profile's key
  const legacy = localStorage.getItem(STORAGE_KEY_LEGACY);
  const key = currentStorageKey();
  if (legacy && !localStorage.getItem(key) && getMeta().current === 'me') {
    localStorage.setItem(key, legacy);
  }
  const stored = localStorage.getItem(key);
  if (stored) {
    try {
      const parsed = JSON.parse(stored);
      // Don't import the obsolete view-alias `plan` field
      delete parsed.plan;
      Object.assign(state, parsed);
    } catch {}
  }
  // Migrate old { plan: [...7 days...] } shape into { program: [{ days: [...] }] }
  if (!state.program && stored) {
    try {
      const parsed = JSON.parse(stored);
      if (Array.isArray(parsed.plan) && parsed.plan.length > 0) {
        state.program = [{ label: 'Imported plan (Week 1)', notes: '', deload: false, days: parsed.plan }];
        state.currentWeek = 1;
      }
    } catch {}
  }
  if (!state.program || !Array.isArray(state.program) || state.program.length === 0) {
    state.program = JSON.parse(JSON.stringify(LONGEVITY_PROGRAM));
    state.currentWeek = 1;
  }
  if (!state.currentWeek || state.currentWeek < 1 || state.currentWeek > state.program.length) {
    state.currentWeek = 1;
  }
  state.plan = state.program[state.currentWeek - 1].days;

  // Migrate legacy activeWorkout {title, date} -> {weekNum, dayIdx, date}
  if (state.activeWorkout && state.activeWorkout.title && state.activeWorkout.weekNum == null) {
    const dayIdx = state.plan.findIndex(d => d.title === state.activeWorkout.title);
    if (dayIdx >= 0) {
      state.activeWorkout = { weekNum: state.currentWeek, dayIdx, date: state.activeWorkout.date };
    } else {
      state.activeWorkout = null;
    }
  }
  if (state.activeWorkout && state.activeWorkout.date !== todayDate()) {
    state.activeWorkout = null;
  }
  if (!state.unlockedBadges) state.unlockedBadges = {};
  if (!state.weeklyGoal || state.weeklyGoal < 1) state.weeklyGoal = 4;
  if (!Array.isArray(state.weights)) state.weights = [];
  migrateSaturdayPhysio();
  migrateWeeks1And2PdfCardio();
}
function migrateSaturdayPhysio() {
  // Replace untouched Saturday Walk+Jog days (weeks 3+) with Walk+Physio.
  // Customized Saturdays are preserved.
  if (!state.program) return;
  let migrated = 0;
  state.program.forEach((week, wi) => {
    if (wi < 2) return; // weeks 1-2 use the PDF RECOVERY_DAY, handled separately
    const sat = week.days && week.days[5];
    if (!sat) return;
    if (sat.title === 'Walk + Jog' &&
        Array.isArray(sat.sections) &&
        sat.sections.length === 1 &&
        sat.sections[0].exercises.some(e => /run.?walk|2\s*min\s*run/i.test(e.name))) {
      week.days[5] = JSON.parse(JSON.stringify(SAT_PHYSIO_DAY));
      migrated++;
    }
  });
  if (migrated > 0) {
    state.plan = state.program[state.currentWeek - 1].days;
    save();
  }
}

function migrateWeeks1And2PdfCardio() {
  // For weeks 1-2 only: replace any leftover Walk/Metcon/Walk+Physio defaults
  // with the PDF originals (Zone 2 / Z2+VO2 / Active Recovery). Customized
  // days are preserved.
  if (!state.program || state.program.length < 2) return;
  const isDefaultWalk = d => d && d.title === 'Walk + Jog' && d.sections && d.sections.length === 1 && d.sections[0].exercises.length === 3;
  const isDefaultMetcon = d => d && d.title === 'Metcon Circuit' && d.sections && d.sections.length === 1 && d.sections[0].exercises.length === 7;
  const isDefaultSatPhysio = d => d && d.title === 'Walk + Physio' && d.sections && d.sections.length === 2;
  let migrated = 0;
  for (let wi = 0; wi <= 1 && wi < state.program.length; wi++) {
    const week = state.program[wi];
    if (!week || !week.days) continue;
    if (isDefaultWalk(week.days[1])) {
      week.days[1] = JSON.parse(JSON.stringify(ZONE2_DAY));
      migrated++;
    }
    if (isDefaultMetcon(week.days[3])) {
      week.days[3] = JSON.parse(JSON.stringify(Z2_VO2_DAY));
      migrated++;
    }
    if (isDefaultSatPhysio(week.days[5])) {
      week.days[5] = JSON.parse(JSON.stringify(RECOVERY_DAY));
      migrated++;
    }
  }
  if (migrated > 0) {
    state.plan = state.program[state.currentWeek - 1].days;
    save();
  }
}
function save() {
  const { plan, ...rest } = state;
  localStorage.setItem(currentStorageKey(), JSON.stringify(rest));
}
function setCurrentWeek(n) {
  state.currentWeek = Math.max(1, Math.min(state.program.length, n));
  state.plan = state.program[state.currentWeek - 1].days;
  save();
}

// ===== Profiles =====
function currentProfile() {
  const m = getMeta();
  return m.profiles.find(p => p.id === m.current) || m.profiles[0];
}
function switchToProfile(id) {
  save();
  const m = getMeta();
  if (!m.profiles.find(p => p.id === id)) return;
  m.current = id;
  saveMeta(m);
  load();
  closeProfileModal();
  updateProfileChip();
  switchTab('today');
}
function addProfilePrompt() {
  const name = prompt('Name for the new profile (e.g. your wife\'s name):', '');
  if (!name || !name.trim()) return;
  save();
  const m = getMeta();
  let id = name.trim().toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'profile';
  let counter = 1;
  const base = id;
  while (m.profiles.find(p => p.id === id)) {
    id = `${base}-${++counter}`;
  }
  m.profiles.push({ id, name: name.trim() });
  m.current = id;
  saveMeta(m);
  resetStateToDefaults();
  load();
  save();
  closeProfileModal();
  updateProfileChip();
  switchTab('today');
}
function renameCurrentProfilePrompt() {
  const m = getMeta();
  const cur = m.profiles.find(p => p.id === m.current);
  if (!cur) return;
  const name = prompt('New name for this profile:', cur.name);
  if (!name || !name.trim()) return;
  cur.name = name.trim();
  saveMeta(m);
  openProfileModal();
  updateProfileChip();
}
function deleteCurrentProfile() {
  const m = getMeta();
  if (m.profiles.length <= 1) { alert('At least one profile must remain.'); return; }
  const cur = m.profiles.find(p => p.id === m.current);
  if (!cur) return;
  if (!confirm(`Delete profile "${cur.name}" and all its workouts, plan, and progress? This cannot be undone.`)) return;
  if (!confirm('Are you absolutely sure? Everything for this profile will be erased.')) return;
  localStorage.removeItem(currentStorageKey());
  m.profiles = m.profiles.filter(p => p.id !== m.current);
  m.current = m.profiles[0].id;
  saveMeta(m);
  resetStateToDefaults();
  load();
  closeProfileModal();
  updateProfileChip();
  switchTab('today');
}
function openProfileModal() {
  const m = getMeta();
  let html = `
    <div class="modal-header">
      <h2>Profiles</h2>
      <button class="close" onclick="closeProfileModal()">✕</button>
    </div>
    <p style="color: var(--muted); font-size: 13px; margin: 0 0 12px;">Each profile keeps its own workouts, plan, and progress. Switching here doesn't affect the other.</p>
  `;
  m.profiles.forEach(p => {
    const isCurrent = p.id === m.current;
    html += `<button class="move-target" onclick="switchToProfile('${esc(p.id)}')">
      <div class="move-target-day">${isCurrent ? '✓ Current' : 'Switch to'}</div>
      <div class="move-target-title">${esc(p.name)}</div>
    </button>`;
  });
  html += `
    <div style="margin-top: 16px; display: flex; gap: 8px; flex-wrap: wrap;">
      <button class="btn" onclick="addProfilePrompt()" style="flex: 1; min-width: 140px;">+ Add profile</button>
      <button class="btn secondary" onclick="renameCurrentProfilePrompt()" style="flex: 1; min-width: 140px;">Rename current</button>
    </div>
    ${m.profiles.length > 1 ? `<div style="margin-top: 8px;"><button class="btn danger" onclick="deleteCurrentProfile()" style="width: 100%;">Delete current profile</button></div>` : ''}
  `;
  document.getElementById('profile-modal-content').innerHTML = html;
  document.getElementById('profile-modal').classList.add('open');
}
function closeProfileModal() {
  document.getElementById('profile-modal').classList.remove('open');
}
function updateProfileChip() {
  const chip = document.getElementById('profile-chip');
  if (chip) chip.textContent = '👤 ' + currentProfile().name;
}

function weightUnit()   { return state.units === 'metric' ? 'kg' : 'lbs'; }
function distanceUnit() { return state.units === 'metric' ? 'km' : 'mi'; }

function displayWeight(kg) {
  if (kg == null) return '';
  const v = state.units === 'metric' ? kg : kg * KG_TO_LBS;
  return Number(v.toFixed(1)).toString();
}
function displayDistance(km) {
  if (km == null) return '';
  const v = state.units === 'metric' ? km : km * KM_TO_MI;
  return Number(v.toFixed(2)).toString();
}
function parseWeight(input) {
  const v = parseFloat(input);
  if (isNaN(v)) return null;
  return state.units === 'metric' ? v : v / KG_TO_LBS;
}
function parseDistance(input) {
  const v = parseFloat(input);
  if (isNaN(v)) return null;
  return state.units === 'metric' ? v : v / KM_TO_MI;
}

function todayDate() {
  const d = new Date();
  const tz = d.getTimezoneOffset() * 60000;
  return new Date(d - tz).toISOString().slice(0, 10);
}
function formatDate(dateStr) {
  const d = new Date(dateStr + 'T00:00:00');
  const today = new Date(todayDate() + 'T00:00:00');
  const diff = Math.round((today - d) / 86400000);
  if (diff === 0) return 'Today';
  if (diff === 1) return 'Yesterday';
  return d.toLocaleDateString(undefined, { weekday: 'short', month: 'short', day: 'numeric' });
}
function formatDuration(seconds) {
  if (seconds == null || isNaN(seconds)) return '';
  const m = Math.floor(seconds / 60);
  const s = Math.floor(seconds % 60);
  return `${m}:${s.toString().padStart(2, '0')}`;
}
function parseDuration(input) {
  if (!input) return null;
  input = input.trim();
  if (input.includes(':')) {
    const parts = input.split(':');
    const m = parseInt(parts[0]) || 0;
    const s = parseInt(parts[1]) || 0;
    return m * 60 + s;
  }
  const v = parseFloat(input);
  if (isNaN(v)) return null;
  return v * 60;
}
function uid() { return Date.now().toString(36) + Math.random().toString(36).slice(2, 6); }
function esc(s) { return String(s).replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c])); }

function pastExerciseNames() {
  const names = new Set();
  state.entries.forEach(e => names.add(e.exerciseName));
  return Array.from(names).sort();
}
function exerciseType(name) {
  const past = state.entries.find(e => e.exerciseName.toLowerCase() === name.toLowerCase());
  return past?.type || 'strength';
}
function dateStrFromDate(d) {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}
function mondayOf(dateStr) {
  const d = new Date(dateStr + 'T12:00:00');
  const day = d.getDay();
  d.setDate(d.getDate() - ((day + 6) % 7));
  return dateStrFromDate(d);
}

function switchTab(tabName) {
  document.querySelectorAll('.tab').forEach(t => t.classList.toggle('active', t.dataset.tab === tabName));
  document.querySelectorAll('.view').forEach(v => v.classList.toggle('active', v.id === tabName));
  if (tabName === 'today')    renderToday();
  if (tabName === 'plan')     renderPlan();
  if (tabName === 'history')  renderHistory();
  if (tabName === 'progress') renderProgress();
}

function renderToday() {
  const view = document.getElementById('today');
  const today = todayDate();
  const todays = state.entries.filter(e => e.date === today).sort((a, b) => b.timestamp - a.timestamp);
  const active = getActiveWorkout();
  const weekObj = state.program[state.currentWeek - 1] || {};

  let html = `<div class="program-banner" onclick="switchTab('plan')">
    <div class="program-week">Week ${state.currentWeek} of ${state.program.length}</div>
    <div class="program-phase">${esc(weekObj.label || '')}${weekObj.deload ? ' · DELOAD' : ''}</div>
  </div>`;
  html += renderStatsStrip();
  html += renderWeightChip();

  const lastDate = lastWorkoutDate(true);
  if (lastDate && todays.length === 0) {
    const lastEntries = state.entries.filter(e => e.date === lastDate);
    const names = [...new Set(lastEntries.map(e => e.exerciseName))].slice(0, 3).join(', ');
    const more = lastEntries.length > 3 ? '…' : '';
    html += `<button class="btn secondary repeat-last-btn" onclick="repeatLastWorkout()">↻ Repeat last workout · ${esc(formatDate(lastDate))} (${esc(names + more)})</button>`;
  }

  html += `
    <div class="timer">
      <div class="timer-label">Rest Timer</div>
      <div class="time" id="timer-display">${formatDuration(timer.remaining)}</div>
      <div class="timer-controls">
        <button onclick="setTimerPreset(60)">1:00</button>
        <button onclick="setTimerPreset(90)">1:30</button>
        <button onclick="setTimerPreset(120)">2:00</button>
        <button onclick="adjustTimer(30)">+30s</button>
        <button onclick="toggleTimer()" id="timer-toggle">${timer.running ? 'Pause' : 'Start'}</button>
        <button onclick="resetTimer()">Reset</button>
      </div>
    </div>
  `;

  if (active) {
    const a = state.activeWorkout;
    // If active workout is in current week, allow editable controls; otherwise just display
    const sameWeek = a.weekNum === state.currentWeek;
    html += renderPlanCard(active, a.dayIdx, { showCompleted: true, isActive: true, editable: false });
    if (!sameWeek) {
      html += `<div style="text-align:center; color: var(--muted); font-size: 12px; margin: -4px 0 12px;">Active workout is from Week ${a.weekNum}</div>`;
    }
  } else {
    html += renderQuickPick();
  }

  if (todays.length > 0) {
    html += `<div class="card-header" style="padding: 0 4px; margin: 16px 0 8px;"><h3>Logged today</h3></div>`;
    todays.forEach(e => { html += renderExerciseCard(e); });
  } else if (!active) {
    html += `<div class="empty" style="padding: 20px 16px;">Pick a workout above, or tap <b>+ Add exercise</b> to log freely.</div>`;
  }

  view.innerHTML = html;
}

function renderStatsStrip() {
  const { current, longest, freezeAvailable } = getStreakInfo();
  const { done, goal } = getWeeklyProgress();
  const pct = Math.min(1, goal > 0 ? done / goal : 0);
  const C = 2 * Math.PI * 22;
  const dash = (pct * C).toFixed(1);
  const streakIcon = current > 0 ? '🔥' : '✨';
  const streakLine = current > 0
    ? `${current} day streak${longest > current ? ` · best ${longest}` : ''}`
    : 'Start your streak today';
  const freezeLine = current > 0
    ? (freezeAvailable ? '🛡 1 freeze available' : '🛡 freeze used')
    : '';
  return `
    <div class="stats-strip">
      <div class="stat-streak">
        <div class="streak-num">${streakIcon} ${current}</div>
        <div class="streak-sub">${esc(streakLine)}</div>
        ${freezeLine ? `<div class="streak-freeze">${esc(freezeLine)}</div>` : ''}
      </div>
      <div class="stat-ring" onclick="openWeeklyGoalPrompt()" title="Tap to change weekly goal">
        <svg viewBox="0 0 50 50" width="60" height="60">
          <circle cx="25" cy="25" r="22" fill="none" stroke="#334155" stroke-width="4"/>
          <circle cx="25" cy="25" r="22" fill="none" stroke="#22d3ee" stroke-width="4"
                  stroke-linecap="round" stroke-dasharray="${dash} ${C}"
                  transform="rotate(-90 25 25)"/>
        </svg>
        <div class="ring-text">
          <div class="ring-num">${done}/${goal}</div>
          <div class="ring-sub">this week</div>
        </div>
      </div>
    </div>
  `;
}
function renderWeightChip() {
  const todays = getWeightOnDate(todayDate());
  const latest = getLatestWeight();
  let label;
  if (todays) {
    label = `⚖️ Today: ${displayWeight(todays.kg)} ${weightUnit()}`;
  } else if (latest) {
    label = `⚖️ Log weight (last: ${displayWeight(latest.kg)} ${weightUnit()} on ${esc(formatDate(latest.date))})`;
  } else {
    label = `⚖️ Log weight`;
  }
  return `<button class="btn secondary weight-chip" onclick="openWeightLogModal()">${label}</button>`;
}

function openWeeklyGoalPrompt() {
  const next = prompt('How many workouts per week?', String(state.weeklyGoal || 4));
  const n = parseInt(next);
  if (!isNaN(n) && n > 0 && n <= 14) {
    state.weeklyGoal = n;
    save();
    renderToday();
  }
}

function renderQuickPick() {
  const todayIdx = Math.min(isoDow(), state.plan.length) - 1;
  let html = `<div class="card"><div class="card-header"><h3>Choose today's workout</h3><span class="pill">Week ${state.currentWeek}</span></div><div class="quick-pick">`;
  state.plan.forEach((p, i) => {
    const isToday = i === todayIdx;
    html += `<button class="quick-pick-btn${isToday ? ' suggested' : ''}" onclick="startWorkoutByIdx(${i})">
      <div class="qp-day">Day ${i + 1}${isToday ? ' · suggested' : ''}</div>
      <div class="qp-title">${esc(p.title)}</div>
    </button>`;
  });
  html += `</div></div>`;
  return html;
}

function startWorkoutByIdx(i) {
  if (!state.plan[i]) return;
  startWorkout(state.currentWeek, i);
  switchTab('today');
}

function renderPlanCard(plan, dayIdx, opts) {
  opts = opts || {};
  const { showCompleted = false, isActive = false, editable = false } = opts;
  const dayLabel = `Day ${dayIdx + 1}`;
  const isRest = plan.sections.length === 0;

  let controls = '';
  if (editable) {
    const canUp = dayIdx > 0;
    const canDown = dayIdx < state.plan.length - 1;
    controls = `
      <div class="day-controls">
        <button class="icon-btn" onclick="moveDayHandler(${dayIdx}, -1)" ${canUp ? '' : 'disabled'} aria-label="Move up">↑</button>
        <button class="icon-btn" onclick="moveDayHandler(${dayIdx}, 1)" ${canDown ? '' : 'disabled'} aria-label="Move down">↓</button>
        <button class="icon-btn" onclick="openDayEditModal(${dayIdx})" aria-label="Edit day">✎</button>
      </div>`;
  }

  if (isRest) {
    return `<div class="card plan-day-card${isActive ? ' is-today' : ''}">
      <div class="card-header">
        <h3>${dayLabel} · ${esc(plan.title)}</h3>
        ${controls}
      </div>
      <div class="rest-day">
        <div class="rest-icon">🧘</div>
        <div class="rest-title">Rest Day</div>
        <div>${esc(plan.subtitle || '')}</div>
      </div>
      ${editable ? `<button class="btn secondary" style="margin-top: 8px;" onclick="openExerciseEditModal('add', ${dayIdx})">+ Add exercise</button>` : ''}
      ${editable && state.program.length > 1 ? `<button class="btn secondary" style="margin-top: 8px;" onclick="applyDayToAllWeeks(${dayIdx})">📋 Apply this day to all weeks</button>` : ''}
      ${editable ? `<button class="btn secondary" style="margin-top: 8px;" onclick="startWorkoutByIdx(${dayIdx})">Mark as today</button>` : ''}
    </div>`;
  }

  const completed = showCompleted ? todaysCompletedNames() : new Set();
  let html = `<div class="card plan-day-card${isActive ? ' is-today' : ''}">
    <div class="card-header">
      <h3>${dayLabel} · ${esc(plan.title)}${plan.subtitle ? `<span class="day-subtitle"> · ${esc(plan.subtitle)}</span>` : ''}</h3>
      ${controls}
    </div>`;

  plan.sections.forEach((sec, secIdx) => {
    html += `<div class="plan-section">
      <div class="plan-section-header">
        <span class="plan-section-title">${esc(sec.title)}</span>
        ${sec.meta ? `<span class="plan-section-meta">${esc(sec.meta)}</span>` : ''}
      </div>`;
    sec.exercises.forEach((ex, exIdx) => {
      const isDone = completed.has(ex.name.toLowerCase());
      const details = ex.type === 'cardio'
        ? (ex.durationMin ? `${ex.durationMin} min` : 'cardio')
        : `${ex.sets} × ${ex.reps}`;
      const moveBtn = editable
        ? `<button class="planned-ex-move" onclick="event.stopPropagation(); openExerciseEditModal('edit', ${dayIdx}, ${secIdx}, ${exIdx})" aria-label="Edit exercise">✎</button>`
        : '';
      html += `<div class="planned-ex${isDone ? ' completed' : ''}" data-ex="${esc(JSON.stringify(ex))}" onclick="logPlanned(this)">
        <div class="planned-ex-main">
          <div class="planned-ex-name">${esc(ex.name)}</div>
          <div class="planned-ex-meta">${esc(details)}</div>
          ${ex.homeAlternative ? `<div class="planned-ex-home">🏠 ${esc(ex.homeAlternative)}</div>` : ''}
        </div>
        ${moveBtn}
        <span class="planned-ex-action">${isDone ? '✓' : '+'}</span>
      </div>`;
    });
    html += `</div>`;
  });

  if (editable) {
    html += `<button class="btn secondary" style="margin-top: 10px;" onclick="openExerciseEditModal('add', ${dayIdx})">+ Add exercise</button>`;
    if (state.program.length > 1) {
      html += `<button class="btn secondary" style="margin-top: 8px;" onclick="applyDayToAllWeeks(${dayIdx})">📋 Apply this day to all weeks</button>`;
    }
  }
  if (isActive) {
    html += `<button class="btn secondary" style="margin-top: 8px;" onclick="endActiveWorkoutHandler()">End workout</button>`;
  } else if (editable) {
    html += `<button class="btn" style="margin-top: 8px;" onclick="startWorkoutByIdx(${dayIdx})">▶ Start workout</button>`;
  }

  html += `</div>`;
  return html;
}

function renderPlan() {
  const view = document.getElementById('plan');
  const active = getActiveWorkout();
  const wk = state.currentWeek;
  const total = state.program.length;
  const weekObj = state.program[wk - 1] || {};
  const canPrev = wk > 1;
  const canNext = wk < total;

  let html = `
    <div class="week-nav">
      <button class="icon-btn" onclick="navigateWeek(-1)" ${canPrev ? '' : 'disabled'} aria-label="Previous week">◀</button>
      <div class="week-nav-center">
        <div class="week-nav-num">Week ${wk} of ${total}</div>
        <div class="week-nav-label">${esc(weekObj.label || '')}${weekObj.deload ? ' · DELOAD' : ''}</div>
      </div>
      <button class="icon-btn" onclick="navigateWeek(1)" ${canNext ? '' : 'disabled'} aria-label="Next week">▶</button>
    </div>
    ${weekObj.notes ? `<div class="week-notes">${esc(weekObj.notes)}</div>` : ''}
    <p style="color: var(--muted); font-size: 12px; margin: 4px 4px 12px;">Tap an exercise to log it · ↑↓ reorders days · ✎ edits a day or exercise</p>
  `;
  state.plan.forEach((plan, i) => {
    const isActive = active && state.activeWorkout && state.activeWorkout.weekNum === wk && state.activeWorkout.dayIdx === i;
    html += renderPlanCard(plan, i, { showCompleted: isActive, isActive, editable: true });
  });
  html += `<button class="btn secondary" style="margin-top: 8px;" onclick="addNewDay()">+ Add new day</button>`;
  html += `<button class="btn secondary" style="margin-top: 8px;" onclick="resetPlanHandler()">Reset this week to defaults</button>`;
  html += `<button class="btn secondary" style="margin-top: 8px;" onclick="resetProgramHandler()">Reset entire 12-week program</button>`;
  view.innerHTML = html;
}

function navigateWeek(delta) {
  setCurrentWeek(state.currentWeek + delta);
  renderPlan();
}
function resetProgramHandler() {
  if (!confirm('Reset the entire 12-week program back to its default Longevity Daily content? Your logged workouts and badges are kept.')) return;
  resetProgramToDefault();
  renderPlan();
}

function logPlanned(el) {
  let ex;
  try { ex = JSON.parse(el.dataset.ex); } catch { return; }
  openAddModal(ex);
}

function moveDayHandler(idx, delta) {
  moveDay(idx, delta);
  renderPlan();
}

function endActiveWorkoutHandler() {
  if (!confirm('End the current workout? You can start another one any time.')) return;
  endActiveWorkout();
  renderToday();
}

function resetPlanHandler() {
  if (!confirm(`Reset week ${state.currentWeek}'s plan to the program defaults? Your logged workouts are kept.`)) return;
  resetWeekToDefault();
  renderPlan();
}

function openExerciseEditModal(mode, dayIdx, secIdx, exIdx) {
  if (mode === 'edit') {
    const ex = state.plan[dayIdx].sections[secIdx].exercises[exIdx];
    editExerciseContext = {
      mode: 'edit', dayIdx, secIdx, exIdx, targetDayIdx: dayIdx,
      data: {
        name: ex.name || '',
        type: ex.type || 'strength',
        sets: ex.sets != null ? String(ex.sets) : '',
        reps: ex.reps != null ? String(ex.reps) : '',
        durationMin: ex.durationMin != null ? String(ex.durationMin) : '',
        homeAlternative: ex.homeAlternative || '',
      },
    };
  } else {
    editExerciseContext = {
      mode: 'add', dayIdx,
      data: { name: '', type: 'strength', sets: '', reps: '', durationMin: '', homeAlternative: '' },
    };
  }
  renderExerciseEditModal();
  document.getElementById('exercise-edit-modal').classList.add('open');
}
function renderExerciseEditModal() {
  const ctx = editExerciseContext;
  if (!ctx) return;
  const content = document.getElementById('exercise-edit-modal-content');
  const isEdit = ctx.mode === 'edit';
  const title = isEdit ? 'Edit exercise' : `Add to Day ${ctx.dayIdx + 1}`;
  const d = ctx.data;

  let typeFields;
  if (d.type === 'strength') {
    typeFields = `
      <div class="field">
        <label>Sets</label>
        <input type="number" inputmode="numeric" min="1" id="edit-ex-sets" value="${esc(d.sets)}" placeholder="e.g. 4" />
      </div>
      <div class="field">
        <label>Reps</label>
        <input type="text" id="edit-ex-reps" value="${esc(d.reps)}" placeholder="e.g. 8-10, 12, 30 sec, 10/side" />
      </div>
    `;
  } else {
    typeFields = `
      <div class="field">
        <label>Duration (minutes)</label>
        <input type="number" inputmode="numeric" min="1" id="edit-ex-duration" value="${esc(d.durationMin)}" placeholder="e.g. 20" />
      </div>
    `;
  }

  const moveField = isEdit && state.plan.length > 1
    ? `<div class="field">
        <label>Day</label>
        <select id="edit-ex-target-day">
          ${state.plan.map((p, i) => `<option value="${i}" ${i === ctx.targetDayIdx ? 'selected' : ''}>Day ${i+1} · ${esc(p.title)}</option>`).join('')}
        </select>
      </div>`
    : '';

  content.innerHTML = `
    <div class="modal-header">
      <h2>${esc(title)}</h2>
      <button class="close" onclick="closeExerciseEditModal()">✕</button>
    </div>
    <div class="field">
      <label>Name</label>
      <input type="text" id="edit-ex-name" value="${esc(d.name)}" placeholder="e.g. Bench Press" />
    </div>
    <div class="field">
      <label>Type</label>
      <div class="toggle-group">
        <button class="toggle-btn ${d.type === 'strength' ? 'active' : ''}" onclick="setEditExerciseType('strength')">Strength</button>
        <button class="toggle-btn ${d.type === 'cardio' ? 'active' : ''}" onclick="setEditExerciseType('cardio')">Cardio</button>
      </div>
    </div>
    ${typeFields}
    <div class="field">
      <label>Home alternative <span style="color: var(--muted); font-weight: 400;">(optional)</span></label>
      <input type="text" id="edit-ex-home" value="${esc(d.homeAlternative || '')}" placeholder="e.g. Goblet squat with kettlebell" />
    </div>
    ${moveField}
    <div class="edit-actions">
      <button class="btn" onclick="saveExerciseEdit()">${isEdit ? 'Save' : 'Add'}</button>
      ${isEdit ? `<button class="btn danger" onclick="deleteExerciseFromEdit()">Delete</button>` : ''}
    </div>
  `;
}
function captureExerciseEditInputs() {
  const ctx = editExerciseContext;
  if (!ctx) return;
  const n = document.getElementById('edit-ex-name');
  if (n) ctx.data.name = n.value;
  if (ctx.data.type === 'strength') {
    const s = document.getElementById('edit-ex-sets');
    const r = document.getElementById('edit-ex-reps');
    if (s) ctx.data.sets = s.value;
    if (r) ctx.data.reps = r.value;
  } else {
    const du = document.getElementById('edit-ex-duration');
    if (du) ctx.data.durationMin = du.value;
  }
  const h = document.getElementById('edit-ex-home');
  if (h) ctx.data.homeAlternative = h.value;
  if (ctx.mode === 'edit') {
    const t = document.getElementById('edit-ex-target-day');
    if (t) {
      const v = parseInt(t.value);
      if (!isNaN(v) && v >= 0 && v < state.plan.length) ctx.targetDayIdx = v;
    }
  }
}
function setEditExerciseType(type) {
  captureExerciseEditInputs();
  editExerciseContext.data.type = type;
  renderExerciseEditModal();
}
function saveExerciseEdit() {
  captureExerciseEditInputs();
  const ctx = editExerciseContext;
  const d = ctx.data;
  const name = (d.name || '').trim();
  if (!name) { alert('Enter an exercise name'); return; }
  const exercise = { name, type: d.type };
  if (d.type === 'strength') {
    const setsN = parseInt(d.sets);
    if (!isNaN(setsN) && setsN > 0) exercise.sets = setsN;
    const repsStr = (d.reps || '').trim();
    if (repsStr) exercise.reps = repsStr;
  } else {
    const durN = parseInt(d.durationMin);
    if (!isNaN(durN) && durN > 0) exercise.durationMin = durN;
  }
  const homeAlt = (d.homeAlternative || '').trim();
  if (homeAlt) exercise.homeAlternative = homeAlt;

  if (ctx.mode === 'add') {
    addExerciseToDay(ctx.dayIdx, exercise);
  } else {
    state.plan[ctx.dayIdx].sections[ctx.secIdx].exercises[ctx.exIdx] = exercise;
    if (ctx.targetDayIdx !== ctx.dayIdx) {
      state.plan[ctx.dayIdx].sections[ctx.secIdx].exercises.splice(ctx.exIdx, 1);
      addExerciseToDay(ctx.targetDayIdx, exercise);
    }
  }
  save();
  closeExerciseEditModal();
  renderPlan();
}
function deleteExerciseFromEdit() {
  const ctx = editExerciseContext;
  if (!ctx || ctx.mode !== 'edit') return;
  const ex = state.plan[ctx.dayIdx].sections[ctx.secIdx].exercises[ctx.exIdx];
  if (!confirm(`Delete "${ex.name}" from this day?`)) return;
  state.plan[ctx.dayIdx].sections[ctx.secIdx].exercises.splice(ctx.exIdx, 1);
  save();
  closeExerciseEditModal();
  renderPlan();
}
function closeExerciseEditModal() {
  document.getElementById('exercise-edit-modal').classList.remove('open');
  editExerciseContext = null;
}

function openDayEditModal(dayIdx) {
  const day = state.plan[dayIdx];
  editDayContext = {
    dayIdx,
    data: { title: day.title || '', subtitle: day.subtitle || '' },
  };
  renderDayEditModal();
  document.getElementById('day-edit-modal').classList.add('open');
}
function renderDayEditModal() {
  const ctx = editDayContext;
  if (!ctx) return;
  const content = document.getElementById('day-edit-modal-content');
  content.innerHTML = `
    <div class="modal-header">
      <h2>Edit Day ${ctx.dayIdx + 1}</h2>
      <button class="close" onclick="closeDayEditModal()">✕</button>
    </div>
    <div class="field">
      <label>Title</label>
      <input type="text" id="edit-day-title" value="${esc(ctx.data.title)}" placeholder="e.g. Full Upper" />
    </div>
    <div class="field">
      <label>Subtitle (optional)</label>
      <input type="text" id="edit-day-subtitle" value="${esc(ctx.data.subtitle)}" placeholder="e.g. Strength + Circuit" />
    </div>
    <div class="edit-actions">
      <button class="btn" onclick="saveDayEdit()">Save</button>
      <button class="btn danger" onclick="deleteDayFromEdit()">Delete day</button>
    </div>
  `;
}
function saveDayEdit() {
  const ctx = editDayContext;
  if (!ctx) return;
  const title = document.getElementById('edit-day-title').value.trim();
  const subtitle = document.getElementById('edit-day-subtitle').value.trim();
  if (!title) { alert('Enter a day title'); return; }
  const day = state.plan[ctx.dayIdx];
  day.title = title;
  day.subtitle = subtitle;
  save();
  closeDayEditModal();
  renderPlan();
}
function deleteDayFromEdit() {
  const ctx = editDayContext;
  if (!ctx) return;
  const day = state.plan[ctx.dayIdx];
  const exCount = day.sections.reduce((s, sec) => s + sec.exercises.length, 0);
  const msg = exCount > 0
    ? `Delete Day ${ctx.dayIdx + 1} (${day.title}) and its ${exCount} exercise(s)? This cannot be undone.`
    : `Delete Day ${ctx.dayIdx + 1} (${day.title})?`;
  if (!confirm(msg)) return;
  if (state.activeWorkout && state.activeWorkout.weekNum === state.currentWeek) {
    if (state.activeWorkout.dayIdx === ctx.dayIdx) state.activeWorkout = null;
    else if (state.activeWorkout.dayIdx > ctx.dayIdx) state.activeWorkout.dayIdx -= 1;
  }
  state.plan.splice(ctx.dayIdx, 1);
  save();
  closeDayEditModal();
  renderPlan();
}
function closeDayEditModal() {
  document.getElementById('day-edit-modal').classList.remove('open');
  editDayContext = null;
}

function renderExerciseCard(e) {
  let body = '';
  if (e.type === 'strength') {
    (e.sets || []).forEach((s, i) => {
      body += `<div class="row"><span class="label">Set ${i+1}</span><span class="value">${displayWeight(s.weight)} ${weightUnit()} × ${s.reps}</span></div>`;
    });
  } else {
    if (e.distance != null) body += `<div class="row"><span class="label">Distance</span><span class="value">${displayDistance(e.distance)} ${distanceUnit()}</span></div>`;
    if (e.duration != null) body += `<div class="row"><span class="label">Duration</span><span class="value">${formatDuration(e.duration)}</span></div>`;
    if (e.distance != null && e.duration != null && e.distance > 0) {
      const dispDist = state.units === 'metric' ? e.distance : e.distance * KM_TO_MI;
      const paceSec = e.duration / dispDist;
      body += `<div class="row"><span class="label">Pace</span><span class="value">${formatDuration(paceSec)} /${distanceUnit()}</span></div>`;
    }
  }
  const prBadge = e.isPR ? '<span class="pr-badge">🔥 PR</span>' : '';
  return `
    <div class="card exercise-card${e.isPR ? ' is-pr' : ''}" data-id="${e.id}">
      <div class="card-header">
        <h3>${esc(e.exerciseName)} <span class="pill ${e.type}">${e.type}</span>${prBadge}</h3>
        <button class="delete-btn" onclick="deleteEntry('${e.id}')" aria-label="Delete">✕</button>
      </div>
      ${body}
    </div>
  `;
}

function deleteEntry(id) {
  if (!confirm('Delete this entry?')) return;
  state.entries = state.entries.filter(e => e.id !== id);
  save();
  const active = document.querySelector('.tab.active').dataset.tab;
  switchTab(active);
}

function renderHistory() {
  const view = document.getElementById('history');
  const byDate = {};
  state.entries.forEach(e => { (byDate[e.date] = byDate[e.date] || []).push(e); });
  const dates = Object.keys(byDate).sort().reverse();

  if (dates.length === 0) {
    view.innerHTML = renderHeatmapCard() + `<div class="empty">No workouts logged yet.</div>`;
    return;
  }

  const byWeek = {};
  dates.forEach(date => {
    const weekKey = mondayOf(date);
    (byWeek[weekKey] = byWeek[weekKey] || []).push(date);
  });

  const thisWeek = mondayOf(todayDate());
  const lastWeekDate = new Date(thisWeek + 'T00:00:00');
  lastWeekDate.setDate(lastWeekDate.getDate() - 7);
  const lastWeek = lastWeekDate.toISOString().slice(0, 10);

  let html = renderHeatmapCard();
  Object.keys(byWeek).sort().reverse().forEach(weekKey => {
    const weekDates = byWeek[weekKey];
    let label;
    if (weekKey === thisWeek) label = 'This week';
    else if (weekKey === lastWeek) label = 'Last week';
    else label = `Week of ${new Date(weekKey + 'T00:00:00').toLocaleDateString(undefined, { month: 'short', day: 'numeric' })}`;

    html += `<div class="card"><div class="card-header"><h3>${label}</h3><span class="pill">${weekDates.length} workout${weekDates.length > 1 ? 's' : ''}</span></div>`;
    weekDates.forEach(date => {
      const dayEntries = byDate[date];
      const exNames = [...new Set(dayEntries.map(e => e.exerciseName))];
      const totalVolume = dayEntries.reduce((sum, e) => {
        if (e.type === 'strength') return sum + (e.sets || []).reduce((s, x) => s + (x.weight || 0) * (x.reps || 0), 0);
        return sum;
      }, 0);
      const volumeStr = totalVolume > 0 ? `${displayWeight(totalVolume)} ${weightUnit()}` : '—';

      html += `<div class="history-day" onclick="this.classList.toggle('open')">
        <div class="history-day-header">
          <div>
            <div class="date">${formatDate(date)}</div>
            <div class="meta">${exNames.map(esc).join(', ')}</div>
          </div>
          <div class="volume">${volumeStr}</div>
        </div>
        <div class="history-day-detail" onclick="event.stopPropagation()">
          ${dayEntries.map(renderExerciseCard).join('')}
        </div>
      </div>`;
    });
    html += `</div>`;
  });

  view.innerHTML = html;
}

function renderHeatmapCard() {
  const weeks = 12;
  const grid = getHeatmapData(weeks);
  const cell = 16, gap = 3;
  const w = weeks * cell + (weeks - 1) * gap;
  const h = 7 * cell + 6 * gap;
  let svg = `<svg viewBox="0 0 ${w} ${h}" width="100%" height="${h}" preserveAspectRatio="xMidYMid meet">`;
  grid.forEach((col, ci) => {
    col.forEach((cd, ri) => {
      const x = ci * (cell + gap);
      const y = ri * (cell + gap);
      let fill = '#1e293b';
      if (cd.future) fill = '#0f172a';
      else if (cd.active) fill = '#22d3ee';
      svg += `<rect x="${x}" y="${y}" width="${cell}" height="${cell}" rx="3" fill="${fill}"><title>${cd.date}${cd.active ? ' · workout' : ''}</title></rect>`;
    });
  });
  svg += `</svg>`;
  const totalDays = totalWorkoutDays();
  const { current, longest } = getStreakInfo();
  return `<div class="card">
    <div class="card-header">
      <h3>Consistency</h3>
      <span class="pill">last ${weeks} weeks</span>
    </div>
    <div class="heatmap-wrap">${svg}</div>
    <div class="heatmap-stats">
      <div><b>${totalDays}</b> total days</div>
      <div><b>${current}</b> current streak</div>
      <div><b>${longest}</b> longest</div>
    </div>
  </div>`;
}
function renderBadgesCard() {
  const unlocked = state.unlockedBadges || {};
  const total = BADGES.length;
  const got = Object.keys(unlocked).filter(k => BADGES.find(b => b.id === k)).length;
  let html = `<div class="card">
    <div class="card-header">
      <h3>Achievements</h3>
      <span class="pill">${got}/${total}</span>
    </div>
    <div class="badge-grid">`;
  BADGES.forEach(b => {
    const isUnlocked = !!unlocked[b.id];
    html += `<div class="badge${isUnlocked ? ' unlocked' : ''}" onclick="toast('${esc(b.icon)} ${esc(b.name)} — ${esc(b.desc)}', 3500)">
      <div class="badge-icon">${isUnlocked ? b.icon : '🔒'}</div>
      <div class="badge-name">${esc(b.name)}</div>
    </div>`;
  });
  html += `</div></div>`;
  return html;
}

function renderProgress() {
  const view = document.getElementById('progress');
  const names = pastExerciseNames();
  if (names.length === 0) {
    view.innerHTML = renderBadgesCard() + renderBodyWeightCard() + `<div class="empty">Log a few workouts to see progress.</div>`;
    return;
  }

  let currentEx = view.dataset.exercise;
  if (!currentEx || !names.includes(currentEx)) currentEx = names[0];
  view.dataset.exercise = currentEx;
  const type = exerciseType(currentEx);

  const exEntries = state.entries
    .filter(e => e.exerciseName === currentEx)
    .sort((a, b) => a.date.localeCompare(b.date) || a.timestamp - b.timestamp);

  let series, yLabel;
  if (type === 'strength') {
    series = exEntries.map(e => ({
      date: e.date,
      value: Math.max(0, ...(e.sets || []).map(s => s.weight || 0)),
    }));
    yLabel = `Top set (${weightUnit()})`;
  } else {
    series = exEntries.map(e => ({ date: e.date, value: e.distance || 0 }));
    yLabel = `Distance (${distanceUnit()})`;
  }

  let statsHtml = '';
  if (type === 'strength') {
    const values = series.map(s => s.value).filter(v => v > 0);
    const max = values.length ? Math.max(...values) : 0;
    const first = values[0] || 0;
    const last = values[values.length - 1] || 0;
    const change = first > 0 ? Math.round((last - first) / first * 100) : 0;
    statsHtml = `
      <div class="stats">
        <div class="stat"><div class="stat-value">${displayWeight(max)}</div><div class="stat-label">Best (${weightUnit()})</div></div>
        <div class="stat"><div class="stat-value">${change >= 0 ? '+' : ''}${change}%</div><div class="stat-label">vs first</div></div>
        <div class="stat"><div class="stat-value">${exEntries.length}</div><div class="stat-label">Sessions</div></div>
      </div>`;
  } else {
    const totalDist = series.reduce((s, x) => s + x.value, 0);
    const totalDur = exEntries.reduce((s, e) => s + (e.duration || 0), 0);
    const dispDist = state.units === 'metric' ? totalDist : totalDist * KM_TO_MI;
    const avgPace = dispDist > 0 ? totalDur / dispDist : 0;
    statsHtml = `
      <div class="stats">
        <div class="stat"><div class="stat-value">${displayDistance(totalDist)}</div><div class="stat-label">Total (${distanceUnit()})</div></div>
        <div class="stat"><div class="stat-value">${avgPace > 0 ? formatDuration(avgPace) : '—'}</div><div class="stat-label">Avg pace</div></div>
        <div class="stat"><div class="stat-value">${exEntries.length}</div><div class="stat-label">Sessions</div></div>
      </div>`;
  }

  const chartSvg    = buildLineChart(series, type);
  const weeklyVol   = buildWeeklyVolumeData();
  const volChartSvg = buildBarChart(weeklyVol);

  view.innerHTML = renderBadgesCard() + `
    <div class="card">
      <div class="card-header"><h3>${esc(currentEx)}</h3><span class="pill ${type}">${type}</span></div>
      <select id="exercise-picker" onchange="changeProgressExercise(this.value)">
        ${names.map(n => `<option value="${esc(n)}" ${n === currentEx ? 'selected' : ''}>${esc(n)}</option>`).join('')}
      </select>
      <div style="font-size: 12px; color: var(--muted); margin-top: 8px;">${yLabel}</div>
      <div class="chart">${chartSvg}</div>
      ${statsHtml}
    </div>
    <div class="card">
      <div class="card-header"><h3>Weekly volume</h3></div>
      <div class="chart" style="height: 140px;">${volChartSvg}</div>
      <p style="text-align:center; color: var(--muted); font-size: 12px; margin: 8px 0 0;">Total ${weightUnit()} lifted per week · last 8 weeks</p>
    </div>
    ${renderBodyWeightCard()}
  `;
}

function renderBodyWeightCard() {
  if (!state.weights || state.weights.length === 0) {
    return `<div class="card">
      <div class="card-header"><h3>Body Weight</h3></div>
      <p style="text-align: center; color: var(--muted); font-size: 13px; margin: 12px 0;">No weight logged yet. Tap <b>⚖️ Log weight</b> on the Today tab to start tracking.</p>
    </div>`;
  }
  const latest = getLatestWeight();
  const sorted = [...state.weights].sort((a, b) => a.date.localeCompare(b.date));
  const trend7 = getWeightTrend(7);
  const trend30 = getWeightTrend(30);
  const all = sorted.map(w => state.units === 'metric' ? w.kg : w.kg * KG_TO_LBS);
  const minV = Math.min(...all);
  const maxV = Math.max(...all);
  const range = (maxV - minV) || 1;
  const w = 300, h = 160, pad = 18;
  const xs = sorted.map((_, i) => sorted.length === 1 ? w / 2 : pad + (w - 2 * pad) * i / (sorted.length - 1));
  const ys = all.map(v => h - pad - (h - 2 * pad) * (v - minV) / range);
  const points = sorted.map((_, i) => `${xs[i].toFixed(1)},${ys[i].toFixed(1)}`).join(' ');
  const circles = sorted.map((_, i) => `<circle cx="${xs[i].toFixed(1)}" cy="${ys[i].toFixed(1)}" r="3" fill="#fbbf24"/>`).join('');
  const grid = [0.25, 0.5, 0.75].map(p => `<line x1="0" y1="${(h*p).toFixed(0)}" x2="${w}" y2="${(h*p).toFixed(0)}" stroke="#334155" stroke-dasharray="3 3"/>`).join('');
  const line = sorted.length === 1 ? '' : `<polyline fill="none" stroke="#fbbf24" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round" points="${points}"/>`;
  const svg = `<svg viewBox="0 0 ${w} ${h}" preserveAspectRatio="none">${grid}${line}${circles}</svg>`;

  function trendLine(t, label) {
    if (!t) return `<div class="stat"><div class="stat-value">—</div><div class="stat-label">${label}</div></div>`;
    const dispDelta = state.units === 'metric' ? t.deltaKg : t.deltaKg * KG_TO_LBS;
    const sign = dispDelta > 0 ? '+' : '';
    const color = dispDelta === 0 ? 'var(--muted)' : (dispDelta < 0 ? 'var(--success)' : 'var(--warn)');
    return `<div class="stat"><div class="stat-value" style="color: ${color};">${sign}${dispDelta.toFixed(1)}</div><div class="stat-label">${label}</div></div>`;
  }

  return `<div class="card">
    <div class="card-header"><h3>Body Weight</h3><span class="pill">${sorted.length} entries</span></div>
    <div class="chart">${svg}</div>
    <div class="stats">
      <div class="stat"><div class="stat-value">${displayWeight(latest.kg)}</div><div class="stat-label">Latest (${weightUnit()})</div></div>
      ${trendLine(trend7, `7-day Δ (${weightUnit()})`)}
      ${trendLine(trend30, `30-day Δ (${weightUnit()})`)}
    </div>
  </div>`;
}

function changeProgressExercise(name) {
  document.getElementById('progress').dataset.exercise = name;
  renderProgress();
}

function buildLineChart(series, type) {
  const w = 300, h = 160, pad = 18;
  if (series.length === 0) return `<svg viewBox="0 0 ${w} ${h}"></svg>`;

  const vals = series.map(s => {
    if (type === 'strength') return state.units === 'metric' ? s.value : s.value * KG_TO_LBS;
    return state.units === 'metric' ? s.value : s.value * KM_TO_MI;
  });
  const minV = Math.min(...vals);
  const maxV = Math.max(...vals);
  const range = (maxV - minV) || 1;

  const xs = series.map((_, i) => series.length === 1 ? w / 2 : pad + (w - 2 * pad) * i / (series.length - 1));
  const ys = vals.map(v => h - pad - (h - 2 * pad) * (v - minV) / range);

  const points = series.map((_, i) => `${xs[i].toFixed(1)},${ys[i].toFixed(1)}`).join(' ');
  const circles = series.map((_, i) => `<circle cx="${xs[i].toFixed(1)}" cy="${ys[i].toFixed(1)}" r="3" fill="#22d3ee"/>`).join('');
  const grid = [0.25, 0.5, 0.75].map(p => `<line x1="0" y1="${(h*p).toFixed(0)}" x2="${w}" y2="${(h*p).toFixed(0)}" stroke="#334155" stroke-dasharray="3 3"/>`).join('');

  let line = '';
  if (series.length === 1) {
    line = '';
  } else {
    line = `<polyline fill="none" stroke="#22d3ee" stroke-width="2.5" stroke-linejoin="round" stroke-linecap="round" points="${points}"/>`;
  }

  return `<svg viewBox="0 0 ${w} ${h}" preserveAspectRatio="none">${grid}${line}${circles}</svg>`;
}

function buildWeeklyVolumeData() {
  const today = todayDate();
  const thisMonday = mondayOf(today);
  const weeks = [];
  const base = new Date(thisMonday + 'T12:00:00');
  for (let i = 7; i >= 0; i--) {
    const start = new Date(base); start.setDate(base.getDate() - i * 7);
    const end   = new Date(start); end.setDate(start.getDate() + 7);
    const sStr = dateStrFromDate(start);
    const eStr = dateStrFromDate(end);
    const vol = state.entries
      .filter(e => e.type === 'strength' && e.date >= sStr && e.date < eStr)
      .reduce((s, e) => s + (e.sets || []).reduce((ss, x) => ss + (x.weight || 0) * (x.reps || 0), 0), 0);
    weeks.push({ start: sStr, volume: vol });
  }
  return weeks;
}

function buildBarChart(weeks) {
  const w = 300, h = 120, pad = 8;
  const maxV = Math.max(...weeks.map(x => x.volume), 1);
  const slot = (w - 2 * pad) / weeks.length;
  const barW = slot - 4;
  const bars = weeks.map((wk, i) => {
    const barH = (h - 2 * pad) * (wk.volume / maxV);
    const x = pad + i * slot + 2;
    const y = h - pad - barH;
    const color = wk.volume > 0 ? '#4ade80' : '#334155';
    return `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${barW.toFixed(1)}" height="${Math.max(barH, 2).toFixed(1)}" fill="${color}" rx="2"/>`;
  }).join('');
  return `<svg viewBox="0 0 ${w} ${h}" preserveAspectRatio="none">${bars}</svg>`;
}

function openAddModal(preset) {
  if (preset) {
    const last = lastSessionForExercise(preset.name);
    const prefillWeight = (last && last.sets && last.sets.length)
      ? displayWeight(Math.max(...last.sets.map(s => s.weight || 0)))
      : '';
    const numSets = preset.type === 'strength' && preset.sets
      ? preset.sets
      : 1;
    const sets = preset.type === 'strength'
      ? Array.from({ length: numSets }, () => ({ weight: prefillWeight, reps: '' }))
      : [{ weight: '', reps: '' }];
    modalState = {
      type: preset.type || 'strength',
      sets,
      exerciseName: preset.name || '',
      distance: '',
      durationText: preset.durationMin ? `${preset.durationMin}:00` : '',
      repsHint: preset.reps || '',
      lastEntry: last,
      presetTopReps: preset.reps ? parseTopReps(preset.reps) : null,
    };
  } else {
    modalState = { type: 'strength', sets: [{ weight: '', reps: '' }], exerciseName: '', distance: '', durationText: '', repsHint: '', lastEntry: null, presetTopReps: null };
  }
  renderAddModal();
  document.getElementById('add-modal').classList.add('open');
}
function parseTopReps(repsStr) {
  if (!repsStr) return null;
  const m = String(repsStr).match(/(\d+)\s*-\s*(\d+)/);
  if (m) return parseInt(m[2]);
  const n = parseInt(repsStr);
  return isNaN(n) ? null : n;
}
function suggestOverload() {
  const last = modalState.lastEntry;
  const top = modalState.presetTopReps;
  if (!last || !last.sets || !top) return null;
  const lastMaxReps = Math.max(...last.sets.map(s => s.reps || 0));
  const lastMaxWeight = Math.max(...last.sets.map(s => s.weight || 0));
  if (lastMaxReps >= top && lastMaxWeight > 0) {
    const stepKg = 2.5;
    const newKg = lastMaxWeight + stepKg;
    return { value: displayWeight(newKg), label: `↑ Try ${displayWeight(newKg)} ${weightUnit()}` };
  }
  return null;
}
function applyOverload() {
  const sug = suggestOverload();
  if (!sug) return;
  captureModalInputs();
  modalState.sets = modalState.sets.map(() => ({ weight: sug.value, reps: '' }));
  renderAddModal();
}
function closeAddModal() {
  document.getElementById('add-modal').classList.remove('open');
}

function captureModalInputs() {
  const nameInput = document.getElementById('exercise-name');
  if (nameInput) modalState.exerciseName = nameInput.value;
  if (modalState.type === 'strength') {
    document.querySelectorAll('#add-modal-content input[data-set-idx]').forEach(el => {
      const i = parseInt(el.dataset.setIdx);
      const f = el.dataset.setField;
      if (modalState.sets[i]) modalState.sets[i][f] = el.value;
    });
  } else {
    const d = document.getElementById('cardio-distance');
    const t = document.getElementById('cardio-duration');
    if (d) modalState.distance = d.value;
    if (t) modalState.durationText = t.value;
  }
}

function renderAddModal() {
  const past = pastExerciseNames();
  const content = document.getElementById('add-modal-content');
  let body = '';
  let hintHtml = '';
  if (modalState.lastEntry) {
    const le = modalState.lastEntry;
    if (le.type === 'strength' && le.sets && le.sets.length) {
      const top = le.sets.reduce((a, s) => (s.weight || 0) > (a.weight || 0) ? s : a, le.sets[0]);
      hintHtml = `<div class="last-hint">Last (${esc(formatDate(le.date))}): ${displayWeight(top.weight)} ${weightUnit()} × ${top.reps}`;
      const sug = suggestOverload();
      if (sug) {
        hintHtml += ` <button class="overload-suggest" onclick="applyOverload()">${esc(sug.label)}</button>`;
      }
      hintHtml += `</div>`;
    } else if (le.type === 'cardio') {
      const dist = le.distance != null ? `${displayDistance(le.distance)} ${distanceUnit()}` : '';
      const dur = le.duration != null ? formatDuration(le.duration) : '';
      hintHtml = `<div class="last-hint">Last (${esc(formatDate(le.date))}): ${esc([dist, dur].filter(Boolean).join(' · '))}</div>`;
    }
  }
  if (modalState.type === 'strength') {
    body = `
      ${hintHtml}
      <label>Sets</label>
      <div class="set-list">
        ${modalState.sets.map((s, i) => `
          <div class="set-row">
            <span class="set-num">Set ${i+1}</span>
            <input type="number" inputmode="decimal" step="0.5" placeholder="${weightUnit()}" value="${esc(s.weight)}" data-set-idx="${i}" data-set-field="weight" />
            <input type="number" inputmode="numeric" placeholder="${esc(modalState.repsHint || 'Reps')}" value="${esc(s.reps)}" data-set-idx="${i}" data-set-field="reps" />
            ${modalState.sets.length > 1 ? `<button class="icon-btn" onclick="removeSet(${i})">✕</button>` : '<span></span>'}
          </div>
        `).join('')}
      </div>
      <button class="btn secondary" onclick="addSet()">+ Add set</button>
    `;
  } else {
    body = `
      ${hintHtml}
      <div class="field">
        <label>Distance (${distanceUnit()})</label>
        <input type="number" inputmode="decimal" step="0.01" id="cardio-distance" placeholder="e.g. 3.2" value="${esc(modalState.distance)}" />
      </div>
      <div class="field">
        <label>Duration (mm:ss)</label>
        <input type="text" id="cardio-duration" placeholder="e.g. 18:40" value="${esc(modalState.durationText)}" />
      </div>
    `;
  }

  content.innerHTML = `
    <div class="modal-header">
      <h2>Add exercise</h2>
      <button class="close" onclick="closeAddModal()">✕</button>
    </div>
    <div class="field">
      <label>Exercise</label>
      <input type="text" id="exercise-name" list="exercise-list" placeholder="e.g. Bench Press" value="${esc(modalState.exerciseName)}" autocomplete="off" />
      <datalist id="exercise-list">
        ${past.map(n => `<option value="${esc(n)}">`).join('')}
      </datalist>
    </div>
    <div class="field">
      <label>Type</label>
      <div class="toggle-group">
        <button class="toggle-btn ${modalState.type === 'strength' ? 'active' : ''}" onclick="setModalType('strength')">Strength</button>
        <button class="toggle-btn ${modalState.type === 'cardio' ? 'active' : ''}" onclick="setModalType('cardio')">Cardio</button>
      </div>
    </div>
    ${body}
    <div style="margin-top: 20px;">
      <button class="btn" onclick="saveExercise()">Save</button>
    </div>
  `;

  const nameInput = document.getElementById('exercise-name');
  if (nameInput) {
    nameInput.addEventListener('change', () => {
      const v = nameInput.value.trim();
      if (!v) return;
      const past = state.entries.find(e => e.exerciseName.toLowerCase() === v.toLowerCase());
      if (past && past.type !== modalState.type) {
        captureModalInputs();
        modalState.type = past.type;
        renderAddModal();
      }
    });
  }
}

function setModalType(type) {
  if (modalState.type === type) return;
  captureModalInputs();
  modalState.type = type;
  renderAddModal();
}

function addSet() {
  captureModalInputs();
  const last = modalState.sets[modalState.sets.length - 1] || { weight: '', reps: '' };
  modalState.sets.push({ weight: last.weight, reps: last.reps });
  renderAddModal();
}

function removeSet(i) {
  captureModalInputs();
  modalState.sets.splice(i, 1);
  if (modalState.sets.length === 0) modalState.sets.push({ weight: '', reps: '' });
  renderAddModal();
}

function saveExercise() {
  captureModalInputs();
  const name = modalState.exerciseName.trim();
  if (!name) { alert('Enter an exercise name'); return; }

  const entry = {
    id: uid(),
    date: todayDate(),
    timestamp: Date.now(),
    exerciseName: name,
    type: modalState.type,
  };

  if (modalState.type === 'strength') {
    const sets = [];
    modalState.sets.forEach(s => {
      const wStr = (s.weight || '').toString().trim();
      const w = wStr === '' ? 0 : parseWeight(wStr);
      const r = parseInt(s.reps);
      if (w != null && !isNaN(r) && r > 0) sets.push({ weight: w, reps: r });
    });
    if (sets.length === 0) { alert('Add at least one set with reps (weight optional for bodyweight)'); return; }
    entry.sets = sets;
  } else {
    const dist = parseDistance(modalState.distance);
    const dur  = parseDuration(modalState.durationText);
    if (dist == null && dur == null) { alert('Enter distance and/or duration'); return; }
    if (dist != null) entry.distance = dist;
    if (dur  != null) entry.duration = dur;
  }

  entry.isPR = detectPR(entry);
  state.entries.push(entry);
  const newBadges = checkAchievements();
  save();
  closeAddModal();
  switchTab('today');
  if (entry.isPR || newBadges.length > 0) {
    setTimeout(() => celebrate(entry.isPR, newBadges), 100);
  }
}

function setTimerPreset(seconds) {
  clearInterval(timer.intervalId);
  timer.running = false;
  timer.target = seconds;
  timer.remaining = seconds;
  startTimer();
}
function toggleTimer() {
  if (timer.running) {
    clearInterval(timer.intervalId);
    timer.running = false;
    updateTimerControls();
  } else {
    startTimer();
  }
}
function startTimer() {
  timer.running = true;
  clearInterval(timer.intervalId);
  timer.intervalId = setInterval(tickTimer, 1000);
  updateTimerControls();
  updateTimerDisplay();
}
function tickTimer() {
  timer.remaining--;
  if (timer.remaining <= 0) {
    clearInterval(timer.intervalId);
    timer.running = false;
    timer.remaining = timer.target;
    if (navigator.vibrate) navigator.vibrate([200, 100, 200, 100, 400]);
    beep();
    updateTimerControls();
  }
  updateTimerDisplay();
}
function adjustTimer(delta) {
  timer.remaining = Math.max(5, timer.remaining + delta);
  updateTimerDisplay();
}
function resetTimer() {
  clearInterval(timer.intervalId);
  timer.running = false;
  timer.remaining = timer.target;
  updateTimerControls();
  updateTimerDisplay();
}
function updateTimerDisplay() {
  const d = document.getElementById('timer-display');
  if (d) d.textContent = formatDuration(timer.remaining);
}
function updateTimerControls() {
  const b = document.getElementById('timer-toggle');
  if (b) b.textContent = timer.running ? 'Pause' : 'Start';
}
function beep() {
  try {
    const ctx = new (window.AudioContext || window.webkitAudioContext)();
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.connect(g); g.connect(ctx.destination);
    o.type = 'sine';
    o.frequency.value = 880;
    g.gain.setValueAtTime(0.0001, ctx.currentTime);
    g.gain.exponentialRampToValueAtTime(0.2, ctx.currentTime + 0.01);
    g.gain.exponentialRampToValueAtTime(0.0001, ctx.currentTime + 0.5);
    o.start();
    o.stop(ctx.currentTime + 0.5);
    setTimeout(() => ctx.close(), 700);
  } catch {}
}

function openSettings() {
  const content = document.getElementById('settings-modal-content');
  content.innerHTML = `
    <div class="modal-header">
      <h2>Settings</h2>
      <button class="close" onclick="closeSettings()">✕</button>
    </div>
    <div class="setting-row">
      <span class="setting-label">Units</span>
      <div class="toggle-group">
        <button class="toggle-btn ${state.units === 'metric' ? 'active' : ''}" onclick="setUnits('metric')">kg / km</button>
        <button class="toggle-btn ${state.units === 'imperial' ? 'active' : ''}" onclick="setUnits('imperial')">lbs / mi</button>
      </div>
    </div>
    <div class="setting-row">
      <span class="setting-label">Export data</span>
      <button class="btn secondary" style="width:auto;" onclick="exportData()">Download</button>
    </div>
    <div class="setting-row">
      <span class="setting-label">Import data</span>
      <button class="btn secondary" style="width:auto;" onclick="document.getElementById('import-file').click()">Upload</button>
      <input type="file" id="import-file" accept=".json" style="display:none" onchange="importData(event)" />
    </div>
    <div class="setting-row">
      <span class="setting-label">Clear all data</span>
      <button class="btn danger" style="width:auto;" onclick="clearData()">Delete</button>
    </div>
    <p style="color: var(--muted); font-size: 11px; text-align: center; margin-top: 20px;">
      Data stored locally in your browser · v1.0
    </p>
  `;
  document.getElementById('settings-modal').classList.add('open');
}
function closeSettings() {
  document.getElementById('settings-modal').classList.remove('open');
}
function setUnits(u) {
  state.units = u;
  save();
  openSettings();
  const active = document.querySelector('.tab.active').dataset.tab;
  switchTab(active);
}
function exportData() {
  const blob = new Blob([JSON.stringify(state, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `workout-tracker-${todayDate()}.json`;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}
function importData(e) {
  const file = e.target.files[0];
  if (!file) return;
  const reader = new FileReader();
  reader.onload = ev => {
    try {
      const data = JSON.parse(ev.target.result);
      if (!Array.isArray(data.entries)) throw new Error('Invalid file format');
      if (!confirm(`Import ${data.entries.length} entries? This will REPLACE your current data.`)) return;
      state.entries = data.entries;
      if (data.units) state.units = data.units;
      save();
      closeSettings();
      switchTab('today');
    } catch (err) {
      alert('Could not import file: ' + err.message);
    }
  };
  reader.readAsText(file);
}
function clearData() {
  if (!confirm('Delete ALL workout data? This cannot be undone.')) return;
  if (!confirm('Really sure? Everything will be erased.')) return;
  state.entries = [];
  save();
  closeSettings();
  switchTab('today');
}

function init() {
  load();
  document.querySelectorAll('.tab').forEach(t => t.addEventListener('click', () => switchTab(t.dataset.tab)));
  document.getElementById('fab').addEventListener('click', openAddModal);
  document.getElementById('settings-btn').addEventListener('click', openSettings);
  const chip = document.getElementById('profile-chip');
  if (chip) chip.addEventListener('click', openProfileModal);
  updateProfileChip();
  document.querySelectorAll('.modal').forEach(m => {
    m.addEventListener('click', e => { if (e.target === m) m.classList.remove('open'); });
  });
  switchTab('today');
  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    navigator.serviceWorker.register('sw.js').catch(() => {});
  }
}

document.addEventListener('DOMContentLoaded', init);
