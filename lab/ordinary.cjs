// Launch the installed code as-is and interact through the renderer only.
const { _electron } = require('../../tools/node_modules/playwright-core');
const path = require('node:path'),
  fs = require('node:fs'),
  crypto = require('node:crypto');
const app = path.resolve(__dirname, '../local/hsl-local-app');
const [edition = 'qa3', game = 'Space Invaders', action = 'inspect', profileName = 'ordinary'] =
  process.argv.slice(2);
if (!['ordinary', 'resume-qa', 'fresh'].includes(profileName) || !/^qa[0-9]+$/.test(edition))
  throw Error('QA profiles only');
const profile = path.join(__dirname, profileName),
  cfg = { userDataDir: path.join(profile, 'hsl') };
const delay = (ms) => new Promise((r) => setTimeout(r, ms));
async function run() {
  if (!fs.existsSync(cfg.userDataDir)) {
    fs.mkdirSync(cfg.userDataDir, { recursive: true });
    if (profileName === 'resume-qa') {
      const home = require(app + '/src/attempt/launcher.cjs').homeFor(
        { ...cfg, hslOrigin: 'http://localhost:36643', supabaseUrl: 'http://127.0.0.1:56644' },
        'a0000000-0000-4000-8000-000000000001',
      );
      fs.mkdirSync(home, { recursive: true });
      fs.copyFileSync(
        path.join(__dirname, 'runs/lost4/attempts.sqlite'),
        path.join(home, 'attempts.sqlite'),
        fs.constants.COPYFILE_EXCL,
      );
    }
    const library = await require(app + '/src/pack-directory').setPackDirectory(
      cfg,
      path.join(__dirname, 'library'),
    );
    if (library.ok === false) throw Error(library.message);
    for (const name of ['provenance', 'pac-receipt'])
      await require(app + '/src/pack-provenance').writePackProvenanceReceipt(
        cfg,
        require('./' + name + '.json'),
      );
  }
  const electron = await _electron.launch({
    executablePath: path.join(app, 'dist', edition, 'win-unpacked', 'High Score League.exe'),
    args: ['--user-data-dir=' + path.join(profile, 'electron')],
    env: { ...process.env, HSL_USER_DATA_DIR: cfg.userDataDir },
  });
  const page = await electron.firstWindow();
  page.setDefaultTimeout(7500);
  const text = async () => console.log((await page.locator('body').innerText()).slice(0, 3100));
  page.on('pageerror', (err) => console.log('renderer', err.message));
  const button = (act) => page.locator('[data-action="' + act + '"]:visible').first();
  try {
    await button('toggle-account-menu').waitFor();
    await delay(2400);
    if ((await button('toggle-account-menu').getAttribute('class')).includes('empty')) {
      await button('toggle-account-menu').click();
      if (await button('show-login').isVisible()) await button('show-login').click();
      if (!(await page.locator('#hsl-login-email').isVisible()) && (await button('add-account').isVisible()))
        await button('add-account').click();
      await page.locator('#hsl-login-email').fill('player@example.invalid');
      await page
        .locator('#hsl-login-password')
        .fill(crypto.createHmac('sha256', require('./db-private.json').owner).update('player').digest('hex'));
      await page.locator('#hsl-login-password').press('Enter');
      await delay(3800);
    }
    if (action === 'manual') {
      await page.waitForEvent('close', { timeout: 0 });
      return;
    }
    const pack = page.locator('[data-action="use-library-pack"]:visible').filter({ hasText: game }).first();
    if (await pack.isVisible()) await pack.click();
    await delay(3500);
    await text();
    console.log(
      'authority',
      JSON.stringify(
        await page.evaluate(async () => {
          const s = await window.hslLauncher.getState();
          return {
            membership: s.membership?.status,
            effective: s.membership?.effectiveStatus,
            access: s.competitionAccess,
            week: s.weekCapability,
            blocked: s.readiness?.blockers,
          };
        }),
      ),
    );
    console.log(
      'actions',
      await page
        .locator('[data-action]:visible')
        .evaluateAll((nodes) =>
          nodes
            .map((el) => [el.dataset.action, el.disabled, el.dataset.packId])
            .filter((a) => ['use-library-pack', 'play', 'show-activity-details'].includes(a[0])),
        ),
    );
    if (!(await button('play').isEnabled())) throw Error('Jugar no disponible');
    if (action === 'play') {
      await button('play').click();
      await delay(6500);
      await text();
      while (!page.isClosed() && !fs.existsSync(path.join(profile, 'done'))) await delay(2000);
      if (page.isClosed()) return;
      if (fs.existsSync(path.join(profile, 'done'))) fs.unlinkSync(path.join(profile, 'done'));
    }
    await button('show-activity-details').click();
    const activity = page.locator('.activity-drawer:visible').first();
    await activity.waitFor();
    console.log(await activity.innerText());
  } catch (e) {
    await text();
    throw e;
  } finally {
    await electron.close();
  }
}
run().catch((e) => {
  console.error(e.message.slice(0, 350));
  process.exitCode = 1;
});
