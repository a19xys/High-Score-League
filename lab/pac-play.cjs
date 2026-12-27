const { spawn } = require('node:child_process');
const path = require('node:path'),
  fs = require('node:fs');
const { origin, tokens, assert, connect, ranking, identity } = require('./api.cjs');
const { controller } = require('../local/hsl-local-app/src/attempt/controller.cjs');
const root = path.resolve(__dirname, '../local/hsl-local-app/.cache/product');
const library = path.join(__dirname, 'library/Pac-Man');
const receipt = require('./pac-receipt.json'),
  pack = require('./library/Pac-Man/pack.json');
const practice = process.argv[2] === 'practice';
const home = fs.mkdtempSync(path.join(__dirname, 'runs/pac-'));
async function main() {
  const mismatched = identity({
    week: pack.weekId,
    pack: pack.packId,
    manifest: receipt.competitionManifestSha256,
  });
  assert.equal((await mismatched.open()).status, 403);
  let rows = [],
    error,
    run,
    alive = true;
  const events = [],
    tiles = [];
  const app = controller({
    origin,
    home,
    version: '0.3.1',
    owner: 'a0000000-0000-4000-8000-000000000001',
    token: tokens.player,
    library,
    receipt,
    pluginRoot: path.join(root, 'hsl/mame-plugin/hsl-score'),
    runtimeRoot: path.join(root, 'mame/0.287/runtime'),
    rootPath: path.join(root, 'product-integrity-root.json'),
    notify: (x) => {
      if (x.rows) rows = x.rows;
      if (x.error) error = x.error;
    },
    trace: (x) => {
      if (x.grant) run = x.grant.run;
      if (x.published) alive = alive && x.alive;
      if (x.event) events.push(x.event);
      console.log(JSON.stringify(x));
    },
    spawnGame(bin, args, opts) {
      const at = args.indexOf('-video');
      if (at >= 0) args.splice(at, 4);
      const child = spawn(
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
          practice ? '5' : '180',
          '-autoboot_delay',
          '0',
          '-autoboot_script',
          path.join(__dirname, 'pac-controls.lua'),
        ],
        { ...opts, windowsHide: true },
      );
      let buffer = '';
      child.stdout.on('data', (d) => {
        buffer += d;
        let pos;
        while ((pos = buffer.indexOf('\n')) !== -1) {
          const line = buffer.slice(0, pos).trim();
          buffer = buffer.slice(pos + 1);
          if (line.startsWith('TEST tiles ')) {
            tiles.push(line);
            console.log(line);
          }
        }
      });
      return child;
    },
  });
  try {
    await app.init();
    await app.play(practice);
    await app.sync();
    assert.equal(error, undefined);
    if (practice) {
      assert.equal(run, undefined);
      assert.equal(rows.length, 0);
      console.log('PASS practice');
      return;
    }
    assert.equal(rows.length, 2);
    assert.equal(tiles.length, 2);
    assert.ok(alive);
    const c = await connect();
    try {
      const r = await c.query(
        'select s.id,s.score,s.rom_name,s.week_id,r.ordinal,r.digest from public.submissions s join hsl_attempt.results r on r.submission_id=s.id where r.session_id=$1 order by r.ordinal',
        [run],
      );
      assert.equal(r.rows.length, 2);
      const visible = await ranking(pack.weekId);
      for (const a of rows) {
        const row = r.rows[a.n - 1],
          hit = events.find((e) => e.kind === 'consolidated' && e.id === a.n);
        assert.ok(
          a.delivery === 'confirmed' && a.result.score === hit.score && Number(row.score) === hit.score,
        );
        // VRAM stores P1 tiles from units to hundreds of thousands.
        const digits = tiles[a.n - 1]
          .slice('TEST tiles '.length)
          .split(' ')
          .slice(7, 13)
          .reverse()
          .map((x) => (x === '40' ? '0' : x))
          .map((x) => Number.parseInt(x, 16));
        assert.ok(digits.every((d) => d >= 0 && d <= 9));
        assert.equal(Number(digits.join('')), hit.score);
        assert.equal(a.receipt, row.id);
        assert.equal(row.digest, a.hash);
        assert.equal(row.week_id, pack.weekId);
        assert.equal(row.rom_name, pack.rom);
        assert.ok(visible.includes(row.id));
      }
      console.log('PASS', visible);
    } finally {
      await c.end();
    }
  } finally {
    await app.stop();
  }
}
main().catch((e) => {
  console.error(e);
  process.exitCode = 1;
});
