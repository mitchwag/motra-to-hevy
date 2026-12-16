import fs from "node:fs";
import type { Choice, Options, Template } from "../lib/types";
import { resolveAll } from "../lib/match";
import { ALIASES } from "../lib/aliases";
import type { MotraWorkout } from "../lib/types";

export const T = (id: string, title: string, type = "weight_reps", is_custom = false): Template => ({ id, title, type, is_custom });

export const fixturePath = (name: string) => new URL(`./fixtures/${name}`, import.meta.url);
export const readText = (name: string) => fs.readFileSync(fixturePath(name), "utf8");
export function readBuffer(name: string): ArrayBuffer {
  const f = fs.readFileSync(fixturePath(name));
  return f.buffer.slice(f.byteOffset, f.byteOffset + f.byteLength) as ArrayBuffer;
}

export const OPTS: Options = { weightUnit: "lb", distanceUnit: "m", timezone: "America/New_York", skipEmptySets: true };

export const tpl = (title: string, type = "weight_reps"): Choice => ({ kind: "template", template: T(title, title, type) });

export function choicesFor(workouts: MotraWorkout[], templates: Template[]): Map<string, Choice | null> {
  const names = [...new Set(workouts.flatMap((w) => w.exercises.map((e) => e.name)))];
  const res = resolveAll(names, templates, {}, ALIASES);
  const m = new Map<string, Choice | null>();
  for (const [n, r] of res) m.set(n, r.choice ?? { kind: "skip" });
  return m;
}
