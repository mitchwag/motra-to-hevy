// Motra workouts + exercise choices -> Hevy POST /v1/workouts bodies.

import { toKg, toMeters } from './units.js';
import { parseStamp, stampToMs, toIso } from './time.js';
import { normalizeName } from './match.js';

// Which set fields each Hevy template type can store. Hevy reports e.g. "bodyweight_weighted" on reads and
// accepts "bodyweight_reps" on create, so both families are listed.
const FIELDS = {
  weight_reps: ['weight', 'reps'], bodyweight_weighted: ['weight', 'reps'], bodyweight_assisted: ['weight', 'reps'],
  bodyweight_assisted_reps: ['weight', 'reps'], weighted_bodyweight: ['weight', 'reps'], assisted_bodyweight: ['weight', 'reps'],
  reps_only: ['reps'], bodyweight_reps: ['reps'],
  duration: ['time'], weight_duration: ['weight', 'time'],
  distance_duration: ['distance', 'time'], short_distance_weight: ['distance', 'weight'],
};
const RPE_OK = new Set([6, 7, 7.5, 8, 8.5, 9, 9.5, 10]);

export const fieldsFor = (type) => FIELDS[type] || ['weight', 'reps', 'time', 'distance'];

const r4 = (n) => Math.round(n * 10000) / 10000;

export function convertSet(s, opts) {
  const pos = (v) => (v !== null && v !== undefined && v > 0 ? v : null);
  return {
    weight: pos(s.weight) === null ? null : r4(toKg(s.weight, opts.weightUnit)),
    reps: pos(s.reps) === null ? null : Math.round(s.reps),
    time: pos(s.time) === null ? null : Math.round(s.time),
    distance: pos(s.distance) === null ? null : Math.round(toMeters(s.distance, opts.distanceUnit)),
    rpe: RPE_OK.has(s.rpe) ? s.rpe : null,
    type: s.type, rest: s.rest, note: s.note,
  };
}

const isEmpty = (c) => c.weight === null && c.reps === null && c.time === null && c.distance === null;

/** Resolve a workout's wall-clock times to UTC ms; returns {startMs, endMs, endEstimated, fuzzy} or null. */
export function resolveTimes(w, opts) {
  const st = parseStamp(w.startRaw);
  const startMs = stampToMs(st, opts.timezone);
  if (startMs === null) return null;
  let endMs = stampToMs(parseStamp(w.endRaw), opts.timezone);
  let endEstimated = false;
  if (endMs === null || endMs <= startMs) {
    let sec = 0, n = 0;
    for (const e of w.exercises) for (const s of e.sets) { sec += (s.time || 0) + (s.rest || 0); n++; }
    endMs = startMs + Math.max(sec, n * 90, 600) * 1000;
    endEstimated = true;
  }
  return { startMs, endMs, endEstimated, fuzzy: !!st.fuzzy };
}

/**
 * choices: Map<motraName, {kind:'template', template}|{kind:'skip'}|{kind:'create',...}|null>
 * Returns {payload|null, warnings[], stats}. `create` choices must be converted to templates before building.
 */
export function buildWorkout(w, choices, opts) {
  const warnings = [];
  const times = resolveTimes(w, opts);
  if (!times) return { payload: null, warnings: [`Unparseable start time "${w.startRaw}"`], stats: {} };
  if (times.fuzzy) warnings.push(`Start time "${w.startRaw}" is in a non-ISO format; parsed as ${toIso(times.startMs)} (check day/month order)`);
  if (times.endEstimated) warnings.push('No usable end time; estimated from set durations');

  const exercises = [];
  const stats = { sets: 0, skippedEmpty: 0, skippedExercises: 0, unstorable: 0 };
  const dropped = new Map();
  for (const ex of w.exercises) {
    const choice = choices.get(ex.name);
    if (!choice || choice.kind === 'skip') { stats.skippedExercises++; continue; }
    if (choice.kind !== 'template') { warnings.push(`"${ex.name}" has no Hevy exercise assigned`); continue; }
    const tpl = choice.template;
    const allowed = new Set(fieldsFor(tpl.type));
    const sets = [], notes = [];
    for (const raw of ex.sets) {
      const c = convertSet(raw, opts);
      if (raw.note && !notes.includes(raw.note)) notes.push(raw.note);
      if (opts.skipEmptySets && isEmpty(c)) { stats.skippedEmpty++; continue; }
      const kept = ['weight', 'reps', 'time', 'distance'].filter((f) => c[f] !== null && allowed.has(f));
      // Motra records a duration on nearly every set, including normal weight x reps sets. Dropping that is expected,
      // so only warn about other fields, and about sets where nothing at all can be stored.
      for (const f of ['weight', 'reps', 'distance', 'time']) {
        if (c[f] === null || allowed.has(f)) continue;
        if (f === 'time' && kept.length) continue;
        const k = `${ex.name}|${tpl.title}|${f}`;
        dropped.set(k, (dropped.get(k) || 0) + 1);
      }
      if (!kept.length && !isEmpty(c)) { stats.unstorable++; continue; }
      sets.push({
        type: c.type,
        weight_kg: allowed.has('weight') ? c.weight : null,
        reps: allowed.has('reps') ? c.reps : null,
        distance_meters: allowed.has('distance') ? c.distance : null,
        duration_seconds: allowed.has('time') ? c.time : null,
        custom_metric: null,
        rpe: c.rpe,
      });
    }
    if (!sets.length) continue;
    stats.sets += sets.length;
    exercises.push({
      exercise_template_id: tpl.id,
      superset_id: null,
      pinned_notes: notes.map((content) => ({ content: content.slice(0, 10000) })),
      sets,
    });
  }
  for (const [k, n] of dropped) {
    const [name, title, f] = k.split('|');
    const label = { weight: 'weight', reps: 'reps', time: 'duration', distance: 'distance' }[f];
    warnings.push(`${name} → ${title}: ${n} set(s) had ${label} that this Hevy exercise type can't store (dropped${f === 'time' ? '; set skipped' : ''})${f === 'weight' ? ' — pick a weighted variant of this exercise to keep the weight' : ''}`);
  }
  if (!exercises.length) return { payload: null, warnings: [...warnings, 'No importable exercises'], stats, times };

  return {
    payload: {
      workout: {
        title: (w.title || 'Workout').slice(0, 200),
        description: null,
        start_time: toIso(times.startMs),
        end_time: toIso(times.endMs),
        is_private: false,
        exercises,
      },
    },
    warnings, stats, times,
  };
}

// ---- helpers for the "create custom exercise" path ----

export function inferExerciseType(sets) {
  const n = sets.length || 1;
  const frac = (f) => sets.filter((s) => s[f] > 0).length / n;
  const w = frac('weight') > 0.3, r = frac('reps') > 0.3, t = frac('time') > 0.3, d = frac('distance') > 0.3;
  if (d && t) return 'distance_duration';
  if (d && w) return 'short_distance_weight';
  if (d) return 'distance_duration';
  if (t && w) return 'weight_duration';
  if (t && !r) return 'duration';
  if (w && r) return 'weight_reps';
  if (r) return 'reps_only';
  return 'weight_reps';
}

export function inferEquipment(name) {
  const e = normalizeName(name).equip;
  for (const [k, v] of [['barbell', 'barbell'], ['dumbbell', 'dumbbell'], ['kettlebell', 'kettlebell'], ['plate', 'plate'],
    ['band', 'resistance_band'], ['suspension', 'suspension'], ['cable', 'machine'], ['machine', 'machine'], ['smith', 'machine']]) {
    if (e.has(k)) return v;
  }
  return 'none';
}

export const EQUIPMENT_CATEGORIES = ['none', 'barbell', 'dumbbell', 'kettlebell', 'machine', 'plate', 'resistance_band', 'suspension', 'other'];
export const MUSCLE_GROUPS = ['abdominals', 'shoulders', 'biceps', 'triceps', 'forearms', 'quadriceps', 'hamstrings', 'calves', 'glutes', 'abductors', 'adductors', 'lats', 'upper_back', 'traps', 'lower_back', 'chest', 'cardio', 'neck', 'full_body', 'other'];
export const EXERCISE_TYPES = ['weight_reps', 'reps_only', 'bodyweight_reps', 'bodyweight_assisted_reps', 'duration', 'weight_duration', 'distance_duration', 'short_distance_weight'];

// Motra's "Primary Muscle Groups" column -> Hevy muscle groups.
const MUSCLE_MAP = { quads: 'quadriceps', quadriceps: 'quadriceps', lowerback: 'lower_back', upperback: 'upper_back', abs: 'abdominals', abdominals: 'abdominals', obliques: 'abdominals', core: 'abdominals', fullbody: 'full_body', rear_delts: 'shoulders', delts: 'shoulders' };
export function mapMuscles(str) {
  const out = [];
  for (const raw of (str || '').split(/[,;/]/)) {
    const k = raw.trim().toLowerCase().replace(/[\s_-]+/g, '');
    if (!k) continue;
    const m = MUSCLE_MAP[k] ?? MUSCLE_GROUPS.find((g) => g.replace(/_/g, '') === k) ?? null;
    if (m && !out.includes(m)) out.push(m);
  }
  return out;
}
