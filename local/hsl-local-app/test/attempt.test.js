const test = require('node:test');
const assert = require('node:assert/strict');
const { verify } = require('node:crypto');
const { channel } = require('../src/attempt/protocol.cjs');
const { open } = require('../src/attempt/store.cjs');

const profile = { version: '0.287', rom: 'invaders', strategy: 'invaders-game-mode-final-v1' };
const run = 'test-session';
function stream() {
  const events = [];
  const input = channel(run, event => events.push(event), profile);
  function put(kind, seq, frame, extra = {}) {
    const event = { run, seq, frame, id: seq < 3 ? 0 : 1, kind, ...extra };
    const buf = Buffer.from('HSL1|' + JSON.stringify(event) + '\r\n');
    input.push(buf.subarray(0, 3));
    input.push(buf.subarray(3));
  }
  put('hello', 1, 0, { version: profile.version });
  put('ready', 2, 1, profile);
  put('begin', 3, 5, { score: 0 });
  put('valid', 4, 15, { score: 0 });
  return { events, input, put };
}

test('Attempt protocol consolidates once on the subsequent observation', () => {
  const { events, input, put } = stream();
  put('provisional', 5, 800, { score: 70 });
  put('end', 6, 1000, { score: 70 });
  put('consolidated', 7, 1001, { score: 70, through: 1000 });
  put('consolidated', 7, 1001, { score: 70, through: 1000 });
  assert.equal(input.close().duplicates, 1);
  assert.equal(events.filter(e => e.kind === 'consolidated').length, 1);
  assert.equal(events.at(-1).begin, 5);
});

test('Attempt protocol cannot publish a last-frame incident, missing sequence or partial line', () => {
  for (const reason of ['pause', 'gap', 'partial', 'frame']) {
    const { events, input, put } = stream();
    put('provisional', 5, 800, { score: 70 });
    put('end', 6, 1000, { score: 70 });
    if (reason === 'pause') put('incident', 7, 1000, { scope: 'attempt', reason });
    if (reason === 'gap') put('consolidated', 8, 1001, { score: 70, through: 1000 });
    if (reason === 'partial') input.push(Buffer.from('HSL1|{'));
    if (reason === 'frame') put('consolidated', 7, 1000, { score: 70, through: 1000 });
    assert.equal(input.close().failed, reason !== 'pause');
    assert.ok(!events.some(e => e.kind === 'consolidated'));
  }
});

function start(checkpoint) {
  const db = open(':memory:', 'qa', checkpoint);
  const { pub } = db.generate();
  db.attach({ owner: 'qa', run, pub, issued: 10, until: 1000, week: 'w', profile: 'p', policy: 'q' });
  db.event({ run, kind: 'begin', id: 1, frame: 5, lo: 11, hi: 12 });
  const publish = (score = 70, hi = 800) => db.event({
    run, kind: 'consolidated', id: 1, begin: 5, through: 500, score, lo: hi - 1, hi
  });
  return { db, publish, pub };
}

test('A pending signature survives B, retries reuse the bytes and reject an unrelated receipt', () => {
  const { db, publish, pub } = start();
  try {
    const { hash } = publish();
    db.event({ run, kind: 'begin', id: 2, frame: 700 });
    db.event({ run, kind: 'incident', id: 2, scope: 'attempt', reason: 'pause' });
    db.finish();
    const [b,a] = db.list();
    assert.equal(b.delivery, null);
    assert.equal(a.delivery, 'pending');
    const id = { r: run, n: 1 };
    const packet = db.take(id);
    assert.deepEqual(db.take(id), packet);
    assert.ok(verify(null, Buffer.from(packet.body, 'base64'), {
      key: Buffer.from(pub, 'base64'), type: 'spki', format: 'der'
    }, Buffer.from(packet.sig, 'base64')));
    const ack = { owner: 'qa', run, n: 1, hash, receipt: 'receipt' };
    assert.throws(() => db.confirm({ ...id, ack: { ...ack, hash: 'unrelated' } }));
    db.confirm({ ...id, ack });
    assert.equal(db.take(id), null);
  } finally { db.close(); }
});

test('A failed SQLite write cannot leave a partial publication', () => {
  for (const step of ['between', 'before']) {
    const { db, publish } = start(at => { if (step === at) throw Error(step); });
    try {
      assert.throws(() => publish());
      const [row] = db.list();
      assert.equal(row.state, 'active');
      assert.equal(row.delivery, null);
      assert.equal(row.hash, null);
    } finally { db.close(); }
  }
});

test('A zero or the upper bound reaching H produces no delivery', () => {
  for (const [score, end, reason] of [[0, 800, 'no_points'], [70, 1000, 'deadline']]) {
    const { db, publish } = start();
    try {
      publish(score, end);
      const [row] = db.list();
      assert.equal(row.delivery, null);
      assert.equal(row.reason, reason);
    } finally { db.close(); }
  }
});
