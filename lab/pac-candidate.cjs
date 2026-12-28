// Private technical candidate, never a catalogue change or a provenance receipt.
// Supply a NEW directory outside the repository. No network access.
const fs = require('node:fs'),
  path = require('node:path'),
  assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { pipeline } = require('node:stream/promises');
const { ZipFile } = require('../local/hsl-local-app/node_modules/yazl');
const { normalizePackContract } = require('../local/hsl-local-app/src/pack-contract');
const {
  verifyCompetitionManifest,
  writeCompetitionManifest,
  sha256,
} = require('../local/hsl-local-app/src/competition-manifest');
const source = path.join(__dirname, 'library/Pac-Man');
const files = ['roms/pacman.zip', 'scripts/pacman.lua', 'assets/hero.png'];
function normalized(packRoot) {
  const raw = JSON.parse(fs.readFileSync(path.join(packRoot, 'pack.json')));
  const { normalized, errors } = normalizePackContract(raw, { packRoot });
  assert.deepEqual(errors, []);
  assert.equal(raw.rom, 'pacman');
  assert.equal(raw.capture.automatic.strategy, 'pacman-midway-v1');
  return { ...normalized, packRoot };
}
async function run() {
  const r = require('./pac-receipt.json');
  const m = await verifyCompetitionManifest(normalized(source));
  assert.equal(m.manifestSha256, r.competitionManifestSha256);
  const z = fs.readFileSync(path.join(__dirname, 'pacman-lab.hslpack.zip'));
  assert.equal(sha256(z), r.artifactSha256);
  assert.equal(z.length, r.artifactSizeBytes);
  const root = path.resolve(process.argv[2]);
  const pack = JSON.parse(fs.readFileSync(path.join(source, 'pack.json')));
  const packId = 'pac-man-s1-w2-r1';
  Object.assign(pack, {
    packId,
    seasonId: '16da66c8-9267-48ea-b8b5-faea5f1d481c',
    seasonName: 'Temporada Test',
    seasonSlug: 'temporada-test',
    weekNumber: 2,
    weekId: '2f0e72b7-450e-4b9e-9c07-522d85a27b3d',
    webBaseUrl: 'https://highscoreleague.com',
  });
  const data = JSON.stringify(pack, null, 2);
  assert.doesNotMatch(data, /localhost|127\.0\.0\.1|ae211372|-lab-/);
  const audit = spawnSync(
    path.join(__dirname, '../local/hsl-local-app/dist/qa3/win-unpacked/resources/mame/0.287/mame.exe'),
    ['-noreadconfig', '-rompath', path.join(source, 'roms'), '-verifyroms', 'pacman'],
    { windowsHide: true, cwd: source, encoding: 'utf8' },
  );
  console.log(audit.stdout);
  assert.equal(audit.status, 0);
  fs.mkdirSync(root);
  const dir = path.join(root, 'Pac-Man');
  for (const d of ['roms', 'scripts', 'assets', 'artwork'])
    fs.mkdirSync(path.join(dir, d), { recursive: true });
  for (const f of files) fs.copyFileSync(path.join(source, f), path.join(dir, f), fs.constants.COPYFILE_EXCL);
  fs.writeFileSync(path.join(dir, 'pack.json'), data, { flag: 'wx' });
  const built = await writeCompetitionManifest(normalized(dir));
  const checked = await verifyCompetitionManifest(normalized(dir));
  assert.equal(checked.manifestSha256, built.manifestSha256);
  const zip = new ZipFile();
  const target = path.join(root, packId + '.hslpack.zip');
  const done = pipeline(zip.outputStream, fs.createWriteStream(target, { flags: 'wx' }));
  const mtime = new Date(2026, 0, 1);
  zip.addEmptyDirectory('artwork/', { mtime });
  for (const n of ['pack.json', 'competition-manifest.json', ...files])
    zip.addFile(path.join(dir, n), n, { mtime });
  zip.end();
  await done;
  const bytes = fs.readFileSync(target);
  const report = {
    status: 'PRIVATE_UNPUBLISHED',
    packId,
    weekId: pack.weekId,
    manifest: checked.manifestSha256,
    sha256: sha256(bytes),
    size: bytes.length,
    rom: sha256(fs.readFileSync(path.join(dir, files[0]))),
    strategy: pack.capture.automatic.strategy,
    dips: pack.mame.profiles.competition.integrity.dips,
  };
  fs.writeFileSync(path.join(root, 'revision.json'), JSON.stringify(report, null, 2), { flag: 'wx' });
  console.log(
    'PASS',
    report.status,
    report.packId,
    report.sha256,
    report.size,
    report.manifest,
    report.dips.length,
    'DIPs',
  );
}
run().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
