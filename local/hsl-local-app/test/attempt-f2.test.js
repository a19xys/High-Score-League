const test = require('node:test');
const assert = require('node:assert/strict');
const { channel } = require('../src/attempt/protocol.cjs');
const { observationClock } = require('../src/attempt/controller.cjs');
const { open, digest } = require('../src/attempt/store.cjs');
const { send } = require('../src/attempt/delivery.cjs');
const { randomUUID } = require('node:crypto');

const owner = 'one',
  run = randomUUID(),
  id = { r: run, n: 1 };
const base = { run, id: 1 };
function start() {
  const db = open(':memory:', owner);
  const { pub } = db.generate();
  db.attach({
    pub,
    run,
    owner,
    week: 'w',
    policy: 'p',
    profile: 'q',
    issued: 100,
    until: 500,
    deliverBy: 800,
  });
  db.event({ ...base, kind: 'begin', frame: 1, lo: 110, hi: 112 });
  return db;
}
function end(db, hi = 300) {
  return db.event({ ...base, kind: 'consolidated', begin: 1, through: 200, score: 150, lo: hi - 2, hi });
}

test('Monotonic anchors survive civil clock changes, retries only widen uncertainty', () => {
  const read = observationClock(1000, 25, 40);
  const system = Date.now;
  try {
    Date.now = () => 0;
    assert.deepEqual(read(45.75), { lo: 1005, hi: 1021 });
    Date.now = () => 9999999999999;
    assert.deepEqual(read(46), { lo: 1006, hi: 1022 });
    const retry = observationClock(1000, 25, 50);
    assert.deepEqual(retry(55), { lo: 1005, hi: 1031 });
    assert.throws(() => read(41), /clock/);
    assert.throws(() => observationClock(1, 2, 1), /clock/);
  } finally {
    Date.now = system;
  }
});

test('At H or H+1 the observed result stays visible without a signed publication', () => {
  for (const time of [499, 500, 501]) {
    const db = start();
    try {
      end(db, time);
      const [row] = db.list();
      if (time === 499) assert.equal(row.delivery, 'pending');
      else {
        assert.equal(row.reason, 'deadline');
        assert.equal(row.delivery, null);
        assert.equal(row.observed, 150);
        assert.equal(row.hash, null);
      }
    } finally {
      db.close();
    }
  }
});

test('A shared incident holds a previous score without losing its bytes or accepted receipt', () => {
  for (const accepted of [true, false]) {
    const db = start();
    try {
      const pub = end(db);
      if (accepted) {
        db.take(id);
        db.confirm({ ...id, ack: { run, n: 1, owner, hash: pub.hash, receipt: 'original' } });
      }
      db.event({ run, id: 2, kind: 'begin', frame: 250, lo: 310, hi: 312 });
      db.event({ run, id: 2, kind: 'incident', reason: 'configuration', scope: 'shared' });
      const [b, a] = db.list();
      assert.equal(a.hash, pub.hash);
      assert.equal(a.held, 'configuration');
      assert.equal(a.receipt, accepted ? 'original' : null);
      assert.equal(b.delivery, null);
      assert.equal(db.take(id), null);
    } finally {
      db.close();
    }
  }
});

test('Stream accepts fragmented UTF-8 and noise, rejects wrong run, gaps, reordering and oversized lines', () => {
  const profile = { version: '0.287', rom: 'invaders', strategy: 's' };
  for (const fault of ['identity', 'order', 'ordinal', 'boundary', 'oversize', 'json', 'truncated', 'none']) {
    const events = [];
    const c = channel(run, (e) => events.push(e), profile);
    const line = (e) => 'HSL1|' + JSON.stringify(e) + '\r\n';
    const hello = { kind: 'hello', run, seq: 1, frame: 0, id: 0, version: '0.287' };
    const ready = { kind: 'ready', run, id: 0, seq: 2, frame: 1, ...profile };
    let text = 'diagnóstico á\n' + line(hello) + line(hello) + line(ready);
    text += {
      identity: line({ ...ready, run: 'wrong' }),
      order: line(hello),
      ordinal: line({ ...ready, seq: 3, id: 2 }),
      boundary: line({ ...ready, seq: 3 }),
      oversize: 'x'.repeat(4097),
      json: 'HSL1|{\n',
      truncated: 'HSL1|',
      none: line({ ...ready, seq: 3, kind: 'pulse', frame: 301 }),
    }[fault];
    for (const byte of Buffer.from(text)) c.push(Buffer.of(byte));
    const result = c.close();
    assert.equal(result.duplicates, 1);
    assert.equal(result.failed, fault !== 'none');
    if (result.failed) assert.equal(events.at(-1).reason, fault);
  }
});

test('Only a matching service, identity, status, receipt and digest confirm delivery', async (t) => {
  const origin = 'http://127.0.0.1:36643';
  const db = start();
  try {
    end(db);
    const pkt = db.take(id);
    const ack = {
      ok: true,
      verdict: 'accepted',
      run,
      n: 1,
      owner,
      hash: digest(Buffer.from(pkt.body, 'base64')),
      receipt: randomUUID(),
      acceptedAt: new Date().toISOString(),
    };
    const responses = [
      [204, null],
      [503, ack],
      [429, ack],
      [401, ack],
      [201, { ...ack, owner: 'foreign' }],
      [201, { ...ack, hash: 'foreign' }],
      [201, { ...ack, receipt: '' }],
      [201, { ...ack, n: 2 }],
      [201, { ...ack, run: 'foreign' }],
      [200, ack],
      [410, { ...ack, owner: 'foreign', ok: false, code: 'EXPIRED' }],
      [422, { ...ack, ok: false, code: 'UNKNOWN' }],
    ];
    const request = t.mock.method(global, 'fetch', async () => {
      throw Error('reset');
    });
    assert.ok((await send(origin, 'x', pkt)).uncertain);
    for (const [status, value] of responses) {
      request.mock.mockImplementation(async () =>
        value ? Response.json(value, { status }) : new Response(null, { status }),
      );
      assert.ok((await send(origin, 'x', pkt)).uncertain);
      assert.deepEqual(db.take(id), pkt);
    }
    request.mock.mockImplementation(async () => Response.json(ack, { status: 201 }));
    assert.ok((await send('http://untrusted.invalid', 'x', pkt)).uncertain);
    assert.equal((await send(origin, 'x', pkt)).ack.receipt, ack.receipt);
  } finally {
    db.close();
  }
});
