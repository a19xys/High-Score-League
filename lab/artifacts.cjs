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
const files = inventory(folder),
  source = inventory(process.env.QA_PACK);
assert.deepEqual(files, source);
for (const f of files) assert.equal(hash(path.join(folder, f)), hash(path.join(process.env.QA_PACK, f)));
const pack = hash(folder + '/competition-manifest.json');
const asar = require('../local/hsl-local-app/node_modules/@electron/asar'),
  build = [];
process.chdir(path.join(__dirname, '../local/hsl-local-app'));
for (const dir of ['regular', 'lab']) {
  const cwd = 'dist/' + dir + '/win-unpacked',
    res = cwd + '/resources',
    bundle = res + '/app.asar';
  const names = asar.listPackage(bundle).map((n) => n.replaceAll('\\', '/').replace(/^\//, ''));
  const pkg = JSON.parse(asar.extractFile(bundle, 'package.json'));
  const ordinary = dir === 'regular';
  assert.equal(pkg.main, ordinary ? 'gui/main.js' : 'gui/attempt-main.js');
  assert.equal(pkg.version, ordinary ? '0.3.2' : '0.3.1');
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
  if (ordinary) {
    assert.ok(
      !names.some(
        (n) => n.startsWith('src/attempt/') || n.startsWith('gui/attempt') || n.includes('/attempt.html'),
      ),
    );
    // Lab origin and profile selectors must not be reachable from the normal entry.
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
  if (!ordinary)
    list.push(
      ...fs.readdirSync('src/attempt').map((x) => 'src/attempt/' + x),
      ...inventory(path.join(__dirname, 'desktop')).map((x) => 'gui/' + x),
    );
  for (const name of list) {
    const origin =
      name.startsWith('gui/') && name.includes('attempt')
        ? path.join(__dirname, 'desktop', name.slice(4))
        : name;
    if (ordinary || name.includes('attempt'))
      assert.equal(sha(asar.extractFile(bundle, path.normalize(name))), hash(origin), name);
  }
  const plugin = [
    'core/attempt.lua',
    'games/invaders-game-mode-final-v1.lua',
    'games/pacman-midway-v1.lua',
    'init.lua',
  ];
  for (const n of plugin)
    assert.equal(hash(res + '/hsl/mame-plugin/hsl-score/' + n), hash('../mame-plugin/hsl-score/' + n));
  if (ordinary) {
    const unpacked = path.resolve(__dirname, '../../distribution/0.3.2');
    for (const n of inventory(cwd)) {
      const extracted = n === 'High Score League.exe' ? 'HSL F3 QA 9d287.exe' : n;
      assert.equal(hash(path.join(cwd, n)), hash(path.join(unpacked, extracted)), n);
    }
  }
  build.push({
    dir,
    version: pkg.version,
    entry: pkg.main,
    exe: hash(cwd + '/High Score League.exe'),
    asar: hash(bundle),
    forbidden,
    fullPayloadCompared: ordinary ? inventory(cwd).length : null,
  });
}
console.log(JSON.stringify({ identicalPackFiles: files.length, manifest: pack, build }, null, 2));
