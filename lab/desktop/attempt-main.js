const { app, BrowserWindow, ipcMain, powerMonitor, session, dialog } = require('electron');
const path = require('node:path'),
  fs = require('node:fs');
const { controller } = require('../src/attempt/controller.cjs');
const origin = 'http://127.0.0.1:36643';
function start() {
  const root = process.env.HSL_F3_PROFILE;
  if (!root || !path.isAbsolute(root) || !fs.existsSync(path.join(root, 'player.json'))) {
    app.exit(2);
    return;
  }
  app.setName('High Score League F3');
  app.setPath('userData', root);
  app.setPath('sessionData', root);
  app.setPath('logs', root);
  app.commandLine.appendSwitch('disable-background-networking');
  if (!app.requestSingleInstanceLock()) {
    app.exit();
    return;
  }
  let main,
    ranking,
    game,
    quitting = false;
  const trace = (entry) => {
    try {
      fs.appendFileSync(
        path.join(root, 'activity.jsonl'),
        JSON.stringify({ time: new Date().toISOString(), ...entry }) + '\n',
      );
    } catch {
      console.warn('No se pudo escribir el registro de diagnóstico de F3.');
    }
  };
  const state = { status: 'Preparando biblioteca', rows: [], playing: false };
  function notify(patch) {
    Object.assign(state, patch);
    if (main && !main.isDestroyed()) main.webContents.send('attempt:state', state);
    if (patch.rows && ranking && !ranking.isDestroyed()) ranking.reload();
  }
  function standings() {
    if (!ranking || ranking.isDestroyed()) {
      ranking = new BrowserWindow({
        width: 980,
        height: 740,
        title: 'Clasificación local · High Score League',
        autoHideMenuBar: true,
        webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false },
      });
      ranking.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
      ranking.webContents.on('will-navigate', (e) => e.preventDefault());
      ranking.loadURL(origin + '/ensayo?week=' + encodeURIComponent(state.week)).catch(() => notify({ error: 'Clasificación no disponible' }));
    } else ranking.reload();
    ranking.show();
    ranking.focus();
  }
  app
    .whenReady()
    .then(async () => {
      session.defaultSession.webRequest.onBeforeRequest((d, cb) =>
        cb({ cancel: !d.url.startsWith(origin + '/') && !/^(file|data|devtools):/.test(d.url) }),
      );
      const profile = JSON.parse(fs.readFileSync(path.join(root, 'player.json'), 'utf8'));
      const library = profile.library;
      state.hero =
        'data:image/png;base64,' + fs.readFileSync(path.join(library, 'assets/hero.png')).toString('base64');
      const pack = JSON.parse(fs.readFileSync(path.join(library, 'pack.json'), 'utf8'));
      state.week = pack.weekId;
      state.title = profile.title;
      state.details = profile.details;
      state.name = profile.name;
      game = controller({
        home: root,
        version: app.getVersion(),
        origin,
        owner: profile.owner,
        token: profile.token,
        library,
        receipt: profile.receipt,
        pluginRoot: path.join(process.resourcesPath, 'hsl/mame-plugin/hsl-score'),
        runtimeRoot: path.join(process.resourcesPath, 'mame/0.287'),
        rootPath: path.join(app.getAppPath(), 'product/product-integrity-root.json'),
        notify,
        trace,
        warnExpiry: (until) =>
          dialog.showMessageBox(main, {
            message: 'Quedan menos de 15 minutos para competir',
            detail: 'La autorización termina a las ' + new Date(until).toLocaleTimeString() + '.',
            buttons: ['Continuar'],
          }),
      });
      trace({
        packaged: app.isPackaged,
        version: app.getVersion(),
        electron: process.versions.electron,
        platform: process.platform,
      });
      powerMonitor.on('suspend', () => game.suspend());
      powerMonitor.on('resume', () => game.resume().catch((e) => notify({ error: e.message })));
      main = new BrowserWindow({
        width: 1080,
        height: 790,
        minWidth: 835,
        minHeight: 685,
        autoHideMenuBar: true,
        backgroundColor: '#eef4fb',
        title: 'High Score League · F3',
        webPreferences: {
          preload: path.join(__dirname, 'attempt-preload.js'),
          sandbox: true,
          contextIsolation: true,
          nodeIntegration: false,
        },
      });
      main.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
      main.webContents.on('will-navigate', (e) => e.preventDefault());
      main.on('close', (e) => {
        if (quitting) return;
        e.preventDefault();
        if (game.busy()) {
          notify({ error: 'Sal de MAME con Esc antes de cerrar.' });
          return;
        }
        quitting = true;
        game.stop().finally(() => app.quit());
      });
      ipcMain.handle('attempt:command', (event, action) => {
        if (event.sender !== main.webContents || event.senderFrame !== main.webContents.mainFrame)
          throw Error('sender');
        if (action === 'play' || action === 'practice')
          game.play(action === 'practice').catch((err) => notify({ error: err.message }));
        else if (action === 'ranking') standings();
        else if (action === 'online') game.resume().catch((err) => notify({ error: err.message }));
        return state;
      });
      // In the isolated client only the main process reads test credentials.
      main.on('focus', async () => {
        if (quitting || state.accountChanged) return;
        try {
          const next = JSON.parse(await fs.promises.readFile(path.join(root, 'player.json'), 'utf8'));
          if (next.owner !== profile.owner) {
            notify({
              accountChanged: true,
              name: 'Sesión finalizada',
              rows: [],
              error: 'La cuenta cambió. Vuelve a abrir el launcher.',
            });
            await game.identity(next, true);
          } else if (next.token !== profile.token) {
            profile.token = next.token;
            notify({ error: '' });
            await game.identity(next);
          }
        } catch {
          notify({ error: 'No se pudo comprobar la sesión. Se conservan las entregas pendientes.' });
        }
      });
      await game.init();
      state.status = 'Listo para jugar';
      await main.loadFile(path.join(__dirname, 'renderer/attempt.html'));
      trace({ ready: true, visible: main.isVisible() });
    })
    .catch((err) => {
      trace({ fatal: String(err.stack) });
      dialog.showErrorBox(
        'High Score League · F3',
        'No se pudo abrir la actividad local. Se conserva la base para revisión. ' + err.message,
      );
      app.exit(1);
    });
}
start();
