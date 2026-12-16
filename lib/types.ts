export type SetType = "normal" | "warmup" | "dropset" | "failure";

export interface MotraSet {
  weight: number | null;
  reps: number | null;
  time: number | null;
  distance: number | null;
  rest: number | null;
  rpe: number | null;
  type: SetType;
  note: string;
}

export interface MotraExercise {
  name: string;
  muscles: string;
  sets: MotraSet[];
}

export interface MotraWorkout {
  title: string;
  startRaw: string;
  endRaw: string;
  exercises: MotraExercise[];
  preamble: string[][];
}

export interface ParseMeta {
  source: "csv" | "xlsx" | "rows";
  delimiter: string | null;
  workouts: number;
  sets: number;
  columns: Record<string, number> | null;
  columnsFromHeader: boolean;
  header: string[] | null;
  weightUnit: "kg" | "lb" | null;
  distanceUnit: DistanceUnit | null;
  ignoredRows: number;
  emptyWorkouts: number;
  firstLines: string[];
}

export interface ParsedMotra {
  workouts: MotraWorkout[];
  meta: ParseMeta;
}

export type DistanceUnit = "m" | "km" | "mi" | "yd" | "ft";

export interface Options {
  weightUnit: "kg" | "lb";
  distanceUnit: DistanceUnit;
  timezone: string;
  skipEmptySets: boolean;
}

/** A Hevy exercise template (as returned by GET /v1/exercise_templates). */
export interface Template {
  id: string;
  title: string;
  type: string;
  is_custom?: boolean;
}

export interface CustomSpec {
  title: string;
  exercise_type: string;
  equipment_category: string;
  muscle_group: string;
  other_muscles: string[];
}

export type Choice =
  | { kind: "template"; template: Template }
  | { kind: "skip" }
  | { kind: "create"; spec: CustomSpec };

export type MatchState = "exact" | "high" | "review" | "none" | "saved" | "manual" | "skip" | "create";

export interface Candidate {
  template: Template;
  score: number;
  pref?: number;
}

export interface Resolution {
  name: string;
  state: MatchState;
  choice: Choice | null;
  candidates: Candidate[];
}

export type SavedMapping =
  | { kind: "template"; id: string; title?: string }
  | { kind: "skip" };
