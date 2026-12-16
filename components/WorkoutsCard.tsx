"use client";

import { Btn, Card, Pill, Spinner } from "./ui";
import type { ImporterApi } from "./useImporter";

export function WorkoutsCard({ api }: { api: ImporterApi }) {
  const { parsed, rows, selected } = api;
  if (!parsed) return null;
  const blocked = !api.connected || api.needsAttention.length > 0 || !!api.bulk;
  const why = !api.connected ? "Connect to Hevy first" : api.needsAttention.length ? `Resolve ${api.needsAttention.length} exercise match${api.needsAttention.length === 1 ? "" : "es"} first` : "";
  const sel = rows.filter((r) => selected.has(r.index) && r.build.payload && r.status.state !== "done");
  const fmt = (ms: number | null) => (ms === null ? "?" : new Date(ms).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short", timeZone: api.opts.timezone }));

  const download = () => {
    const payloads = rows.filter((r) => selected.has(r.index) && r.build.payload).map((r) => r.build.payload);
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([JSON.stringify(payloads, null, 2)], { type: "application/json" }));
    a.download = "hevy-payloads.json"; a.click();
  };
  const importAll = () => {
    if (confirm(`Import ${sel.length} workouts into Hevy?\n\nHevy's API has no delete endpoint, so you would have to remove them by hand in the app.`)) api.importSelected();
  };

  return (
    <Card step={4} title={`Workouts (${rows.length})`}
      right={<>
        <Btn onClick={() => api.setSelected(new Set(rows.map((r) => r.index)))}>Select all</Btn>
        <Btn onClick={() => api.setSelected(new Set())}>None</Btn>
        <Btn onClick={() => api.setSelected(new Set(rows.filter((r) => !r.dupe && r.status.state !== "done").map((r) => r.index)))}>Not yet in Hevy</Btn>
      </>}>
      <div className="mb-4 flex flex-wrap items-center gap-2">
        <Btn variant="primary" disabled={blocked || !sel.length} onClick={importAll} title={why}>Import {sel.length} selected</Btn>
        {api.bulk && <Btn variant="danger" onClick={api.stop}>Stop after current</Btn>}
        <Btn onClick={download}>Download payloads (dry run)</Btn>
        {why && <span className="text-sm text-amber-600">{why}</span>}
      </div>
      {api.bulk && (
        <div className="mb-4">
          <div className="h-2 overflow-hidden rounded-full bg-slate-200 dark:bg-slate-800"><div className="h-full bg-indigo-500 transition-all" style={{ width: `${(api.bulk.done / api.bulk.total) * 100}%` }} /></div>
          <p className="mt-1 text-xs text-slate-500">{api.bulk.done} / {api.bulk.total}</p>
        </div>
      )}
      <ul className="divide-y divide-slate-100 dark:divide-slate-800">
        {rows.map((r) => {
          const w = parsed.workouts[r.index];
          const st = r.status;
          const canImport = !blocked && !!r.build.payload && st.state !== "busy";
          return (
            <li key={r.index} className="flex flex-wrap items-start gap-3 py-3">
              <input type="checkbox" className="mt-1.5" checked={selected.has(r.index)} onChange={() => api.toggle(r.index)} aria-label={`Select ${w.title}`} />
              <div className="min-w-0 flex-1 basis-60">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="font-medium">{w.title || "Untitled workout"}</span>
                  {r.dupe && st.state !== "done" && <Pill tone="amber">already in Hevy?</Pill>}
                  {!r.build.payload && <Pill tone="red">nothing to import</Pill>}
                </div>
                <p className="text-xs text-slate-500">
                  {fmt(r.startMs)} · {w.exercises.length} exercises · {r.build.stats.sets} sets
                  {r.build.stats.skippedEmpty > 0 && ` · ${r.build.stats.skippedEmpty} empty skipped`}
                </p>
                {r.build.warnings.length > 0 && (
                  <details className="mt-1 text-xs text-amber-700 dark:text-amber-400">
                    <summary className="cursor-pointer">{r.build.warnings.length} warning{r.build.warnings.length === 1 ? "" : "s"}</summary>
                    <ul className="ml-4 list-disc">{r.build.warnings.map((x, i) => <li key={i}>{x}</li>)}</ul>
                  </details>
                )}
                {st.state === "error" && <p className="mt-1 text-xs text-rose-600">✗ {st.message}{st.unknown && " — it may have been created; check Hevy before retrying."}</p>}
                {st.state === "busy" && st.note && <p className="mt-1 text-xs text-slate-500">{st.note}</p>}
              </div>
              {st.state === "done" ? <Pill tone="green">✓ Imported</Pill> : (
                <Btn variant={st.state === "error" ? "danger" : "ghost"} disabled={!canImport} onClick={() => api.importOne(r.index)}>
                  {st.state === "busy" ? <><Spinner /> Importing…</> : st.state === "error" ? "Retry" : "Import"}
                </Btn>
              )}
            </li>
          );
        })}
      </ul>
    </Card>
  );
}
