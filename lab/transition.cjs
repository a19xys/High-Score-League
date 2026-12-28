// End-to-end controls against disposable Supabase and Next only.
const { createServerClient } = require('@supabase/ssr');
const { env } = require('./platform.cjs');
const { assert, base, fixture, grant, submit, connect } = require('./api.cjs');
const { createHmac } = require('node:crypto');
async function login(account) {
  const jar = new Map();
  const client = createServerClient(env.NEXT_PUBLIC_SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_ANON_KEY, {
    cookies: {
      getAll: () => [...jar].map(([name, value]) => ({ name, value })),
      setAll: (values) => values.forEach(({ name, value }) => jar.set(name, value)),
    },
  });
  const { error } = await client.auth.signInWithPassword({
    email: account + '@example.invalid',
    password: createHmac('sha256', require('./db-private.json').owner).update(account).digest('hex'),
  });
  if (error) throw error;
  const cookie = [...jar].map(([a, b]) => a + '=' + b).join('; ');
  return (url, body) =>
    fetch('http://localhost:36643' + url, {
      redirect: 'manual',
      headers: { cookie, 'content-type': 'application/json' },
      method: body ? 'PATCH' : 'GET',
      body: JSON.stringify(body),
    });
}
async function run() {
  const c = await connect();
  try {
    const admin = await login('admin'),
      player = await login('player');
    const f = await fixture(c);
    const { make, g } = await grant(f);
    const a = await submit(make());
    assert.equal(a.status, 201);
    const path = '/api/admin/submissions/' + a.receipt;
    const page = async () => {
      const r = await admin('/admin/weeks/' + f.week);
      const markup = (await r.text()).replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '');
      console.log(
        'admin page',
        r.status,
        'review button',
        markup.includes('Abrir revisión'),
        'revoke button',
        markup.includes('Revocar sesión'),
      );
      assert.equal(r.status, 200);
      return markup;
    };
    assert.ok((await page()).includes('Abrir revisión'));
    const reason = 'Revisión temporal de QA';
    for (const [client, body, status] of [
      [player, { operation: 'review', reason }, 403],
      [admin, { isValid: false }, 404],
      [admin, { operation: 'review', reason, isValid: true }, 200],
    ]) {
      const res = await client(path, body);
      console.log('moderation', body.operation || 'legacy', res.status);
      assert.equal(res.status, status);
    }
    assert.ok((await page()).includes('Cerrar revisión'));
    assert.equal((await admin(path, { reason, operation: 'resolve', isValid: true })).status, 200);
    assert.equal((await admin('/api/admin/competition-sessions/' + g.run, { reason })).status, 200);
    assert.ok((await page()).includes('Sesión revocada'));
    const count = async () =>
      Number(
        (await c.query('select count(*) from public.submissions where week_id=$1', [f.week])).rows[0].count,
      );
    assert.equal(await count(), 1);
    await c.query('begin');
    try {
      await c.query('set local role service_role');
      await assert.rejects(
        c.query(
          'insert into public.submissions(week_id,player_id,score,competition_integrity_version) values($1,$2,100,$3)',
          [f.week, g.owner, 2],
        ),
        (e) => {
          console.log('legacy refused', e.code, e.message);
          return /attempt required|policy|integrity/i.test(e.message);
        },
      );
    } finally {
      await c.query('rollback');
    }
    assert.equal(await count(), 1);
    console.log('PASS admin session, review, revocation, legacy write barrier', f.week);
  } finally {
    await c.end();
  }
}
module.exports = { login };
if (require.main === module)
  run().catch((e) => {
    console.error(
      e.message,
      e.stack?.split('\n').filter((l) => l.includes('transition.cjs')),
    );
    process.exitCode = 1;
  });
