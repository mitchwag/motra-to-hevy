// Minimal RFC-4180-ish CSV parser (quotes, escaped quotes, CRLF, BOM). No dependencies on purpose:
// this page handles an API key, so there is no third-party code to audit.

export function detectDelimiter(text) {
  const lines = text.slice(0, 8000).split(/\r?\n/).slice(0, 40);
  let best = ',', bestN = -1;
  for (const c of [',', ';', '\t']) {
    const n = lines.reduce((a, l) => a + (l.split(c).length - 1), 0);
    if (n > bestN) { best = c; bestN = n; }
  }
  return best;
}

export function parseCSV(text, delimiter) {
  text = text.replace(/^﻿/, '');
  const d = delimiter ?? detectDelimiter(text);
  const rows = [];
  let row = [], field = '', inQ = false;
  for (let i = 0; i < text.length; i++) {
    const c = text[i];
    if (inQ) {
      if (c === '"') {
        if (text[i + 1] === '"') { field += '"'; i++; } else inQ = false;
      } else field += c;
    } else if (c === '"' && field === '') inQ = true;
    else if (c === d) { row.push(field); field = ''; }
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      row.push(field); rows.push(row); row = []; field = '';
    } else field += c;
  }
  if (field !== '' || row.length) { row.push(field); rows.push(row); }
  return { rows, delimiter: d };
}
