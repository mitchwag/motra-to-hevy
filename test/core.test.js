import test from 'node:test';
import assert from 'node:assert/strict';
import { FIXTURE } from './fixture.js';
import { parseMotra } from '../site/js/motra.js';
import { parseCSV } from '../site/js/csv.js';
import { normalizeName, resolveAll } from '../site/js/match.js';
import { ALIASES } from '../site/js/aliases.js';
import { buildWorkout, inferExerciseType } from '../site/js/payload.js';
import { parseStamp, stampToMs, toIso } from '../site/js/time.js';

// Hevy titles as returned by the real API (sampled via search), plus a few I'm confident exist.
const T = (id, title, type = 'weight_reps', is_custom = false) => ({ id, title, type, is_custom });
const TEMPLATES = [
  T('79D0BB3A', 'Bench Press (Barbell)'), T('99C1F2AD', 'Bench Press (Cable)'), T('3601968B', 'Bench Press (Dumbbell)'),
  T('0FBF7195', 'Bench Press (Smith Machine)'), T('INCDB', 'Incline Bench Press (Dumbbell)'), T('INCDP', 'Incline Dumbbell Press'),
  T('93A552C6', 'Triceps Pushdown'), T('CDC472B1', 'Triceps Pressdown'), T('94B7239B', 'Triceps Rope Pushdown'),
  T('1B2B1E7C', 'Pull Up', 'reps_only'), T('2C37EC5E', 'Pull Up (Assisted)', 'bodyweight_assisted'), T('56808FD2', 'Pull Up (Band)', 'bodyweight_assisted'),
  T('C6C9B8A0', 'Plank', 'duration'), T('243710DE', 'Treadmill', 'distance_duration'),
  T('SQ', 'Squat (Barbell)'), T('SQD', 'Squat (Dumbbell)'),
  T('6A6C31A5', 'Lat Pulldown (Cable)'), T('473CF5B8', 'Lat Pulldown (Machine)'), T('D2FE7B2E', 'Lat Pulldown (Band)'),
  T('2EE45F81', 'Single Arm Lat Pulldown'), T('7B8D84E8', 'Overhead Press (Barbell)'),
];

test('csv: quotes, CRLF, BOM, semicolons', () => {
  assert.deepEqual(parseCSV('﻿a,"b,c","d""e"\r\nx,y,z').rows, [['a', 'b,c', 'd"e'], ['x', 'y', 'z']]);
  assert.equal(parseCSV('a;b;c\n1;2;3').delimiter, ';');
});

test('parser: structure, units, titles, notes, empty-set preserved for later filtering', () => {
  const { workouts, meta } = parseMotra(FIXTURE);
  assert.equal(workouts.length, 2);
  assert.equal(meta.weightUnit, 'lb');
  assert.equal(meta.distanceUnit, 'm');
  assert.equal(meta.columnsFromHeader, true);
  assert.equal(workouts[0].title, 'Push Day');
  assert.equal(workouts[1].title, 'Leg Day');
  assert.equal(workouts[0].endRaw, '2025-03-10 19:45:00');
  assert.equal(workouts[1].endRaw, '');
  const bench = workouts[0].exercises[0];
  assert.equal(bench.name, 'Barbell Bench Press');
  assert.equal(bench.sets.length, 3);
  assert.equal(bench.sets[0].note, 'Felt good, easy');
  assert.equal(bench.sets[1].rpe, 8);
  assert.deepEqual(workouts[0].preamble.length, 1); // "Total Volume" row kept for diagnostics only
});

test('parser: CRLF and positional fallback without a recognisable header', () => {
  const txt = 'Day\r\nWorkout Start,2025-01-01 10:00:00\r\nAll Sets\r\nExercise,A,B,C,D,E,F,G\r\nSquat,100,5,0,0,60,,hi\r\n';
  const { workouts, meta } = parseMotra(txt);
  assert.equal(meta.columnsFromHeader, false);
  assert.equal(workouts[0].exercises[0].sets[0].weight, 100);
  assert.equal(workouts[0].exercises[0].sets[0].note, 'hi');
});

test('parser: mm:ss durations and decimal commas', () => {
  const txt = 'W\nWorkout Start,2025-01-01 10:00:00\nAll Sets\nExercise,Weight (kg),Reps,Time,Distance (km),Rest\nRun,0,0,20:30,"5,2",0\n';
  const s = parseMotra(txt).workouts[0].exercises[0].sets[0];
  assert.equal(s.time, 1230);
  assert.equal(s.distance, 5.2);
});

test('normalize: reorderings, plurals, hyphens', () => {
  const k = (s) => normalizeName(s).key;
  assert.equal(k('Barbell Bench Press'), k('Bench Press (Barbell)'));
  assert.equal(k('Pull-Ups'), k('Pull Up'));
  assert.equal(k('Triceps Pushdowns'), k('Triceps Pushdown'));
  assert.equal(k('DB Bench Press'), k('Bench Press (Dumbbell)'));
  assert.equal(k('Smith Machine Squat'), k('Squat (Smith Machine)'));
  assert.notEqual(k('Triceps Pushdown'), k('Triceps Pressdown'));
});

test('matching: exact / ambiguous / none, never silently picks among equipment variants', () => {
  const names = ['Barbell Bench Press', 'Bench Press', 'Pull-Ups', 'Triceps Pushdowns', 'Lat Pulldown', 'Hip Thruster 3000', 'Plank', 'Incline Dumbbell Press', 'Back Squat'];
  const r = resolveAll(names, TEMPLATES, {}, ALIASES);
  const st = (n) => [r.get(n).state, r.get(n).choice?.template.title];
  assert.deepEqual(st('Barbell Bench Press'), ['exact', 'Bench Press (Barbell)']);
  assert.equal(st('Bench Press')[0], 'review');         // 4 equipment variants tie
  assert.deepEqual(st('Pull-Ups'), ['exact', 'Pull Up']);
  assert.deepEqual(st('Triceps Pushdowns'), ['exact', 'Triceps Pushdown']);
  assert.equal(st('Lat Pulldown')[0], 'review');
  assert.equal(r.get('Hip Thruster 3000').state, 'none');
  assert.deepEqual(st('Plank'), ['exact', 'Plank']);
  assert.deepEqual(st('Incline Dumbbell Press'), ['exact', 'Incline Dumbbell Press']);
  assert.deepEqual(st('Back Squat'), ['high', 'Squat (Barbell)']); // alias
});

test('matching: saved choices win, stale saved ids are ignored', () => {
  const r = resolveAll(['Bench Press', 'Plank'], TEMPLATES, { 'Bench Press': { kind: 'template', id: '99C1F2AD' }, Plank: { kind: 'template', id: 'GONE' } });
  assert.equal(r.get('Bench Press').choice.template.title, 'Bench Press (Cable)');
  assert.equal(r.get('Bench Press').state, 'saved');
  assert.equal(r.get('Plank').state, 'exact');
});

const OPTS = { weightUnit: 'lb', distanceUnit: 'm', timezone: 'America/New_York', skipEmptySets: true };
function choicesFor(workouts) {
  const names = [...new Set(workouts.flatMap((w) => w.exercises.map((e) => e.name)))];
  const res = resolveAll(names, TEMPLATES, {}, ALIASES);
  const m = new Map();
  for (const [n, r] of res) m.set(n, r.choice ?? { kind: 'skip' });
  return m;
}

test('payload: units, timezone, empty sets, type-specific fields, notes', () => {
  const { workouts } = parseMotra(FIXTURE);
  const { payload, warnings, stats } = buildWorkout(workouts[0], choicesFor(workouts), OPTS);
  const w = payload.workout;
  assert.equal(w.start_time, '2025-03-10T22:30:00Z');   // 18:30 EDT (DST began 2025-03-09) = 22:30Z
  assert.equal(w.end_time, '2025-03-10T23:45:00Z');
  assert.equal(stats.skippedEmpty, 1);
  const bench = w.exercises[0];
  assert.equal(bench.exercise_template_id, '79D0BB3A');
  assert.equal(bench.sets.length, 2);
  assert.equal(bench.sets[0].weight_kg, 61.235);       // 135 lb
  assert.equal(bench.sets[1].rpe, 8);
  assert.deepEqual(bench.pinned_notes, [{ content: 'Felt good, easy' }]);
  const pull = w.exercises.find((e) => e.exercise_template_id === '1B2B1E7C');
  assert.equal(pull.sets[0].weight_kg, null);          // 0 => null, reps_only
  assert.equal(pull.sets[0].reps, 8);
  const plank = w.exercises.find((e) => e.exercise_template_id === 'C6C9B8A0');
  assert.equal(plank.sets[0].duration_seconds, 60);
  assert.equal(plank.sets[0].reps, null);
  const tm = w.exercises.find((e) => e.exercise_template_id === '243710DE');
  assert.equal(tm.sets[0].distance_meters, 3000);
  assert.deepEqual(warnings, []);
});

test('payload: missing end time is estimated and flagged; DST-aware offset', () => {
  const { workouts } = parseMotra(FIXTURE);
  const r = buildWorkout(workouts[1], choicesFor(workouts), OPTS);
  assert.equal(r.payload.workout.start_time, '2025-03-12T11:00:00Z');
  assert.ok(r.payload.workout.end_time > r.payload.workout.start_time);
  assert.ok(r.warnings.some((x) => /end time/.test(x)));
  assert.equal(r.payload.workout.exercises.length, 2); // "Hip Thruster 3000" skipped (unmapped)
});

test('payload: warns when logged data cannot be stored on the chosen Hevy type', () => {
  const w = { title: 'x', startRaw: '2025-01-01 10:00:00', endRaw: '2025-01-01 11:00:00', exercises: [{ name: 'Plank', sets: [{ weight: 10, reps: 5, time: 30, distance: null, rest: 0, rpe: null, type: 'normal', note: '' }] }] };
  const r = buildWorkout(w, new Map([['Plank', { kind: 'template', template: TEMPLATES.find((t) => t.title === 'Plank') }]]), { ...OPTS, timezone: 'UTC' });
  assert.equal(r.warnings.length, 2);
});

test('payload: workout with nothing importable yields no payload', () => {
  const { workouts } = parseMotra(FIXTURE);
  const r = buildWorkout(workouts[1], new Map(), OPTS);
  assert.equal(r.payload, null);
});

test('time: explicit offsets, fuzzy formats, UTC', () => {
  assert.equal(toIso(stampToMs(parseStamp('2025-01-01T10:00:00Z'), 'America/Chicago')), '2025-01-01T10:00:00Z');
  assert.equal(toIso(stampToMs(parseStamp('2025-01-01 10:00:00'), 'UTC')), '2025-01-01T10:00:00Z');
  assert.equal(toIso(stampToMs(parseStamp('2025-07-01 10:00'), 'Europe/London')), '2025-07-01T09:00:00Z');
  assert.equal(parseStamp('Jan 5, 2025 6:30 PM').fuzzy, true);
  assert.equal(parseStamp('garbage'), null);
});

test('infer exercise type from logged data', () => {
  const s = (o) => ({ weight: 0, reps: 0, time: 0, distance: 0, ...o });
  assert.equal(inferExerciseType([s({ weight: 5, reps: 5 })]), 'weight_reps');
  assert.equal(inferExerciseType([s({ reps: 5 })]), 'reps_only');
  assert.equal(inferExerciseType([s({ time: 5 })]), 'duration');
  assert.equal(inferExerciseType([s({ time: 5, distance: 100 })]), 'distance_duration');
});

test('matching: alias never overrides an exact match; tie-break prefers barbell then dumbbell; skull crusher spelling', () => {
  const tpls = [T('a', 'Hip Thrust', 'reps_only'), T('b', 'Hip Thrust (Barbell)'), T('c', 'Deadlift (Band)'), T('d', 'Deadlift (Dumbbell)'), T('e', 'Deadlift (Barbell)'), T('f', 'Skullcrusher (Barbell)'), T('g', 'Skullcrusher (Dumbbell)')];
  const r = resolveAll(['Hip Thrust', 'Deadlift', 'Skull Crushers'], tpls, {}, { [normalizeName('Hip Thrust').key]: 'Hip Thrust (Barbell)' });
  assert.deepEqual([r.get('Hip Thrust').state, r.get('Hip Thrust').choice.template.title], ['exact', 'Hip Thrust']);
  assert.deepEqual([r.get('Deadlift').state, r.get('Deadlift').choice.template.title], ['review', 'Deadlift (Barbell)']);
  assert.equal(r.get('Skull Crushers').choice.template.title, 'Skullcrusher (Barbell)');
  assert.equal(r.get('Skull Crushers').state, 'review');
});

// ---- real-export regressions ----
import fs from 'node:fs';
import { readXlsxRows, isZip } from '../site/js/xlsx.js';
import { parseMotraRows } from '../site/js/motra.js';
import { mapMuscles } from '../site/js/payload.js';

const read = (p) => { const f = fs.readFileSync(new URL(p, import.meta.url)); return f.buffer.slice(f.byteOffset, f.byteOffset + f.byteLength); };

test('xlsx: reads the Motra spreadsheet layout (shared strings, numbers, escapes, blank rows)', async () => {
  const buf = read('./fixture.xlsx');
  assert.ok(isZip(buf));
  const { workouts, meta } = parseMotraRows(await readXlsxRows(buf), { source: 'xlsx' });
  assert.equal(meta.source, 'xlsx');
  assert.equal(workouts.length, 2);
  assert.equal(meta.weightUnit, 'lb');
  assert.equal(meta.distanceUnit, 'ft');
  assert.equal(meta.columnsFromHeader, true);
  assert.equal(meta.columns.note, 8);          // note is column 9 in the real export, not 8 as in the CSV layout
  assert.equal(meta.columns.muscles, 7);
  assert.equal(workouts[0].title, 'Monday Evening Workout - Push');
  assert.equal(workouts[1].title, 'Wednesday Legs ⚡');   // second title follows a blank row, non-ASCII preserved
  const s = workouts[0].exercises[0].sets;
  assert.equal(s[0].weight, 100.5);
  assert.equal(s[0].time, 32);                  // 31.5s rounds
  assert.equal(s[1].note, 'felt "heavy", & tough');
  assert.equal(workouts[0].exercises[0].muscles, 'chest');
  assert.equal(workouts[1].exercises[0].muscles, 'quads, glutes');
});

test('xlsx: garbage and non-zip input fail cleanly', async () => {
  await assert.rejects(readXlsxRows(new TextEncoder().encode('hello world, not a zip at all........').buffer), /zip|valid/i);
});

test('payload from the xlsx: per-set durations on weight x reps sets are dropped silently', async () => {
  const { workouts } = parseMotraRows(await readXlsxRows(read('./fixture.xlsx')), { source: 'xlsx' });
  const tpl = (title, type = 'weight_reps') => ({ kind: 'template', template: { id: title, title, type } });
  const choices = new Map([['Machine Seated Chest Press', tpl('Chest Press (Machine)')], ['Machine Tricep Extension', tpl('Triceps Extension (Machine)')], ['Machine Ab Crunch', tpl('Crunch (Machine)')]]);
  const r = buildWorkout(workouts[0], choices, { weightUnit: 'lb', distanceUnit: 'ft', timezone: 'UTC', skipEmptySets: true });
  assert.deepEqual(r.warnings, []);                       // no "duration can't be stored" noise
  assert.equal(r.stats.skippedEmpty, 1);                  // the all-zero Ab Crunch set
  assert.equal(r.payload.workout.exercises[0].sets[0].duration_seconds, null);
  assert.equal(r.payload.workout.exercises[0].sets[0].weight_kg, 45.586);    // 100.5 lb
  // a time-only set on a reps-only exercise would be empty once Hevy drops the time -> skipped with a warning
  const hang = buildWorkout(workouts[1], new Map([['Dead Hang', tpl('Dead Hang', 'reps_only')], ['Machine Leg Press', tpl('Leg Press (Machine)')]]), { weightUnit: 'lb', distanceUnit: 'ft', timezone: 'UTC', skipEmptySets: true });
  assert.equal(hang.stats.unstorable, 1);
  assert.ok(hang.warnings.some((x) => /Dead Hang/.test(x)));
});

test('muscle groups: Motra column -> Hevy enum', () => {
  assert.deepEqual(mapMuscles('quads, glutes'), ['quadriceps', 'glutes']);
  assert.deepEqual(mapMuscles('lowerBack'), ['lower_back']);
  assert.deepEqual(mapMuscles('abs, obliques'), ['abdominals']);
  assert.deepEqual(mapMuscles('shoulders, traps'), ['shoulders', 'traps']);
  assert.deepEqual(mapMuscles(''), []);
});

test('matching: real Motra catalogue against real Hevy titles', () => {
  const titles = fs.readFileSync(new URL('./hevy-titles.txt', import.meta.url), 'utf8').trim().split('\n');
  const names = fs.readFileSync(new URL('./motra-names.txt', import.meta.url), 'utf8').trim().split('\n');
  const tpls = titles.map((t, i) => ({ id: String(i), title: t, type: 'weight_reps', is_custom: false }));
  const r = resolveAll(names, tpls, {}, ALIASES);
  const pick = (n) => r.get(n).choice?.template.title;
  const auto = names.filter((n) => ['exact', 'high'].includes(r.get(n).state)).length;
  assert.ok(auto >= 65, `expected >=65/88 auto-resolved, got ${auto}`);
  assert.equal(pick('Machine Shoulder Press'), 'Seated Shoulder Press (Machine)'); // not "(Machine Plates)"
  assert.equal(r.get('Machine Shoulder Press').state, 'high');
  assert.equal(r.get('Machine Tricep Press').state, 'none');                        // not "Leg Press (Machine)"
  assert.equal(pick('Machine Fly (Pec Dec)'), 'Butterfly (Pec Deck)');
  assert.equal(pick('Barbell Bench Press'), 'Bench Press (Barbell)');
  assert.equal(r.get('Barbell Bench Press').state, 'exact');
  assert.equal(r.get('Machine Hammer-Grip Row').state, 'review');                   // judgement-call alias must be confirmed
  for (const n of names) if (r.get(n).state === 'exact') assert.equal(r.get(n).choice.template.title.length > 0, true);
});
