import { expect, test } from "vitest";
import { createClient, HevyError } from "../lib/hevy";
import type { CustomSpec } from "../lib/types";

const res = (status: number, body: unknown, ok = status < 400) =>
  ({ status, ok, statusText: "", text: async () => (typeof body === "string" ? body : JSON.stringify(body)) }) as unknown as Response;
const noSleep = () => Promise.resolve();

test("sends api-key header and paginates templates", async () => {
  const seen: [string, string][] = [];
  const f = (async (url: string, init: RequestInit) => {
    seen.push([url, (init.headers as Record<string, string>)["api-key"]]);
    const page = +new URL(url).searchParams.get("page")!;
    return res(200, { page, page_count: 3, exercise_templates: [{ id: String(page) }] });
  }) as unknown as typeof fetch;
  const out = await createClient("K", { fetchImpl: f, sleep: noSleep }).listTemplates();
  expect(out.map((t) => t.id)).toEqual(["1", "2", "3"]);
  expect(seen.every(([u, k]) => u.startsWith("https://api.hevyapp.com/v1/exercise_templates") && k === "K")).toBe(true);
  expect(seen[0][0]).toContain("pageSize=100");
});

test("429 is retried (safe: not applied); 401 maps to a clear error", async () => {
  let n = 0;
  const f = (async () => (++n < 3 ? res(429, "slow down", false) : res(201, { workout: [{ id: "x" }] }))) as unknown as typeof fetch;
  await createClient("K", { fetchImpl: f, sleep: noSleep }).createWorkout({} as never);
  expect(n).toBe(3);
  const bad = (async () => res(401, "InvalidApiKey", false)) as unknown as typeof fetch;
  await expect(createClient("bad", { fetchImpl: bad, sleep: noSleep }).getUserInfo()).rejects.toThrow(/rejected the API key/);
});

test("POST is never blindly retried after a network error; flagged unknown-outcome", async () => {
  let n = 0;
  const f = (async () => { n++; throw new TypeError("Failed to fetch"); }) as unknown as typeof fetch;
  await expect(createClient("K", { fetchImpl: f, sleep: noSleep }).createWorkout({} as never)).rejects.toSatisfy((e: unknown) => e instanceof HevyError && e.unknownOutcome === true);
  expect(n).toBe(1);
});

test("GET network errors are retried; 5xx on POST is unknown-outcome; 400 is not", async () => {
  let n = 0;
  const f = (async () => { if (++n < 3) throw new TypeError("x"); return res(200, { data: { name: "me" } }); }) as unknown as typeof fetch;
  expect((await createClient("K", { fetchImpl: f, sleep: noSleep }).getUserInfo()).name).toBe("me");
  const f502 = (async () => res(502, "bad gateway", false)) as unknown as typeof fetch;
  await expect(createClient("K", { fetchImpl: f502, sleep: noSleep }).createWorkout({} as never)).rejects.toSatisfy((e: HevyError) => e.unknownOutcome === true);
  const f400 = (async () => res(400, { error: "Invalid request body" }, false)) as unknown as typeof fetch;
  await expect(createClient("K", { fetchImpl: f400, sleep: noSleep }).createWorkout({} as never)).rejects.toSatisfy((e: HevyError) => e.unknownOutcome === false && /Invalid request body/.test(e.message));
});

test("custom exercise: returns id as string", async () => {
  const f = (async (_u: string, init: RequestInit) => { expect(JSON.parse(init.body as string).exercise.title).toBe("X"); return res(200, { id: 123 }); }) as unknown as typeof fetch;
  expect(await createClient("K", { fetchImpl: f, sleep: noSleep }).createCustomExercise({ title: "X" } as CustomSpec)).toBe("123");
});
