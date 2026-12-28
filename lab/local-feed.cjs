// Real NSIS updater, local-only feed. Never run the downloaded production-identity installer.
const { app } = require('electron');
const http = require('node:http'),
  path = require('node:path'),
  fs = require('node:fs');
const { Transform } = require('node:stream');
const assert = require('node:assert/strict');
const main = path.resolve(__dirname, '../local/hsl-local-app');
const { NsisUpdater } = require(path.join(main, 'node_modules/electron-updater/out/NsisUpdater'));
const { ElectronHttpExecutor } = require(
  path.join(main, 'node_modules/electron-updater/out/electronHttpExecutor'),
);
const { createWindowsUpdateService } = require(path.join(main, 'src/windows-update-service'));
const dist = process.env.HSL_QA_WINDOWS_DIST ? path.resolve(process.env.HSL_QA_WINDOWS_DIST) : path.join(main, 'dist/regular'),
  resourcesPath = path.join(dist, 'win-unpacked/resources');
const home = fs.mkdtempSync(path.join(__dirname, 'runs/feed-'));
app.setPath('userData', home);
app.setPath('sessionData', home);
app.disableHardwareAcceleration();
app.commandLine.appendSwitch('disable-background-networking');
async function exercise(corrupt) {
  let calls = 0,
    downloads = 0,
    playing = true;
  const server = http.createServer((req, res) => {
    const uri = req.url.split('?')[0];
    if (uri === '/latest.yml') return fs.createReadStream(path.join(dist, 'latest.yml')).pipe(res);
    if (uri !== '/High-Score-League-Setup-0.3.2.exe') {
      res.writeHead(404);
      return res.end();
    }
    downloads++;
    const installer = path.join(dist, 'High Score League Setup 0.3.2.exe');
    res.setHeader('content-length', fs.statSync(installer).size);
    let modify = corrupt;
    fs.createReadStream(installer)
      .pipe(
        new Transform({
          transform(chunk, _, done) {
            if (modify) {
              chunk[0] ^= 1;
              modify = false;
            }
            done(null, chunk);
          },
        }),
      )
      .pipe(res);
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const userDataPath = fs.mkdtempSync(path.join(home, 'identity-'));
  const updater = new NsisUpdater(null, {
    isPackaged: true,
    name: 'hsl-lab',
    version: '0.3.1',
    appUpdateConfigPath: path.join(resourcesPath, 'app-update.yml'),
    whenReady: async () => {},
    userDataPath,
    baseCachePath: userDataPath,
    onQuit: () => {},
  });
  updater.httpExecutor = new ElectronHttpExecutor();
  updater.setFeedURL({ provider: 'generic', url: 'http://127.0.0.1:' + server.address().port });
  updater.quitAndInstall = () => {
    calls++;
  };
  const service = createWindowsUpdateService({
    updater,
    resourcesPath,
    platform: 'win32',
    packaged: true,
    currentVersion: '0.3.1',
    isPlaying: () => playing,
  });
  try {
    const state = await service.checkOnce();
    assert.equal(state.state, 'available', JSON.stringify(state));
    const result = await service.accept();
    assert.equal(downloads, 1);
    assert.equal(calls, 0);
    if (corrupt) {
      assert.equal(result.ok, false);
      assert.equal(service.getState().state, 'error');
      console.log('PASS modified download rejected', result.errorCode);
    } else {
      assert.equal(result.status, 'deferred', JSON.stringify(result));
      playing = false;
      service.resumeInstall();
      service.resumeInstall();
      assert.equal(calls, 1);
      console.log(
        'PASS local HTTP, 0.3.1 -> 0.3.2, actual NSIS bytes, deferred during play, one intercepted install',
      );
    }
  } finally {
    service.shutdown();
    server.closeAllConnections();
    server.close();
  }
}
app
  .whenReady()
  .then(async () => {
    await exercise(false);
    await exercise(true);
  })
  .then(
    () => app.exit(0),
    (e) => {
      console.error(e.message);
      app.exit(1);
    },
  );
