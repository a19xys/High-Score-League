const assert = require('node:assert/strict');
const { generateKeyPairSync, sign, randomUUID } = require('node:crypto');
const { connect } = require('./postgres.cjs');
const tokens = require('./db-private.json');
const origin = 'http://127.0.0.1:36643';
const sessions = '/api/launcher/competition/sessions',
  attempts = '/api/submissions/attempts';
const base = {
  week: '7e8576e0-cab6-495c-9030-8e405d31dcad',
  pack: 'space-invaders-s1-w1-r2',
  manifest: require('./provenance.json').competitionManifestSha256,
  client: '0.3.2',
  profile: 'mame-0.287/hsl-0.4.0/invaders-game-mode-final-v1',
};
async function call(route, body, who = 'player') {
  const res = await fetch(origin + route, {
    method: route.startsWith('/api/admin/') ? 'PATCH' : 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(12000),
    headers: { 'content-type': 'application/json', authorization: 'Bearer ' + tokens[who] },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  });
  const text = await res.text();
  try {
    return { status: res.status, ...JSON.parse(text) };
  } catch {
    throw Error(route + ' ' + res.status + ' ' + text.slice(0, 40));
  }
}
function identity(fields = {}) {
  const { publicKey, privateKey } = generateKeyPairSync('ed25519');
  const request = {
    ...base,
    ...fields,
    request: randomUUID(),
    pub: publicKey.export({ format: 'der', type: 'spki' }).toString('base64'),
  };
  return { request, privateKey, open: () => call(sessions, request) };
}
function packet(g, key, n = 1, score = 100, extra = {}) {
  const { run, owner, week, profile, policy, issued } = g;
  const body = Buffer.from(
    JSON.stringify({
      domain: 'hsl.attempt/1',
      run,
      n,
      owner,
      week,
      profile,
      policy,
      begin: n * 1000,
      end: n * 1000 + 300,
      score,
      startLo: issued + n * 2,
      startHi: issued + n * 2 + 1,
      endLo: issued + n * 2 + 1,
      endHi: issued + n * 2 + 2,
      ...extra,
    }),
  );
  return { run, n, body: body.toString('base64'), sig: sign(null, body, key).toString('base64') };
}
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
async function grant(fields) {
  const user = identity(fields),
    g = await user.open();
  assert.equal(g.status, 201, JSON.stringify(g));
  await wait(20);
  return { g, user, make: (...rest) => packet(g, user.privateKey, ...rest) };
}
async function fixture(c) {
  const week = randomUUID(),
    pack = 'test-' + week;
  await c.query(
    `insert into public.weeks(id,game_id,season_id,status,week_number,public_start_at,public_freeze_at,final_deadline_at)
 select $1,game_id,season_id,'active',(select max(week_number)+1 from public.weeks),now()-interval '1 day',now()+interval '1 hour',now()+interval '2 hours'
 from public.weeks where id=$2`,
    [week, base.week],
  );
  await c.query(
    `insert into public.launcher_packs(pack_id,week_id,sha256,size_bytes,competition_manifest_sha256)
 select $1,$2,sha256,size_bytes,competition_manifest_sha256 from public.launcher_packs where pack_id=$3`,
    [pack, week, base.pack],
  );
  await c.query("update public.launcher_packs set status='published' where pack_id=$1", [pack]);
  await c.query(
    `insert into public.week_competition_policies(week_id,mode,launcher_pack_id,evidence_version,guard_version,rom_name,mame_version,plugin_version,dips)
 select $1,mode,$2,evidence_version,guard_version,rom_name,mame_version,plugin_version,dips from public.week_competition_policies where week_id=$3`,
    [week, pack, base.week],
  );
  return { week, pack };
}
const revoke = (id, reason = 'sanción de prueba', role = 'admin') =>
  call('/api/admin/competition-sessions/' + id, { reason }, role);
const moderate = (id, data, role = 'admin') =>
  call('/api/admin/submissions/' + id, { reason: 'revisión de QA', ...data }, role);
const submit = (data, role) => call(attempts, data, role);
async function ranking(week = base.week) {
  const { env } = require('./platform.cjs');
  const { createClient } = require('@supabase/supabase-js');
  const player = createClient(env.NEXT_PUBLIC_SUPABASE_URL, env.NEXT_PUBLIC_SUPABASE_ANON_KEY, {
    auth: { persistSession: false, autoRefreshToken: false },
    global: { headers: { Authorization: 'Bearer ' + tokens.player } },
  });
  const { data, error } = await player
    .from('submissions')
    .select('id,score')
    .eq('week_id', week)
    .eq('is_valid', true)
    .eq('is_hidden', false)
    .order('score', { ascending: false });
  if (error) throw error;
  return data.map((r) => r.score + ' ' + r.id).join(' ');
}
module.exports = {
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
};
