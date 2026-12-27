// Reconcile the exact pending bytes kept across two isolated NSIS upgrades.
const { assert, connect } = require('./api.cjs');
const { DatabaseSync } = require('node:sqlite');
const { spawnSync } = require('node:child_process');
const path = require('node:path'),
  fs = require('node:fs');
function pending(file) {
  const db = new DatabaseSync(file, { readOnly: true });
  try {
    const r = db
      .prepare("select * from attempt join delivery using(run,n) where delivery.state='uncertain'")
      .get();
    assert.ok(r);
    return r;
  } finally {
    db.close();
  }
}
async function run() {
  const c = await connect();
  try {
    let id;
    for (const name of ['0.3.0', '0.3.1', 'original']) {
      const dir = name === 'original' ? 'offline1' : 'resume-' + name;
      const dest = path.join(__dirname, 'runs', dir);
      const filename = path.join(dest, 'attempts.sqlite');
      if (name !== 'original') {
        fs.mkdirSync(dest);
        fs.copyFileSync(
          path.resolve(__dirname, '../../distribution/profiles', name, 'attempts.sqlite'),
          filename,
        );
      }
      const a = pending(filename);
      const result = spawnSync(process.execPath, [path.join(__dirname, 'play.cjs'), 'recover', dir], {
        cwd: __dirname,
        encoding: 'utf8',
        windowsHide: true,
        timeout: 25000,
      });
      assert.equal(result.status, 0, result.stderr);
      const db = new DatabaseSync(filename, { readOnly: true });
      const d = db.prepare('select * from delivery where run=? and n=?').get(a.run, a.n);
      db.close();
      assert.equal(d.state, 'confirmed');
      const { rows } = await c.query('select * from hsl_attempt.results where session_id=$1 and ordinal=$2', [
        a.run,
        a.n,
      ]);
      assert.equal(rows.length, 1);
      const [r] = rows;
      assert.equal(d.receipt, r.submission_id);
      assert.deepEqual(Buffer.from(a.body), r.body);
      assert.deepEqual(Buffer.from(a.sig), r.signature);
      id ??= d.receipt;
      assert.equal(id, d.receipt);
      console.log('PASS', name, id, 'same bytes, signature, receipt, no pack, one row');
    }
  } finally {
    await c.end();
  }
}
run().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
