import test from 'node:test';
import assert from 'node:assert/strict';
import { createClient, HevyError } from '../site/js/hevy.js';

const res = (status, body, ok = status < 400) => ({ status, ok, statusText: '', text: async () => (typeof body === 'string' ? body : JSON.stringify(body)) });
const noSleep = () => Promise.resolve();

test('sends api-key header, paginates templates', async () => {
  const seen = [];
  const f = async (url, init) => {
    seen.push([url, init.headers['api-key']]);
    const page = +new URL(url).searchParams.get('page');
    return res(200, { page, page_count: 3, exercise_templates: [{ id: String(page) }] });
  };
  const out = await createClient('K', { fetchImpl: f, sleep: noSleep }).listTemplates();
  assert.deepEqual(out.map((t) => t.id), ['1', '2', '3']);
  assert.ok(seen.every(([u, k]) => u.startsWith('https://api.hevyapp.com/v1/exercise_templates') && k === 'K'));
  assert.ok(seen[0][0].includes('pageSize=100'));
});

test('429 is retried (safe: not applied); 401 maps to a clear error', async () => {
  let n = 0;
  const f = async () => (++n < 3 ? res(429, 'slow down', false) : res(201, { workout: [{ id: 'x' }] }));
  const c = createClient('K', { fetchImpl: f, sleep: noSleep });
  await c.createWorkout({ workout: {} });
  assert.equal(n, 3);
  await assert.rejects(createClient('bad', { fetchImpl: async () => res(401, 'InvalidApiKey', false), sleep: noSleep }).getUserInfo(), /rejected the API key/);
});

test('POST is never blindly retried after a network error; flagged unknown-outcome', async () => {
  let n = 0;
  const f = async () => { n++; throw new TypeError('Failed to fetch'); };
  await assert.rejects(createClient('K', { fetchImpl: f, sleep: noSleep }).createWorkout({}), (e) => e instanceof HevyError && e.unknownOutcome === true);
  assert.equal(n, 1);
});

test('GET network errors are retried; 5xx on POST is unknown-outcome; 400 is not', async () => {
  let n = 0;
  const f = async () => { if (++n < 3) throw new TypeError('x'); return res(200, { data: { name: 'me' } }); };
  assert.equal((await createClient('K', { fetchImpl: f, sleep: noSleep }).getUserInfo()).name, 'me');
  await assert.rejects(createClient('K', { fetchImpl: async () => res(502, 'bad gateway', false), sleep: noSleep }).createWorkout({}), (e) => e.unknownOutcome === true);
  await assert.rejects(createClient('K', { fetchImpl: async () => res(400, { error: 'Invalid request body' }, false), sleep: noSleep }).createWorkout({}), (e) => e.unknownOutcome === false && /Invalid request body/.test(e.message));
});

test('custom exercise: returns id as string', async () => {
  const f = async (u, init) => { assert.equal(JSON.parse(init.body).exercise.title, 'X'); return res(200, { id: 123 }); };
  assert.equal(await createClient('K', { fetchImpl: f, sleep: noSleep }).createCustomExercise({ title: 'X' }), '123');
});
