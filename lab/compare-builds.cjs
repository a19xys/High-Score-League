// Compare the executable payload with the build actually used in the two human games.
const fs = require('node:fs'),
  path = require('node:path'),
  assert = require('node:assert/strict');
const { createHash } = require('node:crypto');
const asar = require('../local/hsl-local-app/node_modules/@electron/asar');
const dirs = [
  path.join(__dirname, '../local/hsl-local-app/dist/qa3/win-unpacked/resources'),
  path.resolve(process.argv[2], 'win-unpacked/resources'),
];
const archives = dirs.map((d) => path.join(d, 'app.asar'));
const [qa, release] = archives.map((a) => JSON.parse(asar.extractFile(a, 'package.json')));
assert.equal(qa.hslProduct.hslOrigin, 'http://localhost:36643');
assert.equal(qa.hslProduct.supabaseUrl, 'http://127.0.0.1:56644');
assert.equal(release.main, 'gui/main.js');
assert.equal(release.version, '0.3.2');
assert.equal(release.hslProduct.hslOrigin, 'https://highscoreleague.com');
assert.equal(release.hslProduct.supabaseUrl, 'https://ptotbtpypseyzudczlpf.supabase.co');
assert.ok(release.hslProduct.supabasePublishableKey.startsWith('sb_publishable_'));
assert.deepEqual({ ...qa, hslProduct: null }, { ...release, hslProduct: null });
const names = archives.map((a) =>
  asar
    .listPackage(a)
    .map((f) => f.slice(1))
    .sort(),
);
assert.deepEqual(names[0], names[1]);
const hash = (b) => createHash('sha256').update(b).digest('hex');
let files = 0,
  resources = 0;
for (const name of names[0]) {
  if (name === 'package.json' || asar.statFile(archives[0], name).files) continue;
  const [a, b] = archives.map((p) => hash(asar.extractFile(p, name)));
  assert.equal(a, b, name);
  files++;
}
for (const prefix of ['mame', 'hsl', 'app.asar.unpacked']) {
  const folders = dirs.map((d) => path.join(d, prefix));
  const [x, y] = folders.map((f) => fs.readdirSync(f, { recursive: true }).sort());
  assert.deepEqual(x, y);
  for (const name of x) {
    const [a, b] = folders.map((f) => path.join(f, name));
    if (!fs.statSync(a).isFile()) continue;
    assert.equal(hash(fs.readFileSync(a)), hash(fs.readFileSync(b)), name);
    resources++;
  }
}
console.log(
  'PASS',
  qa.version,
  files,
  'identical app files besides package.json (only hslProduct differs),',
  resources,
  'identical MAME, plugin and unpacked files',
);
console.log(
  'QA and release ASAR SHA256',
  archives.map((p) => hash(fs.readFileSync(p))),
);
