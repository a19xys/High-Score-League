// Disposable databases only. 46 artificial pre-contract rows, never a production backup.
const { connect, assert } = require('./api.cjs');
const { createHash } = require('node:crypto');
const fs = require('node:fs'),
  path = require('node:path');
const migrations = path.join(__dirname, '../supabase/migrations');
async function snapshot(db) {
  const c = await connect(db);
  try {
    const result = {};
    for (const name of [
      'profiles',
      'seasons',
      'weeks',
      'season_memberships',
      'launcher_packs',
      'submissions',
      'weekly_results',
      'week_competition_policies',
    ]) {
      const { rows } = await c.query(
        'select to_jsonb(x) row from public.' + name + ' x order by to_jsonb(x)::text',
      );
      result[name] = [rows.length, createHash('sha256').update(JSON.stringify(rows)).digest('hex')];
    }
    return result;
  } finally {
    await c.end();
  }
}
async function run() {
  const owner = await connect('postgres');
  try {
    const source = await connect();
    const functions = await source.query(
      "select pg_get_functiondef(oid) body from pg_proc where pronamespace='auth'::regnamespace and proname in ('uid','role')",
    );
    await source.end();
    await owner.query('create database f4_history');
    const c = await connect('f4_history');
    try {
      await c.query('create schema auth;create table auth.users(id uuid primary key)');
      for (const f of functions.rows) await c.query(f.body);
      await c.query(fs.readFileSync(path.join(__dirname, 'bootstrap.sql'), 'utf8'));
      for (const file of fs
        .readdirSync(migrations)
        .sort()
        .filter((f) => /^00.*[.]sql$/.test(f)))
        await c.query(fs.readFileSync(path.join(migrations, file), 'utf8'));
      await c.query('commit');
      const seed = fs.readFileSync(path.join(__dirname, 'seed.sql'), 'utf8');
      await c.query(
        "insert into auth.users select ('a0000000-0000-4000-8000-00000000000'||i)::uuid from generate_series(1,3) i",
      );
      const start = seed.indexOf('insert into public.profiles'),
        end = seed.indexOf('insert into public.week_competition_policies');
      await c.query(seed.slice(start, end));
      await c.query(
        "insert into public.submissions(week_id,player_id,score,screenshot_path,is_hidden,is_valid) select w.id,m.player_id,1000+i,'synthetic/'||i,i%3=0,i%5<>0 from public.weeks w join public.season_memberships m using(season_id) cross join generate_series(1,46) i",
      );
      await c.query(seed.slice(end).replace("'attempt',pack_id,3,3", "'protected_v2',pack_id,2,2"));
    } finally {
      await c.end();
    }
    const before = await snapshot('f4_history');
    assert.equal(before.submissions[0], 46);
    await owner.query('create database f4_restored template f4_history');
    assert.deepEqual(await snapshot('f4_restored'), before);
    const restored = await connect('f4_restored');
    try {
      await restored.query('begin');
      for (const name of fs
        .readdirSync(migrations)
        .sort()
        .filter((f) => /^2026.*attempt.*[.]sql$/.test(f))) {
        console.log('Applying to restored copy', name);
        await restored.query(fs.readFileSync(path.join(migrations, name), 'utf8'));
      }
      await restored.query('commit');
      const {
        rows: [policy],
      } = await restored.query('select mode,frozen_at from public.week_competition_policies');
      assert.deepEqual(policy, { mode: 'protected_v2', frozen_at: null });
      await assert.rejects(
        restored.query(
          'insert into public.submissions(week_id,competition_integrity_version) select id,3 from public.weeks',
        ),
        /wrong protocol/,
      );
    } finally {
      await restored.end();
    }
    assert.deepEqual(await snapshot('f4_restored'), before);
    assert.deepEqual(await snapshot('f4_history'), before);
    console.log(
      'PASS 0035 -> restored clone -> attempt schema, 46 synthetic rows, identical contents, old mode, new protocol refused',
      before,
    );
  } finally {
    await owner.end();
  }
}
run().catch((e) => {
  console.error(e.message, e.code, e.position, e.detail);
  process.exitCode = 1;
});
