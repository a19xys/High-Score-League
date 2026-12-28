const { digest } = require('./store.cjs');
async function post(origin, path, token, data) {
  const url = new URL(origin);
  if (
    url.origin !== origin ||
    (url.protocol !== 'https:' && !['127.0.0.1', 'localhost'].includes(url.hostname))
  )
    throw Error('origin');
  const request = (bearer) =>
    fetch(origin + path, {
      method: 'POST',
      redirect: 'error',
      headers: { 'content-type': 'application/json', authorization: 'Bearer ' + bearer },
      body: JSON.stringify(data),
      signal: AbortSignal.timeout(8000),
    });
  let r;
  if (typeof token === 'function') {
    const { executeCanonicalAuthenticatedRequest } = require('../authenticated-request');
    const result = await executeCanonicalAuthenticatedRequest({
      resolveSession: token,
      execute: ({ accessToken }) => request(accessToken),
    });
    if (!result.requestResult) return { status: result.status === 'deferred' ? 503 : 401, json: null };
    r = result.requestResult;
  } else r = await request(token);
  const json = r.headers.get('content-type')?.split(';')[0] === 'application/json' ? await r.json() : null;
  return { status: r.status, json };
}
async function send(origin, token, packet) {
  const bytes = Buffer.from(packet.body, 'base64'),
    e = JSON.parse(bytes);
  try {
    const { status, json: a } = await post(origin, '/api/submissions/attempts', token, packet);
    const match = a?.owner === e.owner && a.run === e.run && a.n === e.n && a.hash === digest(bytes);
    const definite =
      match &&
      a.ok === true &&
      ((a.verdict === 'accepted' && status === 201) || (a.verdict === 'duplicate' && status === 200)) &&
      typeof a.receipt === 'string' &&
      /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(a.receipt) &&
      typeof a.acceptedAt === 'string' &&
      Number.isFinite(Date.parse(a.acceptedAt));
    if (definite) return { ack: a, status };
    if (
      match &&
      a.ok === false &&
      {
        EXPIRED: 410,
        REVOKED: 410,
        OVERLAP: 409,
        SIGNATURE: 422,
        INVALID_RESULT: 422,
        CONTENT_CONFLICT: 409,
        BODY: 422,
      }[a.code] === status
    )
      return { denied: a, status };
    return { status, uncertain: true };
  } catch {
    return { uncertain: true };
  }
}
module.exports = { post, send };
