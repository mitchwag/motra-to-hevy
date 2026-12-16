// Minimal .xlsx reader (zip + SpreadsheetML), dependency-free, so no third-party code runs on a page that
// handles an API key. Uses the platform's DecompressionStream for DEFLATE. Returns the sheet as rows of
// strings, which feeds the same block parser as the CSV. Only values are read (no formulas/styles).

const MAX_ENTRY = 256 * 1024 * 1024;
const td = new TextDecoder('utf-8');

export const isZip = (buf) => { const b = new Uint8Array(buf, 0, 4); return b[0] === 0x50 && b[1] === 0x4b && b[2] === 3 && b[3] === 4; };

function zipEntries(buf) {
  const dv = new DataView(buf);
  let eocd = -1;
  for (let i = buf.byteLength - 22; i >= Math.max(0, buf.byteLength - 22 - 65535); i--) {
    if (dv.getUint32(i, true) === 0x06054b50) { eocd = i; break; }
  }
  if (eocd < 0) throw new Error('Not a valid .xlsx (zip directory not found).');
  const count = dv.getUint16(eocd + 10, true);
  let p = dv.getUint32(eocd + 16, true);
  const out = new Map();
  for (let n = 0; n < count; n++) {
    if (dv.getUint32(p, true) !== 0x02014b50) throw new Error('Corrupt zip directory.');
    const flags = dv.getUint16(p + 8, true), method = dv.getUint16(p + 10, true);
    const csize = dv.getUint32(p + 20, true), usize = dv.getUint32(p + 24, true);
    const nl = dv.getUint16(p + 28, true), el = dv.getUint16(p + 30, true), cl = dv.getUint16(p + 32, true);
    const off = dv.getUint32(p + 42, true);
    out.set(td.decode(new Uint8Array(buf, p + 46, nl)), { flags, method, csize, usize, off });
    p += 46 + nl + el + cl;
  }
  return out;
}

async function readEntry(buf, e) {
  if (e.flags & 1) throw new Error('Password-protected workbooks are not supported.');
  if (e.usize > MAX_ENTRY) throw new Error('Workbook part is too large.');
  const dv = new DataView(buf);
  if (dv.getUint32(e.off, true) !== 0x04034b50) throw new Error('Corrupt zip entry.');
  const start = e.off + 30 + dv.getUint16(e.off + 26, true) + dv.getUint16(e.off + 28, true);
  const raw = new Uint8Array(buf, start, e.csize);
  if (e.method === 0) return raw;
  if (e.method !== 8) throw new Error(`Unsupported zip compression (${e.method}).`);
  const stream = new Blob([raw]).stream().pipeThrough(new DecompressionStream('deflate-raw'));
  return new Uint8Array(await new Response(stream).arrayBuffer());
}

const unesc = (s) => s.replace(/&(#x[0-9a-fA-F]+|#\d+|amp|lt|gt|quot|apos);/g, (m, e) => {
  if (e[0] === '#') return String.fromCodePoint(e[1] === 'x' ? parseInt(e.slice(2), 16) : parseInt(e.slice(1), 10));
  return { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }[e];
});

function textRuns(xml) {
  xml = xml.replace(/<rPh\b[\s\S]*?<\/rPh>/g, '');
  let s = '';
  for (const m of xml.matchAll(/<t\b[^>]*?(?:\/>|>([\s\S]*?)<\/t>)/g)) s += m[1] ?? '';
  return unesc(s);
}

function sharedStrings(xml) {
  const out = [];
  for (const m of xml.matchAll(/<si\b[^>]*?(?:\/>|>([\s\S]*?)<\/si>)/g)) out.push(m[1] === undefined ? '' : textRuns(m[1]));
  return out;
}

const colIndex = (ref) => {
  let n = 0;
  for (const ch of /^[A-Z]+/i.exec(ref)?.[0] ?? 'A') n = n * 26 + (ch.toUpperCase().charCodeAt(0) - 64);
  return n - 1;
};

export function sheetRows(xml, shared) {
  const rows = [];
  let auto = 0;
  for (const rm of xml.matchAll(/<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g)) {
    const rn = /\br="(\d+)"/.exec(rm[1]);
    const idx = rn ? +rn[1] - 1 : auto;
    auto = idx + 1;
    if (idx > 2_000_000) break;
    const cells = [];
    let next = 0;
    for (const cm of (rm[2] ?? '').matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const ref = /\br="([A-Za-z]+\d*)"/.exec(cm[1]);
      const col = ref ? colIndex(ref[1]) : next;
      next = col + 1;
      const t = /\bt="([^"]*)"/.exec(cm[1])?.[1];
      const inner = cm[2] ?? '';
      const v = /<v\b[^>]*?>([\s\S]*?)<\/v>/.exec(inner)?.[1];
      let val = '';
      if (t === 'inlineStr') val = textRuns(inner);
      else if (v !== undefined) {
        const raw = unesc(v);
        if (t === 's') val = shared[+raw] ?? '';
        else if (t === 'b') val = raw === '1' ? 'TRUE' : 'FALSE';
        else if (t === 'str' || t === 'e' || t === 'd') val = raw;
        else val = /^-?\d+(\.\d+)?([eE][+-]?\d+)?$/.test(raw) ? String(Number(raw)) : raw;
      }
      while (cells.length < col) cells.push('');
      cells[col] = val;
    }
    while (rows.length < idx) rows.push([]); // rows missing from the XML are blank rows
    rows[idx] = cells;
  }
  return rows;
}

/** Returns rows of the first worksheet that looks like a Motra export ("Workout Start" in column A). */
export async function readXlsxRows(buf) {
  const entries = zipEntries(buf);
  const ss = entries.has('xl/sharedStrings.xml') ? sharedStrings(td.decode(await readEntry(buf, entries.get('xl/sharedStrings.xml')))) : [];
  const sheets = [...entries.keys()].filter((n) => /^xl\/worksheets\/sheet\d+\.xml$/.test(n)).sort((a, b) => parseInt(a.match(/\d+/)[0], 10) - parseInt(b.match(/\d+/)[0], 10));
  if (!sheets.length) throw new Error('No worksheets found in this file.');
  let first = null;
  for (const name of sheets) {
    const rows = sheetRows(td.decode(await readEntry(buf, entries.get(name))), ss);
    first ??= rows;
    if (rows.some((r) => (r[0] ?? '').trim().toLowerCase() === 'workout start')) return rows;
  }
  return first;
}
