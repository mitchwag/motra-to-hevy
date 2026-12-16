"use client";

import { useCallback, useEffect, useMemo } from "react";
import { useDropzone } from "react-dropzone";
import { Btn, Card, Pill, Spinner } from "./ui";
import { MappingCard } from "./MappingCard";
import { WorkoutsCard } from "./WorkoutsCard";
import { useImporter } from "./useImporter";
import type { DistanceUnit } from "@/lib/types";

export function Importer() {
  const api = useImporter();
  const { conn } = api;

  const onDrop = useCallback((files: File[]) => { if (files[0]) api.loadFile(files[0]); }, [api.loadFile]); // eslint-disable-line react-hooks/exhaustive-deps
  // No `accept` filter: a rejected file would be silently ignored. parseMotraFile reports a clear error instead.
  const dz = useDropzone({ onDrop, noClick: true, noKeyboard: true, multiple: false });

  // Dropping a file outside any dropzone would make the browser navigate to it; stop that everywhere.
  useEffect(() => {
    const stop = (e: DragEvent) => e.preventDefault();
    window.addEventListener("dragover", stop); window.addEventListener("drop", stop);
    return () => { window.removeEventListener("dragover", stop); window.removeEventListener("drop", stop); };
  }, []);

  const zones = useMemo(() => {
    try { return (Intl as unknown as { supportedValuesOf(k: string): string[] }).supportedValuesOf("timeZone"); } catch { return ["UTC"]; }
  }, []);

  const pill = conn.status === "ok" ? <Pill tone="green">● Connected: {conn.name}</Pill>
    : conn.status === "connecting" ? <Pill tone="blue"><Spinner /> Connecting…</Pill>
    : conn.status === "error" ? <Pill tone="red">✗ Not connected</Pill> : <Pill>○ Not connected</Pill>;

  const p = api.parsed;
  return (
    <div {...dz.getRootProps()} className="relative min-h-screen outline-none">
      <input {...dz.getInputProps()} data-testid="file-input" />
      {dz.isDragActive && (
        <div className="pointer-events-none fixed inset-0 z-50 flex items-center justify-center bg-indigo-600/80 text-2xl font-semibold text-white backdrop-blur-sm">
          Drop your Motra export (.xlsx or .csv)
        </div>
      )}
      <main className="mx-auto max-w-4xl space-y-5 px-4 py-8">
        <header className="flex flex-wrap items-center gap-3">
          <h1 className="text-2xl font-bold tracking-tight">Motra → Hevy</h1>
          <div className="ml-auto">{pill}</div>
        </header>
        <p className="text-sm text-slate-600 dark:text-slate-400">
          Everything runs in your browser. Your API key and workout file go nowhere except <code className="font-mono">api.hevyapp.com</code>. Needs Hevy Pro for API access.
        </p>

        <Card step={1} title="Connect to Hevy" done={conn.status === "ok"}>
          <form className="flex flex-wrap items-center gap-2" onSubmit={(e) => { e.preventDefault(); api.connect(); }}>
            <input type="password" autoComplete="off" className="min-w-0 flex-1 basis-64" placeholder="Hevy API key" value={api.apiKey} onChange={(e) => api.setApiKey(e.target.value)} />
            <Btn variant="primary" type="submit" disabled={conn.status === "connecting"}>
              {conn.status === "connecting" ? <><Spinner /> Connecting…</> : conn.status === "ok" ? "Reconnect" : "Connect"}
            </Btn>
          </form>
          <label className="mt-2 flex items-center gap-2 text-sm text-slate-600 dark:text-slate-400">
            <input type="checkbox" checked={api.remember} onChange={(e) => api.setRemember(e.target.checked)} /> Remember key in this browser
          </label>
          <p className="mt-1 text-xs text-slate-500">Get a key at hevy.com → Settings → Developer.</p>
          <div aria-live="polite" className="mt-3 text-sm">
            {conn.status === "connecting" && <p className="flex items-center gap-2 text-sky-700 dark:text-sky-300"><Spinner /> {conn.detail}</p>}
            {conn.status === "error" && <p className="rounded-lg bg-rose-50 px-3 py-2 text-rose-700 dark:bg-rose-950 dark:text-rose-300">✗ {conn.message}</p>}
            {conn.status === "ok" && <p className="rounded-lg bg-emerald-50 px-3 py-2 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300">✓ Connected as <b>{conn.name}</b> · {conn.templates} exercises · {conn.workouts} existing workouts</p>}
          </div>
        </Card>

        <Card step={2} title="Motra export" done={!!p}>
          <div className={`rounded-xl border-2 border-dashed p-8 text-center transition ${dz.isDragActive ? "border-indigo-500 bg-indigo-50 dark:bg-indigo-950" : "border-slate-300 dark:border-slate-700"}`}>
            <p className="font-medium">Drag your <code className="font-mono">.xlsx</code> or <code className="font-mono">.csv</code> anywhere on this page</p>
            <p className="my-1 text-sm text-slate-500">or</p>
            <Btn variant="primary" onClick={dz.open}>Choose file…</Btn>
          </div>
          <div aria-live="polite" className="mt-3 text-sm">
            {api.parsing && <p className="flex items-center gap-2"><Spinner /> Reading {api.fileName}…</p>}
            {api.parseError && <p className="rounded-lg bg-rose-50 px-3 py-2 text-rose-700 dark:bg-rose-950 dark:text-rose-300">✗ {api.parseError}</p>}
            {p && !api.parsing && (
              <p className="rounded-lg bg-emerald-50 px-3 py-2 text-emerald-800 dark:bg-emerald-950 dark:text-emerald-300">
                ✓ <b>{api.fileName}</b>: {p.meta.workouts} workouts, {p.meta.sets} sets · units {p.meta.weightUnit ?? "?"} / {p.meta.distanceUnit ?? "?"}
                {p.meta.ignoredRows > 0 && ` · ${p.meta.ignoredRows} rows ignored`}
              </p>
            )}
          </div>
          {p && (
            <div className="mt-4 grid gap-3 sm:grid-cols-4">
              <label className="text-sm">Weight unit
                <select className="mt-1 w-full" value={api.opts.weightUnit} onChange={(e) => api.setOpts({ ...api.opts, weightUnit: e.target.value as "kg" | "lb" })}><option>lb</option><option>kg</option></select>
              </label>
              <label className="text-sm">Distance unit
                <select className="mt-1 w-full" value={api.opts.distanceUnit} onChange={(e) => api.setOpts({ ...api.opts, distanceUnit: e.target.value as DistanceUnit })}>{["m", "km", "mi", "yd", "ft"].map((u) => <option key={u}>{u}</option>)}</select>
              </label>
              <label className="text-sm sm:col-span-2">Timezone of the timestamps
                <input type="text" list="tzs" className="mt-1 w-full" value={api.opts.timezone} onChange={(e) => api.setOpts({ ...api.opts, timezone: e.target.value })} />
                <datalist id="tzs">{zones.map((z) => <option key={z} value={z} />)}</datalist>
              </label>
              <label className="flex items-center gap-2 text-sm sm:col-span-4"><input type="checkbox" checked={api.opts.skipEmptySets} onChange={(e) => api.setOpts({ ...api.opts, skipEmptySets: e.target.checked })} /> Skip sets with no weight, reps, time or distance</label>
              <p className="text-xs text-slate-500 sm:col-span-4">Motra timestamps carry no timezone, so they&apos;re interpreted in the zone above (DST-aware).</p>
            </div>
          )}
        </Card>

        {p && <MappingCard api={api} />}
        {p && <WorkoutsCard api={api} />}

        {api.log.length > 0 && (
          <Card title="Log">
            <pre className="max-h-64 overflow-auto rounded-lg bg-slate-100 p-3 font-mono text-xs dark:bg-slate-950">{api.log.join("\n")}</pre>
          </Card>
        )}
      </main>
    </div>
  );
}
