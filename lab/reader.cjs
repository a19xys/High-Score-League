/* Native MAME and real r2. No opening, transport or writes to any scoreboard in these reader tests. */
const path = require('node:path'),
  fs = require('node:fs'),
  assert = require('node:assert/strict');
const { spawn } = require('node:child_process'),
  { randomUUID } = require('node:crypto');
const { prepare } = require('../local/hsl-local-app/src/attempt/prepare.cjs');
const { channel } = require('../local/hsl-local-app/src/attempt/protocol.cjs');
const product = path.resolve(__dirname, '../local/hsl-local-app/.cache/product');
const pluginRoot = path.join(product, 'hsl/mame-plugin/hsl-score');
const mode = process.argv[2];
async function run() {
  const negative = mode === 'pac-negative';
  const pac = mode === 'pac-boundary' || negative;
  const simulated = mode === 'boundary' || mode === 'pac-boundary';
  assert.ok(
    simulated || negative || mode === 'two' || mode === 'last' || mode === 'bindings' || mode === 'scenario',
  );
  const home = fs.mkdtempSync(path.join(__dirname, 'runs', mode + '-'));
  const prep = await prepare(
    {
      home,
      pluginRoot,
      rootPath: path.join(product, 'product-integrity-root.json'),
      runtimeRoot: path.join(product, 'mame/0.287/runtime'),
      receipt: require(pac ? './pac-receipt.json' : './provenance.json'),
      library: path.join(__dirname, pac ? 'library/Pac-Man' : 'library/Space Invaders'),
    },
    simulated,
  );
  const { cwd, args, executable, dips, reader, rom, strategy } = prep;
  const id = randomUUID();
  const env = {
    ...process.env,
    HOME: cwd,
    APPDATA: cwd,
    LOCALAPPDATA: cwd,
    LAB_FOLDER: pluginRoot,
    LAB_READER: reader,
    LAB_MODE: mode,
  };
  if (!simulated)
    Object.assign(env, {
      HSL_ATTEMPT_ID: id,
      HSL_DIPS: dips.map((d) => [d.portTag, d.mask, d.value].join(',') + ';').join(''),
      HSL_STRATEGY: strategy,
      HSL_ROM: rom,
      HSL_READER: reader,
    });
  if (process.env.SCENARIO === 'load') {
    const dest = path.join(cwd, 'sta', 'invaders');
    fs.mkdirSync(dest, { recursive: true });
    fs.copyFileSync(path.join(__dirname, 'runs/lab.sta'), path.join(dest, 'lab.sta'));
  }
  const at = args.indexOf('-video');
  if (at >= 0) args.splice(at, 4);
  const events = [],
    lines = [];
  const receiver = channel(
    id,
    (e) => {
      console.log(JSON.stringify(e));
      events.push(e);
    },
    prep,
    (s) => {
      if (s.startsWith('TEST ')) {
        console.log(s);
        lines.push(s);
      }
    },
  );
  if (simulated) args.push('-nothrottle');
  const child = spawn(
    executable,
    [
      ...args,
      '-video',
      'none',
      '-sound',
      'none',
      '-nojoystick',
      ...(mode === 'bindings' ? [] : ['-keyboardprovider', 'none']),
      '-nomouse',
      '-seconds_to_run',
      mode === 'two' ? '150' : mode === 'last' ? '90' : negative ? '10' : '3',
      '-autoboot_delay',
      '0',
      '-autoboot_script',
      path.join(__dirname, ['last', 'two'].includes(mode) ? 'controls.lua' : mode + '.lua'),
    ],
    { cwd, env, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] },
  );
  const guard = setTimeout(() => child.kill(), simulated ? 15000 : 165000);
  child.stdout.on('data', (d) => receiver.push(d));
  child.stderr.on('data', (d) => console.error(String(d).slice(0, 200)));
  const exit = await new Promise((ok, no) => {
    child.once('close', ok);
    child.once('error', no);
  });
  clearTimeout(guard);
  assert.equal(exit, 0);
  if (negative) {
    const scenario = process.env.SCENARIO;
    const fault = events.find((e) => e.kind === 'incident')?.reason;
    assert.ok(!events.some((e) => ['begin', 'consolidated'].includes(e.kind)));
    if (scenario === 'players') {
      const blocked = lines.includes('TEST selected=0') && !fault;
      assert.ok(blocked || fault === 'two_players');
      console.log('PASS P2', blocked ? 'blocked' : 'rejected');
    } else {
      assert.equal(fault, ['service', 'rack', 'difficulty'].includes(scenario) ? 'dip' : scenario);
      console.log('PASS', scenario, fault);
    }
    return;
  }
  if (mode === 'scenario') {
    const scenario = process.env.SCENARIO;
    if (scenario === 'save')
      fs.copyFileSync(path.join(cwd, 'sta/invaders/lab.sta'), path.join(__dirname, 'runs/lab.sta'));
    assert.ok(lines.includes('TEST RAM 139 3') && lines.includes('TEST RAM 140 2'));
    if (scenario === 'prior')
      assert.equal(events.find((e) => e.kind === 'incident')?.reason, 'initial_ships');
    else {
      assert.equal(events.find((e) => e.kind === 'valid')?.frame, 140);
      assert.equal(
        events.find((e) => e.kind === 'incident')?.reason,
        scenario === 'normal' ? undefined : scenario,
      );
    }
    return;
  }
  if (mode === 'bindings') {
    for (const name of ['UI_MENU', 'UI_PAUSE'])
      assert.ok(lines.some((s) => s.trim() === 'TEST ' + name || s.trim() === 'TEST ' + name + ' NONE'));
    assert.ok(lines.includes('TEST UI_CANCEL KEYCODE_ESC'));
    return;
  }
  if (simulated) {
    assert.ok(lines.includes('TEST all reader fixtures passed'));
    return;
  }
  assert.equal(receiver.close().failed, false);
  const results = events.filter((e) => e.kind === 'consolidated');
  if (mode === 'last') {
    const incident = events.find((e) => e.kind === 'incident'),
      end = events.find((e) => e.kind === 'end');
    assert.equal(incident.reason, 'pause');
    assert.equal(incident.frame, end.frame);
    assert.equal(results.length, 0);
    console.log('TEST pause at final frame, no publication');
    return;
  }
  assert.deepEqual(
    results.map((e) => e.id),
    [1, 2],
  );
  assert.ok(results[1].begin > results[0].through && results[1].score !== results[0].score);
  const seen = lines.map((s) => Number(s.split(' ')[2]));
  assert.deepEqual(
    seen,
    results.map((e) => e.score),
  );
  console.log('TEST consecutive games passed', seen);
}
run().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
