// Motra workouts + exercise choices -> Hevy POST /v1/workouts bodies.

import { toKg, toMeters } from "./units";
import { parseStamp, stampToMs, toIso } from "./time";
import { normalizeName } from "./match";
import type { Choice, MotraSet, MotraWorkout, Options, SetType } from "./types";

type Field = "weight" | "reps" | "time" | "distance";

// Which set fields each Hevy template type can store. Hevy reports e.g. "bodyweight_weighted" on reads and accepts
// "bodyweight_reps" on create, so both families are listed.
const FIELDS: Record<string, Field[]> = {
  weight_reps: ["weight", "reps"], bodyweight_weighted: ["weight", "reps"], bodyweight_assisted: ["weight", "reps"],
  bodyweight_assisted_reps: ["weight", "reps"], weighted_bodyweight: ["weight", "reps"], assisted_bodyweight: ["weight", "reps"],
  reps_only: ["reps"], bodyweight_reps: ["reps"],
  duration: ["time"], weight_duration: ["weight", "time"],
  distance_duration: ["distance", "time"], short_distance_weight: ["distance", "weight"],
};
const ASSISTED = new Set(["bodyweight_assisted", "bodyweight_assisted_reps", "assisted_bodyweight"]);
const RPE_OK = new Set([6, 7, 7.5, 8, 8.5, 9, 9.5, 10]);
const ALL_FIELDS: Field[] = ["weight", "reps", "time", "distance"];

export const fieldsFor = (type: string): Field[] => FIELDS[type] ?? ALL_FIELDS;

const r4 = (n: number) => Math.round(n * 10000) / 10000;

interface Converted {
  weight: number | null; reps: number | null; time: number | null; distance: number | null;
  rpe: number | null; type: SetType; rest: number | null; note: string;
}

export function convertSet(s: MotraSet, opts: Options): Converted {
  const pos = (v: number | null) => (v !== null && v > 0 ? v : null);
  // Motra logs assistance on assisted machines as a negative weight. Keep the sign here; buildWorkout decides whether
  // the chosen Hevy exercise can store it.
  const w = s.weight !== null && s.weight !== 0 ? s.weight : null;
  const r = pos(s.reps), t = pos(s.time), d = pos(s.distance);
  return {
    weight: w === null ? null : r4(toKg(w, opts.weightUnit)),
    reps: r === null ? null : Math.round(r),
    time: t === null ? null : Math.round(t),
    distance: d === null ? null : Math.round(toMeters(d, opts.distanceUnit)),
    rpe: s.rpe !== null && RPE_OK.has(s.rpe) ? s.rpe : null,
    type: s.type, rest: s.rest, note: s.note,
  };
}

const isEmpty = (c: Converted) => c.weight === null && c.reps === null && c.time === null && c.distance === null;

export interface Times { startMs: number; endMs: number; endEstimated: boolean; fuzzy: boolean }

/** Resolve a workout's wall-clock times to UTC ms. */
export function resolveTimes(w: MotraWorkout, opts: Options): Times | null {
  const st = parseStamp(w.startRaw);
  const startMs = stampToMs(st, opts.timezone);
  if (startMs === null || !st) return null;
  let endMs = stampToMs(parseStamp(w.endRaw), opts.timezone);
  let endEstimated = false;
  if (endMs === null || endMs <= startMs) {
    let sec = 0, n = 0;
    for (const e of w.exercises) for (const s of e.sets) { sec += (s.time || 0) + (s.rest || 0); n++; }
    endMs = startMs + Math.max(sec, n * 90, 600) * 1000;
    endEstimated = true;
  }
  return { startMs, endMs, endEstimated, fuzzy: "fuzzy" in st && !!st.fuzzy };
}

export interface HevySet {
  type: SetType; weight_kg: number | null; reps: number | null; distance_meters: number | null;
  duration_seconds: number | null; custom_metric: null; rpe: number | null;
}
export interface HevyWorkoutPayload {
  workout: {
    title: string; description: string | null; start_time: string; end_time: string; is_private: boolean;
    exercises: { exercise_template_id: string; superset_id: null; pinned_notes: { content: string }[]; sets: HevySet[] }[];
  };
}
export interface BuildStats { sets: number; skippedEmpty: number; skippedExercises: number; unstorable: number }
export interface BuildResult {
  payload: HevyWorkoutPayload | null; warnings: string[]; stats: BuildStats; times: Times | null;
}

/** `choices` maps a Motra exercise name to its decision; 'create' choices must be turned into templates beforehand. */
export function buildWorkout(w: MotraWorkout, choices: Map<string, Choice | null>, opts: Options): BuildResult {
  const warnings: string[] = [];
  const stats: BuildStats = { sets: 0, skippedEmpty: 0, skippedExercises: 0, unstorable: 0 };
  const times = resolveTimes(w, opts);
  if (!times) return { payload: null, warnings: [`Unparseable start time "${w.startRaw}"`], stats, times: null };
  if (times.fuzzy) warnings.push(`Start time "${w.startRaw}" is in a non-ISO format; parsed as ${toIso(times.startMs)} (check day/month order)`);
  if (times.endEstimated) warnings.push("No usable end time; estimated from set durations");

  const exercises: HevyWorkoutPayload["workout"]["exercises"] = [];
  const dropped = new Map<string, number>();
  for (const ex of w.exercises) {
    const choice = choices.get(ex.name);
    if (!choice || choice.kind === "skip") { stats.skippedExercises++; continue; }
    if (choice.kind !== "template") { warnings.push(`"${ex.name}" has no Hevy exercise assigned`); continue; }
    const tpl = choice.template;
    const allowed = new Set(fieldsFor(tpl.type));
    const sets: HevySet[] = [];
    const notes: string[] = [];
    for (const raw of ex.sets) {
      const c = convertSet(raw, opts);
      if (c.weight !== null && c.weight < 0) {
        // Hevy's assisted types take the assistance as a positive weight; anywhere else a negative weight is meaningless.
        if (ASSISTED.has(tpl.type)) c.weight = -c.weight;
        else {
          const k = `${ex.name}|${tpl.title}|negative`;
          dropped.set(k, (dropped.get(k) || 0) + 1);
          c.weight = null;
        }
      }
      if (raw.note && !notes.includes(raw.note)) notes.push(raw.note);
      if (opts.skipEmptySets && isEmpty(c)) { stats.skippedEmpty++; continue; }
      const kept = ALL_FIELDS.filter((f) => c[f] !== null && allowed.has(f));
      // Motra records a duration on nearly every set, including normal weight x reps sets. Dropping that is expected,
      // so only warn about other fields, and about sets where nothing at all can be stored.
      for (const f of ["weight", "reps", "distance", "time"] as Field[]) {
        if (c[f] === null || allowed.has(f)) continue;
        if (f === "time" && kept.length) continue;
        const k = `${ex.name}|${tpl.title}|${f}`;
        dropped.set(k, (dropped.get(k) || 0) + 1);
      }
      if (!kept.length && !isEmpty(c)) { stats.unstorable++; continue; }
      sets.push({
        type: c.type,
        weight_kg: allowed.has("weight") ? c.weight : null,
        reps: allowed.has("reps") ? c.reps : null,
        distance_meters: allowed.has("distance") ? c.distance : null,
        duration_seconds: allowed.has("time") ? c.time : null,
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
    const [name, title, f] = k.split("|");
    if (f === "negative") {
      warnings.push(`${name} → ${title}: ${n} set(s) had a negative (assistance) weight, which this Hevy exercise type can't store (dropped) — pick an assisted variant to keep it`);
      continue;
    }
    const label = { weight: "weight", reps: "reps", time: "duration", distance: "distance" }[f];
    warnings.push(
      `${name} → ${title}: ${n} set(s) had ${label} that this Hevy exercise type can't store (dropped${f === "time" ? "; set skipped" : ""})` +
        (f === "weight" ? " — pick a weighted variant of this exercise to keep the weight" : ""),
    );
  }
  if (!exercises.length) return { payload: null, warnings: [...warnings, "No importable exercises"], stats, times };

  return {
    payload: {
      workout: {
        title: (w.title || "Workout").slice(0, 200),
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

export function inferExerciseType(sets: MotraSet[]): string {
  const n = sets.length || 1;
  const frac = (f: "weight" | "reps" | "time" | "distance") => sets.filter((s) => (s[f] ?? 0) > 0).length / n;
  const w = frac("weight") > 0.3, r = frac("reps") > 0.3, t = frac("time") > 0.3, d = frac("distance") > 0.3;
  if (d && t) return "distance_duration";
  if (d && w) return "short_distance_weight";
  if (d) return "distance_duration";
  if (t && w) return "weight_duration";
  if (t && !r) return "duration";
  if (w && r) return "weight_reps";
  if (r) return "reps_only";
  return "weight_reps";
}

export function inferEquipment(name: string): string {
  const e = normalizeName(name).equip;
  for (const [k, v] of [["barbell", "barbell"], ["dumbbell", "dumbbell"], ["kettlebell", "kettlebell"], ["plate", "plate"],
    ["band", "resistance_band"], ["suspension", "suspension"], ["cable", "machine"], ["machine", "machine"], ["smith", "machine"]]) {
    if (e.has(k)) return v;
  }
  return "none";
}

export const EQUIPMENT_CATEGORIES = ["none", "barbell", "dumbbell", "kettlebell", "machine", "plate", "resistance_band", "suspension", "other"];
export const MUSCLE_GROUPS = ["abdominals", "shoulders", "biceps", "triceps", "forearms", "quadriceps", "hamstrings", "calves", "glutes", "abductors", "adductors", "lats", "upper_back", "traps", "lower_back", "chest", "cardio", "neck", "full_body", "other"];
export const EXERCISE_TYPES = ["weight_reps", "reps_only", "bodyweight_reps", "bodyweight_assisted_reps", "duration", "weight_duration", "distance_duration", "short_distance_weight"];

// Motra's "Primary Muscle Groups" column -> Hevy muscle groups.
const MUSCLE_MAP: Record<string, string> = {
  quads: "quadriceps", quadriceps: "quadriceps", lowerback: "lower_back", upperback: "upper_back", abs: "abdominals",
  abdominals: "abdominals", obliques: "abdominals", core: "abdominals", fullbody: "full_body", reardelts: "shoulders", delts: "shoulders",
};
export function mapMuscles(str: string | undefined): string[] {
  const out: string[] = [];
  for (const raw of (str || "").split(/[,;/]/)) {
    const k = raw.trim().toLowerCase().replace(/[\s_-]+/g, "");
    if (!k) continue;
    const m = MUSCLE_MAP[k] ?? MUSCLE_GROUPS.find((g) => g.replace(/_/g, "") === k) ?? null;
    if (m && !out.includes(m)) out.push(m);
  }
  return out;
}
