// Exercise-name matching: Motra name -> Hevy exercise template.
//
// Hevy writes "Bench Press (Barbell)"; other apps write "Barbell Bench Press", "BB bench", "Bench press". So we split a
// name into core words + equipment words, compare cores fuzzily, and compare equipment separately. Only a perfect
// normalised match is "exact"; a bare name with no equipment ("Lat Pulldown") that fits several Hevy variants is "review",
// never silently auto-picked.

import type { Candidate, Choice, MatchState, Resolution, SavedMapping, Template } from "./types";

const EQUIPMENT = new Set(["barbell", "dumbbell", "kettlebell", "cable", "machine", "smith", "band", "plate", "trapbar", "suspension"]);

const PHRASES: [RegExp, string][] = [
  [/smith[\s-]+machine/g, " smith "], [/ez[\s-]?bar/g, " ezbar "], [/(trap|hex)[\s-]+bar/g, " trapbar "],
  [/resistance[\s-]+bands?|banded/g, " band "],
  [/pull[\s-]?downs?/g, " pulldown "], [/push[\s-]?downs?/g, " pushdown "], [/press[\s-]?downs?/g, " pressdown "],
  [/pull[\s-]?ups?/g, " pullup "], [/chin[\s-]?ups?/g, " chinup "], [/push[\s-]?ups?/g, " pushup "],
  [/sit[\s-]?ups?/g, " situp "], [/step[\s-]?ups?/g, " stepup "], [/face[\s-]?pulls?/g, " facepull "],
  [/dead[\s-]?lifts?/g, " deadlift "], [/skull[\s-]?crushers?/g, " skullcrusher "],
  [/\brdl\b/g, " romanian deadlift "], [/\bohp\b/g, " overhead press "],
  [/\b(flys?|flyes?|flies)\b/g, " fly "], [/\bdb\b|\bdumb-?bells?\b|\bdumbells?\b/g, " dumbbell "],
  [/\bbb\b|\bbarbells?\b/g, " barbell "], [/\bkb\b|\bkettle-?bells?\b/g, " kettlebell "],
  [/\bcables\b/g, " cable "], [/\blever\b|\bselectorized\b|\bmachines\b/g, " machine "], [/\bbands\b/g, " band "],
];
const STOP = new Set(["the", "with", "a", "of", "and", "on"]);

const stem = (t: string) => (t.length > 3 && t.endsWith("s") && !/(ss|us|is)$/.test(t) ? t.slice(0, -1) : t);

export interface NormName { core: string[]; equip: Set<string>; key: string }

export function normalizeName(name: string): NormName {
  let s = (name || "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/&/g, " and ");
  for (const [re, to] of PHRASES) s = s.replace(re, to);
  const tokens = s.replace(/[^a-z0-9]+/g, " ").split(" ").filter((t) => t && !STOP.has(t)).map(stem);
  const equip = new Set(tokens.filter((t) => EQUIPMENT.has(t)));
  const core = tokens.filter((t) => !EQUIPMENT.has(t));
  return { core, equip, key: [...tokens].sort().join(" ") };
}

function lev(a: string, b: string) {
  const m = a.length, n = b.length;
  let prev = Array.from({ length: n + 1 }, (_, j) => j);
  for (let i = 1; i <= m; i++) {
    const cur = [i];
    for (let j = 1; j <= n; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[n];
}
const sim = (a: string, b: string) => 1 - lev(a, b) / Math.max(a.length, b.length);

function coreScore(A: string[], B: string[]) {
  if (!A.length || !B.length) return 0;
  const used = new Set<number>();
  let sum = 0;
  for (const t of A) {
    let best = 0, bi = -1;
    B.forEach((u, i) => {
      if (used.has(i)) return;
      const v = t === u ? 1 : t.length >= 5 && u.length >= 5 && sim(t, u) >= 0.8 ? 0.75 : 0;
      if (v > best) { best = v; bi = i; }
    });
    if (bi >= 0) { used.add(bi); sum += best; }
  }
  return (2 * sum) / (A.length + B.length);
}

export function score(a: NormName, b: NormName): number {
  if (a.key === b.key) return 1;
  const core = coreScore(a.core, b.core);
  let eq: number, disjoint = false;
  if (!a.equip.size && !b.equip.size) eq = 1;
  else if (!a.equip.size) eq = 0.6; // Motra name gave no equipment: can't tell which Hevy variant
  else if (!b.equip.size) eq = 0.8;
  else if ([...a.equip].some((e) => b.equip.has(e))) eq = 1;
  else { eq = 0; disjoint = true; }
  let total = 0.78 * core + 0.22 * eq;
  if (disjoint) total = Math.min(total, 0.7);
  return Math.min(total, 0.99); // only an identical normalised name may score 1 ('exact')
}

export interface Prepared { t: Template; n: NormName }
export const prepareTemplates = (templates: Template[]): Prepared[] => templates.map((t) => ({ t, n: normalizeName(t.title) }));

// When several equipment variants tie (Motra said "Deadlift", Hevy has Barbell/Dumbbell/Band), prefer the common one.
// This only decides the pre-selection; such ties are always flagged 'review'.
const PREF = ["barbell", "dumbbell", "cable", "machine", "smith", "kettlebell"];
const pref = (n: NormName) => (n.equip.size ? Math.min(...[...n.equip].map((e) => { const i = PREF.indexOf(e); return i < 0 ? 9 : i; })) : 0.5);

export function rankCandidates(name: string, prepared: Prepared[], limit = 6): Candidate[] {
  const q = normalizeName(name);
  const scored = prepared.map(({ t, n }) => ({ template: t, score: score(q, n), pref: pref(n) }));
  scored.sort((x, y) => y.score - x.score || (y.template.is_custom ? 1 : 0) - (x.template.is_custom ? 1 : 0) || x.pref - y.pref);
  return scored.slice(0, limit);
}

export type AliasEntry = string | { title: string; approx?: boolean };
export type AliasMap = Record<string, AliasEntry>;

function aliasTarget(a: AliasEntry | undefined, byTitle: Map<string, Template>) {
  if (!a) return null;
  const title = typeof a === "string" ? a : a.title;
  const template = byTitle.get(title.toLowerCase());
  return template ? { template, approx: typeof a === "object" && !!a.approx } : null;
}

/**
 * Resolve every distinct Motra name.
 * state: 'saved' (previous choice), 'exact', 'high' (clear winner), 'review' (tie / weak / judgement call), 'none'.
 */
export function resolveAll(
  names: string[], templates: Template[], saved: Record<string, SavedMapping> = {}, aliases: AliasMap = {},
): Map<string, Resolution> {
  const prepared = prepareTemplates(templates);
  const byId = new Map(templates.map((t) => [t.id, t]));
  const byTitle = new Map(templates.map((t) => [t.title.toLowerCase(), t]));
  const out = new Map<string, Resolution>();
  for (const name of names) {
    const candidates = rankCandidates(name, prepared);
    const sv = saved[name];
    let choice: Choice | null = null;
    let state: MatchState = "none";
    const alias = aliasTarget(aliases[normalizeName(name).key], byTitle);
    if (sv && sv.kind === "skip") { choice = sv; state = "saved"; }
    else if (sv && sv.kind === "template" && byId.has(sv.id)) { choice = { kind: "template", template: byId.get(sv.id)! }; state = "saved"; }
    else if (!(candidates[0] && candidates[0].score === 1) && alias) {
      choice = { kind: "template", template: alias.template }; state = alias.approx ? "review" : "high";
    } else if (candidates.length) {
      const [top, second] = candidates;
      const margin = top.score - (second ? second.score : 0);
      if (top.score === 1 && margin > 0) { choice = { kind: "template", template: top.template }; state = "exact"; }
      else if (top.score === 1) { choice = { kind: "template", template: top.template }; state = "review"; } // duplicate titles
      else if (top.score >= 0.85 && margin >= 0.05) { choice = { kind: "template", template: top.template }; state = "high"; }
      else if (top.score >= 0.65) { choice = { kind: "template", template: top.template }; state = "review"; }
    }
    out.set(name, { name, state, choice, candidates });
  }
  return out;
}

export function search(query: string, prepared: Prepared[], limit = 8): Candidate[] {
  return rankCandidates(query, prepared, limit).filter((c) => c.score > 0.2);
}
