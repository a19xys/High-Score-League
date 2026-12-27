const { connect, assert, ranking, base } = require('./api.cjs');
const { DatabaseSync } = require('node:sqlite');
const { createHash, verify } = require('node:crypto');
const path = require('node:path');
const fs = require('node:fs');
const sha = (data) => createHash('sha256').update(data).digest('hex');
const read = (f) =>
  fs
    .readFileSync(f, 'utf8')
    .trim()
    .split(/\r?\n/)
    .map((line) => JSON.parse(line));
async function main() {
  const c = await connect();
  try {
    await c.query('begin read only');
    const pac = require('./pac-receipt.json');
    const pacPack = require('./library/Pac-Man/pack.json');
    const pacTarget = { week: pacPack.weekId, pack: pac.packId, manifest: pac.competitionManifestSha256 };
    const visible = await ranking(),
      pacVisible = await ranking(pacTarget.week);
    const pacPolicy = (
      await c.query(
        'select mode,policy_fingerprint,frozen_at from public.week_competition_policies where week_id=$1',
        [pacTarget.week],
      )
    ).rows[0];
    assert.ok(pacPolicy.frozen_at && pacPolicy.mode === 'attempt');
    const {
      rows: [db],
    } = await c.query(
      `select current_database() as db, clock_timestamp() as checked,
    current_setting('server_version') as version, mode, frozen_at, policy_fingerprint, final_deadline_at
    from public.week_competition_policies p join public.weeks w on w.id=p.week_id where p.week_id=$1`,
      [base.week],
    );
    assert.ok(db.frozen_at && db.mode === 'attempt');
    const {
      rows: [totals],
    } = await c.query(`select count(*)::int as submissions,
    (select count(*)::int from hsl_attempt.results) as signatures,
    (select count(*)::int from hsl_attempt.actions) as actions,
    (select count(*)::int from public.weekly_results) as official_rows
    from public.submissions`);
    assert.equal(totals.submissions, totals.signatures);
    assert.equal(totals.official_rows, 0);
    const checks = [];
    for (const name of ['runs/offline1', 'runs/online1', 'runs/practice1', 'human', 'human-pac']) {
      const dir = path.join(__dirname, name);
      if (name === 'runs/offline1' && !fs.existsSync(path.join(dir, 'attempts.sqlite'))) continue;
      const isPac = name === 'human-pac';
      const target = isPac ? pacTarget : base,
        table = isPac ? pacVisible : visible;
      const policy = isPac ? pacPolicy : db;
      const local = new DatabaseSync(path.join(dir, 'attempts.sqlite'), { readOnly: true });
      const logs = fs
        .readdirSync(dir)
        .filter((n) => n.endsWith('.jsonl'))
        .flatMap((n) => read(path.join(dir, n)));
      try {
        assert.equal(local.prepare('pragma integrity_check').get().integrity_check, 'ok');
        assert.equal(local.prepare('pragma foreign_key_check').all().length, 0);
        const count = local.prepare('select count(*) n from session').get().n;
        const attempts = local
          .prepare(
            `select a.*,d.state delivery,d.receipt,s.pub,s.owner from attempt a
      join session s using(run) left join delivery d using(run,n) order by a.rowid`,
          )
          .all();
        const item = { profile: name, sessions: count, activity: [] };
        if (name.includes('practice')) {
          assert.equal(count, 0);
          assert.equal(attempts.length, 0);
          assert.ok(!logs.some((r) => r.grant || r.delivery || r.published));
        }
        for (const a of attempts) {
          const { rows } = await c.query(
            `select s.id,s.rom_name,s.player_id,s.score::int,s.is_valid,s.is_hidden,s.submitted_at,s.detected_at,g.public_key,
       g.week_id,g.issued,g.until_at,g.deliver_by,g.policy,g.manifest,g.pack_id,r.body,r.signature,r.digest
       from hsl_attempt.results r join public.submissions s on s.id=r.submission_id
       join hsl_attempt.sessions g on r.session_id=g.id where r.session_id=$1 and r.ordinal=$2`,
            [a.run, a.n],
          );
          const itemRow = {
            run: a.run,
            n: a.n,
            state: a.state,
            reason: a.reason,
            delivery: a.delivery,
            receipt: a.receipt,
          };
          item.activity.push(itemRow);
          if (a.state !== 'published') {
            assert.equal(rows.length, 0);
            assert.equal(a.delivery, null);
            assert.equal(a.body, null);
            continue;
          }
          assert.equal(rows.length, 1);
          const [r] = rows,
            msg = JSON.parse(r.body);
          assert.deepEqual(Buffer.from(a.body), r.body);
          assert.deepEqual(Buffer.from(a.sig), r.signature);
          assert.equal(a.pub, r.public_key);
          assert.equal(sha(r.body), r.digest);
          assert.ok(
            verify(
              null,
              r.body,
              { key: Buffer.from(a.pub, 'base64'), type: 'spki', format: 'der' },
              r.signature,
            ),
          );
          assert.equal(r.rom_name, isPac ? 'pacman' : 'invaders');
          assert.equal(r.pack_id, target.pack);
          assert.equal(r.manifest, target.manifest);
          assert.equal(r.week_id, target.week);
          assert.ok(r.is_valid && !r.is_hidden && r.player_id === a.owner && msg.owner === a.owner);
          assert.ok(
            msg.run === a.run &&
              msg.n === a.n &&
              msg.policy === r.policy &&
              r.policy === policy.policy_fingerprint,
          );
          assert.ok(r.until_at - r.issued === 14400000 && r.deliver_by - r.until_at === 86400000);
          assert.ok(msg.startLo >= +r.issued && msg.endHi < +r.until_at && +r.detected_at === msg.endHi);
          assert.equal(msg.score, r.score);
          assert.equal(a.receipt, r.id);
          assert.equal(a.delivery, 'confirmed');
          const frame = logs.find(
            (l) => l.event?.kind === 'consolidated' && l.event.run === a.run && l.event.id === a.n,
          );
          const pub = logs.find((l) => l.published && l.run === a.run && l.n === a.n);
          const response = logs.find((l) => l.delivery?.ack?.receipt === r.id);
          const stop = logs.find((l) => l.event?.kind === 'stop' && l.event.run === a.run);
          assert.ok(pub.alive && pub.published.hash === r.digest && pub.published.score === r.score);
          assert.ok(
            frame.event.score === msg.score &&
              frame.event.through === msg.end &&
              frame.event.begin === msg.begin,
          );
          assert.ok(response.delivery.ack.hash === r.digest && response.delivery.ack.run === a.run);
          assert.equal(+new Date(response.delivery.ack.acceptedAt), +r.submitted_at);
          if (name.startsWith('human')) {
            assert.ok(stop && response.time < stop.time && pub.time < response.time);
            assert.ok(
              table.includes(r.id) &&
                table.includes((isPac ? 'pacf3' : 'invf3') + ' · ' + r.score + ' puntos'),
            );
          }
          Object.assign(itemRow, {
            score: r.score,
            body: r.body.toString(),
            digest: r.digest,
            signature: r.signature.toString('base64'),
            pub: a.pub,
            publication: pub,
            ack: response.delivery.ack,
            received: response.time,
            stop: stop?.time,
            visibleInLatest: table.includes(r.id),
          });
        }
        if (['runs/online1', 'runs/offline1'].includes(name)) {
          const [a, b] = item.activity;
          assert.ok(a.score > 0 && a.delivery === 'confirmed' && b.reason === 'pause' && b.delivery === null);
        }
        if (name.startsWith('human')) assert.ok(item.activity.some((a) => a.delivery === 'confirmed'));
        checks.push(item);
      } finally {
        local.close();
      }
    }
    await c.query('rollback');
    console.log(JSON.stringify({ db, totals, visible, pacVisible, pacPolicy, checks }, null, 2));
  } finally {
    await c.end();
  }
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
