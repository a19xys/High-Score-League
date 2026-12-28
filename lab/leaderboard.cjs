// Check the ordinary, signed-in, server-rendered page using Supabase SSR cookies.
const { createServerClient } = require('@supabase/ssr'),
  assert = require('node:assert/strict');
const { env } = require('./platform.cjs');
const { connect } = require('./postgres.cjs');
const { createHmac } = require('node:crypto');
async function run() {
  const jar = new Map();
  const client = createServerClient(env.NEXT_PUBLIC_SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_ANON_KEY, {
    cookies: {
      getAll: () => [...jar].map(([name, value]) => ({ name, value })),
      setAll: (values) => values.forEach(({ name, value }) => jar.set(name, value)),
    },
  });
  const { data, error } = await client.auth.signInWithPassword({
    email: 'player@example.invalid',
    password: createHmac('sha256', require('./db-private.json').owner).update('player').digest('hex'),
  });
  if (error) throw error;
  const c = await connect();
  try {
    const { rows } = await c.query(
      "select week_id,pack_id from launcher_packs where status='published' and pack_id not like 'test-%'",
    );
    for (const w of rows) {
      const response = await fetch('http://localhost:36643/weeks/' + w.week_id, {
        redirect: 'error',
        headers: { cookie: [...jar].map(([a, b]) => a + '=' + b).join('; ') },
      });
      const html = (await response.text())
        .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
        .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '')
        .replace(/<[^>]+>/g, ' ')
        .replace(/\s+/g, ' ');
      const result = await c.query(
        'select s.id,s.player_id,s.score,s.client_version,s.is_valid,s.is_hidden,r.session_id,r.ordinal,r.digest,p.frozen_at from public.submissions s join hsl_attempt.results r on r.submission_id=s.id join week_competition_policies p on p.week_id=s.week_id where s.week_id=$1 and s.player_id=$2 order by score desc',
        [w.week_id, data.user.id],
      );
      console.log(w.pack_id, response.status, html.slice(-950), result.rows);
      assert.equal(response.status, 200);
      if (result.rowCount) {
        assert.ok(html.toLowerCase().includes('jugadorf2'));
        assert.ok(html.replace(/[.,]/g, '').includes(String(result.rows[0].score)));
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
