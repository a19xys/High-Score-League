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
    const home = require('../local/hsl-local-app/src/attempt/launcher.cjs').homeFor;
    const profiles = [
      'ordinary',
      'resume-qa',
      'runs/late',
      ...fs
        .readdirSync(path.join(__dirname, 'runs'))
        .filter((n) => n.startsWith('pac-'))
        .map((n) => 'runs/' + n),
    ];
    for (const name of profiles) {
      const dir = name.startsWith('runs/')
        ? path.join(__dirname, name)
        : home(
            {
              userDataDir: path.join(__dirname, name, 'hsl'),
              hslOrigin: 'http://localhost:36643',
              supabaseUrl: 'http://127.0.0.1:56644',
            },
            'a0000000-0000-4000-8000-000000000001',
          );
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
            `select a.*,d.state delivery,d.receipt,s.pub,s.owner,json_extract(s.context,'$.pack') pack from attempt a
      join session s using(run) left join delivery d using(run,n) order by a.rowid`,
          )
          .all();
        const item = { profile: name, sessions: count, activity: [] };
        for (const a of attempts) {
          const isPac = a.pack === pacTarget.pack;
          const target = isPac ? pacTarget : base, table = isPac ? pacVisible : visible;
          const policy = isPac ? pacPolicy : db;
          assert.equal(a.pack, target.pack);
          const { rows } = await c.query(
            `select s.id,s.rom_name,s.player_id,s.score::int,s.is_valid,s.is_hidden,s.submitted_at,s.detected_at,g.public_key,
       g.week_id,g.issued,g.until_at,g.deliver_by,g.policy,g.manifest,g.pack_id,r.body,r.signature,r.digest
       from hsl_attempt.results r join public.submissions s on s.id=r.submission_id
       join hsl_attempt.sessions g on r.session_id=g.id where r.session_id=$1 and r.ordinal=$2`,
            [a.run, a.n],
          );
          const itemRow = {
            game: a.pack,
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
          assert.ok(table.includes(r.id));
          Object.assign(itemRow, {
            score: r.score,
            digest: r.digest,
            visible: true,
            signatureVerified: true,
          });
        }
        if (name === 'runs/late') {
          const events = logs.filter((l) => l.event?.id === 1).map((l) => l.event);
          const start = events.find((e) => e.kind === 'begin'),
            valid = events.find((e) => e.kind === 'valid');
          assert.equal(start.ships, 2);
          assert.ok(valid.frame > start.frame + 1 && valid.ships === 2);
          assert.ok(logs.some((l) => l.alive && l.published?.score === item.activity[0].score));
          assert.equal(item.activity[1].reason, 'pause');
          item.start = start.frame;
          item.allocated = valid.frame;
        }
        assert.ok(item.activity.some((a) => a.delivery === 'confirmed'));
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
