// Private offline validation kit. Excludes accounts, sessions, databases and website secrets.
const path = require('node:path'),
  fs = require('node:fs'),
  assert = require('node:assert/strict');
const app = path.resolve(__dirname, '../local/hsl-local-app');
const res = path.join(app, 'dist/qa3/win-unpacked/resources');
const archive = path.join(res, 'app.asar');
const asar = require(path.join(app, 'node_modules/@electron/asar'));
const dest = path.resolve(process.argv[2]);
const pkg = JSON.parse(asar.extractFile(archive, 'package.json'));
assert.equal(pkg.hslProduct.hslOrigin, 'http://localhost:36643');
assert.equal(pkg.hslProduct.supabaseUrl, 'http://127.0.0.1:56644');
assert.equal(
  JSON.parse(Buffer.from(pkg.hslProduct.supabasePublishableKey.split('.')[1], 'base64url')).role,
  'anon',
);
fs.mkdirSync(dest);
const copy = (from, to) =>
  fs.cpSync(from, path.join(dest, to), {
    recursive: true,
    force: false,
    errorOnExist: true,
    dereference: false,
  });
asar.extractAll(archive, path.join(dest, 'app'));
copy(path.join(res, 'hsl'), 'hsl');
for (const d of ['bgfx', 'artwork', 'COPYING']) copy(path.join(res, 'mame/0.287', d), d);
for (const name of [
  'controls.lua',
  'pac-controls.lua',
  'pacman-lab.hslpack.zip',
  'pac-receipt.json',
  'provenance.json',
  'linux-native.cjs',
  'linux-check.py',
])
  copy(path.join(__dirname, name), name);
for (const name of ['Space Invaders', 'Pac-Man']) {
  const root = path.join(__dirname, 'library', name);
  const list = JSON.parse(fs.readFileSync(path.join(root, 'competition-manifest.json'))).files.map(
    (f) => f.path,
  );
  for (const rel of [...list, 'competition-manifest.json']) {
    assert.ok(path.resolve(root, rel).startsWith(root + path.sep));
    copy(path.join(root, rel), 'library/' + name + '/' + rel);
  }
  for (const d of ['artwork', 'assets', 'samples', 'manual', 'cfg'])
    fs.mkdirSync(path.join(dest, 'library', name, d), { recursive: true });
}
// Include just the transitive JS dependencies of the ASAR packager, preserving npm resolution.
const seen = new Set();
function dependency(parent, name) {
  let p = parent;
  while (!fs.existsSync(path.join(p, 'node_modules', name, 'package.json'))) {
    assert.notEqual(p, app);
    p = path.dirname(p);
    assert.ok(p === app || p.startsWith(app + path.sep));
  }
  const root = path.join(p, 'node_modules', name);
  if (seen.has(root)) return;
  seen.add(root);
  fs.cpSync(root, path.join(dest, path.relative(app, root)), {
    recursive: true,
    filter: (f) => path.basename(f) !== 'node_modules',
  });
  for (const dep of Object.keys(require(path.join(root, 'package.json')).dependencies || {}))
    dependency(root, dep);
}
dependency(app, '@electron/asar');
for (const p of fs.readdirSync(dest, { recursive: true })) {
  assert.ok(!fs.lstatSync(path.join(dest, p)).isSymbolicLink());
  assert.doesNotMatch(p, /\.(?:node|exe|dll|sqlite|pem|env)$|db-private|accounts\.json|sessions[\\/]/i);
}
console.log('PASS QA payload', pkg.version, seen.size, 'JS packaging dependencies');
