// Start the already provisioned F4 rig on this machine, never a new deployment.
const { spawn, spawnSync } = require('node:child_process');
const { once } = require('node:events');
const { createServer } = require('node:net');
const { setTimeout: wait } = require('node:timers/promises');
const { platform, playerEmail, playerPassword } = require('./platform.cjs');
const { connect } = require('./postgres.cjs');
const host = '127.0.0.1';
async function free(port) {
  const server = createServer();
  server.listen(port, host);
  await once(server, 'listening');
  await new Promise((resolve) => server.close(resolve));
}
function db(mode) {
  const r = spawnSync(process.execPath, ['postgres.cjs', mode], {
    cwd: __dirname,
    windowsHide: true,
    stdio: 'inherit',
  });
  if (r.status !== 0) throw Error('PostgreSQL QA ' + mode);
}
const owned = [];
function start(...args) {
  const child = spawn(process.execPath, args, { cwd: __dirname, windowsHide: true, stdio: 'inherit' });
  owned.push(child);
  return child;
}
async function ready(url) {
  for (let i = 0; i < 45; i++) {
    if (owned.some((child) => child.exitCode !== null)) throw Error('Servicio de QA detenido');
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(2000), redirect: 'manual' });
      await r.body?.cancel();
      if (r.status < 500) return;
    } catch {}
    await wait(500);
  }
  throw Error('Sin respuesta local ' + url);
}
async function run() {
  process.chdir(__dirname);
  if (process.argv[2] === '--clave') {
    console.log('Solo para http://localhost:36643/login. No uses aquí tu cuenta real.');
    console.log(playerEmail);
    console.log(playerPassword());
    return;
  }
  console.log('High Score League · QA LOCAL. Las puntuaciones solo se guardan en este equipo.');
  console.log('Web de prueba http://localhost:36643/login · ' + playerEmail);
  console.log('Para ver la clave ficticia, abre otra terminal y ejecuta node "' + __filename + '" --clave');
  console.log('Cierra el launcher para detener la web.');
  for (const port of [56643, 56644, 56645, 56646, 36643]) await free(port);
  db('start');
  try {
    const c = await connect();
    await c.end();
    owned.push(platform('auth'), platform('rest'));
    start('platform.cjs', 'gateway');
    start('platform.cjs', 'web');
    await Promise.all(
      [
        'http://127.0.0.1:56644/auth/v1/health',
        'http://127.0.0.1:56644/rest/v1/',
        'http://localhost:36643/',
      ].map(ready),
    );
    const check = process.argv.includes('--check');
    const game = process.argv.includes('--pacman') ? 'Pac Man' : 'Space Invaders';
    const desktop = start('ordinary.cjs', 'qa3', game, check ? 'inspect' : 'manual', 'ordinary');
    const [code] = await once(desktop, 'exit');
    if (code !== 0) throw Error('Candidato QA');
  } finally {
    await Promise.all(
      owned
        .filter((child) => child.exitCode === null)
        .map(async (child) => {
          const stopped = once(child, 'exit');
          if (child.kill()) await stopped;
        }),
    );
    db('stop');
  }
}
run().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
