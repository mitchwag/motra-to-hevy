import { describe, expect, test } from "vitest";
import Papa from "papaparse";
import { FIXTURE } from "./fixtures/motraCsv";
import { choicesFor, OPTS, readBuffer, readText, T, tpl } from "./helpers";
import { parseMotraCsv } from "../lib/motra";
import { normalizeName, resolveAll } from "../lib/match";
import { ALIASES } from "../lib/aliases";
import { buildWorkout, inferExerciseType, mapMuscles } from "../lib/payload";
import { parseStamp, stampToMs, toIso } from "../lib/time";
import { parseXlsxBuffer } from "../lib/readFile";
import type { MotraSet } from "../lib/types";

// Hevy titles as returned by the real API (sampled via search), plus a few I'm confident exist.
const TEMPLATES = [
  T("79D0BB3A", "Bench Press (Barbell)"), T("99C1F2AD", "Bench Press (Cable)"), T("3601968B", "Bench Press (Dumbbell)"),
  T("0FBF7195", "Bench Press (Smith Machine)"), T("INCDB", "Incline Bench Press (Dumbbell)"), T("INCDP", "Incline Dumbbell Press"),
  T("93A552C6", "Triceps Pushdown"), T("CDC472B1", "Triceps Pressdown"), T("94B7239B", "Triceps Rope Pushdown"),
  T("1B2B1E7C", "Pull Up", "reps_only"), T("2C37EC5E", "Pull Up (Assisted)", "bodyweight_assisted"), T("56808FD2", "Pull Up (Band)", "bodyweight_assisted"),
  T("C6C9B8A0", "Plank", "duration"), T("243710DE", "Treadmill", "distance_duration"),
  T("SQ", "Squat (Barbell)"), T("SQD", "Squat (Dumbbell)"),
  T("6A6C31A5", "Lat Pulldown (Cable)"), T("473CF5B8", "Lat Pulldown (Machine)"), T("D2FE7B2E", "Lat Pulldown (Band)"),
  T("2EE45F81", "Single Arm Lat Pulldown"), T("7B8D84E8", "Overhead Press (Barbell)"),
];

describe("csv parsing", () => {
  test("PapaParse handles quotes, CRLF and semicolons", () => {
    expect(Papa.parse("a,\"b,c\",\"d\"\"e\"\r\nx,y,z").data).toEqual([["a", "b,c", 'd"e'], ["x", "y", "z"]]);
    expect(Papa.parse("a;b;c\n1;2;3").meta.delimiter).toBe(";");
  });

  test("structure, units, titles, notes; empty set preserved for later filtering", () => {
    const { workouts, meta } = parseMotraCsv(FIXTURE);
    expect(workouts).toHaveLength(2);
    expect(meta.weightUnit).toBe("lb");
    expect(meta.distanceUnit).toBe("m");
    expect(meta.columnsFromHeader).toBe(true);
    expect(workouts[0].title).toBe("Push Day");
    expect(workouts[1].title).toBe("Leg Day");
    expect(workouts[0].endRaw).toBe("2025-03-10 19:45:00");
    expect(workouts[1].endRaw).toBe("");
    const bench = workouts[0].exercises[0];
    expect(bench.name).toBe("Barbell Bench Press");
    expect(bench.sets).toHaveLength(3);
    expect(bench.sets[0].note).toBe("Felt good, easy");
    expect(bench.sets[1].rpe).toBe(8);
    expect(workouts[0].preamble).toHaveLength(1);
  });

  test("CRLF and positional fallback without a recognisable header", () => {
    const txt = "Day\r\nWorkout Start,2025-01-01 10:00:00\r\nAll Sets\r\nExercise,A,B,C,D,E,F,G\r\nSquat,100,5,0,0,60,,hi\r\n";
    const { workouts, meta } = parseMotraCsv(txt);
    expect(meta.columnsFromHeader).toBe(false);
    expect(workouts[0].exercises[0].sets[0].weight).toBe(100);
    expect(workouts[0].exercises[0].sets[0].note).toBe("hi");
  });

  test("mm:ss durations and decimal commas", () => {
    const txt = 'W\nWorkout Start,2025-01-01 10:00:00\nAll Sets\nExercise,Weight (kg),Reps,Time,Distance (km),Rest\nRun,0,0,20:30,"5,2",0\n';
    const s = parseMotraCsv(txt).workouts[0].exercises[0].sets[0];
    expect(s.time).toBe(1230);
    expect(s.distance).toBe(5.2);
  });
});

describe("matching", () => {
  test("normalisation: reorderings, plurals, hyphens", () => {
    const k = (s: string) => normalizeName(s).key;
    expect(k("Barbell Bench Press")).toBe(k("Bench Press (Barbell)"));
    expect(k("Pull-Ups")).toBe(k("Pull Up"));
    expect(k("Triceps Pushdowns")).toBe(k("Triceps Pushdown"));
    expect(k("DB Bench Press")).toBe(k("Bench Press (Dumbbell)"));
    expect(k("Smith Machine Squat")).toBe(k("Squat (Smith Machine)"));
    expect(k("Triceps Pushdown")).not.toBe(k("Triceps Pressdown"));
  });

  test("exact / ambiguous / none; never silently picks among equipment variants", () => {
    const names = ["Barbell Bench Press", "Bench Press", "Pull-Ups", "Triceps Pushdowns", "Lat Pulldown", "Hip Thruster 3000", "Plank", "Incline Dumbbell Press", "Back Squat"];
    const r = resolveAll(names, TEMPLATES, {}, ALIASES);
    const st = (n: string) => [r.get(n)!.state, r.get(n)!.choice?.kind === "template" ? (r.get(n)!.choice as { template: { title: string } }).template.title : undefined];
    expect(st("Barbell Bench Press")).toEqual(["exact", "Bench Press (Barbell)"]);
    expect(st("Bench Press")[0]).toBe("review");
    expect(st("Pull-Ups")).toEqual(["exact", "Pull Up"]);
    expect(st("Triceps Pushdowns")).toEqual(["exact", "Triceps Pushdown"]);
    expect(st("Lat Pulldown")[0]).toBe("review");
    expect(r.get("Hip Thruster 3000")!.state).toBe("none");
    expect(st("Plank")).toEqual(["exact", "Plank"]);
    expect(st("Incline Dumbbell Press")).toEqual(["exact", "Incline Dumbbell Press"]);
    expect(st("Back Squat")).toEqual(["high", "Squat (Barbell)"]);
  });

  test("saved choices win; stale saved ids are ignored", () => {
    const r = resolveAll(["Bench Press", "Plank"], TEMPLATES, { "Bench Press": { kind: "template", id: "99C1F2AD" }, Plank: { kind: "template", id: "GONE" } });
    expect((r.get("Bench Press")!.choice as { template: { title: string } }).template.title).toBe("Bench Press (Cable)");
    expect(r.get("Bench Press")!.state).toBe("saved");
    expect(r.get("Plank")!.state).toBe("exact");
  });

  test("alias never overrides an exact match; tie-break prefers barbell then dumbbell; skull crusher spelling", () => {
    const tpls = [T("a", "Hip Thrust", "reps_only"), T("b", "Hip Thrust (Barbell)"), T("c", "Deadlift (Band)"), T("d", "Deadlift (Dumbbell)"), T("e", "Deadlift (Barbell)"), T("f", "Skullcrusher (Barbell)"), T("g", "Skullcrusher (Dumbbell)")];
    const r = resolveAll(["Hip Thrust", "Deadlift", "Skull Crushers"], tpls, {}, { [normalizeName("Hip Thrust").key]: "Hip Thrust (Barbell)" });
    const title = (n: string) => (r.get(n)!.choice as { template: { title: string } }).template.title;
    expect([r.get("Hip Thrust")!.state, title("Hip Thrust")]).toEqual(["exact", "Hip Thrust"]);
    expect([r.get("Deadlift")!.state, title("Deadlift")]).toEqual(["review", "Deadlift (Barbell)"]);
    expect(title("Skull Crushers")).toBe("Skullcrusher (Barbell)");
    expect(r.get("Skull Crushers")!.state).toBe("review");
  });

  test("real Motra catalogue against real Hevy titles", () => {
    const titles = readText("hevy-titles.txt").trim().split("\n");
    const names = readText("motra-names.txt").trim().split("\n");
    const tpls = titles.map((t, i) => T(String(i), t));
    const r = resolveAll(names, tpls, {}, ALIASES);
    const pick = (n: string) => (r.get(n)!.choice as { template: { title: string } } | null)?.template.title;
    const auto = names.filter((n) => ["exact", "high"].includes(r.get(n)!.state)).length;
    expect(auto).toBeGreaterThanOrEqual(65);
    expect(pick("Machine Shoulder Press")).toBe("Seated Shoulder Press (Machine)"); // not "(Machine Plates)"
    expect(r.get("Machine Shoulder Press")!.state).toBe("high");
    expect(r.get("Machine Tricep Press")!.state).toBe("none"); // not "Leg Press (Machine)"
    expect(pick("Machine Fly (Pec Dec)")).toBe("Butterfly (Pec Deck)");
    expect(pick("Barbell Bench Press")).toBe("Bench Press (Barbell)");
    expect(r.get("Barbell Bench Press")!.state).toBe("exact");
    expect(r.get("Machine Hammer-Grip Row")!.state).toBe("review"); // judgement-call alias must be confirmed
  });
});

describe("payload", () => {
  test("units, timezone, empty sets, type-specific fields, notes", () => {
    const { workouts } = parseMotraCsv(FIXTURE);
    const { payload, warnings, stats } = buildWorkout(workouts[0], choicesFor(workouts, TEMPLATES), OPTS);
    const w = payload!.workout;
    expect(w.start_time).toBe("2025-03-10T22:30:00Z"); // 18:30 EDT (DST began 2025-03-09) = 22:30Z
    expect(w.end_time).toBe("2025-03-10T23:45:00Z");
    expect(stats.skippedEmpty).toBe(1);
    const bench = w.exercises[0];
    expect(bench.exercise_template_id).toBe("79D0BB3A");
    expect(bench.sets).toHaveLength(2);
    expect(bench.sets[0].weight_kg).toBe(61.235); // 135 lb
    expect(bench.sets[1].rpe).toBe(8);
    expect(bench.pinned_notes).toEqual([{ content: "Felt good, easy" }]);
    const pull = w.exercises.find((e) => e.exercise_template_id === "1B2B1E7C")!;
    expect(pull.sets[0].weight_kg).toBeNull();
    expect(pull.sets[0].reps).toBe(8);
    const plank = w.exercises.find((e) => e.exercise_template_id === "C6C9B8A0")!;
    expect(plank.sets[0].duration_seconds).toBe(60);
    expect(plank.sets[0].reps).toBeNull();
    const tm = w.exercises.find((e) => e.exercise_template_id === "243710DE")!;
    expect(tm.sets[0].distance_meters).toBe(3000);
    expect(warnings).toEqual([]);
  });

  test("missing end time is estimated and flagged; DST-aware offset", () => {
    const { workouts } = parseMotraCsv(FIXTURE);
    const r = buildWorkout(workouts[1], choicesFor(workouts, TEMPLATES), OPTS);
    expect(r.payload!.workout.start_time).toBe("2025-03-12T11:00:00Z");
    expect(r.payload!.workout.end_time > r.payload!.workout.start_time).toBe(true);
    expect(r.warnings.some((x) => /end time/.test(x))).toBe(true);
    expect(r.payload!.workout.exercises).toHaveLength(2); // "Hip Thruster 3000" skipped (unmapped)
  });

  test("warns when logged data cannot be stored on the chosen Hevy type", () => {
    const set: MotraSet = { weight: 10, reps: 5, time: 30, distance: null, rest: 0, rpe: null, type: "normal", note: "" };
    const w = { title: "x", startRaw: "2025-01-01 10:00:00", endRaw: "2025-01-01 11:00:00", preamble: [], exercises: [{ name: "Plank", muscles: "", sets: [set] }] };
    const r = buildWorkout(w, new Map([["Plank", { kind: "template" as const, template: TEMPLATES.find((t) => t.title === "Plank")! }]]), { ...OPTS, timezone: "UTC" });
    expect(r.warnings).toHaveLength(2);
  });

  test("negative (assistance) weight is kept as assistance on assisted types and warned about elsewhere", () => {
    const set: MotraSet = { weight: -50, reps: 8, time: 30, distance: null, rest: 0, rpe: null, type: "normal", note: "" };
    const w = { title: "x", startRaw: "2025-01-01 10:00:00", endRaw: "2025-01-01 11:00:00", preamble: [], exercises: [{ name: "Machine Assisted Pull-Up", muscles: "", sets: [set] }] };
    const o = { ...OPTS, timezone: "UTC" };
    const assisted = buildWorkout(w, new Map([["Machine Assisted Pull-Up", tpl("Pull Up (Assisted)", "bodyweight_assisted")]]), o);
    expect(assisted.payload!.workout.exercises[0].sets[0].weight_kg).toBeCloseTo(22.6796, 3);
    expect(assisted.warnings).toHaveLength(0);
    const plain = buildWorkout(w, new Map([["Machine Assisted Pull-Up", tpl("Lat Pulldown (Cable)")]]), o);
    expect(plain.payload!.workout.exercises[0].sets[0].weight_kg).toBeNull();
    expect(plain.warnings.some((x) => /negative/.test(x))).toBe(true);
  });

  test("workout with nothing importable yields no payload", () => {
    const { workouts } = parseMotraCsv(FIXTURE);
    expect(buildWorkout(workouts[1], new Map(), OPTS).payload).toBeNull();
  });

  test("infers exercise type from logged data", () => {
    const s = (o: Partial<MotraSet>): MotraSet => ({ weight: 0, reps: 0, time: 0, distance: 0, rest: 0, rpe: null, type: "normal", note: "", ...o });
    expect(inferExerciseType([s({ weight: 5, reps: 5 })])).toBe("weight_reps");
    expect(inferExerciseType([s({ reps: 5 })])).toBe("reps_only");
    expect(inferExerciseType([s({ time: 5 })])).toBe("duration");
    expect(inferExerciseType([s({ time: 5, distance: 100 })])).toBe("distance_duration");
  });

  test("muscle groups: Motra column -> Hevy enum", () => {
    expect(mapMuscles("quads, glutes")).toEqual(["quadriceps", "glutes"]);
    expect(mapMuscles("lowerBack")).toEqual(["lower_back"]);
    expect(mapMuscles("abs, obliques")).toEqual(["abdominals"]);
    expect(mapMuscles("shoulders, traps")).toEqual(["shoulders", "traps"]);
    expect(mapMuscles("")).toEqual([]);
  });
});

describe("time", () => {
  test("explicit offsets, fuzzy formats, UTC", () => {
    expect(toIso(stampToMs(parseStamp("2025-01-01T10:00:00Z"), "America/Chicago")!)).toBe("2025-01-01T10:00:00Z");
    expect(toIso(stampToMs(parseStamp("2025-01-01 10:00:00"), "UTC")!)).toBe("2025-01-01T10:00:00Z");
    expect(toIso(stampToMs(parseStamp("2025-07-01 10:00"), "Europe/London")!)).toBe("2025-07-01T09:00:00Z");
    expect(parseStamp("Jan 5, 2025 6:30 PM")).toMatchObject({ fuzzy: true });
    expect(parseStamp("garbage")).toBeNull();
  });
});

describe("xlsx (via read-excel-file)", () => {
  test("reads the Motra spreadsheet layout: units, note in column 9, muscles, blank-row separated titles", async () => {
    const { workouts, meta } = await parseXlsxBuffer(readBuffer("fixture.xlsx"));
    expect(meta.source).toBe("xlsx");
    expect(workouts).toHaveLength(2);
    expect(meta.weightUnit).toBe("lb");
    expect(meta.distanceUnit).toBe("ft");
    expect(meta.columnsFromHeader).toBe(true);
    expect(meta.columns!.note).toBe(8);
    expect(meta.columns!.muscles).toBe(7);
    expect(workouts[0].title).toBe("Monday Evening Workout - Push");
    expect(workouts[1].title).toBe("Wednesday Legs ⚡");
    const s = workouts[0].exercises[0].sets;
    expect(s[0].weight).toBe(100.5);
    expect(s[0].time).toBe(32); // 31.5s rounds
    expect(s[1].note).toBe('felt "heavy", & tough');
    expect(workouts[1].exercises[0].muscles).toBe("quads, glutes");
  });

  test("non-spreadsheet input fails cleanly", async () => {
    await expect(parseXlsxBuffer(new TextEncoder().encode("hello, not a zip at all........").buffer as ArrayBuffer)).rejects.toThrow();
  });

  test("durations on weight x reps sets are dropped silently; sets that become empty are skipped with a warning", async () => {
    const { workouts } = await parseXlsxBuffer(readBuffer("fixture.xlsx"));
    const choices = new Map([["Machine Seated Chest Press", tpl("Chest Press (Machine)")], ["Machine Tricep Extension", tpl("Triceps Extension (Machine)")], ["Machine Ab Crunch", tpl("Crunch (Machine)")]]);
    const o = { weightUnit: "lb" as const, distanceUnit: "ft" as const, timezone: "UTC", skipEmptySets: true };
    const r = buildWorkout(workouts[0], choices, o);
    expect(r.warnings).toEqual([]);
    expect(r.stats.skippedEmpty).toBe(1);
    expect(r.payload!.workout.exercises[0].sets[0].duration_seconds).toBeNull();
    expect(r.payload!.workout.exercises[0].sets[0].weight_kg).toBe(45.586); // 100.5 lb
    const hang = buildWorkout(workouts[1], new Map([["Dead Hang", tpl("Dead Hang", "reps_only")], ["Machine Leg Press", tpl("Leg Press (Machine)")]]), o);
    expect(hang.stats.unstorable).toBe(1);
    expect(hang.warnings.some((x) => /Dead Hang/.test(x))).toBe(true);
  });
});
