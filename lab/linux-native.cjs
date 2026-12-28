// Runs in the private kit, using the ordinary preparation and direct MAME channel.
const fs = require('node:fs'),
  path = require('node:path'),
  assert = require('node:assert/strict');
const { spawn } = require('node:child_process'),
  { randomUUID } = require('node:crypto');
const { prepare } = require('./app/src/attempt/prepare.cjs');
const { channel } = require('./app/src/attempt/protocol.cjs');
const integrity = require('./app/src/product-runtime-integrity');
const root = path.resolve(process.argv[2]),
  resources = path.join(root, 'electron/resources');
const runtimeRoot = path.join(resources, 'mame/0.287'),
  pluginRoot = path.join(resources, 'hsl/mame-plugin/hsl-score');
const source = path.join(root, 'source');
const rootPath = path.join(source, 'product/product-integrity-root.json');
async function stage() {
  fs.cpSync(path.join(__dirname, 'app'), source, { recursive: true, errorOnExist: true, force: false });
  const version = integrity.readPluginVersion(pluginRoot);
  assert.equal(version, '0.4.0');
  const { manifestPath } = await integrity.writeRuntimeIntegrityManifest(runtimeRoot, '0.287');
  await integrity.writeProductIntegrityRoot(rootPath, {
    mameVersion: '0.287',
    pluginVersion: version,
    runtimeManifestPath: manifestPath,
    pluginManifestPath: path.join(pluginRoot, integrity.PRODUCT_PLUGIN_INTEGRITY_FILENAME),
  });
  await integrity.verifyProductIntegrityRoot({ runtimeRoot, pluginRoot, rootPath });
  const out = path.join(resources, 'app.asar');
  await require('@electron/asar').createPackageWithOptions(source, out, { unpack: '**/store.cjs' });
  assert.ok(fs.existsSync(out + '.unpacked/src/attempt/store.cjs'));
  console.log('PASS native runtime, plugin and ASAR');
}
async function play(pac, manual) {
  const prep = await prepare(
    {
      home: root,
      pluginRoot,
      rootPath,
      runtimeRoot,
      receipt: require(pac ? './pac-receipt.json' : './provenance.json'),
      library: path.join(__dirname, 'library', pac ? 'Pac-Man' : 'Space Invaders'),
    },
    false,
  );
  const id = randomUUID(),
    events = [],
    markers = [];
  const stream = channel(
    id,
    (e) => events.push(e),
    prep,
    (s) => {
      if (s.startsWith('TEST marker ')) markers.push(Number(s.split(' ')[2]));
      if (s.startsWith('TEST tiles ')) {
        const digits = s
          .trim()
          .split(' ')
          .slice(9, 15)
          .reverse()
          .map((v) => (v === '40' ? 0 : parseInt(v, 16)));
        assert.ok(digits.length === 6 && digits.every((v) => v >= 0 && v <= 9));
        markers.push(Number(digits.join('')));
      }
    },
  );
  const { cwd, args, rom, strategy, reader, dips, executable } = prep;
  if (!manual) {
    const i = args.indexOf('-video');
    if (i >= 0) args.splice(i, 4);
    args.push(
      '-video',
      'none',
      '-sound',
      'none',
      '-nojoystick',
      '-keyboardprovider',
      'none',
      '-nomouse',
      '-seconds_to_run',
      '180',
      '-autoboot_delay',
      '0',
      '-autoboot_script',
      path.join(__dirname, pac ? 'pac-controls.lua' : 'controls.lua'),
    );
  }
  const child = spawn(executable, args, {
    cwd,
    env: {
      ...process.env,
      HOME: cwd,
      LAB_MODE: 'two',
      HSL_ATTEMPT_ID: id,
      HSL_STRATEGY: strategy,
      HSL_ROM: rom,
      HSL_READER: reader,
      HSL_DIPS: dips.map((d) => [d.portTag, d.mask, d.value].join(',') + ';').join(''),
    },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  child.stdout.on('data', (d) => stream.push(d));
  const timeout = setTimeout(() => child.kill('SIGTERM'), manual ? 1200000 : 210000);
  const kill = setTimeout(() => child.kill('SIGKILL'), manual ? 1205000 : 215000);
  try {
    assert.equal(
      await new Promise((ok, no) => {
        child.once('close', ok);
        child.once('error', no);
      }),
      0,
    );
  } finally {
    clearTimeout(timeout);
    clearTimeout(kill);
  }
  assert.equal(stream.close().failed, false);
  const results = events.filter((e) => e.kind === 'consolidated');
  assert.deepEqual(
    results.map((e) => e.id),
    manual ? [1] : [1, 2],
  );
  assert.ok(!events.some((e) => e.kind === 'incident'));
  if (!manual)
    assert.deepEqual(
      results.map((e) => e.score),
      markers,
    );
  console.log(
    'PASS',
    rom,
    results.map((e) => e.score),
    prep.verified.bytes,
    'verified bytes',
  );
}
async function main() {
  assert.equal(process.platform, 'linux');
  if (process.argv[3] === 'stage') return stage();
  for (const pac of [false, true]) await play(pac, process.argv[3] === 'manual');
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
