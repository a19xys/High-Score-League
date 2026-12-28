// Run with NODE_EXTRA_CA_CERTS set to the Supabase root certificate.
// Test only the QA pool via a temporary role. Never print the password or DSN.
const { Pool } = require('../node_modules/pg');
const assert = require('node:assert/strict');
const user = 'hsl_qa_readiness.csqmlhqtyycjeyjmjtcn';
const host = 'aws-0-eu-central-1.pooler.supabase.com';
async function password() {
  if (process.env.QA_POOL_PASSWORD) return process.env.QA_POOL_PASSWORD;
  const s = process.stdin;
  if (!s.isTTY) throw Error('Use QA_POOL_PASSWORD');
  s.setRawMode(true);
  process.stdout.write('QA secret input ready\n');
  let p = '';
  try {
    for await (const chunk of s) {
      p += chunk.toString();
      if (/[\r\n]/.test(p)) return p.trim();
      if (p.length > 150 || p.includes('\x03')) throw Error('input');
    }
  } finally {
    s.setRawMode(false);
    s.pause();
  }
}
async function run() {
  const pass = await password();
  assert.ok(pass && pass.length >= 24);
  const pool = new Pool({
    connectionString: 'postgresql://' + user + ':' + encodeURIComponent(pass) + '@' + host + ':5432/postgres',
    ssl: { rejectUnauthorized: true },
    max: 4,
    connectionTimeoutMillis: 4000,
    idleTimeoutMillis: 15000,
  });
  try {
    for (const end of ['rollback', 'commit']) {
      const c = await pool.connect();
      try {
        assert.ok(c.connection.stream.authorized);
        const original = (await c.query('select current_user u')).rows[0].u;
        assert.equal(original, 'hsl_qa_readiness');
        await c.query('begin');
        await c.query('set local role service_role');
        await c.query("set local statement_timeout = '6s'");
        const {
          rows: [r],
        } = await c.query(
          "select current_user as actor,(select count(*)::int from hsl_attempt.results) as receipts,(select count(*)::int from public.profiles) as profiles,has_table_privilege('hsl_attempt.results','insert') as can_write",
        );
        assert.deepEqual(r, { actor: 'service_role', receipts: 0, profiles: 0, can_write: true });
        await c.query(
          'select w.id from public.weeks w join public.week_competition_policies p on p.week_id=w.id for update of w,p',
        );
        await c.query(end);
        assert.equal((await c.query('select current_user u')).rows[0].u, original);
        console.log('PASS', c.connection.stream.getProtocol(), end, 'local role restored, no data changed');
      } finally {
        c.release();
      }
    }
  } finally {
    await pool.end();
  }
}
run().catch((e) => {
  console.error(e.code || e.name);
  process.exitCode = 1;
});
