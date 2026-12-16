"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { createClient, HevyError, type HevyClient } from "@/lib/hevy";
import { ALIASES } from "@/lib/aliases";
import { prepareTemplates, resolveAll, search } from "@/lib/match";
import { buildWorkout, type BuildResult } from "@/lib/payload";
import { parseMotraFile } from "@/lib/readFile";
import { stampToMs, parseStamp, isValidTimezone } from "@/lib/time";
import { storage } from "@/lib/storage";
import type { Choice, CustomSpec, Options, ParsedMotra, Resolution, SavedMapping, Template } from "@/lib/types";

export type Conn =
  | { status: "idle" }
  | { status: "connecting"; detail: string }
  | { status: "ok"; name: string; templates: number; workouts: number }
  | { status: "error"; message: string };

export type RowStatus = { state: "idle" } | { state: "busy"; note?: string } | { state: "done" } | { state: "error"; message: string; unknown?: boolean };

const K_MAP = "m2h.mappings", K_IMP = "m2h.imported", K_KEY = "m2h.key";
const DUPE_WINDOW_MS = 2 * 60 * 1000;

export interface Row {
  index: number;
  build: BuildResult;
  startMs: number | null;
  dupe: "hevy" | "local" | null;
  status: RowStatus;
}

export function useImporter() {
  const [apiKey, setApiKey] = useState("");
  const [remember, setRemember] = useState(false);
  const [conn, setConn] = useState<Conn>({ status: "idle" });
  const [templates, setTemplates] = useState<Template[]>([]);
  const [existing, setExisting] = useState<number[]>([]);
  const [parsed, setParsed] = useState<ParsedMotra | null>(null);
  const [fileName, setFileName] = useState("");
  const [parseError, setParseError] = useState("");
  const [parsing, setParsing] = useState(false);
  const [opts, setOpts] = useState<Options>({ weightUnit: "lb", distanceUnit: "m", timezone: "UTC", skipEmptySets: true });
  const [overrides, setOverrides] = useState<Record<string, Choice>>({});
  const [saved, setSaved] = useState<Record<string, SavedMapping>>({});
  const [importedLocal, setImportedLocal] = useState<number[]>([]);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [statuses, setStatuses] = useState<Record<number, RowStatus>>({});
  const [log, setLog] = useState<string[]>([]);
  const [bulk, setBulk] = useState<{ done: number; total: number } | null>(null);
  const clientRef = useRef<HevyClient | null>(null);
  const stopRef = useRef(false);

  const addLog = useCallback((s: string) => setLog((l) => [...l.slice(-300), `${new Date().toLocaleTimeString()}  ${s}`]), []);

  // Restore persisted state after hydration. Reading localStorage during render would mismatch the static HTML.
  /* eslint-disable react-hooks/set-state-in-effect */
  useEffect(() => {
    setSaved(storage.get<Record<string, SavedMapping>>(K_MAP, {}));
    setImportedLocal(storage.get<number[]>(K_IMP, []));
    const k = storage.get<string>(K_KEY, "");
    if (k) { setApiKey(k); setRemember(true); }
    const tz = Intl.DateTimeFormat().resolvedOptions().timeZone;
    if (tz && isValidTimezone(tz)) setOpts((o) => ({ ...o, timezone: tz }));
  }, []);
  /* eslint-enable react-hooks/set-state-in-effect */

  const connect = useCallback(async () => {
    const key = apiKey.trim();
    if (!key) { setConn({ status: "error", message: "Enter your Hevy API key first." }); return; }
    setConn({ status: "connecting", detail: "Checking key…" });
    clientRef.current = null;
    try {
      const c = createClient(key, { onRetry: (ms) => addLog(`Rate limited; waiting ${Math.round(ms / 1000)}s…`) });
      const user = await c.getUserInfo();
      setConn({ status: "connecting", detail: `Hello ${user.name || user.username || "there"} — loading exercises…` });
      const tpls = await c.listTemplates((p, n, count) => setConn({ status: "connecting", detail: `Loading exercises (page ${p}/${n}, ${count})…` }));
      const wk = await c.listWorkouts((p, n, count) => setConn({ status: "connecting", detail: `Loading existing workouts (page ${p}/${n}, ${count})…` }));
      const starts = wk.map((w) => Date.parse(w.start_time)).filter((n) => !Number.isNaN(n));
      clientRef.current = c;
      setTemplates(tpls);
      setExisting(starts);
      if (remember) storage.set(K_KEY, key); else storage.del(K_KEY);
      setConn({ status: "ok", name: user.name || user.username || "Hevy user", templates: tpls.length, workouts: wk.length });
      addLog(`Connected: ${tpls.length} exercises, ${wk.length} existing workouts.`);
    } catch (e) {
      const msg = e instanceof Error ? e.message : String(e);
      setConn({ status: "error", message: msg });
      addLog(`Connect failed: ${msg}`);
    }
  }, [apiKey, remember, addLog]);

  const loadFile = useCallback(async (file: File) => {
    setParsing(true); setParseError(""); setFileName(file.name);
    try {
      const p = await parseMotraFile(file);
      if (!p.workouts.length) throw new Error("No workouts found in that file. Is it a Motra export?");
      setParsed(p);
      setOverrides({});
      setStatuses({});
      setSelected(new Set(p.workouts.map((_, i) => i)));
      setOpts((o) => ({ ...o, weightUnit: p.meta.weightUnit ?? o.weightUnit, distanceUnit: p.meta.distanceUnit ?? o.distanceUnit }));
      addLog(`Parsed ${file.name}: ${p.meta.workouts} workouts, ${p.meta.sets} sets.`);
    } catch (e) {
      setParsed(null);
      setParseError(e instanceof Error ? e.message : String(e));
    } finally { setParsing(false); }
  }, [addLog]);

  const names = useMemo(() => (parsed ? [...new Set(parsed.workouts.flatMap((w) => w.exercises.map((e) => e.name)))] : []), [parsed]);
  const muscles = useMemo(() => {
    const m = new Map<string, string>();
    parsed?.workouts.forEach((w) => w.exercises.forEach((e) => { if (e.muscles && !m.has(e.name)) m.set(e.name, e.muscles); }));
    return m;
  }, [parsed]);
  const prepared = useMemo(() => prepareTemplates(templates), [templates]);
  const auto = useMemo(() => resolveAll(names, templates, saved, ALIASES), [names, templates, saved]);

  const resolutions = useMemo(() => {
    const out = new Map<string, Resolution>();
    for (const [n, r] of auto) {
      const o = overrides[n];
      out.set(n, o ? { ...r, choice: o, state: o.kind === "skip" ? "skip" : o.kind === "create" ? "create" : "manual" } : r);
    }
    return out;
  }, [auto, overrides]);

  const needsAttention = useMemo(() => [...resolutions.values()].filter((r) => r.state === "review" || r.state === "none").map((r) => r.name), [resolutions]);

  const setChoice = useCallback((name: string, c: Choice) => {
    setOverrides((o) => ({ ...o, [name]: c }));
    setSaved((s) => {
      const next = { ...s };
      if (c.kind === "skip") next[name] = { kind: "skip" };
      else if (c.kind === "template") next[name] = { kind: "template", id: c.template.id, title: c.template.title };
      else delete next[name];
      storage.set(K_MAP, next);
      return next;
    });
  }, []);

  const acceptSuggestions = useCallback(() => {
    for (const r of resolutions.values()) if (r.state === "review" && r.choice) setChoice(r.name, r.choice);
  }, [resolutions, setChoice]);
  const skipUnmatched = useCallback(() => {
    for (const r of resolutions.values()) if (r.state === "none" || (r.state === "review" && !r.choice)) setChoice(r.name, { kind: "skip" });
  }, [resolutions, setChoice]);

  const exportChoices = useCallback(() => JSON.stringify(saved, null, 2), [saved]);
  const importChoices = useCallback((text: string) => {
    const j = JSON.parse(text) as Record<string, SavedMapping>;
    if (!j || typeof j !== "object") throw new Error("Not a choices file.");
    setOverrides({});
    setSaved(j); storage.set(K_MAP, j);
  }, []);

  const searchTemplates = useCallback((q: string) => search(q, prepared, 8), [prepared]);

  /** choices as buildWorkout wants them; 'create' choices become placeholder templates for preview. */
  const previewChoices = useMemo(() => {
    const m = new Map<string, Choice | null>();
    for (const [n, r] of resolutions) {
      const c = r.choice;
      if (c?.kind === "create") m.set(n, { kind: "template", template: { id: `new:${n}`, title: c.spec.title, type: c.spec.exercise_type, is_custom: true } });
      else m.set(n, c && (r.state === "review" || r.state === "none") ? null : c);
    }
    return m;
  }, [resolutions]);

  const rows: Row[] = useMemo(() => {
    if (!parsed) return [];
    return parsed.workouts.map((w, index) => {
      const build = buildWorkout(w, previewChoices, opts);
      const startMs = build.times?.startMs ?? stampToMs(parseStamp(w.startRaw), opts.timezone);
      let dupe: Row["dupe"] = null;
      if (startMs !== null) {
        if (importedLocal.some((t) => Math.abs(t - startMs) < DUPE_WINDOW_MS)) dupe = "local";
        else if (existing.some((t) => Math.abs(t - startMs) < DUPE_WINDOW_MS)) dupe = "hevy";
      }
      return { index, build, startMs, dupe, status: statuses[index] ?? { state: "idle" } };
    });
  }, [parsed, previewChoices, opts, importedLocal, existing, statuses]);

  const latest = useRef({ rows, resolutions, parsed, opts });
  useEffect(() => { latest.current = { rows, resolutions, parsed, opts }; });

  const setStatus = (i: number, s: RowStatus) => setStatuses((m) => ({ ...m, [i]: s }));

  const importOne = useCallback(async (i: number): Promise<"ok" | "fatal" | "failed"> => {
    const client = clientRef.current;
    const { parsed: p, resolutions: res, opts: o } = latest.current;
    if (!client || !p) return "fatal";
    const w = p.workouts[i];
    try {
      // create custom exercises this workout needs (once each; remembered afterwards)
      const choices = new Map<string, Choice | null>();
      for (const e of w.exercises) {
        const r = res.get(e.name);
        let c = r?.choice ?? null;
        if (r && (r.state === "review" || r.state === "none")) c = null;
        if (c?.kind === "create") {
          setStatus(i, { state: "busy", note: `Creating "${c.spec.title}"…` });
          const id = await client.createCustomExercise(c.spec);
          const t: Template = { id, title: c.spec.title, type: c.spec.exercise_type, is_custom: true };
          setTemplates((ts) => [...ts, t]);
          setChoice(e.name, { kind: "template", template: t });
          addLog(`Created custom exercise "${t.title}".`);
          c = { kind: "template", template: t };
        }
        choices.set(e.name, c);
      }
      const build = buildWorkout(w, choices, o);
      if (!build.payload) throw new HevyError(0, build.warnings[0] ?? "Nothing importable in this workout.");
      setStatus(i, { state: "busy", note: "Uploading…" });
      await client.createWorkout(build.payload);
      const ms = build.times!.startMs;
      setImportedLocal((l) => { const n = [...l, ms]; storage.set(K_IMP, n); return n; });
      setExisting((x) => [...x, ms]);
      setStatus(i, { state: "done" });
      addLog(`Imported "${w.title}" (${build.stats.sets} sets).`);
      return "ok";
    } catch (e) {
      const err = e as HevyError;
      const unknown = !!err.unknownOutcome;
      setStatus(i, { state: "error", message: err.message, unknown });
      addLog(`FAILED "${w.title}": ${err.message}${unknown ? " (may have been applied — check Hevy before retrying)" : ""}`);
      return unknown || err.status === 401 || err.status === 429 ? "fatal" : "failed";
    }
  }, [addLog, setChoice]);

  const importSelected = useCallback(async () => {
    const todo = [...selected].sort((a, b) => a - b).filter((i) => latest.current.rows[i]?.status.state !== "done" && latest.current.rows[i]?.build.payload);
    stopRef.current = false;
    setBulk({ done: 0, total: todo.length });
    for (let k = 0; k < todo.length; k++) {
      if (stopRef.current) break;
      const r = await importOne(todo[k]);
      setBulk({ done: k + 1, total: todo.length });
      if (r === "fatal") { addLog("Stopped: fix the problem above, then continue."); break; }
    }
    setBulk(null);
  }, [selected, importOne, addLog]);

  const stop = useCallback(() => { stopRef.current = true; }, []);

  const toggle = (i: number) => setSelected((s) => { const n = new Set(s); if (n.has(i)) n.delete(i); else n.add(i); return n; });

  return {
    apiKey, setApiKey, remember, setRemember, conn, connect, connected: conn.status === "ok",
    templates, parsed, fileName, parseError, parsing, loadFile, opts, setOpts,
    names, muscles, resolutions, needsAttention, setChoice, acceptSuggestions, skipUnmatched, exportChoices, importChoices, searchTemplates,
    rows, selected, setSelected, toggle, importOne, importSelected, stop, bulk, log, clearSaved: () => { setSaved({}); setOverrides({}); storage.del(K_MAP); },
  };
}

export type ImporterApi = ReturnType<typeof useImporter>;
export type { CustomSpec };
