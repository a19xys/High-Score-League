// Execute with this checkout's Electron, requiring the actual installed ASAR.
const { app, safeStorage } = require('electron');
const fs = require('node:fs'),
  path = require('node:path'),
  assert = require('node:assert/strict');
const { randomUUID, createHash } = require('node:crypto');
const { DatabaseSync } = require('node:sqlite');
const [mode, source] = process.argv.slice(-2);
assert.ok(['0.3.0', '0.3.1', 'clean'].includes(source));
assert.ok(['init', 'verify', 'preserved'].includes(mode));
const root = path.join(__dirname, 'runs', process.env.HSL_QA_RETURN === '1' ? 'return' : 'upgrade');
const home = path.join(root, 'profiles', source),
  cfg = { userDataDir: home };
const bundle =
  (mode === 'init' || mode === 'preserved') && source !== 'clean'
    ? path.resolve(
        __dirname,
        '../../../COMPETITION-INTEGRITY-IMPLEMENTATION-F3-1/distribution',
        source,
        'resources/app.asar',
      )
    : path.join(__dirname, '../local/hsl-local-app/dist/qa3/win-unpacked/resources/app.asar');
const version = require(path.join(bundle, 'package.json')).version;
const accounts = require(path.join(bundle, 'src/account-store'));
const prefs = require(path.join(bundle, 'src/library-preferences'));
const sessions = require(path.join(bundle, 'src/secure-session-storage'));
const receipt = require('./provenance.json');
const file = path.join(home, 'sessions', 'test.json'),
  queue = path.join(home, 'attempts.sqlite');
const library = path.join(home, 'library', 'Space Invaders');
const sum = (p) => createHash('sha256').update(fs.readFileSync(p)).digest('hex');
fs.mkdirSync(home, { recursive: true });
app.setPath('userData', home);
app.setPath('sessionData', home);
app.disableHardwareAcceleration();
async function run() {
  const initial = mode === 'init';
  const webBaseUrl = 'http://localhost:36643';
  const { createWeekCapabilitiesService } = require(path.join(bundle, 'src/week-capabilities-service'));
  const weekId = '7e8576e0-cab6-495c-9030-8e405d31dcad';
  const deployment = { apiVersion: 1, build: 'unknown', environment: 'production' };
  const service = createWeekCapabilitiesService({
    userDataDir: home,
    fetchImpl: async (url, init) => {
      assert.equal(new URL(url).origin, webBaseUrl);
      const r = await fetch(url, { ...init, redirect: 'error' });
      console.log('actual response', version, (await r.clone().json()).results[0].publicState);
      return r;
    },
    getConnectivityState: () => ({ deployment, reachability: 'connected', reachabilityGeneration: 1 }),
  });
  try {
    await service.initialize();
    service.updateContext({ packs: [{ weekId }], webBaseUrl });
    const result = await service.ensureFreshCapability(weekId);
    console.log(
      'preflight',
      version,
      result.ok,
      result.reason,
      result.capability?.publicState,
      result.capability?.canPlayCompetition,
    );
    assert.ok(result.ok);
    assert.equal(result.capability.canPlayCompetition, version === '0.3.2');
    assert.equal(result.capability.publicState, version === '0.3.2' ? 'active' : 'inactive');
  } finally {
    service.stop();
  }
  assert.equal(version, (initial || mode === 'preserved') && source !== 'clean' ? source : '0.3.2');
  assert.ok(safeStorage.isEncryptionAvailable());
  const provider = {
    provider: 'electron-win32',
    encryptString: (s) => safeStorage.encryptString(s).toString('base64'),
    decryptString: (s) => safeStorage.decryptString(Buffer.from(s, 'base64')),
  };
  sessions.configureSessionProtection(provider);
  const owner = 'a0000000-0000-4000-8000-000000000001';
  const proof = version === '0.3.0' ? null : require(path.join(bundle, 'src/pack-provenance'));
  if (initial) {
    assert.equal((await accounts.readKnownAccounts(cfg)).accounts.length, 0);
    assert.ok(!fs.existsSync(queue) && !fs.existsSync(file) && !fs.existsSync(library));
    if (source === 'clean') {
      console.log('PASS clean empty', version);
      return;
    }
    fs.cpSync(path.join(__dirname, 'library/Space Invaders'), library, {
      recursive: true,
      errorOnExist: true,
      force: false,
    });
    await prefs.writeLibraryPreferences(
      cfg,
      {},
      { libraryView: 'list', librarySortBy: 'title', sidebarWidth: 390 },
    );
    for (const userId of [randomUUID(), owner])
      await accounts.rememberAccount(cfg, { userId, email: userId.slice(0, 8) + '@example.test' });
    await accounts.setActiveAccount(cfg, owner);
    await sessions.writeStoredSession(file, {
      user: { id: owner },
      session: { access_token: randomUUID(), refresh_token: randomUUID() },
    });
    if (proof) await proof.writePackProvenanceReceipt(cfg, receipt);
    fs.copyFileSync(path.join(__dirname, 'runs/lost4/attempts.sqlite'), queue, fs.constants.COPYFILE_EXCL);
    fs.writeFileSync(path.join(home, 'expected.json'), JSON.stringify([sum(file), sum(queue)]), {
      flag: 'wx',
    });
  }
  const known = await accounts.readKnownAccounts(cfg);
  assert.equal(known.accounts.length, 2);
  assert.equal(known.lastActiveUserId, owner);
  const p = await prefs.readLibraryPreferences(cfg);
  assert.equal(p.libraryView, 'list');
  assert.equal(p.librarySortBy, 'title');
  assert.equal(p.sidebarWidth, 390);
  const stored = await sessions.readStoredSession(file);
  assert.equal(stored.storedSession.user.id, owner);
  assert.ok(!fs.readFileSync(file, 'utf8').includes(stored.storedSession.session.access_token));
  sessions.configureSessionProtection(null);
  await assert.rejects(sessions.readStoredSession(file), (e) => e.code === 'SESSION_STORAGE_UNAVAILABLE');
  sessions.configureSessionProtection(provider);
  assert.equal((await sessions.readStoredSession(file)).storedSession.user.id, owner);
  assert.equal(sum(path.join(library, 'competition-manifest.json')), receipt.competitionManifestSha256);
  if (proof) assert.equal(proof.readPackProvenanceReceipt(cfg, receipt.packId).exists, source === '0.3.1');
  const db = new DatabaseSync(queue, { readOnly: true });
  assert.equal(db.prepare("select count(*) n from delivery where state='uncertain'").get().n, 1);
  db.close();
  assert.deepEqual([sum(file), sum(queue)], JSON.parse(fs.readFileSync(path.join(home, 'expected.json'))));
  console.log(
    'PASS',
    source,
    '->',
    version,
    '2 accounts, active, preferences, library, safeStorage available/unavailable/recovered, unchanged pending SQLite, receipt',
    source === '0.3.1',
  );
}
app
  .whenReady()
  .then(run)
  .then(
    () => app.exit(0),
    (e) => {
      console.error(
        e.message,
        e.code,
        e.stack?.split('\n').filter((l) => l.includes('upgrade.cjs')),
      );
      app.exit(1);
    },
  );
