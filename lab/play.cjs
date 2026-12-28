const path = require('node:path'),
  fs = require('node:fs'),
  { spawn } = require('node:child_process'),
  assert = require('node:assert/strict');
const root = path.join(__dirname, '../local/hsl-local-app');
const { controller } = require(path.join(root, 'src/attempt/controller.cjs'));
const product = path.join(root, '.cache/product');
const mode = process.argv[2] || 'pair',
  home = path.join(__dirname, 'runs', process.argv[3]);
const report = path.join(home, mode + '.jsonl');
fs.mkdirSync(home, { recursive: true });
const trace = (v) => {
  fs.appendFileSync(report, JSON.stringify(v) + '\n');
  if (v.event) console.log(v.event.kind, v.event.id, v.event.frame, v.event.score);
  else console.log(JSON.stringify(v).slice(0, 320));
};
let rows = [],
  status;
const settings = {
  home,
  version: '0.3.2',
  origin: 'http://127.0.0.1:36643',
  owner: 'a0000000-0000-4000-8000-000000000001',
  token: require('./db-private.json').player,
  library: path.join(__dirname, 'library/Space Invaders'),
  receipt: require('./provenance.json'),
  pluginRoot: path.join(product, 'hsl/mame-plugin/hsl-score'),
  runtimeRoot: path.join(product, 'mame/0.287/runtime'),
  rootPath: path.join(product, 'product-integrity-root.json'),
  trace,
  notify: (x) => {
    if (x.rows) rows = x.rows;
    if (x.error) status = x.error;
  },
  spawnGame(bin, args, opts) {
    const flags = [
      '-video',
      'none',
      '-sound',
      'none',
      '-keyboardprovider',
      'none',
      '-nojoystick',
      '-nomouse',
      '-seconds_to_run',
      mode === 'practice' ? '4' : '90',
    ];
    const at = args.indexOf('-video');
    if (at >= 0) args.splice(at, 4);
    if (mode !== 'practice')
      flags.push('-autoboot_delay', '0', '-autoboot_script', path.join(__dirname, 'controls.lua'));
    if (mode === 'late') opts.env = { ...process.env, ...opts.env, LAB_LATE: '1' };
    const child = spawn(bin, [...args, ...flags], { ...opts, windowsHide: true });
    const guard = setTimeout(() => child.kill(), 100000);
    child.once('close', () => clearTimeout(guard));
    return child;
  },
};
async function main() {
  if (mode === 'lost-ack') {
    settings.origin = 'http://localhost:36643';
    const original = global.fetch;
    global.fetch = async (url, options) => {
      const response = await original(url, options);
      if (String(url).endsWith('/submissions/attempts')) {
        const ack = await response.json();
        assert.ok(ack.ok);
        trace({ lostAck: ack.receipt });
        throw Error('Test: loss after acceptance');
      }
      return response;
    };
  }
  if (['recover', 'wait'].includes(mode)) settings.library = path.join(home, 'removed-pack');
  const app = controller(settings);
  try {
    await app.init();
    if (!['recover', 'wait'].includes(mode)) await app.play(mode === 'practice');
    await app.sync();
    trace({ rows, status });
    if (mode === 'practice') assert.ok(!rows.length && !status);
    else {
      const a = rows.find((x) => x.n === 1);
      const b = rows.find((x) => x.n === 2);
      assert.ok(a?.state === 'published' && a.result.score > 0);
      assert.equal(b.state, 'rejected');
      assert.equal(b.reason, 'pause');
      assert.equal(b.delivery, null);
      if (!['offline', 'wait', 'lost-ack'].includes(mode)) assert.equal(a.delivery, 'confirmed');
      else assert.equal(a.delivery, 'uncertain');
    }
  } finally {
    await app.stop();
  }
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
