/* Protocol tests on isolated artificial weeks. The DB clock is never changed.
   A dated session fixture stands in for a grant opened 25 hours ago. */
const { assert, connect, identity, fixture, packet, submit, moderate, wait } = require('./api.cjs');
const player = 'a0000000-0000-4000-8000-000000000001';
async function main() {
  const asPlayer = await require('./transition.cjs').login('player');
  const c = await connect();
  const query = (sql, args) => c.query(sql, args);
  const row = async (...args) => (await query(...args)).rows[0];
  try {
    const f = await fixture(c),
      x = identity(f),
      req = x.request;
    // Keep this closed week visible, outside the artificial future weeks of the race tests.
    const { id: season } = await row(
      "insert into public.seasons(name,slug,status,starts_at,ends_at) values ('QA cierre',$1,'active',now()-interval '2 days',now()+interval '1 day') returning id",
      ['qa-' + f.week],
    );
    await query('insert into public.season_memberships(season_id,player_id) values ($1,$2)', [
      season,
      player,
    ]);
    const p = await row('select policy_fingerprint from public.week_competition_policies where week_id=$1', [
      f.week,
    ]);
    await query(
      `update public.weeks set season_id=$2,week_number=1,status='closed',public_start_at=now()-interval '30 hours',
    public_freeze_at=now()-interval '26 hours',final_deadline_at=date_trunc('milliseconds',now()+interval '4 seconds'-interval '24 hours')
    where id=$1`,
      [f.week, season],
    );
    const data = await row(
      `insert into hsl_attempt.sessions(request_id,player_id,week_id,pack_id,manifest,policy,profile,public_key,issued,until_at,deliver_by,hide_at)
    select $1,$2,id,$4,$5,$6,$7,$8,final_deadline_at-interval '1 hour',final_deadline_at,final_deadline_at+interval '24 hours',public_freeze_at
    from public.weeks where id=$3 returning id,issued,deliver_by`,
      [req.request, player, f.week, f.pack, req.manifest, p.policy_fingerprint, req.profile, req.pub],
    );
    const g = {
      owner: player,
      run: data.id,
      week: f.week,
      policy: p.policy_fingerprint,
      profile: req.profile,
      issued: +data.issued,
    };
    const a = packet(g, x.privateKey, 1, 100),
      b = packet(g, x.privateKey, 2, 200);
    const first = await submit(a);
    assert.equal(first.status, 201, JSON.stringify(first));
    const stored = await row(
      `select is_hidden,frozen_at from public.submissions s join public.week_competition_policies p using(week_id) where s.id=$1`,
      [first.receipt],
    );
    assert.ok(stored.is_hidden && stored.frozen_at);
    // A final-stretch row stays marked hidden, but becomes visible after the close.
    const response = await asPlayer('/weeks/' + f.week);
    assert.equal(response.status, 200);
    const page = (await response.text())
      .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
      .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '')
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ');
    console.log('SSR after closure', page.slice(-360));
    assert.match(page, /jugadorf2\s+100\b/i);
    assert.equal((await moderate(first.receipt, { operation: 'review' })).status, 200);
    const ratify = () => query("update public.weeks set status='published' where id=$1", [f.week]);
    await assert.rejects(ratify(), /DELIVERY_WINDOW/);
    console.log(
      'PASS hidden first result frozen atomically, visible at closure, early ratification denied',
      first.receipt,
    );
    const ms = +(
      await row('select extract(epoch from ($1::timestamptz-clock_timestamp()))*1000 ms', [data.deliver_by])
    ).ms;
    assert.ok(ms > 0);
    await wait(ms + 25);
    await assert.rejects(ratify(), /UNRESOLVED/);
    assert.equal((await moderate(first.receipt, { operation: 'resolve' })).status, 200);
    assert.equal((await submit(b)).code, 'EXPIRED');
    const duplicate = await submit(a);
    assert.equal(duplicate.status, 200);
    assert.equal(duplicate.receipt, first.receipt);
    await ratify();
    assert.equal((await moderate(first.receipt, { isValid: false })).code, 'RATIFIED');
    console.log('PASS expiry, late duplicate, open review, resolution and post-ratification guard');
    // Put the SQL guard at D-1ms, D and D+1ms using its own transaction start.
    // All three experiments are rolled back. No HTTP client controls this value.
    const w = await fixture(c),
      other = identity(w);
    for (const delta of [-1, 0, 1]) {
      await query('begin');
      try {
        const ss = await row(
          `with d as (select transaction_timestamp()-$1::int*interval '1 ms' v)
      insert into hsl_attempt.sessions(request_id,player_id,week_id,pack_id,manifest,policy,profile,public_key,issued,until_at,deliver_by,hide_at)
      select $2,$3,week_id,launcher_pack_id,$5,policy_fingerprint,$6,$7,v-interval '25 hours',v-interval '24 hours',v,null
      from public.week_competition_policies,d where week_id=$4 returning id,policy,issued`,
          [delta, other.request.request, player, w.week, req.manifest, req.profile, other.request.pub],
        );
        const pkt = packet(
          {
            run: ss.id,
            owner: player,
            week: w.week,
            profile: req.profile,
            issued: +ss.issued,
            policy: ss.policy,
          },
          other.privateKey,
        );
        const result = await row(
          `insert into hsl_attempt.results(session_id,ordinal,submission_id,body,signature)
      values($1,1,gen_random_uuid(),decode($2,'base64'),decode($3,'base64')) returning submission_id`,
          [ss.id, pkt.body, pkt.sig],
        );
        const insert = () =>
          query(
            `insert into public.submissions(id,week_id,player_id,score,source,rom_name,mame_version,client_version,detected_at,
      launcher_pack_id,competition_integrity_version,competition_manifest_sha256,competition_policy_fingerprint,duplicate_key)
      values ($1,$2,$3,100,'mame_memory','invaders','0.287','0.3.1',$4,$5,3,$6,$7,$8)`,
            [
              result.submission_id,
              w.week,
              player,
              new Date(+ss.issued + 4),
              w.pack,
              req.manifest,
              ss.policy,
              'lab-' + ss.id,
            ],
          );
        if (delta < 0) await insert();
        else await assert.rejects(insert(), /attempt mismatch/);
        console.log('PASS DB boundary delta(ms)', delta, delta < 0 ? 'eligible' : 'rejected');
      } finally {
        await query('rollback');
      }
    }
  } finally {
    await c.end();
  }
}
main().catch((e) => {
  console.error(e.message, e.stack);
  process.exitCode = 1;
});
