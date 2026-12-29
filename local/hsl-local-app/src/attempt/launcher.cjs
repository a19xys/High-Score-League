const fs = require('node:fs');
const path = require('node:path');
const { controller } = require('./controller.cjs');
const { digest } = require('./store.cjs');
const { resolveCanonicalSessionResult } = require('../auth');
const { readPackProvenanceReceipt } = require('../pack-provenance');
const { getProductRuntime } = require('../product-runtime');
const { PRODUCT_INTEGRITY_ROOT_FILENAME } = require('../product-runtime-integrity');
const { getRepoPluginDir } = require('../product-plugin');
const { resolveSelectedMameRuntimeRoot } = require('../mame-plugin-run');

// Isolate obligations by both the authenticated subject and the configured services.
// A grant is never resumed for play. Only already signed bytes can leave SQLite.
function homeFor(config, owner) {
  const identity = JSON.stringify([config.hslOrigin, config.supabaseUrl, owner]);
  return path.join(config.userDataDir, 'attempts', digest(Buffer.from(identity)));
}

function createAttemptService() {
  const clients = new Map();
  let changed = () => {},
    closing = false;
  function get(config, owner, create = false) {
    if (!owner || !config.userDataDir || !config.hslOrigin || !config.supabaseUrl || closing) return null;
    const home = homeFor(config, owner);
    if (clients.has(home)) return clients.get(home);
    if (!create && !fs.existsSync(path.join(home, 'attempts.sqlite'))) return null;
    fs.mkdirSync(home, { recursive: true });
    const state = { rows: [], owner, home };
    const engine = controller({
      home,
      owner,
      summaryOnly: true,
      origin: config.hslOrigin,
      version: require('../../package.json').version,
      async token({ force }) {
        const result = await resolveCanonicalSessionResult(config, { userId: owner, connected: true, force });
        if (result.storedSession && result.storedSession.user?.id !== owner)
          throw Error('Ha cambiado la cuenta.');
        return result;
      },
      notify(update) {
        if (update.rows) state.rows = update.rows;
        if ('until' in update) state.until = update.until;
        if ('error' in update) state.error = update.error;
        if (update.status) state.status = update.status;
        if (!closing) changed(owner);
      },
      trace(event) {
        if (event.delivery?.ack) state.error = '';
        if (event.delivery) state.lastAttemptAt = new Date().toISOString();
        if (event.delivery?.ack) state.lastSuccessAt = state.lastAttemptAt;
      },
    });
    state.engine = engine;
    clients.set(home, state);
    state.ready = engine.init().catch((error) => {
      state.unavailable = 'No se pudo abrir el historial local. Se ha conservado la base local. ' + error.message;
      changed(owner);
    });
    return state;
  }
  async function play(config, owner, lifecycle, warnExpiry) {
    if (config.sharedMameRuntime?.source !== 'bundled') throw Error('Se necesita el MAME del launcher.');
    const { pack } = config;
    const receipt = readPackProvenanceReceipt(config, pack.packId, {
      competitionManifestSha256: pack.verifiedManifestSha256,
    });
    if (!receipt.ok) throw Error('No se pudo acreditar el origen del pack.');
    const state = get(config, owner, true);
    if (!state) throw Error('Se necesita una cuenta y un servicio configurado.');
    await state.ready;
    if (state.unavailable) throw Error(state.unavailable);
    if (state.engine.busy()) throw Error('Ya hay una partida en curso.');
    return state.engine.play(false, {
      library: pack.packRoot,
      receipt: receipt.receipt,
      expected: pack,
      runtimeRoot: resolveSelectedMameRuntimeRoot(config),
      pluginRoot: getRepoPluginDir(config.appDir),
      rootPath: path.join(getProductRuntime().appPath, 'product', PRODUCT_INTEGRITY_ROOT_FILENAME),
      lifecycle,
      warnExpiry,
    });
  }
  async function resume(config, owners) {
    for (const owner of owners) {
      const state = get(config, owner);
      if (!state) continue;
      await state.ready;
      if (!state.unavailable) await state.engine.resume();
    }
  }
  function activity(config, owner, queue) {
    for (const box of ['pending', 'failed', 'sent']) {
      const historical = queue[box];
      for (const row of historical.items) row.historical = true;
      if (box === 'pending') queue.historicalPending = historical.count;
    }
    const state = get(config, owner);
    if (!state) return queue;
    queue.message = state.unavailable || state.error || null;
    queue.until = state.until;
    queue.status = state.status;
    queue.lastAttemptAt = state.lastAttemptAt;
    queue.lastSuccessAt = state.lastSuccessAt;
    return projectAttempts(config, queue, state.rows);
  }
  return {
    play,
    resume,
    activity,
    onChange(fn) {
      changed = fn;
    },
    suspend() {
      for (const s of clients.values()) s.engine.suspend();
    },
    async stop() {
      closing = true;
      await Promise.allSettled([...clients.values()].map((s) => s.engine.stop()));
      clients.clear();
    },
  };
}

function projectAttempts(config, queue, rows) {
  queue.unscored = [];
  // Keep the existing counters and readiness checks scoped to the active week.
  queue.otherWeeks = [];
  const boxes = { pending: [], failed: [], sent: [] };
  for (const row of rows) {
    if (row.state === 'active') continue;
    const other = config.pack?.weekId && row.week !== config.pack.weekId;
    if (!row.result && row.observed == null && !row.delivery) {
      (other ? queue.otherWeeks : queue.unscored).push({
        weekId: row.week,
        box: 'unscored',
        game: row.pack,
        session: row.issued,
        reason: row.reason || row.held,
        description: row.reason?.startsWith('initial')
          ? 'No se pudo verificar el inicio.'
          : 'Intento interrumpido.',
      });
      continue;
    }
    const confirmed = row.delivery === 'confirmed';
    const failed = !confirmed && (row.state !== 'published' || row.held || row.delivery === 'denied');
    const box = confirmed ? 'sent' : failed ? 'failed' : 'pending';
    const reason = row.held || row.reason || row.receipt;
    (other ? queue.otherWeeks : boxes[box]).push({
      box,
      weekId: row.week,
      duplicateKey: 'hsl:attempt:' + digest(Buffer.from(row.run + '/' + row.n)),
      filename: row.run + '/' + row.n,
      game: row.pack,
      score: row.result?.score ?? row.observed,
      detectedAt: row.result ? new Date(row.result.endHi).toISOString() : null,
      receipt: confirmed ? row.receipt : null,
      delivery: row.delivery,
      ok: !failed,
      // Presentation only. Keep the delivery state and queue counters intact.
      outcome: !failed ? null : row.held ? 'review'
        : row.state === 'interrupted' ? 'interrupted' : 'invalid',
      errors: [],
      warnings: [],
      failure: failed
        ? {
            friendlyReason: row.held
              ? 'En revisión'
              : row.delivery === 'denied'
                ? 'Envío rechazado'
                : row.state === 'interrupted'
                  ? 'Partida interrumpida'
                  : 'Intento no válido',
            technicalReason: reason || 'Sin consolidar',
          }
        : null,
    });
    if (other) continue;
    queue[box].exists = true;
    queue.totals[box] = ++queue[box].count;
    if (!failed) queue[box].validCount++;
  }
  for (const box of Object.keys(boxes)) queue[box].items = boxes[box].concat(queue[box].items);
  return queue;
}
module.exports = { createAttemptService, homeFor, projectAttempts };
