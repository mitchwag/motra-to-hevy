// Parser for Motra's "block" export (CSV or the same layout in a spreadsheet):
//
//   <Workout title>
//   Workout Start | <timestamp>
//   Workout End   | <timestamp>
//   ... summary rows ...
//   All Sets
//   Exercise | Weight (lbs) | Reps | Time (seconds) | Distance (ft) | Rest Time (seconds) | Effort | Primary Muscle Groups | Note
//   Machine Row | 143 | 10 | 31 | 0 | 91 | | lats, traps |
//
// Columns come from the header row when recognisable (positional fallback otherwise). Raw values are kept so units and
// timezone can be changed later without re-parsing.

import Papa from "papaparse";
import { normDistUnit, normWeightUnit } from "./units";
import type { MotraExercise, MotraSet, MotraWorkout, ParsedMotra, ParseMeta, SetType } from "./types";

const clean = (s: unknown) => String(s ?? "").trim();

export function parseNumber(s: unknown): number | null {
  let t = clean(s).replace(/\s/g, "");
  if (!t) return null;
  if (t.includes(",") && t.includes(".")) t = t.replace(/,/g, "");
  else if (t.includes(",")) t = t.replace(",", ".");
  const n = parseFloat(t);
  return Number.isFinite(n) ? n : null;
}

export function parseDuration(s: unknown): number | null {
  const t = clean(s);
  const m = /^(\d+):(\d{2})(?::(\d{2}))?$/.exec(t);
  if (m) return m[3] !== undefined ? +m[1] * 3600 + +m[2] * 60 + +m[3] : +m[1] * 60 + +m[2];
  const n = parseNumber(t);
  return n === null ? null : Math.round(n);
}

const unitIn = (h: string | undefined) => /[(\[]\s*([^)\]]+?)\s*[)\]]/.exec(h ?? "")?.[1] ?? null;

type ColKey = "weight" | "reps" | "time" | "distance" | "rest" | "rpe" | "setType" | "note" | "muscles";
const COLS: [ColKey, RegExp][] = [
  ["weight", /^weight/i], ["reps", /^reps?\b|^repetitions/i], ["time", /^(time|duration)/i],
  ["distance", /^dist/i], ["rest", /^rest/i], ["rpe", /^rpe/i],
  ["setType", /^(set\s*type|type)$/i], ["note", /^notes?\b/i], ["muscles", /^(primary\s*)?muscle/i],
];
const POSITIONAL: Record<string, number> = { weight: 1, reps: 2, time: 3, distance: 4, rest: 5, note: 7 };

function mapHeader(header: string[]) {
  const cols: Record<string, number> = { name: 0 };
  let recognised = 0;
  header.forEach((h, i) => {
    const t = clean(h);
    for (const [key, re] of COLS) {
      if (cols[key] === undefined && re.test(t)) { cols[key] = i; recognised++; break; }
    }
  });
  return { cols, recognised };
}

function setTypeOf(s: string): SetType {
  const t = clean(s).toLowerCase();
  if (/warm/.test(t)) return "warmup";
  if (/drop/.test(t)) return "dropset";
  if (/fail/.test(t)) return "failure";
  return "normal";
}

export function parseMotraCsv(text: string): ParsedMotra {
  const res = Papa.parse<string[]>(text.replace(/^\uFEFF/, "").trim(), { skipEmptyLines: false });
  return parseMotraRows(res.data, { source: "csv", delimiter: res.meta.delimiter });
}

/** Parse rows of cells (from a CSV or a spreadsheet) in Motra's block layout. */
export function parseMotraRows(
  rows: string[][],
  { source = "rows", delimiter = null }: { source?: ParseMeta["source"]; delimiter?: string | null } = {},
): ParsedMotra {
  const blank = (r?: string[]) => !r || r.every((c) => !clean(c));
  const meta: ParseMeta = {
    source, delimiter, workouts: 0, sets: 0, columns: null, columnsFromHeader: false, header: null,
    weightUnit: null, distanceUnit: null, ignoredRows: 0, emptyWorkouts: 0,
    firstLines: rows.slice(0, 8).map((r) => r.join(" | ")),
  };

  const workouts: MotraWorkout[] = [];
  let cur: MotraWorkout | null = null;
  let inSets = false;
  let lastExercise: MotraExercise | null = null;
  let cols: Record<string, number> = { name: 0, ...POSITIONAL };

  for (let i = 0; i < rows.length; i++) {
    const row = rows[i];
    if (blank(row)) { inSets = false; continue; }
    const c0 = clean(row[0]);
    const key = c0.toLowerCase();

    if (key === "workout start") {
      let title = "";
      const prev = rows[i - 1], prev2 = rows[i - 2];
      if (!blank(prev) && !inSets) title = clean(prev[0]);
      else if (blank(prev) && !blank(prev2) && prev2.filter((c) => clean(c)).length === 1) title = clean(prev2[0]);
      cur = { title, startRaw: clean(row[1]), endRaw: "", exercises: [], preamble: [] };
      workouts.push(cur);
      inSets = false; lastExercise = null;
      continue;
    }
    if (!cur) { meta.ignoredRows++; continue; }
    if (key === "workout end") { cur.endRaw = clean(row[1]); continue; }

    if (key === "all sets") {
      inSets = true; lastExercise = null;
      const next = rows[i + 1];
      if (next && /^exercise/i.test(clean(next[0]))) {
        const { cols: found, recognised } = mapHeader(next);
        if (recognised >= 2) { cols = { name: 0, ...found }; meta.columnsFromHeader = true; }
        else cols = { name: 0, ...POSITIONAL };
        if (!meta.header) {
          meta.header = next.map(clean);
          meta.weightUnit = normWeightUnit(unitIn(next[cols.weight]));
          meta.distanceUnit = normDistUnit(unitIn(next[cols.distance]));
          meta.columns = { ...cols };
        }
        i++;
      } else if (!meta.columns) meta.columns = { ...cols };
      continue;
    }

    if (inSets) {
      if (key === "exercise") continue;
      const get = (k: string) => (cols[k] === undefined ? "" : clean(row[cols[k]]));
      const set: MotraSet = {
        weight: parseNumber(get("weight")),
        reps: parseNumber(get("reps")),
        time: parseDuration(get("time")),
        distance: parseNumber(get("distance")),
        rest: parseDuration(get("rest")),
        rpe: parseNumber(get("rpe")),
        type: setTypeOf(get("setType")),
        note: get("note"),
      };
      if (!lastExercise || lastExercise.name !== c0) {
        lastExercise = { name: c0, muscles: get("muscles"), sets: [] };
        cur.exercises.push(lastExercise);
      }
      lastExercise.sets.push(set);
      meta.sets++;
      continue;
    }
    if (!cur.exercises.length) cur.preamble.push(row.map(clean)); // else: the next workout's title row
  }

  const kept = workouts.filter((w) => w.exercises.length);
  meta.emptyWorkouts = workouts.length - kept.length;
  meta.workouts = kept.length;
  return { workouts: kept, meta };
}
