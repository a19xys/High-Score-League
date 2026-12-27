// Private F3 pack. Build locally from a verified, user-provided MAME set.
// This artifact and its local receipt must never be published.
const fs = require('node:fs'),
  path = require('node:path');
const assert = require('node:assert/strict');
const { spawnSync } = require('node:child_process');
const { pipeline } = require('node:stream/promises');
const { ZipFile } = require('../local/hsl-local-app/node_modules/yazl');
const { normalizePackContract } = require('../local/hsl-local-app/src/pack-contract');
const { writeCompetitionManifest, sha256 } = require('../local/hsl-local-app/src/competition-manifest');
const { connect } = require('./postgres.cjs');

const weekId = 'ae211372-d2c7-4584-a8c1-3fce8daca003',
  seasonId = 'ae211372-d2c7-4584-a8c1-3fce8daca001';
const game = 'ae211372-d2c7-4584-a8c1-3fce8daca002';
const packId = 'pacman-midway-lab-r1';
const dips = [
  [':DSW1', 3, 1, 'Coinage', '1 Coin/1 Credit'],
  [':DSW1', 12, 8, 'Lives', '3'],
  [':DSW1', 48, 0, 'Bonus Life', '10000'],
  [':DSW1', 64, 64, 'Difficulty', 'Normal'],
  [':IN0', 16, 16, 'Rack Test', 'Off'],
  [':IN1', 16, 16, 'Service Mode', 'Off'],
  [':IN1', 128, 128, 'Cabinet', 'Upright'],
].map(([portTag, mask, value, label, settingLabel]) => ({ portTag, mask, value, label, settingLabel }));

async function build() {
  const root = path.join(__dirname, 'library/Pac-Man');
  fs.mkdirSync(root);
  for (const d of ['roms', 'scripts', 'artwork', 'assets']) fs.mkdirSync(path.join(root, d));
  const rom = path.join(root, 'roms/pacman.zip');
  fs.copyFileSync(process.argv[2], rom);
  const exe = path.resolve(
    __dirname,
    '../local/hsl-local-app/.cache/product/mame/0.287/runtime',
    process.platform === 'win32' ? 'mame.exe' : 'mame',
  );
  const audit = spawnSync(exe, ['-noreadconfig', '-rompath', path.dirname(rom), '-verifyroms', 'pacman'], {
    windowsHide: true,
    cwd: root,
    encoding: 'utf8',
  });
  console.log(audit.stdout);
  assert.equal(audit.status, 0);
  fs.copyFileSync(path.join(__dirname, 'pacman.lua'), path.join(root, 'scripts/pacman.lua'));
  fs.copyFileSync(process.argv[3], path.join(root, 'assets/hero.png'));
  const pack = {
    packVersion: 2,
    gameId: 'pac-man',
    rom: 'pacman',
    weekId,
    packId,
    seasonId,
    seasonName: 'Laboratorio F3',
    seasonSlug: 'pacman-lab-f3',
    weekNumber: 1,
    webBaseUrl: 'http://127.0.0.1:36643',
    runtime: { type: 'mame', minVersion: '0.287', recommendedVersion: '0.287' },
    mame: {
      romPath: 'roms',
      artworkPath: 'artwork',
      launchArgs: ['-video', 'bgfx', '-bgfx_screen_chains', 'crt-geom'],
      profiles: {
        practice: { launchArgs: [] },
        competition: { launchArgs: [], integrity: { version: 1, mameVersion: '0.287', dips } },
      },
    },
    capture: {
      mode: 'plugin',
      pluginName: 'hsl-score',
      adapter: 'scripts/pacman.lua',
      automatic: { version: 1, strategy: 'pacman-midway-v1' },
    },
  };
  fs.writeFileSync(path.join(root, 'pack.json'), JSON.stringify(pack, null, 2));
  const { normalized, errors } = normalizePackContract(pack, { packRoot: root });
  assert.deepEqual(errors, []);
  await writeCompetitionManifest({ ...normalized, packRoot: root });
  const manifest = sha256(fs.readFileSync(path.join(root, 'competition-manifest.json')));
  const zip = new ZipFile(),
    artifact = path.join(__dirname, 'pacman-lab.hslpack.zip');
  const done = pipeline(zip.outputStream, fs.createWriteStream(artifact, { flags: 'wx' }));
  zip.addEmptyDirectory('artwork/');
  for (const file of [
    'pack.json',
    'competition-manifest.json',
    'roms/pacman.zip',
    'scripts/pacman.lua',
    'assets/hero.png',
  ])
    zip.addFile(path.join(root, file), file);
  zip.end();
  await done;
  const bytes = fs.readFileSync(artifact);
  const receipt = {
    version: 1,
    packId,
    artifactSha256: sha256(bytes),
    artifactSizeBytes: bytes.length,
    competitionManifestSha256: manifest,
    importedAt: new Date().toISOString(),
  };
  fs.writeFileSync(path.join(__dirname, 'pac-receipt.json'), JSON.stringify(receipt), { flag: 'wx' });
  console.log({
    romSha256: sha256(fs.readFileSync(rom)),
    manifest,
    weekId,
    artifact: receipt.artifactSha256,
    size: bytes.length,
  });
}
async function seed() {
  const r = require('./pac-receipt.json');
  const c = await connect();
  try {
    await c.query('begin');
    // Unique season so the experiment doesn't change the Invaders schedule.
    await c.query(
      "insert into public.seasons(id,name,slug,status,starts_at,ends_at) values ($1,'Laboratorio Pac-Man','pacman-lab-f3','active',now()-interval '2 days',now()+interval '9 days')",
      [seasonId],
    );
    await c.query("insert into public.games(id,title,rom_name) values ($1,'Pac-Man (Midway)','pacman')", [
      game,
    ]);
    await c.query(
      "insert into public.weeks(id,game_id,season_id,status,week_number,public_start_at,public_freeze_at,final_deadline_at) values ($1,$2,$3,'active',1,now()-interval '1 day',now()+interval '5 days',now()+interval '6 days')",
      [weekId, game, seasonId],
    );
    await c.query(
      "insert into public.season_memberships(season_id,player_id) values ($1,'a0000000-0000-4000-8000-000000000001')",
      [seasonId],
    );
    await c.query(
      'insert into public.launcher_packs(pack_id,week_id,sha256,size_bytes,competition_manifest_sha256) values ($1,$2,$3,$4,$5)',
      [packId, weekId, r.artifactSha256, r.artifactSizeBytes, r.competitionManifestSha256],
    );
    await c.query("update public.launcher_packs set status='published' where pack_id=$1", [packId]);
    await c.query(
      "insert into public.week_competition_policies(week_id,mode,launcher_pack_id,evidence_version,guard_version,rom_name,mame_version,plugin_version,dips) values ($1,'attempt',$2,3,3,'pacman','0.287','0.4.0',$3)",
      [weekId, packId, JSON.stringify(dips.map(({ portTag, mask, value }) => ({ portTag, mask, value })))],
    );
    await c.query('commit');
  } finally {
    await c.end();
  }
}
(process.argv[2] === 'seed' ? seed() : build()).catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
