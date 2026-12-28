const crypto = require('node:crypto'),
  assert = require('node:assert/strict');
const { post } = require('../local/hsl-local-app/src/attempt/delivery.cjs');
const { player, other } = require('./db-private.json');
const api = 'http://127.0.0.1:36643',
  route = '/api/launcher/competition/sessions';
const request = {
  request: crypto.randomUUID(),
  week: '7e8576e0-cab6-495c-9030-8e405d31dcad',
  pack: 'space-invaders-s1-w1-r2',
  manifest: '782a2ca4b8a818dd44ec6279951022c9e6c804b5e7051877d6a762753bd02d53',
  client: '0.3.2',
  profile: 'mame-0.287/hsl-0.4.0/invaders-game-mode-final-v1',
  pub: crypto
    .generateKeyPairSync('ed25519')
    .publicKey.export({ format: 'der', type: 'spki' })
    .toString('base64'),
};
async function test() {
  for (const [name, token, change, status] of [
    ['auth', 'none', {}, 401],
    ['other', other, {}, 403],
    ['revision', player, { pack: request.pack + 'x' }, 403],
    ['checksum', player, { manifest: 'b'.repeat(64) }, 403],
    ['profile', player, { profile: 'old' }, 422],
    ['grant', player, {}, 201],
    ['retry', player, {}, 200],
  ]) {
    const res = await post(api, route, token, { ...request, ...change });
    console.log(name, res.status, res.json?.code || res.json?.run);
    assert.equal(res.status, status);
    if (res.json?.run) {
      const g = res.json;
      assert.equal(g.until - g.issued, 14400000);
      assert.equal(g.deliverBy - g.until, 86400000);
    }
  }
}
test().catch((err) => {
  console.error(err);
  process.exitCode = 1;
});
