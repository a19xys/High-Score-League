/* Protocol fixtures, not game sessions. Only disposable PG + the real local HTTP service. */
const {
  assert,
  connect,
  tokens,
  origin,
  sessions,
  attempts,
  base,
  call,
  identity,
  grant,
  fixture,
  packet,
  submit,
  moderate,
  revoke,
  ranking,
  wait,
} = require('./api.cjs');
const crypto = require('node:crypto');
const cases = [];
function check(name, run) {
  cases.push({ name, run });
}
let c;
const query = (text, params) => c.query(text, params);
const one = async (...args) => (await query(...args)).rows[0];
const policy = (week) =>
  one('select frozen_at,policy_fingerprint from public.week_competition_policies where week_id=$1', [week]);
const total = (run) =>
  one('select count(*)::int as n from hsl_attempt.results where session_id=$1', [run]).then((r) => r.n);
const ok = (v, status, code) => {
  assert.equal(v.status, status, JSON.stringify(v));
  if (code) assert.equal(v.code, code);
  return v;
};
async function rejected(text, args, expected) {
  await query('begin');
  try {
    await assert.rejects(query(text, args), expected);
  } finally {
    await query('rollback');
  }
}
check('same opening race, no extension, different key or duplicate envelope', async () => {
  const x = identity(await fixture(c));
  const replies = await Promise.all(Array.from({ length: 6 }, x.open));
  assert.deepEqual(replies.map((r) => r.status).sort(), [200, 200, 200, 200, 200, 201]);
  for (const k of ['run', 'issued', 'until', 'deliverBy'])
    assert.equal(new Set(replies.map((r) => r[k])).size, 1);
  ok(await call(sessions, { ...x.request, pub: identity().request.pub }), 409, 'OPEN_CONFLICT');
  ok(await call(sessions, '{"request":"x",' + JSON.stringify(x.request).slice(1)), 400, 'FORMAT');
});
check('concurrent POST, independent requests, identical/different signed bytes', async () => {
  const { make, g } = await grant(await fixture(c)),
    a = make(),
    b = make(1, 120);
  const results = await Promise.all(Array.from({ length: 12 }, (_, i) => submit(i % 2 ? a : b)));
  assert.deepEqual(
    results.map((r) => r.status).sort(),
    [200, 200, 200, 200, 200, 201, 409, 409, 409, 409, 409, 409],
  );
  assert.equal(new Set(results.filter((r) => r.ok).map((r) => r.receipt)).size, 1);
  assert.ok(results.filter((r) => !r.ok).every((r) => r.code === 'CONTENT_CONFLICT'));
  assert.equal(await total(g.run), 1);
  ok(await submit(make(2, 120, { begin: 1001, end: 1500 })), 409, 'OVERLAP');
  ok(await submit(make(2, 120)), 201);
  console.log('race', g.run, results.map((r) => r.status).join(','));
});
check('holder, profile, revision, signature, canonical bytes and scores', async () => {
  const { g, user, make } = await grant(await fixture(c));
  const a = make();
  ok(await submit(a, 'other'), 403, 'OWNER');
  ok(await submit({ ...a, sig: Buffer.alloc(64).toString('base64') }), 422, 'SIGNATURE');
  ok(await submit({ ...a, n: 2 }), 422, 'BODY');
  ok(await submit({ ...a, n: '1' }), 400);
  ok(await submit(make(1, 0)), 422, 'INVALID_RESULT');
  ok(await submit(make(1, 19)), 422, 'INVALID_RESULT');
  ok(await submit(make(1, 100, { policy: 'unrelated' })), 422, 'BODY');
  const changed = Buffer.concat([Buffer.from(a.body, 'base64'), Buffer.from(' ')]);
  ok(
    await submit({
      ...a,
      body: changed.toString('base64'),
      sig: crypto.sign(null, changed, user.privateKey).toString('base64'),
    }),
    422,
    'BODY',
  );
  assert.equal(await total(g.run), 0);
});
check('ordinary leave, temporary token expiry, retired pack before first acceptance', async () => {
  const f = await fixture(c),
    { g, user, make } = await grant(f);
  const setStatus = (status) =>
    query('update public.season_memberships set status=$1 where player_id=$2', [status, g.owner]);
  const toggle = (days) =>
    query("update hsl_lab.tokens set expires=now()+$1::int*interval '1 day' where actor=$2", [days, g.owner]);
  try {
    await setStatus('left');
    ok(await identity(f).open(), 403);
    await toggle(-1);
    ok(await submit(make()), 401);
    await toggle(1);
    await query("update public.launcher_packs set status='disabled' where pack_id=$1", [f.pack]);
    assert.equal((await policy(f.week)).frozen_at, null);
    ok(await submit(make()), 201);
    assert.ok((await policy(f.week)).frozen_at);
  } finally {
    await setStatus('active');
    await toggle(1);
  }
  ok(await identity(f).open(), 403);
  ok(await submit(make()), 200);
});
check('revocation, privileges, outstanding grant and week locks', async () => {
  const f = await fixture(c),
    { g, make } = await grant(f);
  const edit = "update public.weeks set final_deadline_at=final_deadline_at+interval '1 second' where id=$1";
  const change =
    'update public.week_competition_policies set policy_version=policy_version+1 where week_id=$1';
  await rejected(edit, [f.week], /outstanding/);
  await rejected(change, [f.week], /outstanding/);
  ok(await revoke(g.run, 'test', 'player'), 403);
  ok(await revoke(g.run, '   '), 400);
  ok(await revoke(g.run), 200);
  ok(await submit(make()), 410, 'REVOKED');
  const state = ok(await call(sessions, { run: g.run }), 200);
  assert.equal(state.revoked, true);
  assert.equal((await policy(f.week)).frozen_at, null);
  await query(edit, [f.week]);
  assert.equal(
    (
      await one("select count(*)::int n from hsl_attempt.actions where session_id=$1 and kind='revoke'", [
        g.run,
      ])
    ).n,
    1,
  );
});
check('first acceptance races revocation, never resurrect or partially freeze', async () => {
  for (let i = 0; i < 4; i++) {
    const f = await fixture(c),
      { g, make } = await grant(f);
    const [send, withdraw] = await Promise.all([
      wait(i % 2 ? 25 : 0).then(() => submit(make())),
      wait(i % 2 ? 0 : 25).then(() => revoke(g.run)),
    ]);
    ok(withdraw, 200);
    assert.ok([201, 410].includes(send.status));
    assert.equal(await total(g.run), send.status === 201 ? 1 : 0);
    assert.equal(Boolean((await policy(f.week)).frozen_at), send.status === 201);
    ok(await submit(make()), send.status === 201 ? 200 : 410);
    ok(await submit(make(2)), 410, 'REVOKED');
    console.log('revocation race', send.status, withdraw.status);
  }
});
check('opening vs edit and admission vs edit under independent connections', async () => {
  const f = await fixture(c);
  const other = await connect();
  try {
    await other.query('begin');
    await other.query("update public.weeks set final_deadline_at=now()+interval '90 minutes' where id=$1", [
      f.week,
    ]);
    const opening = grant(f);
    await wait(60);
    await other.query('commit');
    const { g, make } = await opening;
    assert.ok(g.until - g.issued <= 5400000);
    await other.query('begin');
    await other.query('select id from public.weeks where id=$1 for update', [f.week]);
    const accepting = submit(make());
    await wait(40);
    await assert.rejects(
      other.query('update public.weeks set public_freeze_at=now() where id=$1', [f.week]),
      /outstanding/,
    );
    await other.query('rollback');
    ok(await accepting, 201);
    await rejected('update public.weeks set public_freeze_at=now() where id=$1', [f.week], /frozen/);
  } finally {
    await other.end();
  }
});
check('opening, freeze, H and weekly deadline with uncertainty', async () => {
  const clock =
    await query(`select i, hsl_attempt.window_at(t + i*interval '1 ms',t,t+interval '6 hours')-t h,
  hsl_attempt.window_at(t+i*interval '1 ms',t-interval '4 hours',t) is not null open
  from (select transaction_timestamp() t) v,generate_series(-1,1) i order by i`);
  assert.deepEqual(
    clock.rows.map((r) => r.open),
    [true, false, false],
  );
  assert.equal(clock.rows[0].h, null);
  assert.equal(clock.rows[1].h.hours, 4);
  assert.equal(clock.rows[2].h.milliseconds, 1);
  const f = await fixture(c);
  await query(
    "update public.weeks set status='frozen',public_freeze_at=date_trunc('milliseconds',now()+interval '5 seconds') where id=$1",
    [f.week],
  );
  const { g, make } = await grant(f);
  const cut = +(await one('select public_freeze_at from public.weeks where id=$1', [f.week]))
    .public_freeze_at;
  for (let i = -1; i <= 1; i++) {
    const n = i + 2,
      x = g.issued + 2 * n,
      d = cut + i - x;
    const ack = ok(
      await submit(make(n, 100, { startLo: x - 1, startHi: x - 1 + d, endLo: x, endHi: x + d })),
      201,
    );
    assert.equal(
      (await one('select is_hidden from public.submissions where id=$1', [ack.receipt])).is_hidden,
      i >= 0,
    );
  }
  for (let i = -1; i <= 1; i++) {
    const n = i + 5,
      x = g.issued + 2 * n,
      d = g.until + i - x;
    const a = make(n, 100, { startLo: x - 1, startHi: x - 1 + d, endLo: x, endHi: x + d });
    ok(await submit(a), i < 0 ? 201 : 422);
  }
  ok(await submit(make(7, 100, { startLo: g.issued - 1 })), 422);
  ok(await submit(make(7, 100, { endLo: g.until + 10, endHi: g.until + 11 })), 422);
  const past = await fixture(c);
  await query(
    "update public.weeks set public_start_at=now()-interval '2 hours',public_freeze_at=now()-interval '1 hour',final_deadline_at=now() where id=$1",
    [past.week],
  );
  ok(await identity(past).open(), 403);
});
check('moderation, audit, alternative best, lost receipt, review and ratification', async () => {
  const { g, make } = await grant(await fixture(c));
  const baseline = 200;
  const top = ok(await submit(make(1, baseline + 100)), 201);
  const other = ok(await submit(make(2, baseline + 20)), 201);
  const frozen = +(await policy(g.week)).frozen_at;
  assert.ok((await ranking(g.week)).includes(top.receipt));
  ok(await moderate(top.receipt, { isValid: false }, 'player'), 403);
  ok(await moderate(top.receipt, { isValid: false, reason: '' }), 400);
  ok(await moderate(top.receipt, { operation: 'review' }), 200);
  ok(await moderate(top.receipt, { isValid: false }), 200);
  const after = await ranking(g.week);
  assert.ok(!after.includes(top.receipt) && after.includes(other.receipt));
  assert.ok(after.split('Últimas')[0].includes(String(baseline + 20)));
  ok(await revoke(g.run), 200);
  const replay = ok(await submit(make(1, baseline + 100)), 200);
  assert.equal(top.receipt, replay.receipt);
  assert.ok(!(await ranking(g.week)).includes(top.receipt));
  ok(await moderate(top.receipt, { isValid: true }), 200);
  assert.ok((await ranking(g.week)).split('Últimas')[0].includes(String(baseline + 100)));
  assert.equal(+(await policy(g.week)).frozen_at, frozen);
  const log = (
    await query(
      'select before_valid,after_valid,reason,actor,at_time from hsl_attempt.actions where submission_id=$1 order by seq',
      [top.receipt],
    )
  ).rows;
  assert.deepEqual(
    log.map((r) => [r.before_valid, r.after_valid]),
    [
      [true, true],
      [true, false],
      [false, true],
    ],
  );
  assert.ok(log.every((r) => r.at_time && r.reason && r.actor.endsWith('003')));
  await rejected("update public.weeks set status='published' where id=$1", [g.week], /DELIVERY_WINDOW/);
  await rejected(
    'insert into public.weekly_results(week_id,player_id,final_score,rank) values($1,$2,320,1)',
    [g.week, g.owner],
    /DELIVERY_WINDOW/,
  );
  console.log('moderated', top.receipt, log.length, 'actions');
});
async function run() {
  c = await connect();
  try {
    for (const { name, run } of cases) {
      if (process.argv[2] && !name.includes(process.argv[2])) continue;
      try {
        await run();
        console.log('PASS', name);
      } catch (e) {
        console.error(
          'FAIL',
          name,
          e.message.slice(0, 200),
          e.stack.split('\n').filter((l) => l.includes('matrix.cjs'))[0],
        );
        process.exitCode = 1;
      }
    }
  } finally {
    await c.end();
  }
}
run().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
