// End-to-end test of the ordinary form in a clean browser context. Never use real credentials here.
const { chromium } = require('../../tools/node_modules/playwright-core');
const assert = require('node:assert/strict');
const { playerEmail, playerPassword } = require('./platform.cjs');
async function run() {
  const origin = 'http://localhost:36643';
  const api = 'http://127.0.0.1:56644';
  const blocked = await fetch(api + '/auth/v1/token', {
    method: 'OPTIONS',
    headers: { Origin: 'https://example.invalid', 'Access-Control-Request-Method': 'POST' },
  });
  assert.equal(blocked.status, 403);
  assert.equal(blocked.headers.get('access-control-allow-origin'), null);
  console.log('PASS unrelated origin denied');
  const browser = await chromium.launch({ channel: 'msedge', headless: true });
  try {
    const page = await browser.newPage({ serviceWorkers: 'block' });
    const session = await page.context().newCDPSession(page);
    await session.send('Network.enable');
    await session.send('Network.setBlockedURLs', { urls: ['https://*', 'wss://*'] });
    session.on('Network.loadingFailed', (r) => {
      if (r.corsErrorStatus) console.log('CORS', r.corsErrorStatus.corsError);
    });
    page.on('response', (r) => {
      const u = new URL(r.url());
      if (u.origin === api) console.log(r.request().method(), u.pathname, r.status());
    });
    page.on('pageerror', (err) => console.log('browser', err.name));
    await page.goto(origin + '/login', { waitUntil: 'networkidle' });
    await page.locator('input[type=email]').fill(playerEmail);
    await page.locator('input[type=password]').fill(playerPassword());
    await page.locator('button[type=submit]').click();
    try {
      await page.waitForURL(origin + '/profile', { timeout: 8500 });
    } catch {
      const body = await page.locator('body').innerText();
      console.log(
        'login failed',
        body.match(/failed to fetch|networkerror|invalid login credentials|error de red/i)?.[0],
      );
      throw Error('login');
    }
    await page.reload({ waitUntil: 'domcontentloaded' });
    assert.equal(new URL(page.url()).pathname, '/profile');
    console.log('PASS profile after reload');
    const link = page.getByRole('link', { name: /^leaderboard$/i }).first();
    if (await link.isVisible()) {
      console.log('LEADERBOARD href', await link.getAttribute('href'));
      await link.click();
      await page.waitForTimeout(1400);
      console.log('destination', new URL(page.url()).pathname);
      await page.reload({ waitUntil: 'domcontentloaded' });
      console.log('after reload', new URL(page.url()).pathname);
    }
    for (const id of ['7e8576e0-cab6-495c-9030-8e405d31dcad', 'ae211372-d2c7-4584-a8c1-3fce8daca003']) {
      await page.goto(origin + '/weeks/' + id, { waitUntil: 'domcontentloaded' });
      const text = await page.locator('body').innerText();
      assert.match(text, /Historial de envíos/i);
      assert.match(text, /jugadorf2/i);
      console.log('PASS signed-in history', id);
    }
  } finally {
    await browser.close();
  }
}
run().catch((e) => {
  console.error(e.message.slice(0, 200));
  process.exitCode = 1;
});
