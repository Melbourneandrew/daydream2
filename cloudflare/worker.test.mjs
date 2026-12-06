import assert from 'node:assert/strict';
import test from 'node:test';
import { readFileSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import worker from './worker.ts';
function fixture() {
  const db = new DatabaseSync(':memory:');
  db.exec(readFileSync(new URL('../migrations/0001_schema.sql', import.meta.url), 'utf8'));
  const bind = (q, args = []) => ({
    bind: (...values) => bind(q, values),
    run: async () => ({ meta: db.prepare(q).run(...args) }),
    first: async (key) => {
      const row = db.prepare(q).get(...args);
      return key ? row?.[key] : row;
    },
    all: async () => ({ results: db.prepare(q).all(...args) }),
  });
  const env = {
    DB: {
      prepare: bind,
      batch: async (qs) => {
        db.exec('BEGIN');
        try {
          for (const q of qs) await q.run();
          db.exec('COMMIT');
        } catch (e) {
          db.exec('ROLLBACK');
          throw e;
        }
      },
    },
    RATE: { limit: async () => ({ success: true }) },
    DAILY_CALLS: '2',
    AI: {
      run: async () => ({
        choices: [{ message: { content: 'Cloud Forest\nClockwork Sparrow' } }],
      }),
    },
  };
  const call = (p, options) =>
    worker.fetch(new Request('https://daydream.example/v1/dream/' + p, options), env);
  const post = (data) => ({
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(data),
  });
  return { env, call, post };
}
test('generation contract, parent links, pagination and spend ceiling', async () => {
  const { call, post } = fixture();
  const { dream_id } = await (await call('start', post({ concept_1: 'a', concept_2: 'b' }))).json();
  assert.ok(dream_id);
  assert.equal((await call(dream_id + '/continue', { method: 'POST' })).status, 200);
  const { concepts } = await (await call(dream_id)).json();
  assert.equal(concepts.length, 4);
  assert.equal(concepts.filter((c) => c.parent1_id && c.parent2_id).length, 2);
  assert.equal((await (await call('list')).json()).dreams[0].label, 'a b');
  assert.equal((await call('new')).status, 429);
});
test('reject invalid requests without consuming generation allowance', async () => {
  const { call, post, env } = fixture();
  assert.equal(
    (await call('start', post({ concept_1: 'x'.repeat(241), concept_2: 'b' }))).status,
    422,
  );
  assert.equal((await call('list?limit=-1')).status, 422);
  assert.equal((await call('start', post({ junk: 'a'.repeat(4096) }))).status, 413);
  assert.equal((await call('new', { headers: { Origin: 'https://other.example' } })).status, 403);
  assert.equal((await (await call('new')).json()).concepts.length, 2);
  env.RATE.limit = async () => ({ success: false });
  assert.equal((await call('new')).status, 429);
});
test('provider failures do not leak secrets or refund an inference reservation', async () => {
  const { env, call } = fixture();
  env.AI.run = async () => {
    throw new Error('injected private provider details');
  };
  for (let i = 0; i < 2; i++) {
    const response = await call('new');
    assert.equal(response.status, 503);
    assert.deepEqual(await response.json(), { detail: 'Service temporarily unavailable' });
  }
  assert.equal((await call('new')).status, 429);
});
