import { parseMotra, parseMotraRows } from './motra.js';
import { readXlsxRows, isZip } from './xlsx.js';
import { createClient, HevyError } from './hevy.js';
import { prepareTemplates, resolveAll, search } from './match.js';
import { ALIASES } from './aliases.js';
import { buildWorkout, inferExerciseType, inferEquipment, mapMuscles, EQUIPMENT_CATEGORIES, MUSCLE_GROUPS, EXERCISE_TYPES } from './payload.js';
import { isValidTimezone, parseStamp, stampToMs, toIso } from './time.js';

const $ = (id) => document.getElementById(id);
const store = {
  get(k, d) { try { const v = localStorage.getItem(k); return v === null ? d : JSON.parse(v); } catch { return d; } },
  set(k, v) { try { localStorage.setItem(k, JSON.stringify(v)); } catch { /* storage unavailable */ } },
  del(k) { try { localStorage.removeItem(k); } catch { /* ignore */ } },
};
function h(tag, props = {}, ...kids) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'class') e.className = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (v === true) e.setAttribute(k, '');
    else if (v !== false && v != null) e.setAttribute(k, v);
  }
  for (const kid of kids.flat()) if (kid != null && kid !== false) e.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  return e;
}
const setStatus = (el, text, kind = '') => { el.textContent = text; el.className = `status ${kind}`; };
const fmtDate = (ms) => new Date(ms).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' });

const S = {
  client: null, templates: [], prepared: [], existing: [], parsed: null,
  res: null, choices: new Map(), states: new Map(), usage: new Map(),
  open: new Set(), selected: new Set(), saved: store.get('m2h.mappings', {}), imported: new Set(store.get('m2h.imported', [])),
  opts: { weightUnit: 'kg', distanceUnit: 'm', timezone: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC', skipEmptySets: true },
  busy: false, mapFilter: false, rowStatus: new Map(),
};

/* ---------------- 1. connect ---------------- */
$('apikey').value = store.get('m2h.key', '');
$('remember').checked = !!$('apikey').value;

function setConnected(me) {
  const card = $('s-connect');
  card.classList.add('done');
  $('n1').textContent = '✓';
  $('connect').textContent = 'Reconnect';
  $('conn-banner').hidden = false;
  $('conn-banner').textContent = `✓ Connected${me?.name ? ` as ${me.name}` : ''}${me?.is_pro === false ? ' (no Hevy Pro: writes may be refused)' : ''} · ${S.templates.length.toLocaleString()} exercises in your library · ${S.existing.length.toLocaleString()} existing workouts checked for duplicates`;
  $('conn-badge').textContent = `● Connected${me?.name ? `: ${me.name}` : ''}`;
  $('conn-badge').className = 'badge ok';
}
function setDisconnected() {
  $('s-connect').classList.remove('done');
  $('n1').textContent = '1';
  $('connect').textContent = 'Connect';
  $('conn-banner').hidden = true;
  $('conn-badge').textContent = '○ Not connected';
  $('conn-badge').className = 'badge';
}

$('connect').addEventListener('click', async () => {
  const key = $('apikey').value.trim();
  const st = $('connect-status');
  if (!key) return setStatus(st, 'Enter your API key.', 'err');
  if ($('remember').checked) store.set('m2h.key', key); else store.del('m2h.key');
  $('connect').disabled = true; $('connect').textContent = 'Connecting…';
  setDisconnected(); $('connect').disabled = true; $('connect').textContent = 'Connecting…';
  $('conn-badge').textContent = '… Connecting'; $('conn-badge').className = 'badge busy';
  try {
    S.client = createClient(key, { onRetry: (ms) => setStatus(st, `Rate limited, waiting ${Math.round(ms / 1000)}s…`) });
    setStatus(st, 'Checking key…', 'busy');
    const me = await S.client.getUserInfo();
    setStatus(st, `Key accepted${me?.name ? ` (${me.name})` : ''}. Loading your exercise library…`, 'busy');
    S.templates = await S.client.listTemplates((p, n, c) => setStatus(st, `Loading exercise library… page ${p}/${n} (${c} so far)`, 'busy'));
    S.prepared = prepareTemplates(S.templates);
    setStatus(st, `${S.templates.length} exercises loaded. Checking existing workouts (for duplicate detection)…`, 'busy');
    const ws = await S.client.listWorkouts((p, n, c) => setStatus(st, `Loading existing workouts… page ${p}/${n} (${c} so far)`, 'busy'));
    S.existing = ws.map((w) => Date.parse(w.start_time)).filter(Number.isFinite);
    setStatus(st, '', '');
    setConnected(me);
    if (S.parsed) proceed(); else $('s-file').scrollIntoView({ behavior: 'smooth', block: 'center' });
  } catch (e) {
    S.client = null;
    setDisconnected();
    setStatus(st, `✗ ${e instanceof HevyError ? e.message : `Failed: ${e.message}`}`, 'err');
  } finally { $('connect').disabled = false; }
});

window.addEventListener('unhandledrejection', (e) => setStatus($('file-status'), `Unexpected error: ${e.reason?.message || e.reason}`, 'err'));

/* ---------------- 2. file ---------------- */
const drop = $('drop');
['dragenter', 'dragover'].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.add('over'); }));
['dragleave', 'drop'].forEach((ev) => drop.addEventListener(ev, (e) => { e.preventDefault(); drop.classList.remove('over'); }));
drop.addEventListener('drop', (e) => { if (e.dataTransfer.files[0]) loadFile(e.dataTransfer.files[0]); });
$('file').addEventListener('change', (e) => { if (e.target.files[0]) loadFile(e.target.files[0]); });

async function loadFile(file) {
  const st = $('file-status');
  setStatus(st, `Reading ${file.name}…`, 'busy');
  try {
    const buf = await file.arrayBuffer();
    let parsed;
    if (isZip(buf) || /\.xlsx$/i.test(file.name)) {
      if (!isZip(buf)) throw new Error('That does not look like a valid .xlsx file.');
      parsed = parseMotraRows(await readXlsxRows(buf), { source: 'xlsx' });
    } else if (/\.xls$/i.test(file.name)) {
      throw new Error('Old .xls files are not supported. Re-export as .xlsx or .csv.');
    } else parsed = parseMotra(new TextDecoder('utf-8').decode(buf));
    renderDiag(parsed, file.name);
    if (!parsed.workouts.length) {
      S.parsed = null;
      $('diag').open = true;
      return setStatus(st, 'No workouts found. This does not look like the Motra block format ("Workout Start" / "All Sets"). Details below.', 'err');
    }
    S.parsed = parsed; S.rowStatus.clear();
    const { meta } = parsed;
    setStatus(st, `✓ ${file.name}: ${meta.workouts} workouts, ${meta.sets} sets${S.client ? '' : '. Connect to Hevy (step 1) to continue.'}`, 'ok');
    S.opts.weightUnit = meta.weightUnit || 'kg';
    S.opts.distanceUnit = meta.distanceUnit || 'm';
    $('o-weight').value = S.opts.weightUnit;
    $('o-dist').value = S.opts.distanceUnit;
    $('o-weight-note').textContent = meta.weightUnit ? 'detected from the header' : "couldn't detect from the header: please confirm!";
    $('o-weight-note').className = `note ${meta.weightUnit ? '' : 'warn'}`;
    proceed();
  } catch (e) { S.parsed = null; setStatus(st, `✗ Could not read file: ${e.message}`, 'err'); }
}

function renderDiag({ meta, workouts }, name) {
  const d = $('diag');
  d.hidden = false;
  const kv = (k, v) => h('div', {}, h('b', {}, `${k}: `), String(v));
  $('diag-body').replaceChildren(
    kv('File', `${name} (${meta.source})`), meta.delimiter ? kv('Delimiter', JSON.stringify(meta.delimiter)) : null, kv('Workouts', meta.workouts), kv('Sets', meta.sets),
    kv('Workouts without sets (dropped)', meta.emptyWorkouts), kv('Rows outside any workout (ignored)', meta.ignoredRows),
    kv('Set-table header', meta.header ? meta.header.join(' | ') : '(none found)'),
    kv('Columns', meta.columns ? JSON.stringify(meta.columns) + (meta.columnsFromHeader ? ' (from header)' : ' (positional guess)') : '-'),
    kv('Units', `weight=${meta.weightUnit || '?'}, distance=${meta.distanceUnit || '?'}`),
    h('div', {}, h('b', {}, 'First lines:')), h('pre', {}, meta.firstLines.join('\n')),
  );
}

/* ---------------- 3. options ---------------- */
const tzList = $('tzlist');
for (const z of ['UTC', ...(Intl.supportedValuesOf ? Intl.supportedValuesOf('timeZone') : [])]) tzList.append(h('option', { value: z }));
$('o-tz').value = S.opts.timezone;
$('o-tz-note').textContent = '(your browser\'s zone, change if you exported on a different one)';
$('o-weight').addEventListener('change', (e) => { S.opts.weightUnit = e.target.value; refresh(); });
$('o-dist').addEventListener('change', (e) => { S.opts.distanceUnit = e.target.value; refresh(); });
$('o-empty').addEventListener('change', (e) => { S.opts.skipEmptySets = e.target.checked; refresh(); });
$('o-tz').addEventListener('change', (e) => {
  const v = e.target.value.trim();
  if (!isValidTimezone(v)) { e.target.value = S.opts.timezone; return; }
  S.opts.timezone = v; refresh();
});

/* ---------------- flow ---------------- */
function proceed() {
  if (!S.client || !S.parsed) return;
  $('s-options').hidden = false; $('s-map').hidden = false; $('s-workouts').hidden = false;
  recompute();
  S.selected = new Set(buildAll().filter((x) => x.selectable && !x.dupe).map((x) => x.idx));
  refresh();
}

function recompute() {
  const stats = new Map();
  for (const w of S.parsed.workouts) for (const ex of w.exercises) {
    const u = stats.get(ex.name) || { sets: [], workouts: 0, muscles: ex.muscles || '' };
    u.sets.push(...ex.sets); u.workouts++; u.muscles ||= ex.muscles || ''; stats.set(ex.name, u);
  }
  S.usage = stats;
  S.res = resolveAll([...stats.keys()], S.templates, S.saved, ALIASES);
  S.choices = new Map(); S.states = new Map();
  for (const [n, r] of S.res) { S.choices.set(n, r.choice); S.states.set(n, r.choice ? r.state : 'none'); }
}

function refresh() {
  if (!S.parsed) return;
  const first = S.parsed.workouts[0];
  const ms = stampToMs(parseStamp(first.startRaw), S.opts.timezone);
  $('time-sample').textContent = ms === null ? `Couldn't parse "${first.startRaw}".` : `Example: "${first.startRaw}" → ${toIso(ms)} (${S.opts.timezone})`;
  renderMap(); renderWorkouts();
}

/* ---------------- 4. mapping ---------------- */
const NEEDS = new Set(['none', 'review']);
const CHIP = { exact: 'exact match', high: 'likely', review: 'check', none: 'no match', saved: 'remembered', manual: 'chosen', skip: 'skipped', create: 'new custom' };

function setChoice(name, choice) {
  S.choices.set(name, choice);
  S.states.set(name, choice.kind === 'skip' ? 'skip' : choice.kind === 'create' ? 'create' : 'manual');
  if (choice.kind === 'template') S.saved[name] = { kind: 'template', id: choice.template.id, title: choice.template.title };
  else if (choice.kind === 'skip') S.saved[name] = { kind: 'skip' };
  else delete S.saved[name];
  store.set('m2h.mappings', S.saved);
  S.open.delete(name);
  renderMap(); renderWorkouts();
}

const choiceLabel = (c) => !c ? 'Choose…' : c.kind === 'skip' ? 'Skip this exercise' : c.kind === 'create' ? `Create “${c.spec.title}” in Hevy` : c.template.title + (c.template.is_custom ? ' (custom)' : '');
const needsCount = () => [...S.states.values()].filter((s) => NEEDS.has(s)).length;

function renderMap() {
  const names = [...S.usage.keys()].sort((a, b) => (NEEDS.has(S.states.get(b)) - NEEDS.has(S.states.get(a))) || a.localeCompare(b));
  const need = needsCount();
  $('map-summary').textContent = `${names.length} exercises · ${need ? `${need} need attention` : 'all matched'}`;
  $('map-summary').className = need ? 'tag warn' : 'tag ok';
  const list = $('map-list');
  list.replaceChildren(...names.filter((n) => !S.mapFilter || NEEDS.has(S.states.get(n))).map(mapRow));
}

function mapRow(name) {
  const st = S.states.get(name), choice = S.choices.get(name), u = S.usage.get(name);
  const open = S.open.has(name);
  return h('div', { class: 'mrow' },
    h('div', { class: 'mhead' },
      h('div', { class: 'mname' }, name, h('div', { class: 'mmeta' }, `${u.sets.length} set${u.sets.length > 1 ? 's' : ''} in ${u.workouts} workout${u.workouts > 1 ? 's' : ''}`)),
      h('span', { class: 'arrow' }, '→'),
      h('button', { class: 'mchoice', onclick: () => { open ? S.open.delete(name) : S.open.add(name); renderMap(); } }, choiceLabel(choice)),
      h('span', { class: `chip ${st}` }, CHIP[st] || st)),
    open ? picker(name) : null);
}

function picker(name) {
  const cands = S.res.get(name).candidates;
  const results = h('div', { class: 'picker-results' });
  const tplBtn = (t, score) => h('button', { onclick: () => setChoice(name, { kind: 'template', template: t }) },
    t.title + (t.is_custom ? ' (custom)' : ''), score !== undefined ? h('span', { class: 'sc' }, `${Math.round(score * 100)}%`) : null,
    h('span', { class: 'tag' }, ` ${t.type}`));
  results.append(...cands.filter((c) => c.score > 0.3).map((c) => tplBtn(c.template, c.score)));
  const input = h('input', { type: 'text', placeholder: 'Search all Hevy exercises…', oninput: (e) => {
    const q = e.target.value.trim();
    results.replaceChildren(...(q ? search(q, S.prepared, 10) : cands.filter((c) => c.score > 0.3)).map((c) => tplBtn(c.template, c.score)));
  } });
  return h('div', { class: 'picker' }, input, results, customForm(name),
    h('button', { onclick: () => setChoice(name, { kind: 'skip' }) }, 'Skip this exercise (don\'t import its sets)'));
}

function customForm(name) {
  const sets = S.usage.get(name).sets;
  const sel = (opts, v) => { const s = h('select', {}, opts.map((o) => h('option', { value: o }, o.replace(/_/g, ' ')))); s.value = v; return s; };
  const title = h('input', { type: 'text', value: name, 'aria-label': 'Custom exercise title' });
  const type = sel(EXERCISE_TYPES, inferExerciseType(sets));
  const equip = sel(EQUIPMENT_CATEGORIES, inferEquipment(name));
  const mm = mapMuscles(S.usage.get(name).muscles);
  const muscle = sel(MUSCLE_GROUPS, mm[0] || 'other');
  return h('details', {}, h('summary', {}, 'Create as a new custom exercise in Hevy…'),
    h('div', { class: 'create' }, title, type, equip, muscle,
      h('button', { onclick: () => setChoice(name, { kind: 'create', spec: { title: title.value.trim() || name, exercise_type: type.value, equipment_category: equip.value, muscle_group: muscle.value, other_muscles: mm.filter((m) => m !== muscle.value) } }) }, 'Use this')),
    h('div', { class: 'note' }, 'Created when you import. Fields: title, type, equipment, muscle group. Muscle groups are pre-filled from the muscle column in your export.'));
}

$('map-only-review').addEventListener('change', (e) => { S.mapFilter = e.target.checked; renderMap(); });
$('map-accept').addEventListener('click', () => {
  for (const [n, st] of S.states) { const c = S.choices.get(n); if (st === 'review' && c) setChoiceQuiet(n, c); }
  store.set('m2h.mappings', S.saved); renderMap(); renderWorkouts();
});
function setChoiceQuiet(name, c) {
  S.states.set(name, 'manual');
  if (c.kind === 'template') S.saved[name] = { kind: 'template', id: c.template.id, title: c.template.title };
}
$('map-skip').addEventListener('click', () => {
  for (const [n, st] of S.states) if (st === 'none') { S.choices.set(n, { kind: 'skip' }); S.states.set(n, 'skip'); S.saved[n] = { kind: 'skip' }; }
  store.set('m2h.mappings', S.saved); renderMap(); renderWorkouts();
});
$('map-export').addEventListener('click', () => download('motra-hevy-mappings.json', { version: 1, mappings: S.saved }));
$('map-import').addEventListener('change', async (e) => {
  try {
    const j = JSON.parse(await e.target.files[0].text());
    if (j.mappings && typeof j.mappings === 'object') { Object.assign(S.saved, j.mappings); store.set('m2h.mappings', S.saved); recompute(); refresh(); }
  } catch { alert('Not a valid mappings file.'); }
  e.target.value = '';
});

function download(name, obj) {
  const a = h('a', { href: URL.createObjectURL(new Blob([JSON.stringify(obj, null, 2)], { type: 'application/json' })), download: name });
  document.body.append(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
}

/* ---------------- 5. workouts ---------------- */
function previewChoices() {
  const m = new Map();
  for (const [n, c] of S.choices) {
    if (c && c.kind === 'create') m.set(n, { kind: 'template', template: { id: '(new)', title: c.spec.title, type: c.spec.exercise_type } });
    else m.set(n, c);
  }
  return m;
}

function buildAll() {
  const choices = previewChoices();
  return S.parsed.workouts.map((w, idx) => {
    const result = buildWorkout(w, choices, S.opts);
    const startMs = result.times?.startMs;
    const startIso = startMs !== undefined ? toIso(startMs) : null;
    const dupe = startMs !== undefined && (S.imported.has(startIso) || S.existing.some((e) => Math.abs(e - startMs) < 120000));
    return { idx, w, result, startMs, startIso, dupe, selectable: !!result.payload };
  });
}

function renderWorkouts() {
  const items = buildAll();
  S.selected = new Set([...S.selected].filter((i) => items[i]?.selectable));
  const need = needsCount();
  const list = $('wk-list');
  list.replaceChildren(...items.map((x) => {
    const cb = h('input', { type: 'checkbox', disabled: !x.selectable || S.busy, onchange: (e) => { e.target.checked ? S.selected.add(x.idx) : S.selected.delete(x.idx); updateSummary(items); } });
    cb.checked = S.selected.has(x.idx);
    const sets = x.result.stats?.sets ?? 0;
    const rs = S.rowStatus.get(x.idx);
    const done = rs?.ok;
    const btn = h('button', { class: 'wbtn', disabled: !x.selectable || S.busy || need > 0 || done, title: need ? 'Resolve exercise matches first' : '', onclick: () => importOne(x.idx) },
      done ? 'Imported ✓' : rs ? 'Retry' : 'Import');
    return h('div', { class: 'w' }, cb,
      h('span', { class: 't' }, x.w.title || 'Workout', ' ', h('span', { class: 'tag' }, x.startMs !== undefined ? fmtDate(x.startMs) : x.w.startRaw)),
      h('span', { class: 'tag' }, x.selectable ? `${x.result.payload.workout.exercises.length} exercises · ${sets} sets` : 'nothing to import'),
      done ? h('span', { class: 'tag ok' }, 'imported') : x.dupe ? h('span', { class: 'tag warn' }, 'already in Hevy?') : null,
      rs && !rs.ok ? h('span', { class: 'tag bad' }, `failed: ${rs.msg}`) : null,
      btn,
      x.result.warnings.length ? h('div', { class: 'warnlist' }, x.result.warnings.map((m) => h('div', {}, '⚠ ', m))) : null);
  }));
  updateSummary(items);
}

function updateSummary(items) {
  const need = needsCount();
  const sel = items.filter((x) => S.selected.has(x.idx));
  const sets = sel.reduce((a, x) => a + x.result.stats.sets, 0);
  const dupes = items.filter((x) => x.dupe).length;
  $('wk-summary').textContent = `${sel.length}/${items.length} selected · ${sets} sets${dupes ? ` · ${dupes} look already imported (unchecked)` : ''}${items.length > 1000 ? ' · Hevy allows 1000 new workouts per 24h' : ''}`;
  const btn = $('import');
  btn.disabled = S.busy || !sel.length || need > 0;
  btn.textContent = need ? `Resolve ${need} exercise${need > 1 ? 's' : ''} first` : `Import ${sel.length} workout${sel.length === 1 ? '' : 's'}`;
}

$('wk-all').addEventListener('click', () => { S.selected = new Set(buildAll().filter((x) => x.selectable).map((x) => x.idx)); renderWorkouts(); });
$('wk-none').addEventListener('click', () => { S.selected.clear(); renderWorkouts(); });
$('wk-newest').addEventListener('click', () => {
  const ok = buildAll().filter((x) => x.selectable && x.startMs !== undefined).sort((a, b) => b.startMs - a.startMs);
  S.selected = new Set(ok.length ? [ok[0].idx] : []); renderWorkouts();
});
$('wk-json').addEventListener('click', () => {
  const items = buildAll().filter((x) => x.selectable && (S.selected.size ? S.selected.has(x.idx) : true));
  download('hevy-payloads.json', items.map((x) => x.result.payload));
});

/* ---------------- import ---------------- */
const log = (m) => { const el = $('log'); el.textContent += `${m}\n`; el.scrollTop = el.scrollHeight; };

/** Create any not-yet-existing custom exercises used by the given workouts. */
async function ensureCustoms(workouts) {
  const need = new Map();
  for (const w of workouts) for (const ex of w.exercises) { const c = S.choices.get(ex.name); if (c?.kind === 'create') need.set(ex.name, c); }
  for (const [name, c] of need) {
    log(`Creating custom exercise “${c.spec.title}”…`);
    const id = await S.client.createCustomExercise(c.spec);
    const template = { id, title: c.spec.title, type: c.spec.exercise_type, is_custom: true };
    S.templates.push(template); S.prepared = prepareTemplates(S.templates);
    S.choices.set(name, { kind: 'template', template }); S.states.set(name, 'manual');
    S.saved[name] = { kind: 'template', id, title: template.title };
    store.set('m2h.mappings', S.saved);
  }
}

/** POST one workout. Returns 'ok' | 'failed' | 'stop' (stop = don't continue a batch). */
async function postWorkout(x) {
  const label = `${x.w.title || 'Workout'} (${fmtDate(x.startMs)})`;
  try {
    await S.client.createWorkout(x.result.payload);
    log(`✓ ${label}`);
    S.rowStatus.set(x.idx, { ok: true });
    S.imported.add(x.startIso); store.set('m2h.imported', [...S.imported]); S.existing.push(x.startMs); S.selected.delete(x.idx);
    return 'ok';
  } catch (e) {
    log(`✗ ${label}: ${e.message}`);
    S.rowStatus.set(x.idx, { ok: false, msg: e.message });
    const stop = e.status === 401 || e.status === 429 || e.unknownOutcome;
    if (e.unknownOutcome) log('Stopping: that request may or may not have been applied. Reconnect (reloads existing workouts) before retrying.');
    else if (stop) log('Stopping.');
    return stop ? 'stop' : 'failed';
  }
}

function customError(e) {
  log(`✗ ${e.message}`);
  if (e.status === 403) log('Hevy refused creating a custom exercise (free accounts are limited). Map those exercises to existing ones or skip them.');
}

/** Import a single workout, from its row button. */
async function importOne(idx) {
  if (S.busy) return;
  let x = buildAll()[idx];
  if (!x?.selectable) return;
  if (x.dupe && !confirm(`"${x.w.title || 'Workout'}" looks like it's already in Hevy (same start time). Import it again anyway?`)) return;
  S.busy = true; renderWorkouts();
  try {
    await ensureCustoms([x.w]);
    x = buildAll()[idx]; // rebuild: custom exercises now have real template ids
    await postWorkout(x);
  } catch (e) { customError(e); S.rowStatus.set(idx, { ok: false, msg: e.message }); }
  S.busy = false; renderWorkouts();
}

/** Import every selected workout in sequence. */
$('import').addEventListener('click', async () => {
  if (S.busy) return;
  const items = buildAll().filter((x) => S.selected.has(x.idx));
  const customs = new Set(items.flatMap((x) => x.w.exercises.map((e) => e.name)).filter((n) => S.choices.get(n)?.kind === 'create'));
  const sets = items.reduce((a, x) => a + x.result.stats.sets, 0);
  if (!confirm(`Import ${items.length} workouts (${sets} sets)${customs.size ? ` and create ${customs.size} custom exercise(s)` : ''} into Hevy?\n\nHevy's API cannot delete workouts: undoing this means deleting them by hand in the app.`)) return;

  S.busy = true; renderWorkouts(); $('log').textContent = '';
  const bar = document.querySelector('.bar'); bar.hidden = false; $('bar-fill').style.width = '0';
  let ok = 0, failed = 0;
  try {
    await ensureCustoms(items.map((x) => x.w));
    const fresh = buildAll().filter((x) => S.selected.has(x.idx));
    for (let i = 0; i < fresh.length; i++) {
      const r = await postWorkout(fresh[i]);
      r === 'ok' ? ok++ : failed++;
      $('bar-fill').style.width = `${Math.round(((i + 1) / fresh.length) * 100)}%`;
      if (r === 'stop') break;
      await new Promise((res) => setTimeout(res, 150));
    }
  } catch (e) { customError(e); }
  log(`\nDone: ${ok} imported, ${failed} failed.`);
  S.busy = false; renderWorkouts();
});
