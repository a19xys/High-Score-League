const test = require('node:test');
const assert = require('node:assert/strict');
const { homeFor, projectAttempts } = require('../src/attempt/launcher.cjs');
const { post } = require('../src/attempt/delivery.cjs');
const { createSessionResult } = require('../src/session-result');

test('An interruption is not an upload failure, and one confirmed score has one receipt', () => {
  const box = () => ({ count: 0, validCount: 0, items: [] });
  const queue = { pending: box(), sent: box(), failed: box(), totals: { pending: 0, failed: 0, sent: 0 } };
  const base = { week: 'week', pack: 'r2', run: 'a', n: 1, issued: 100 };
  const confirmed = {
    ...base,
    run: 'b',
    state: 'published',
    result: { score: 10, endHi: 101 },
    delivery: 'confirmed',
    receipt: 'id',
  };
  projectAttempts({ pack: { weekId: 'week' } }, queue, [
    { ...base, state: 'rejected', reason: 'initial', observed: null },
    confirmed,
    { ...confirmed, week: 'different' },
    { ...base, run: 'c', state: 'active' },
  ]);
  assert.deepEqual(queue.totals, { pending: 0, failed: 0, sent: 1 });
  assert.equal(queue.unscored.length, 1);
  assert.equal(queue.unscored[0].reason, 'initial');
  assert.equal(queue.sent.items[0].score, 10);
  assert.equal(queue.sent.items[0].receipt, 'id');
  const second = { pending: box(), sent: box(), failed: box(), totals: { pending: 0, failed: 0, sent: 0 } };
  projectAttempts({}, second, [
    { ...base, state: 'rejected', observed: 20 },
    { ...confirmed, delivery: 'uncertain', receipt: null },
    { ...confirmed, run: 'd', delivery: 'denied', receipt: 'EXPIRED' },
  ]);
  assert.deepEqual(second.totals, { pending: 1, failed: 2, sent: 0 });
  assert.equal(second.pending.items[0].receipt, null);
  assert.equal(second.unscored.length, 0);
});
test('Attempt databases are separate across owners, API hosts and auth projects', () => {
  const config = { userDataDir: 'data', hslOrigin: 'https://example.test', supabaseUrl: 'https://auth.test' };
  const dirs = [
    homeFor(config, 'a'),
    homeFor(config, 'b'),
    homeFor({ ...config, hslOrigin: 'https://other.test' }, 'a'),
    homeFor({ ...config, supabaseUrl: 'https://other.test' }, 'a'),
  ];
  assert.equal(new Set(dirs).size, 4);
});
test('Attempt delivery refreshes once on 401 and reuses the same envelope', async (t) => {
  const calls = [];
  t.mock.method(global, 'fetch', async (url, request) => {
    calls.push([request.headers.authorization, request.body]);
    return Response.json({ ok: true }, { status: calls.length === 1 ? 401 : 200 });
  });
  const token = async ({ force }) =>
    createSessionResult({
      status: force ? 'refreshed' : 'valid',
      reason: 'test',
      sessionRevision: force ? 2 : 1,
      storedSession: {
        schemaVersion: 1,
        session: {
          access_token: force ? 'new' : 'old',
          expires_at: Math.floor(Date.now() / 1000) + 3600,
          refresh_token: 'refresh',
        },
        supabaseUrl: 'https://example.supabase.co',
        user: { id: 'a' },
      },
    });
  const { status } = await post('https://example.test', '/api/submissions/attempts', token, { n: 1 });
  assert.equal(status, 200);
  assert.deepEqual(calls, [
    ['Bearer old', '{"n":1}'],
    ['Bearer new', '{"n":1}'],
  ]);
});
