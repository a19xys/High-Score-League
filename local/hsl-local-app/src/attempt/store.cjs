const { DatabaseSync } = require('node:sqlite');
const crypto = require('node:crypto');
const { parentPort, workerData, Worker } = require('node:worker_threads');
const { performance: p } = require('node:perf_hooks');
function digest(bytes) {
  return crypto.createHash('sha256').update(bytes).digest('hex');
}
function open(file, owner, checkpoint = () => {}) {
  const db = new DatabaseSync(file);
  const sql = (q, ...a) => db.prepare(q).run(...a);
  const one = (q, ...a) => db.prepare(q).get(...a);
  const schema = one('PRAGMA user_version').user_version;
  if (schema > 2) {
    db.close();
    throw Error('Versión de Actividad no compatible');
  }
  if (schema === 1) {
    sql('VACUUM INTO ?', file + '.v1-backup-' + crypto.randomUUID());
    db.exec(
      'BEGIN IMMEDIATE; ALTER TABLE attempt ADD COLUMN observed INTEGER; PRAGMA user_version=2; COMMIT',
    );
  }
  db.exec(
    'PRAGMA journal_mode=DELETE; PRAGMA synchronous=EXTRA; PRAGMA foreign_keys=ON; PRAGMA busy_timeout=1000;' +
      'CREATE TABLE IF NOT EXISTS session(run TEXT PRIMARY KEY,owner TEXT NOT NULL,pub TEXT NOT NULL,held TEXT,context TEXT NOT NULL);' +
      "CREATE TABLE IF NOT EXISTS attempt(run TEXT REFERENCES session, n INTEGER, start INTEGER, state TEXT CHECK(state IN ('active','published','rejected','interrupted')),reason TEXT, observed INTEGER, body BLOB,sig BLOB,PRIMARY KEY(run,n), CHECK((state='published')=(body IS NOT NULL AND sig IS NOT NULL)));" +
      "CREATE TABLE IF NOT EXISTS delivery(run TEXT,n INTEGER,state TEXT CHECK(state IN ('pending','uncertain','confirmed','denied')),receipt TEXT, PRIMARY KEY(run,n),FOREIGN KEY(run,n) REFERENCES attempt);",
  );
  if (!schema) db.exec('PRAGMA user_version=2');
  let keys, run, grantInfo, started;
  function active(n) {
    return one("SELECT start FROM attempt WHERE run=? AND n=? AND state='active'", run, n);
  }
  function find(r, n) {
    return one(
      'SELECT body,sig,d.state,held FROM attempt a JOIN session USING(run) JOIN delivery d USING(run,n) WHERE owner=? AND run=? AND n=?',
      owner,
      r,
      n,
    );
  }
  function publish(e) {
    const at = p.now(),
      a = active(e.id);
    if (!a || e.begin !== a.start || !keys || one('SELECT held FROM session WHERE run=?', run).held)
      throw Error('not active');
    const { week, profile, policy, until, issued } = grantInfo;
    const { lo: startLo, hi: startHi } = started;
    const { lo: endLo, hi: endHi } = e;
    if (
      ![startLo, startHi, endLo, endHi].every(Number.isSafeInteger) ||
      startLo > startHi ||
      endLo > endHi ||
      endLo <= startLo ||
      startLo < issued
    )
      throw Error('clock');
    if (!e.score || endHi >= until) {
      sql(
        "UPDATE attempt SET state='rejected',observed=?,reason=? WHERE run=? AND n=?",
        e.score,
        !e.score ? 'no_points' : 'deadline',
        run,
        e.id,
      );
      return;
    }
    const body = Buffer.from(
      JSON.stringify({
        domain: 'hsl.attempt/1',
        run,
        n: e.id,
        owner,
        week,
        profile,
        policy,
        begin: e.begin,
        end: e.through,
        score: e.score,
        startLo,
        startHi,
        endLo,
        endHi,
      }),
    );
    const t = p.now(),
      sig = crypto.sign(null, body, keys.privateKey),
      signMs = p.now() - t;
    const hash = digest(body),
      start = p.now();
    db.exec('BEGIN IMMEDIATE');
    try {
      sql("UPDATE attempt SET state='published',body=?,sig=? WHERE run=? AND n=?", body, sig, run, e.id);
      checkpoint('between');
      sql("INSERT INTO delivery VALUES(?,?,'pending',NULL)", run, e.id);
      checkpoint('before');
      db.exec('COMMIT');
    } catch (err) {
      if (db.isTransaction) db.exec('ROLLBACK');
      throw err;
    }
    const commit = p.now();
    checkpoint('after');
    return {
      hash,
      score: e.score,
      signMs,
      bodySize: body.length,
      sigSize: sig.length,
      transactionMs: commit - start,
      publicationMs: commit - at,
    };
  }
  return {
    info() {
      return {
        sqlite: one('select sqlite_version() v').v,
        sync: one('PRAGMA synchronous').synchronous,
        journal: one('PRAGMA journal_mode').journal_mode,
        integrity: one('PRAGMA integrity_check').integrity_check,
      };
    },
    generate() {
      if (keys || run) throw Error('one key');
      const t = p.now();
      keys = crypto.generateKeyPairSync('ed25519');
      return {
        genMs: p.now() - t,
        pub: keys.publicKey.export({ type: 'spki', format: 'der' }).toString('base64'),
      };
    },
    attach(grant) {
      if (
        run ||
        !keys ||
        grant.owner !== owner ||
        grant.pub !== keys.publicKey.export({ type: 'spki', format: 'der' }).toString('base64')
      )
        throw Error('grant');
      sql(
        'INSERT INTO session(run,owner,pub,context) VALUES(?,?,?,?)',
        grant.run,
        owner,
        grant.pub,
        JSON.stringify(grant),
      );
      run = grant.run;
      grantInfo = grant;
    },
    event(e) {
      if (!run || e.run !== run) throw Error('run');
      if (e.kind === 'begin') {
        if (one("SELECT 1 FROM attempt WHERE run=? AND state='active'", run)) throw Error('overlap');
        sql("INSERT INTO attempt(run,n,start,state) VALUES(?,?,?,'active')", run, e.id, e.frame);
        started = e;
      }
      if (e.kind === 'consolidated') return publish(e);
      if (e.kind === 'incident') {
        if (e.scope === 'shared') sql('UPDATE session SET held=? WHERE run=?', e.reason, run);
        sql(
          "UPDATE attempt SET state='rejected',reason=? WHERE run=? AND n=? AND state='active'",
          e.reason,
          run,
          e.id,
        );
      }
      if (e.kind === 'broken' || e.kind === 'stop')
        sql(
          "UPDATE attempt SET state='interrupted',reason=? WHERE run=? AND state='active'",
          e.reason || 'stop',
          run,
        );
    },
    recover() {
      if (keys) throw Error('live session');
      return sql(
        "UPDATE attempt SET state='interrupted',reason='restart' WHERE state='active' AND run IN (SELECT run FROM session WHERE owner=?)",
        owner,
      ).changes;
    },
    pending() {
      return db
        .prepare(
          "SELECT run,n FROM delivery JOIN session USING(run) WHERE owner=? AND held IS NULL AND state IN ('pending','uncertain') ORDER BY delivery.rowid",
        )
        .all(owner);
    },
    list(summaryOnly = false) {
      return db
        .prepare(
          "SELECT run,n,start,a.state,reason,held,observed,body,d.state delivery,receipt,json_extract(context,'$.issued') issued,json_extract(context,'$.week') week,json_extract(context,'$.pack') pack,json_extract(context,'$.deliverBy') deadline FROM attempt a JOIN session USING(run) LEFT JOIN delivery d USING(run,n) WHERE owner=? ORDER BY a.rowid DESC",
        )
        .all(owner)
        .map(({ body, ...x }) => ({
          ...x,
          result: body ? JSON.parse(Buffer.from(body)) : null,
          hash: body && !summaryOnly ? digest(body) : null,
        }));
    },
    take({ r, n }) {
      const f = find(r, n);
      if (!f || f.held || ['confirmed', 'denied'].includes(f.state)) return null;
      const body = Buffer.from(f.body);
      const obj = JSON.parse(body);
      if (obj.owner !== owner || obj.run !== r || obj.n !== n) throw Error('binding');
      sql("UPDATE delivery SET state='uncertain' WHERE run=? AND n=?", r, n);
      return { run: r, n, body: body.toString('base64'), sig: Buffer.from(f.sig).toString('base64') };
    },
    confirm({ r, n, ack }) {
      const f = find(r, n);
      if (
        !f ||
        f.state !== 'uncertain' ||
        ack.run !== r ||
        ack.n !== n ||
        ack.owner !== owner ||
        ack.hash !== digest(f.body) ||
        !ack.receipt
      )
        throw Error('ack');
      sql("UPDATE delivery SET state='confirmed',receipt=? WHERE run=? AND n=?", ack.receipt, r, n);
    },
    deny({ r, n, code, hash }) {
      const f = find(r, n);
      if (f?.state !== 'uncertain' || digest(f.body) !== hash) throw Error('denial');
      sql("UPDATE delivery SET state='denied',receipt=? WHERE run=? AND n=?", code, r, n);
    },
    finish() {
      try {
        if (run)
          sql("UPDATE attempt SET state='interrupted',reason='exit' WHERE run=? AND state='active'", run);
      } finally {
        keys = null;
        run = null;
        grantInfo = null;
        started = null;
      }
    },
    close() {
      keys = null;
      db.close();
    },
  };
}
if (parentPort) {
  const store = open(workerData.file, workerData.owner);
  parentPort.on('message', ({ i, op, arg }) => {
    try {
      const t = p.now(),
        value = store[op](arg);
      parentPort.postMessage({ i, value, ms: p.now() - t });
    } catch (err) {
      parentPort.postMessage({ i, error: String(err) });
    }
  });
}
function launch(file, owner) {
  const w = new Worker(__filename.replace(/([\\/])app\.asar([\\/])/, '$1app.asar.unpacked$2'), {
    workerData: { file, owner },
  });
  const pending = new Map();
  let seq = 0,
    dead;
  w.on('message', ({ i, error, ...out }) => {
    const [yes, no] = pending.get(i);
    pending.delete(i);
    if (error) no(Error(error));
    else yes(out);
  });
  const fail = (e) => {
    dead = e;
    for (const [, no] of pending.values()) no(e);
    pending.clear();
  };
  w.on('error', fail);
  w.on('exit', () => fail(Error('worker exited')));
  const call = (op, arg) =>
    new Promise((yes, no) => {
      if (dead) return no(dead);
      pending.set(++seq, [yes, no]);
      w.postMessage({ i: seq, op, arg });
    });
  return {
    call,
    async stop() {
      try {
        await call('close');
      } finally {
        await w.terminate();
      }
    },
  };
}
module.exports = { open, launch, digest };
