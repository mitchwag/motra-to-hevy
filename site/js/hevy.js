// Thin Hevy API client. Runs in the browser; Hevy sends `access-control-allow-origin: *` and allows the
// `api-key` header, so no proxy is needed. The key only ever goes to api.hevyapp.com.

const BASE = 'https://api.hevyapp.com';

export class HevyError extends Error {
  constructor(status, message, { unknownOutcome = false } = {}) {
    super(message);
    this.status = status;
    this.unknownOutcome = unknownOutcome; // true => the request may have been applied; verify before retrying
  }
}

export function createClient(apiKey, { fetchImpl = (...a) => fetch(...a), sleep = (ms) => new Promise((r) => setTimeout(r, ms)), onRetry = () => {} } = {}) {
  async function req(method, path, { query, body } = {}) {
    const url = new URL(BASE + path);
    for (const [k, v] of Object.entries(query || {})) url.searchParams.set(k, v);
    const init = {
      method,
      headers: { 'api-key': apiKey, accept: 'application/json', ...(body ? { 'content-type': 'application/json' } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    };
    for (let attempt = 0; ; attempt++) {
      let res;
      try { res = await fetchImpl(url.toString(), init); } catch (e) {
        if (method === 'GET' && attempt < 3) { await sleep(1000 * 2 ** attempt); continue; }
        throw new HevyError(0, `Network error talking to Hevy (${e.message}).`, { unknownOutcome: method !== 'GET' });
      }
      if (res.status === 429 && attempt < 5) {
        const wait = Math.min(60000, 5000 * 2 ** attempt);
        onRetry(wait, attempt + 1);
        await sleep(wait);
        continue; // a 429 was rejected before being applied, so retrying is safe
      }
      const text = await res.text();
      let json = null;
      try { json = text ? JSON.parse(text) : null; } catch { /* non-JSON body such as "InvalidApiKey" */ }
      if (!res.ok) {
        const msg = (json && (json.error || json.message)) || text || res.statusText || `HTTP ${res.status}`;
        throw new HevyError(res.status, res.status === 401 ? 'Hevy rejected the API key (401).' : res.status === 429 ? 'Hevy rate limit hit (429) — try again later.' : `${msg} (HTTP ${res.status})`,
          { unknownOutcome: method !== 'GET' && res.status >= 500 });
      }
      return json;
    }
  }

  async function paged(path, listKey, pageSize, onProgress) {
    const all = [];
    let page = 1, pages = 1;
    do {
      const j = await req('GET', path, { query: { page, pageSize } });
      pages = j.page_count || 1;
      all.push(...(j[listKey] || []));
      onProgress?.(page, pages, all.length);
      page++;
    } while (page <= pages);
    return all;
  }

  return {
    getUserInfo: async () => { const j = await req('GET', '/v1/user/info'); return j?.data ?? j; },
    listTemplates: (onProgress) => paged('/v1/exercise_templates', 'exercise_templates', 100, onProgress),
    listWorkouts: (onProgress) => paged('/v1/workouts', 'workouts', 10, onProgress),
    createWorkout: (payload) => req('POST', '/v1/workouts', { body: payload }),
    async createCustomExercise(spec) {
      const j = await req('POST', '/v1/exercise_templates', { body: { exercise: spec } });
      const id = j?.id ?? j?.exercise_template?.id;
      if (id === undefined || id === null) throw new HevyError(200, 'Hevy created the exercise but returned no id.');
      return String(id);
    },
    getTemplate: (id) => req('GET', `/v1/exercise_templates/${encodeURIComponent(id)}`),
  };
}
