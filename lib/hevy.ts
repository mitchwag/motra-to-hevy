// Thin Hevy API client. Runs in the browser; Hevy sends `access-control-allow-origin: *` and allows the `api-key`
// header, so no proxy is needed. The key only ever goes to api.hevyapp.com.

import type { CustomSpec, Template } from "./types";
import type { HevyWorkoutPayload } from "./payload";

const BASE = "https://api.hevyapp.com";

export class HevyError extends Error {
  status: number;
  /** true => the request may have been applied; verify before retrying */
  unknownOutcome: boolean;
  constructor(status: number, message: string, unknownOutcome = false) {
    super(message);
    this.status = status;
    this.unknownOutcome = unknownOutcome;
  }
}

export interface UserInfo { id?: string; username?: string; name?: string; is_pro?: boolean }
export interface HevyWorkoutSummary { id: string; title: string; start_time: string }

export interface ClientOptions {
  fetchImpl?: typeof fetch;
  sleep?: (ms: number) => Promise<void>;
  onRetry?: (waitMs: number, attempt: number) => void;
}

export function createClient(apiKey: string, opts: ClientOptions = {}) {
  const fetchImpl = opts.fetchImpl ?? ((...a: Parameters<typeof fetch>) => fetch(...a));
  const sleep = opts.sleep ?? ((ms: number) => new Promise<void>((r) => setTimeout(r, ms)));
  const onRetry = opts.onRetry ?? (() => {});

  async function req<T>(method: string, path: string, { query, body }: { query?: Record<string, string | number>; body?: unknown } = {}): Promise<T> {
    const url = new URL(BASE + path);
    for (const [k, v] of Object.entries(query ?? {})) url.searchParams.set(k, String(v));
    const init: RequestInit = {
      method,
      headers: { "api-key": apiKey, accept: "application/json", ...(body ? { "content-type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
    };
    for (let attempt = 0; ; attempt++) {
      let res: Response;
      try {
        res = await fetchImpl(url.toString(), init);
      } catch (e) {
        if (method === "GET" && attempt < 3) { await sleep(1000 * 2 ** attempt); continue; }
        throw new HevyError(0, `Network error talking to Hevy (${(e as Error).message}).`, method !== "GET");
      }
      if (res.status === 429 && attempt < 5) {
        const wait = Math.min(60000, 5000 * 2 ** attempt);
        onRetry(wait, attempt + 1);
        await sleep(wait);
        continue; // a 429 was rejected before being applied, so retrying is safe
      }
      const text = await res.text();
      let json: unknown = null;
      try { json = text ? JSON.parse(text) : null; } catch { /* non-JSON body such as "InvalidApiKey" */ }
      if (!res.ok) {
        const j = json as { error?: string; message?: string } | null;
        const msg = j?.error || j?.message || text || res.statusText || `HTTP ${res.status}`;
        throw new HevyError(
          res.status,
          res.status === 401 ? "Hevy rejected the API key (401)." : res.status === 429 ? "Hevy rate limit hit (429) — try again later." : `${msg} (HTTP ${res.status})`,
          method !== "GET" && res.status >= 500,
        );
      }
      return json as T;
    }
  }

  async function paged<T>(path: string, listKey: string, pageSize: number, onProgress?: (page: number, pages: number, count: number) => void): Promise<T[]> {
    const all: T[] = [];
    let page = 1, pages = 1;
    do {
      const j = await req<Record<string, unknown> & { page_count?: number }>("GET", path, { query: { page, pageSize } });
      pages = j.page_count || 1;
      all.push(...((j[listKey] as T[]) || []));
      onProgress?.(page, pages, all.length);
      page++;
    } while (page <= pages);
    return all;
  }

  return {
    getUserInfo: async (): Promise<UserInfo> => {
      const j = await req<{ data?: UserInfo } & UserInfo>("GET", "/v1/user/info");
      return j?.data ?? j;
    },
    listTemplates: (onProgress?: (p: number, n: number, c: number) => void) => paged<Template>("/v1/exercise_templates", "exercise_templates", 100, onProgress),
    listWorkouts: (onProgress?: (p: number, n: number, c: number) => void) => paged<HevyWorkoutSummary>("/v1/workouts", "workouts", 10, onProgress),
    createWorkout: (payload: HevyWorkoutPayload) => req<unknown>("POST", "/v1/workouts", { body: payload }),
    async createCustomExercise(spec: CustomSpec): Promise<string> {
      const j = await req<{ id?: string | number; exercise_template?: { id?: string | number } }>("POST", "/v1/exercise_templates", { body: { exercise: spec } });
      const id = j?.id ?? j?.exercise_template?.id;
      if (id === undefined || id === null) throw new HevyError(200, "Hevy created the exercise but returned no id.");
      return String(id);
    },
  };
}

export type HevyClient = ReturnType<typeof createClient>;
