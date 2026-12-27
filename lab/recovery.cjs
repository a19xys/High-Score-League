const { DatabaseSync } = require('node:sqlite');
const { spawnSync } = require('node:child_process');
const path = require('node:path'),
  fs = require('node:fs'),
  crypto = require('node:crypto');
const {
  assert,
  origin,
  tokens,
  identity,
  call,
  sessions,
  submit,
  wait,
  connect,
  fixture,
} = require('./api.cjs');
const { open, launch } = require('../src/local/hsl-local-app/src/attempt/store.cjs');
const { controller } = require('../src/local/hsl-local-app/src/attempt/controller.cjs');
const owner = 'a0000000-0000-4000-8000-000000000001',
  other = owner.slice(0, -1) + '2';
const dir = () => fs.mkdtempSync(path.join(__dirname, 'runs/cut-'));
const dbFile = (home) => path.join(home, 'attempts.sqlite');
const terminate = () => process.exit(51);
const begin = (run, issued) => ({ run, kind: 'begin', id: 1, frame: 1, lo: issued + 1, hi: issued + 2 });
const final = (run, issued) => ({
  run,
  kind: 'consolidated',
  id: 1,
  begin: 1,
  through: 500,
  score: 50,
  lo: issued + 3,
  hi: issued + 4,
});
async function child(stage, home) {
  const store = open(dbFile(home), owner, (point) => {
    if (stage === point) terminate();
  });
  const key = store.generate();
  const c = await connect();
  let f;
  try {
    f = await fixture(c);
  } finally {
    await c.end();
  }
  const g = await call(sessions, { ...identity(f).request, pub: key.pub });
  assert.equal(g.status, 201);
  store.attach(g);
  store.event(begin(g.run, g.issued));
  if (stage === 'active') terminate();
  store.event(final(g.run, g.issued));
  const pkt = store.take({ r: g.run, n: 1 });
  if (stage === 'prePOST') terminate();
  await wait(10);
  if (stage === 'duringPOST') {
    // The test connection holds the week until this process dies. Observe a real in-flight HTTP write.
    const lock = await connect(),
      monitor = await connect();
    await lock.query('begin');
    await lock.query('select id from public.weeks where id=$1 for update', [g.week]);
    void submit(pkt).catch(() => {});
    for (let i = 0; i < 100; i++) {
      const {
        rows: [row],
      } = await monitor.query(
        "select exists(select from pg_stat_activity where usename='f2_web' and wait_event_type='Lock' and query like 'select w.id from public.weeks%') blocked",
      );
      if (row.blocked) terminate();
      await wait(20);
    }
    await lock.query('rollback');
    await lock.end();
    await monitor.end();
    throw Error('POST did not block');
  }
  const accepted = await submit(pkt);
  assert.equal(accepted.status, 201);
  fs.writeFileSync(path.join(home, 'diagnosis.json'), JSON.stringify(accepted));
  terminate();
}
async function replay(home, account, token, renew = false) {
  let rows = [],
    receipt;
  const app = controller({
    home,
    origin,
    owner: account,
    token,
    library: 'nonexistent',
    trace: (v) => {
      if (v.delivery?.ack) receipt = v.delivery.ack;
    },
    notify: (s) => {
      if (s.rows) rows = s.rows;
    },
  });
  try {
    await app.init();
    await app.sync();
    if (renew) {
      assert.equal(rows[0].delivery, 'uncertain');
      await app.identity({ owner: account, token: tokens.player });
    }
    return { rows, receipt };
  } finally {
    await app.stop();
  }
}
async function cuts() {
  for (const stage of ['active', 'between', 'before', 'after', 'prePOST', 'duringPOST', 'lostACK']) {
    const home = dir(),
      file = dbFile(home);
    const childRun = spawnSync(process.execPath, [__filename, stage, home], {
      windowsHide: true,
      timeout: 15000,
    });
    assert.equal(childRun.status, 51, String(childRun.stderr));
    const db = open(file, owner);
    const before = ['active', 'between', 'before'].includes(stage);
    assert.equal(db.recover(), before ? 1 : 0);
    assert.equal(db.info().integrity, 'ok');
    const [a] = db.list();
    db.close();
    assert.equal(a.state, before ? 'interrupted' : 'published');
    assert.equal(a.delivery, before ? null : stage === 'after' ? 'pending' : 'uncertain');
    const check = new DatabaseSync(file, { readOnly: true });
    const orphans = check
      .prepare(
        "select count(*) n from attempt a left join delivery d using(run,n) where (a.state='published')<>(d.state is not null)",
      )
      .get().n;
    assert.equal(orphans, 0);
    assert.equal(check.prepare('pragma foreign_key_check').all().length, 0);
    check.close();
    const wrong = await replay(home, other, tokens.other);
    assert.equal(wrong.rows.length, 0);
    assert.equal(wrong.receipt, undefined);
    const lost = stage === 'lostACK' ? JSON.parse(fs.readFileSync(path.join(home, 'diagnosis.json'))) : null;
    fs.writeFileSync(path.join(home, 'diagnosis.json'), 'unreadable');
    const result = await replay(home, owner, before ? tokens.player : 'expired', !before);
    assert.equal(result.rows.length, 1);
    if (!before) {
      assert.equal(result.receipt.verdict, lost || stage === 'duringPOST' ? 'duplicate' : 'accepted');
      if (lost) assert.equal(result.receipt.receipt, lost.receipt);
      assert.equal(result.rows[0].hash, a.hash);
      assert.equal(result.rows[0].delivery, 'confirmed');
    } else assert.equal(result.rows[0].delivery, null);
    console.log('PASS', stage, a.state, a.delivery, '=>', result.receipt?.verdict || 'no POST');
  }
}
async function locked() {
  const file = dbFile(dir()),
    w = launch(file, owner);
  const k = (await w.call('generate')).value,
    run = crypto.randomUUID();
  await w.call('attach', { owner, pub: k.pub, run, issued: 1, until: 1000 });
  await w.call('event', begin(run, 1));
  const second = new DatabaseSync(file);
  second.exec('begin immediate');
  let ticks = 0;
  const tick = setInterval(() => ticks++, 10);
  try {
    await assert.rejects(w.call('event', final(run, 1)), /locked/);
    assert.ok(ticks > 5);
  } finally {
    clearInterval(tick);
    second.exec('rollback');
    second.close();
  }
  const [a] = (await w.call('list')).value;
  assert.equal(a.delivery, null);
  assert.equal(a.state, 'active');
  await w.stop();
  console.log('PASS SQLite busy, UI event loop ticks', ticks);
  const backup = fs.readFileSync(file),
    copy = dbFile(dir());
  fs.writeFileSync(copy, Buffer.concat([Buffer.alloc(64), backup.subarray(64)]));
  const before = fs.readFileSync(copy);
  assert.throws(() => open(copy, owner), /database/);
  assert.deepEqual(fs.readFileSync(copy), before);
  console.log('PASS damaged copy unchanged');
}
function full() {
  const file = dbFile(dir());
  // Limit pages on this connection only. The filesystem is never filled.
  const exec = DatabaseSync.prototype.exec;
  let observed = false;
  DatabaseSync.prototype.exec = function (sql) {
    if (sql === 'BEGIN IMMEDIATE') {
      const n = this.prepare('pragma page_count').get().page_count;
      this.prepare('pragma max_page_count=' + n).get();
    }
    return exec.call(this, sql);
  };
  const db = open(file, owner),
    { pub } = db.generate(),
    run = crypto.randomUUID();
  try {
    db.attach({ owner, pub, run, issued: 1, until: 100000, policy: 'q', profile: 'a', week: 'w' });
    for (let id = 1; id <= 200; id++) {
      db.event({ ...begin(run, 1), id });
      try {
        db.event({ ...final(run, 1), id });
      } catch (e) {
        assert.equal(e.errcode, 13);
        observed = true;
        break;
      }
    }
  } finally {
    DatabaseSync.prototype.exec = exec;
    db.close();
  }
  assert.ok(observed);
  const recovered = open(file, owner);
  assert.equal(recovered.recover(), 1);
  const rows = recovered.list();
  assert.equal(rows[0].delivery, null);
  assert.ok(rows.slice(1).every((r) => r.state === 'published' && r.delivery === 'pending'));
  console.log('PASS SQLITE_FULL, retained', rows.length - 1, 'previous commits');
  recovered.close();
}
async function run() {
  if (process.argv[2]) return child(process.argv[2], process.argv[3]);
  await cuts();
  await locked();
  full();
}
run().catch((e) => {
  console.error(e.message, e.stack);
  process.exitCode = 1;
});
