// Smoke test for this disposable project's HTTPS and PostgreSQL listeners.
// No DB user, password or startup data are sent during the PostgreSQL handshake.
const net = require('node:net');
const tls = require('node:tls');
const https = require('node:https');
const dns = require('node:dns/promises');
const { once } = require('node:events');
const assert = require('node:assert/strict');
const qa = 'csqmlhqtyycjeyjmjtcn';
const api = qa + '.supabase.co';
async function httpCheck(path) {
  const request = https.get({
    hostname: api,
    path,
    headers: { apikey: process.env.QA_PUBLIC_KEY },
    timeout: 12000,
    agent: false,
  });
  request.once('timeout', () => request.destroy(Error('timeout')));
  const [r] = await once(request, 'response');
  assert.ok(r.socket.authorized);
  console.log(path.split('?')[0], r.statusCode, r.socket.getProtocol(), 'certificate verified');
  r.resume();
  assert.equal(r.statusCode, 200);
}
async function postgresCheck(host, port) {
  const addresses = await dns.resolve(host, host.startsWith('db.') ? 'AAAA' : 'A');
  console.log('PostgreSQL addresses', addresses.length);
  const s = net.createConnection({ host: addresses[0], port, timeout: 6500 });
  s.once('timeout', () => s.destroy(Error('timeout')));
  try {
    await once(s, 'connect');
    s.write(Buffer.from([0, 0, 0, 8, 4, 210, 22, 47]));
    const [v] = await once(s, 'data');
    assert.equal(v.toString(), 'S');
    const secure = tls.connect({ socket: s, servername: host, rejectUnauthorized: true });
    await once(secure, 'secureConnect');
    assert.ok(secure.authorized);
    console.log('PostgreSQL', host, port, secure.getProtocol(), 'certificate verified');
    secure.end();
  } finally {
    s.destroy();
  }
}
(async () => {
  if (!process.env.QA_PUBLIC_KEY?.startsWith('sb_publishable_')) throw Error('Missing test publishable key');
  for (const path of ['/auth/v1/health', '/rest/v1/weeks?select=id&limit=1']) {
    try {
      await httpCheck(path);
    } catch (e) {
      console.error(path, e.code || e.message);
      process.exitCode = 1;
    }
  }
  try {
    await postgresCheck('db.' + api, 5432);
  } catch (e) {
    console.error('PostgreSQL direct', e.code || e.message);
  }
  await postgresCheck('aws-0-eu-central-1.pooler.supabase.com', 5432);
})().catch((err) => {
  console.error(err.message);
  process.exitCode = 1;
});
