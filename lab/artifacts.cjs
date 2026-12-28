// Read-only audit of local inputs, production-shaped output and test-only output.
const fs = require('node:fs'),
  path = require('node:path'),
  assert = require('node:assert/strict');
const sha = (buf) => require('node:crypto').createHash('sha256').update(buf).digest('hex');
const hash = (p) => sha(fs.readFileSync(p));
const folder = path.join(__dirname, 'library', 'Space Invaders');
const inventory = (dir) =>
  fs
    .readdirSync(dir, { recursive: true })
    .filter((x) => fs.statSync(path.join(dir, x)).isFile())
    .sort();
const original =
  process.env.QA_PACK ||
  path.resolve(
    __dirname,
    '../../../COMPETITION-INTEGRITY-IMPLEMENTATION-F3-1/src/lab/library/Space Invaders',
  );
const files = inventory(folder),
  source = inventory(original);
assert.deepEqual(files, source);
for (const f of files) assert.equal(hash(path.join(folder, f)), hash(path.join(original, f)));
const pack = hash(folder + '/competition-manifest.json');
const asar = require('../local/hsl-local-app/node_modules/@electron/asar'),
  build = [];
process.chdir(path.join(__dirname, '../local/hsl-local-app'));
for (const dir of [process.argv[2] || 'qa3']) {
  const cwd = 'dist/' + dir + '/win-unpacked',
    res = cwd + '/resources',
    bundle = res + '/app.asar';
  const names = asar.listPackage(bundle).map((n) => n.replaceAll('\\', '/').replace(/^\//, ''));
  const pkg = JSON.parse(asar.extractFile(bundle, 'package.json'));
  assert.equal(pkg.main, 'gui/main.js');
  assert.equal(pkg.version, '0.3.2');
  assert.equal(pkg.hslProduct.hslOrigin, 'http://localhost:36643');
  assert.equal(pkg.hslProduct.supabaseUrl, 'http://127.0.0.1:56644');
  const role = JSON.parse(Buffer.from(pkg.hslProduct.supabasePublishableKey.split('.')[1], 'base64url')).role;
  assert.equal(role, 'anon');
  assert.ok(!pkg.hslF2 && !pkg.hslF3);
  const resources = inventory(res).map((n) => n.replaceAll('\\', '/'));
  const marker = 'mame/0.287/roms/dir.txt';
  assert.equal(fs.readFileSync(path.join(res, marker), 'utf8').trim(), 'Place ROM directories here');
  const forbidden = names
    .concat(resources.filter((n) => n !== marker))
    .filter((s) =>
      /(?:^|\/)(?:lab|player\.json|db-private\.json|.*controls\.lua|pgdata|attempts\.sqlite|.*\.hslpack\.zip|roms|seed\.sql|server\.cjs)(?:$|\/)/i.test(
        s,
      ),
    );
  assert.deepEqual(forbidden, []);
  {
    assert.ok(
      !names.some(
        (n) =>
          n.startsWith('gui/attempt') ||
          n.includes('/attempt.html') ||
          /competition-close-seal|competition-output-monitor|pending-auto-submit-coordinator|submission-service/.test(
            n,
          ),
      ),
    );
    const content = fs.readFileSync(bundle);
    for (const s of [
      '127.0.0.1:36642',
      '127.0.0.1:36643',
      'HSL_F2_PROFILE',
      'HSL_F3_PROFILE',
      'hsl_lab.tokens',
      'db-private.json',
      'pac-controls.lua',
      'pacf3',
      'invf3',
    ])
      assert.ok(!content.includes(s), s);
  }
  const list = ['gui/main.js', 'gui/launcher-service.js', 'src/windows-update-service.js'];
  list.push(...fs.readdirSync('src/attempt').map((x) => 'src/attempt/' + x));
  for (const name of list) {
    const unpacked = path.join(res, 'app.asar.unpacked', name);
    const actual = fs.existsSync(unpacked)
      ? hash(unpacked)
      : sha(asar.extractFile(bundle, path.normalize(name)));
    assert.equal(actual, hash(name), name);
  }
  const plugin = [
    'core/attempt.lua',
    'games/invaders-game-mode-final-v1.lua',
    'games/pacman-midway-v1.lua',
    'init.lua',
  ];
  for (const n of plugin)
    assert.equal(hash(res + '/hsl/mame-plugin/hsl-score/' + n), hash('../mame-plugin/hsl-score/' + n));
  build.push({
    dir,
    version: pkg.version,
    entry: pkg.main,
    exe: hash(cwd + '/High Score League.exe'),
    asar: hash(bundle),
    forbidden,
    files: inventory(cwd).length,
    sourceCompared: list.length + plugin.length,
  });
}
console.log(JSON.stringify({ identicalPackFiles: files.length, manifest: pack, build }, null, 2));
