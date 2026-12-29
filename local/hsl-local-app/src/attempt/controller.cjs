const path = require('node:path'),
  { spawn } = require('node:child_process');
const { randomUUID } = require('node:crypto');
const { prepare } = require('./prepare.cjs'),
  { launch } = require('./store.cjs');
const { channel } = require('./protocol.cjs'),
  { post, send } = require('./delivery.cjs');

function observationClock(issued, sent, received) {
  if (![issued, sent, received].every(Number.isSafeInteger) || received < sent) throw Error('clock');
  let last = received;
  return (tick) => {
    const now = Math.floor(tick);
    if (!Number.isSafeInteger(now) || now < last) throw Error('clock');
    last = now;
    return { lo: issued + now - received, hi: issued + now - sent + 1 };
  };
}

function controller(options) {
  const { home, origin, owner } = options;
  let token = options.token,
    live,
    paused = false,
    deadline;
  // Diagnostic storage must never determine whether a score is saved.
  const trace = (x) => {
    try {
      options.trace(x);
    } catch {}
  };
  const notify = (x) => {
    if (!paused)
      options.notify({
        ...x,
        remaining: deadline == null ? null : Math.max(0, deadline - performance.now()),
      });
  };
  const worker = launch(path.join(home, 'attempts.sqlite'), owner);
  const call = async (op, arg) => (await worker.call(op, arg)).value;
  let child,
    playing = false,
    task,
    syncing,
    retry,
    timer,
    delay = 3000,
    closed = false,
    interrupt;
  const refresh = async () => notify({ rows: await call('list', options.summaryOnly) });
  async function sync() {
    if (syncing) return syncing;
    if (closed || paused) return;
    clearTimeout(retry);
    syncing = (async () => {
      let failed = false;
      const pending = await call('pending');
      for (const row of pending) {
        if (closed || paused) break;
        const id = { r: row.run, n: row.n };
        const packet = await call('take', id);
        if (!packet || paused || closed) continue;
        const response = await send(origin, token, packet);
        if (response.ack) await call('confirm', { ...id, ack: response.ack });
        else if (response.denied)
          await call('deny', { ...id, code: response.denied.code, hash: response.denied.hash });
        else failed = true;
        if (live === id.r && response.denied?.code === 'REVOKED') interrupt?.('Autorización revocada');
        if (response.status === 401)
          notify({ error: 'Inicia sesión con la misma cuenta para confirmar tus pendientes.' });
        trace({ delivery: response, ...id });
      }
      if (pending.length && !closed) await refresh();
      delay = failed ? Math.min(delay * 2, 60000) : 3000;
      if (failed && !closed && !paused) retry = setTimeout(kick, delay);
    })().finally(() => {
      syncing = null;
    });
    return syncing;
  }
  function kick() {
    sync().catch((err) => notify({ error: err.message }));
  }
  async function resume() {
    if (live && !paused) {
      const run = live;
      try {
        const { status, json } = await post(origin, '/api/launcher/competition/sessions', token, { run });
        if (status === 200 && json?.revoked === true && json.run === live && json.owner === owner)
          interrupt?.('Autorización revocada');
      } catch {} // The grant is explicitly valid offline.
    }
    await sync();
  }
  async function identity(next, forced = false) {
    if (next?.owner === owner) {
      token = next.token;
      await resume();
      return true;
    }
    if (playing && !forced) return false;
    paused = true;
    options.notify({ rows: [], playing: false, until: null });
    interrupt?.('Cambio de cuenta');
    await stop();
    return true;
  }
  async function init() {
    const t = performance.now();
    const sqlite = await call('info');
    if (sqlite.integrity !== 'ok') throw Error('Base de actividad dañada');
    await call('recover');
    await refresh();
    trace({ sqlite, recoveryMs: performance.now() - t });
    kick();
  }
  async function start(practice, game) {
    const t = performance.now();
    notify({ playing: true, status: 'Comprobando los recursos…', error: '', until: null });
    let cancelled;
    interrupt = (reason) => {
      cancelled = reason;
    };
    function checkActive() {
      if (cancelled || closed || paused) throw Error(cancelled || 'Sesión finalizada');
    }
    const prepared = await prepare({ ...options, ...game }, practice);
    game.cwd = prepared.cwd;
    checkActive();
    const { cwd, identity, args, executable, verified, dips } = prepared;
    const env = { ...process.env, HOME: cwd, APPDATA: cwd, LOCALAPPDATA: cwd };
    for (const name of Object.keys(env)) if (name.startsWith('HSL_')) delete env[name];
    let g,
      a,
      b,
      receiver,
      failure,
      protocolReady = false,
      watchdog;
    const writes = [];
    const stats = { practice, verified, bytes: 0, parseMs: 0, frames: 0 };
    function fail(err) {
      failure ??= err;
      if (child && !child.killed && child.exitCode === null) child.kill();
    }
    if (!practice) {
      const key = await call('generate');
      const request = { request: randomUUID(), ...identity, pub: key.pub, client: options.version };
      a = Math.floor(performance.now());
      const open = () => post(origin, '/api/launcher/competition/sessions', token, request);
      const result = await open().catch(() => {
        checkActive();
        return open();
      });
      checkActive();
      b = Math.floor(performance.now());
      g = result.json;
      if (
        ![200, 201].includes(result.status) ||
        !g ||
        g.owner !== owner ||
        Object.keys(request).some((k) => k !== 'client' && request[k] !== g[k]) ||
        ![g.issued, g.until, g.deliverBy].every(Number.isSafeInteger) ||
        typeof g.run !== 'string' ||
        typeof g.policy !== 'string' ||
        g.until <= g.issued + (b - a) ||
        g.until > g.issued + 14400000 ||
        g.deliverBy !== g.until + 86400000 ||
        !Array.isArray(g.dips) ||
        g.dips.length !== dips.length ||
        !dips.every((d) =>
          g.dips.some((v) => d.portTag === v.portTag && d.mask === v.mask && d.value === v.value),
        )
      )
        throw Object.assign(Error('Autorización no disponible. HTTP ' + result.status + ' · ' + (g?.code || 'Respuesta no válida')), {
          authorizationCode: g?.code || 'INVALID_GRANT',
        });
      const observe = observationClock(g.issued, a, b);
      await call('attach', g);
      checkActive();
      live = g.run;
      deadline = a + g.until - g.issued;
      Object.assign(env, {
        HSL_ATTEMPT_ID: g.run,
        HSL_DIPS: dips.map((d) => [d.portTag, d.mask, d.value].join(',') + ';').join(''),
        HSL_STRATEGY: prepared.strategy,
        HSL_ROM: prepared.rom,
        HSL_READER: prepared.reader,
      });
      trace({ grant: g, genMs: key.genMs, roundTripMs: b - a });
      function receive(e) {
        if (failure) return;
        const arrived = performance.now();
        watchdog?.refresh();
        if (e.kind === 'pulse') return;
        stats.frames = e.frame;
        if (e.kind === 'ready') protocolReady = true;
        trace({ event: e, elapsedMs: arrived - t });
        if (!['begin', 'consolidated', 'stop', 'incident', 'broken'].includes(e.kind)) return;
        let bounds;
        try {
          bounds = observe(arrived);
        } catch (err) {
          fail(err);
          return;
        }
        const observation = { ...e, ...bounds };
        if (e.kind === 'begin' && observation.hi >= g.until) {
          failure = Error('Ha terminado la ventana competitiva');
          notify({ error: failure.message });
          return;
        }
        writes.push(
          call('event', observation)
            .then(async (published) => {
              if (published) {
                trace({
                  published,
                  run: g.run,
                  n: e.id,
                  publicationMs: performance.now() - arrived,
                  alive: child.exitCode === null && !child.killed,
                });
                notify({ status: 'Puntuación guardada · ' + published.score + ' puntos' });
                await refresh();
                if (syncing) await syncing.catch((err) => notify({ error: err.message }));
                kick();
              } else await refresh();
            })
            .catch(fail),
        );
        if (e.kind === 'broken' || e.kind === 'incident') {
          const reasons = {
            pause: 'Se interrumpió el intento por una pausa de MAME.',
            menu: 'Se abrió el menú de MAME.',
            speed: 'Cambió la velocidad de MAME.',
          };
          const detail = e.reason.startsWith('initial')
            ? 'No se pudo verificar el inicio de la partida.'
            : reasons[e.reason];
          fail(Error(detail || 'Intento detenido · ' + e.reason));
        }
      }
      receiver = channel(g.run, receive, prepared);
      interrupt = (reason) => {
        receive({ kind: 'broken', reason, run: g.run });
        fail(Error(reason));
      };
      timer = setTimeout(
        () => {
          // Close admission, allow normal exit and preserve already published attempts.
          const reason = 'Autorización caducada. Sal de MAME con Esc para volver a competir.';
          notify({ error: reason });
        },
        Math.max(1, g.until - g.issued - (performance.now() - a)),
      );
      notify({ until: g.until });
      if (deadline - performance.now() <= 900000) await (game.warnExpiry || options.warnExpiry)?.(g.until);
      if (failure || closed || paused || deadline <= performance.now())
        throw failure || Error('Sesión finalizada');
    }
    stats.prepMs = performance.now() - t;
    trace({ started: stats.prepMs, practice, verified });
    child = (options.spawnGame || spawn)(executable, args, {
      cwd,
      env,
      windowsHide: false,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let spawned;
    child.once('spawn', () => {
      spawned = Promise.resolve(game.lifecycle?.onSpawn()).catch(() => {});
    });
    trace({ pid: child.pid });
    notify({ status: practice ? 'Práctica en curso' : 'Competición en curso' });
    if (!practice)
      watchdog = setTimeout(
        () => fail(Error(protocolReady ? 'Sin respuesta de MAME' : 'MAME no confirmó la preparación')),
        25000,
      );
    child.stdout.on('data', (d) => {
      const tick = performance.now();
      stats.bytes += d.length;
      receiver?.push(d);
      stats.parseMs += performance.now() - tick;
    });
    let stderr = '';
    child.stderr.on('data', (d) => {
      if (stderr.length < 1200) stderr += d.toString();
    });
    const exit = await new Promise((ok, no) => {
      child.once('error', no);
      child.once('close', (code, signal) => ok({ code, signal }));
    }).finally(() => clearTimeout(watchdog));
    if (spawned) {
      await spawned;
      await game.lifecycle?.onClose(exit.code ?? 1);
    }
    stats.channel = receiver?.close();
    await Promise.all(writes);
    trace({ stats, exit, stderr });
    if (failure) throw failure;
    if (exit.code !== 0 || (!practice && !protocolReady)) throw Error('MAME no terminó normalmente');
  }
  async function play(practice = false, resources = {}) {
    const game = { ...resources };
    if (playing || closed || paused) return;
    playing = true;
    task = start(practice, game)
      .then(() => {
        notify({ status: 'Listo para jugar' });
        return { ok: true };
      })
      .catch((err) => {
        notify({ error: err.message, status: 'Ejecución finalizada' });
        trace({ error: err.message });
        return { ok: false, error: err.message, authorizationCode: err.authorizationCode };
      })
      .finally(async () => {
        clearTimeout(timer);
        interrupt = null;
        live = null;
        deadline = null;
        try {
          await call('finish');
          await refresh();
        } catch (err) {
          notify({ error: 'No se pudo guardar la actividad. ' + err.message });
        } finally {
          if (game.cwd)
            await require('./prepare.cjs')
              .discardCopy(home, game.cwd)
              .catch(() => {});
          child = null;
          playing = false;
          notify({ playing: false, until: null });
        }
      });
    return task;
  }
  async function stop() {
    if (closed) return;
    closed = true;
    clearTimeout(retry);
    if (child && !child.killed) child.kill();
    try {
      await task;
      await syncing;
    } finally {
      await worker.stop();
    }
  }
  return {
    init,
    play,
    stop,
    sync,
    resume,
    identity,
    suspend() {
      interrupt?.('Suspensión del equipo');
    },
    busy: () => playing,
  };
}
module.exports = { controller, observationClock };
