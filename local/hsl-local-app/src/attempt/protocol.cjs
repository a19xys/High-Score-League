const { StringDecoder } = require('node:string_decoder');
// Solo existe esta entrada. El registro de diagnóstico nunca se reproduce al arrancar.
function channel(run, onEvent, { rom, strategy, version }, diagnose = () => {}) {
  let tail = '',
    decoder = new StringDecoder('utf8'),
    seq = 0,
    frame = 0,
    last = '',
    id = 0,
    phase = 'new',
    score = 0,
    begin,
    end,
    failed = false,
    duplicates = 0;
  function fault(reason) {
    if (failed) return;
    failed = true;
    onEvent({ kind: 'broken', id, frame, reason, run, seq });
  }
  function line(s) {
    if (failed) return;
    if (!s.startsWith('HSL1|')) return diagnose(s);
    let e;
    try {
      e = JSON.parse(s.slice(5));
    } catch {
      return fault('json');
    }
    if (!e || e.run !== run) return fault('identity');
    if (e.seq === seq && last === s) {
      duplicates++;
      return;
    }
    if (e.seq !== seq + 1 || !Number.isSafeInteger(e.frame) || e.frame < frame) return fault('order');
    if (e.id !== id + (e.kind === 'begin' ? 1 : 0)) return fault('ordinal');
    const k = e.kind;
    const prior = frame;
    frame = e.frame;
    seq = e.seq;
    last = s;
    if (k === 'hello' && phase === 'new' && e.version === version && frame === 0) phase = 'hello';
    else if (k === 'ready' && phase === 'hello' && e.rom === rom && e.strategy === strategy) phase = 'idle';
    else if (k === 'pulse' && !['new', 'hello', 'invalid', 'stopped'].includes(phase)) return onEvent(e);
    else if (k === 'begin' && phase === 'idle' && frame > prior && e.score === 0) {
      begin = frame;
      score = 0;
      id++;
      phase = 'starting';
    } else if (k === 'valid' && phase === 'starting' && frame > begin && e.score === 0) phase = 'playing';
    else if (k === 'provisional' && phase === 'playing' && Number.isSafeInteger(e.score) && e.score >= 0) {
      score = e.score;
      phase = 'provisional';
    } else if (k === 'end' && phase === 'provisional' && frame > prior && score === e.score) {
      end = frame;
      phase = 'ending';
    } else if (
      k === 'consolidated' &&
      phase === 'ending' &&
      e.through === end &&
      frame > end &&
      score === e.score
    ) {
      e.begin = begin;
      phase = 'idle';
    } else if (
      k === 'incident' &&
      phase !== 'stopped' &&
      ['attempt', 'future', 'shared'].includes(e.scope) &&
      typeof e.reason === 'string'
    ) {
      phase = 'invalid';
    } else if (k === 'stop' && phase !== 'stopped') phase = 'stopped';
    else return fault('boundary');
    onEvent(e);
  }
  function push(buf) {
    if (failed) return;
    tail += decoder.write(buf);
    let i;
    while ((i = tail.indexOf('\n')) >= 0) {
      if (i > 4096) return fault('oversize');
      line(tail.slice(0, i).replace(/\r$/, ''));
      tail = tail.slice(i + 1);
    }
    if (tail.length > 4096) fault('oversize');
  }
  function close() {
    tail += decoder.end();
    if (tail || !['invalid', 'stopped', 'idle'].includes(phase)) fault('truncated');
    return { seq, frame, phase, failed, duplicates };
  }
  return { push, close };
}
module.exports = { channel };
