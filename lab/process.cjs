const { spawn, fork } = require('node:child_process');
const fs = require('node:fs'),
  path = require('node:path');
const { assert, origin, tokens, wait, revoke, call, sessions } = require('./api.cjs');
const root = path.join(__dirname, '../src/local/hsl-local-app');
const { controller } = require(path.join(root, 'src/attempt/controller.cjs'));
const { open } = require(path.join(root, 'src/attempt/store.cjs'));
const owner = 'a0000000-0000-4000-8000-000000000001';
const product = path.join(root, '.cache/product');
const mode = process.argv[2];
async function exercise(mode, home) {
  let child,
    run,
    rows = [],
    error,
    trigger,
    marker,
    closed;
  const start = Date.now();
  let blocker, release, lockTime, observedWhileLocked, tick;
  let ticks = 0;
  const game = controller({
    home,
    version: '0.3.1',
    origin,
    owner,
    token: tokens.player,
    library: path.join(__dirname, 'library/Space Invaders'),
    receipt: require('./provenance.json'),
    pluginRoot: path.join(product, 'hsl/mame-plugin/hsl-score'),
    runtimeRoot: path.join(product, 'mame/0.287/runtime'),
    rootPath: path.join(product, 'product-integrity-root.json'),
    trace(v) {
      if (v.grant) run = v.grant.run;
      if (mode === 'busy' && v.event?.kind === 'begin') {
        blocker = new (require('node:sqlite').DatabaseSync)(path.join(home, 'attempts.sqlite'));
        blocker.exec('BEGIN IMMEDIATE');
        lockTime = performance.now();
        tick = setInterval(() => ticks++, 10);
        release = setTimeout(() => {
          clearInterval(tick);
          blocker.exec('ROLLBACK');
          blocker.close();
          blocker = null;
        }, 600);
      }
      if (mode === 'busy' && v.event?.kind === 'valid' && blocker?.isTransaction) {
        observedWhileLocked = performance.now() - lockTime;
      }
      if (v.event?.kind === 'valid' && !trigger) trigger = exerciseActive();
    },
    notify: (x) => {
      if (x.rows) rows = x.rows;
      if (x.error) error = x.error;
    },
    spawnGame(bin, args, opts) {
      if (mode === 'blocked' || mode === 'short') {
        const script =
          `const run=process.env.HSL_ATTEMPT_ID
      const put=x=>console.log("HSL1|"+JSON.stringify({...x,run}))
      put({kind:'hello',id:0,version:'0.287',frame:0,seq:1})
      put({kind:'ready',id:0,rom:'invaders',strategy:process.env.HSL_STRATEGY,frame:1,seq:2})
      put({kind:'begin',id:1,score:0,frame:2,seq:3})
      ` + (mode === 'blocked' ? 'setInterval(()=>{},1000)' : 'process.stdout.write("HSL1|{")');
        return (child = spawn(process.execPath, ['-e', script], { ...opts, windowsHide: true }));
      }
      const at = args.indexOf('-video');
      if (at >= 0) args.splice(at, 4);
      marker = opts.env.HSL_READER;
      return (child = spawn(
        bin,
        [
          ...args,
          '-video',
          'none',
          '-sound',
          'none',
          '-keyboardprovider',
          'none',
          '-nojoystick',
          '-nomouse',
          '-seconds_to_run',
          mode === 'busy' ? '6' : '18',
          '-autoboot_delay',
          '0',
          '-autoboot_script',
          path.join(__dirname, 'controls.lua'),
        ],
        { ...opts, windowsHide: true },
      ));
    },
  });
  async function exerciseActive() {
    await wait(120);
    if (mode === 'orphan') {
      process.send({ pid: child.pid }, () => process.exit(53));
    } else if (mode === 'suspend') game.suspend();
    else if (mode === 'account') {
      assert.equal(await game.identity({ owner: 'other' }), false);
      closed = game.identity({ owner: 'other' }, true);
      await closed;
    } else if (mode === 'revoke') {
      assert.equal((await revoke(run)).status, 200);
      await game.resume();
    } else if (mode === 'metadata') {
      const data = fs.readFileSync(marker);
      fs.utimesSync(marker, new Date(), new Date());
      assert.ok(fs.readFileSync(marker).equals(data));
    }
  }
  try {
    await game.init();
    await game.play();
    await trigger;
    if (mode === 'account') assert.equal(rows.length, 0);
    else {
      assert.equal(rows.length, 1, mode + ' ' + error);
      assert.equal(rows[0].state, 'interrupted');
      assert.equal(rows[0].delivery, null);
      if (mode === 'blocked') assert.match(error, /respuesta/);
      if (mode === 'short') assert.match(error, /truncated/);
      if (mode === 'suspend') assert.match(error, /Suspensión/);
      if (mode === 'revoke') assert.match(error, /revocada/);
      if (mode === 'busy') {
        assert.equal(error, undefined);
        assert.equal(rows[0].reason, 'stop');
        assert.ok(ticks > 5 && observedWhileLocked > 0);
        console.log(
          'PASS valid event during BEGIN IMMEDIATE, ms',
          observedWhileLocked.toFixed(1),
          'ticks',
          ticks,
        );
      }
      if (mode === 'metadata') {
        assert.equal(error, undefined);
        assert.equal(rows[0].reason, 'stop');
      }
    }
    console.log('PASS', mode, Date.now() - start, error || 'normal');
  } finally {
    clearTimeout(release);
    clearInterval(tick);
    if (blocker) blocker.close();
    if (!closed) await game.stop();
  }
}
async function run() {
  if (mode === 'orphan') return exercise(mode, process.argv[3]);
  for (const test of mode
    ? [mode]
    : ['orphanTest', 'short', 'account', 'suspend', 'revoke', 'metadata', 'blocked']) {
    const home = fs.mkdtempSync(path.join(__dirname, 'runs/process-'));
    if (test === 'orphanTest') {
      const parent = fork(__filename, ['orphan', home], {
        windowsHide: true,
        stdio: ['ignore', 'ignore', 'inherit', 'ipc'],
      });
      let pid;
      parent.on('message', (x) => (pid = x.pid));
      assert.equal(await new Promise((res) => parent.once('exit', res)), 53);
      assert.ok(pid);
      const running = () => {
        try {
          process.kill(pid, 0);
          return true;
        } catch {
          return false;
        }
      };
      const t = Date.now();
      while (running() && Date.now() - t < 22000) await wait(200);
      assert.ok(!running(), 'orphan still running');
      const db = open(path.join(home, 'attempts.sqlite'), owner);
      assert.equal(db.recover(), 1);
      const [r] = db.list();
      assert.equal(r.state, 'interrupted');
      assert.equal(r.delivery, null);
      db.close();
      console.log('orphan exited after', Date.now() - t, 'ms. Recovery', r.reason);
      assert.ok(Date.now() - t < 11000, 'emulator ran to fallback limit');
    } else await exercise(test, home);
  }
}
run().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
