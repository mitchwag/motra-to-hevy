"use client";

import { useState } from "react";
import { Btn, Card, Pill } from "./ui";
import type { ImporterApi } from "./useImporter";
import type { Candidate, CustomSpec, MatchState, MotraSet } from "@/lib/types";
import { EQUIPMENT_CATEGORIES, EXERCISE_TYPES, MUSCLE_GROUPS, inferEquipment, inferExerciseType, mapMuscles } from "@/lib/payload";

const STATE: Record<MatchState, { label: string; tone: "green" | "blue" | "amber" | "red" | "slate" | "violet" }> = {
  exact: { label: "exact", tone: "green" }, high: { label: "likely", tone: "blue" }, review: { label: "check", tone: "amber" },
  none: { label: "no match", tone: "red" }, saved: { label: "remembered", tone: "violet" }, manual: { label: "chosen", tone: "violet" },
  skip: { label: "skipped", tone: "slate" }, create: { label: "new custom", tone: "violet" },
};

export function MappingCard({ api }: { api: ImporterApi }) {
  const [onlyAttention, setOnlyAttention] = useState(true);
  const [openName, setOpenName] = useState<string | null>(null);
  const all = [...api.resolutions.values()];
  const shown = onlyAttention ? all.filter((r) => r.state === "review" || r.state === "none") : all;
  const pending = api.needsAttention.length;

  return (
    <Card step={3} title="Match exercises" done={pending === 0 && api.connected}
      right={<>
        <label className="flex items-center gap-1.5 text-sm"><input type="checkbox" checked={onlyAttention} onChange={(e) => setOnlyAttention(e.target.checked)} /> only needing attention</label>
      </>}>
      {!api.connected ? (
        <p className="text-sm text-slate-500">Connect to Hevy first — matching runs against your Hevy exercise library.</p>
      ) : (
        <>
          <p className="mb-3 text-sm text-slate-600 dark:text-slate-400">
            {all.length} exercises in this export. {pending ? <b className="text-amber-600">{pending} need a decision before you can import.</b> : <b className="text-emerald-600">All matched.</b>}{" "}
            Equipment variants (Barbell vs Dumbbell) are never auto-picked when ambiguous.
          </p>
          <div className="mb-3 flex flex-wrap gap-2">
            <Btn onClick={api.acceptSuggestions} disabled={!all.some((r) => r.state === "review" && r.choice)}>Accept all suggestions</Btn>
            <Btn onClick={api.skipUnmatched} disabled={!pending}>Skip all unmatched</Btn>
            <Btn onClick={() => { const b = new Blob([api.exportChoices()], { type: "application/json" }); const a = document.createElement("a"); a.href = URL.createObjectURL(b); a.download = "motra-hevy-choices.json"; a.click(); }}>Export choices</Btn>
            <label className="inline-flex cursor-pointer items-center rounded-lg border border-slate-300 px-3 py-1.5 text-sm font-medium hover:bg-slate-50 dark:border-slate-700 dark:hover:bg-slate-800">
              Import choices
              <input type="file" accept="application/json,.json" className="hidden" onChange={async (e) => { const f = e.target.files?.[0]; if (f) { try { api.importChoices(await f.text()); } catch (err) { alert((err as Error).message); } } e.target.value = ""; }} />
            </label>
          </div>
          <ul className="divide-y divide-slate-100 dark:divide-slate-800">
            {shown.map((r) => {
              const st = STATE[r.state];
              const title = r.choice?.kind === "template" ? r.choice.template.title : r.choice?.kind === "create" ? `＋ ${r.choice.spec.title}` : r.choice?.kind === "skip" ? "—" : "";
              return (
                <li key={r.name} className="py-2.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="min-w-0 flex-1 basis-48 font-medium">{r.name}</span>
                    <span className="text-slate-400">→</span>
                    <span className="min-w-0 flex-1 basis-48 text-sm text-slate-600 dark:text-slate-300">{title || <i className="text-slate-400">nothing selected</i>}</span>
                    <Pill tone={st.tone}>{st.label}</Pill>
                    <Btn onClick={() => setOpenName(openName === r.name ? null : r.name)}>{openName === r.name ? "Close" : "Change"}</Btn>
                  </div>
                  {openName === r.name && <Picker api={api} name={r.name} candidates={r.candidates} close={() => setOpenName(null)} />}
                </li>
              );
            })}
            {!shown.length && <li className="py-4 text-sm text-slate-500">Nothing needs attention. Untick the filter above to review every match.</li>}
          </ul>
        </>
      )}
    </Card>
  );
}

function Picker({ api, name, candidates, close }: { api: ImporterApi; name: string; candidates: Candidate[]; close: () => void }) {
  const [q, setQ] = useState("");
  const [creating, setCreating] = useState(false);
  const list = q.trim() ? api.searchTemplates(q) : candidates;
  const pick = (c: Candidate) => { api.setChoice(name, { kind: "template", template: c.template }); close(); };
  return (
    <div className="mt-2 rounded-xl bg-slate-50 p-3 dark:bg-slate-950">
      {!creating ? (
        <>
          <input type="text" className="mb-2 w-full" placeholder="Search your Hevy exercises…" value={q} onChange={(e) => setQ(e.target.value)} autoFocus />
          <ul className="mb-2 space-y-1">
            {list.map((c) => (
              <li key={c.template.id}>
                <button type="button" onClick={() => pick(c)} className="flex w-full items-center justify-between rounded-lg px-2 py-1.5 text-left text-sm hover:bg-indigo-50 dark:hover:bg-indigo-950">
                  <span>{c.template.title}{c.template.is_custom && <span className="ml-2 text-xs text-slate-400">custom</span>}</span>
                  <span className="text-xs text-slate-400">{Math.round(c.score * 100)}%</span>
                </button>
              </li>
            ))}
            {!list.length && <li className="px-2 py-1 text-sm text-slate-500">No candidates.</li>}
          </ul>
          <div className="flex gap-2">
            <Btn onClick={() => setCreating(true)}>Create custom exercise…</Btn>
            <Btn onClick={() => { api.setChoice(name, { kind: "skip" }); close(); }}>Skip this exercise</Btn>
          </div>
        </>
      ) : (
        <CreateForm api={api} name={name} done={close} cancel={() => setCreating(false)} />
      )}
    </div>
  );
}

function CreateForm({ api, name, done, cancel }: { api: ImporterApi; name: string; done: () => void; cancel: () => void }) {
  const sets: MotraSet[] = api.parsed?.workouts.flatMap((w) => w.exercises.filter((e) => e.name === name).flatMap((e) => e.sets)) ?? [];
  const m = mapMuscles(api.muscles.get(name));
  const [spec, setSpec] = useState<CustomSpec>({
    title: name, exercise_type: inferExerciseType(sets), equipment_category: inferEquipment(name),
    muscle_group: m[0] ?? "other", other_muscles: m.slice(1),
  });
  const set = <K extends keyof CustomSpec>(k: K, v: CustomSpec[K]) => setSpec((s) => ({ ...s, [k]: v }));
  const sel = (label: string, k: "exercise_type" | "equipment_category" | "muscle_group", opts: string[]) => (
    <label className="text-sm">{label}
      <select className="mt-1 w-full" value={spec[k]} onChange={(e) => set(k, e.target.value)}>{opts.map((o) => <option key={o}>{o}</option>)}</select>
    </label>
  );
  return (
    <div className="grid gap-3 sm:grid-cols-2">
      <label className="text-sm sm:col-span-2">Title<input type="text" className="mt-1 w-full" value={spec.title} onChange={(e) => set("title", e.target.value)} /></label>
      {sel("Type", "exercise_type", EXERCISE_TYPES)}
      {sel("Equipment", "equipment_category", EQUIPMENT_CATEGORIES)}
      {sel("Primary muscle", "muscle_group", MUSCLE_GROUPS)}
      <div className="flex items-end gap-2 sm:col-span-2">
        <Btn variant="primary" disabled={!spec.title.trim()} onClick={() => { api.setChoice(name, { kind: "create", spec: { ...spec, title: spec.title.trim() } }); done(); }}>Use this custom exercise</Btn>
        <Btn onClick={cancel}>Back</Btn>
        <span className="text-xs text-slate-500">Created in Hevy when its first workout is imported.</span>
      </div>
    </div>
  );
}
