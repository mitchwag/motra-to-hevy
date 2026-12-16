// Motra timestamps carry no timezone. We interpret them in a user-chosen IANA zone
// (default: the browser's) and emit UTC ISO strings for Hevy.

const fmtCache = new Map();
function fmt(tz) {
  if (!fmtCache.has(tz)) {
    fmtCache.set(tz, new Intl.DateTimeFormat('en-US', {
      timeZone: tz, hourCycle: 'h23',
      year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric',
    }));
  }
  return fmtCache.get(tz);
}

function offsetAt(ts, tz) {
  const p = {};
  for (const x of fmt(tz).formatToParts(new Date(ts))) p[x.type] = x.value;
  const asUTC = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour % 24, +p.minute, +p.second);
  return asUTC - Math.floor(ts / 1000) * 1000;
}

export function zonedToUtc(p, tz) {
  const guess = Date.UTC(p.y, p.mo - 1, p.d, p.h, p.mi, p.s);
  if (tz === 'UTC') return guess;
  let ts = guess - offsetAt(guess, tz);
  ts = guess - offsetAt(ts, tz); // second pass settles DST edges
  return ts;
}

export function isValidTimezone(tz) {
  try { new Intl.DateTimeFormat('en-US', { timeZone: tz }); return true; } catch { return false; }
}

/** Parse a Motra timestamp. Returns {ts} (absolute) or {parts} (wall-clock, needs a zone), or null. */
export function parseStamp(str) {
  const s = (str || '').trim();
  if (!s) return null;
  const m = /^(\d{4})-(\d{1,2})-(\d{1,2})(?:[T\s]+(\d{1,2}):(\d{2})(?::(\d{2})(?:\.\d+)?)?)?\s*(Z|[+-]\d{2}:?\d{2})?$/i.exec(s);
  if (m) {
    const parts = { y: +m[1], mo: +m[2], d: +m[3], h: +(m[4] || 0), mi: +(m[5] || 0), s: +(m[6] || 0) };
    if (m[7]) {
      const z = m[7].toUpperCase();
      const off = z === 'Z' ? 0 : (z[0] === '-' ? -1 : 1) * (+z.slice(1, 3) * 60 + +z.slice(-2));
      return { ts: Date.UTC(parts.y, parts.mo - 1, parts.d, parts.h, parts.mi, parts.s) - off * 60000 };
    }
    return { parts };
  }
  // Fallback for localized formats ("Jan 5, 2025 6:30 PM"). Ambiguous (e.g. 03/04/2025), so flag it.
  const d = new Date(s);
  if (Number.isNaN(d.getTime())) return null;
  return {
    parts: { y: d.getFullYear(), mo: d.getMonth() + 1, d: d.getDate(), h: d.getHours(), mi: d.getMinutes(), s: d.getSeconds() },
    fuzzy: true,
  };
}

export function stampToMs(st, tz) {
  if (!st) return null;
  return st.ts !== undefined ? st.ts : zonedToUtc(st.parts, tz);
}

export const toIso = (ms) => new Date(ms).toISOString().replace(/\.\d{3}Z$/, 'Z');
