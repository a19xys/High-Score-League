import { createBearerAuthenticatedClient, createCookieAuthenticatedClient } from '@/lib/auth/request-client';
import { Pool, type PoolClient } from 'pg';
import { supportsAttemptClient } from './attempt-client';
import { createHash, createPublicKey, randomUUID, verify } from 'node:crypto';

let pool: Pool | undefined;
const sha = (v: string | Buffer) => createHash('sha256').update(v).digest('hex');
const uuid = (v: unknown) => typeof v === 'string' && /^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(v);
class Denied extends Error {
  constructor(
    public status: number,
    message: string,
  ) {
    super(message);
  }
}
function requireValue(ok: unknown, code: string, status = 400): asserts ok {
  if (!ok) throw new Denied(status, code);
}
function decode(s: string, limit: number) {
  requireValue(typeof s === 'string' && s.length <= limit * 2, 'FORMAT');
  const b = Buffer.from(s, 'base64');
  requireValue(b.length <= limit && b.toString('base64') === s, 'FORMAT');
  return b;
}
function publicKey(s: string) {
  const b = decode(s, 44);
  requireValue(b.length === 44 && b.subarray(0, 12).toString('hex') === '302a300506032b6570032100', 'KEY');
  return createPublicKey({ key: b, type: 'spki', format: 'der' });
}
// Server-only connection to the same Supabase project as Auth. No session state survives commit.
async function transaction<T>(work: (c: PoolClient) => Promise<T>) {
  const dsn = process.env.HSL_ATTEMPT_DATABASE_URL;
  requireValue(dsn, 'DISABLED', 503);
  const url = new URL(dsn);
  requireValue(
    ['postgres:', 'postgresql:'].includes(url.protocol) && !url.search && !url.hash,
    'CONFIG',
    503,
  );
  if (!pool) {
    pool = new Pool({
      connectionString: dsn,
      ssl: url.hostname === '127.0.0.1' ? false : {
        rejectUnauthorized: true,
        ca: process.env.HSL_ATTEMPT_DATABASE_CA?.trim() || undefined,
      },
      max: 4,
      connectionTimeoutMillis: 4000,
      idleTimeoutMillis: 15000,
    });
    pool.on('error', () => console.error('attempt pool: idle connection lost'));
  }
  const c = await pool.connect();
  try {
    await c.query('begin');
    await c.query('set local role service_role');
    await c.query(`set local statement_timeout = '6s'`);
    const result = await work(c);
    await c.query('commit');
    return result;
  } catch (e) {
    await c.query('rollback');
    throw e;
  } finally {
    c.release();
  }
}

// The session pins the profile. Never infer the ROM from the submitted score.
const profiles = new Map([
  ['mame-0.287/hsl-0.4.0/invaders-game-mode-final-v1', { rom: 'invaders', step: 10, maxDelta: 300 }],
  ['mame-0.287/hsl-0.4.0/pacman-midway-v1', { rom: 'pacman', step: 10, maxDelta: 5000 }],
]);

type RequestFields = Record<string, string>;
async function open(c: PoolClient, owner: string, data: RequestFields) {
  const { request, week, pack, manifest, pub, profile } = data;
  requireValue(uuid(request) && uuid(week), 'REQUEST');
  publicKey(pub);
  const rules = profiles.get(profile);
  requireValue(rules, 'PROFILE', 422);
  requireValue(supportsAttemptClient(data.client), 'CLIENT_VERSION', 422);
  const {
    rows: [p],
  } = await c.query(
    `select p.policy_fingerprint, p.dips,k.competition_manifest_sha256,
    w.public_freeze_at,w.final_deadline_at,w.public_start_at from public.weeks w
    join public.seasons s on w.season_id=s.id
    join public.season_memberships m on m.season_id=s.id and m.player_id=$1 and m.status='active'
    join public.week_competition_policies p on p.week_id=w.id and p.mode='attempt'
    join public.launcher_packs k on k.week_id=w.id and k.pack_id=p.launcher_pack_id
    where w.id=$2 and s.status='active' and w.status <> 'published' and w.public_start_at is not null and w.final_deadline_at is not null and p.rom_name=$5
     and w.game_id is not null and not exists (select 1 from public.weekly_results where week_id=w.id)
     and (w.public_freeze_at is null or w.public_freeze_at between w.public_start_at and w.final_deadline_at)
     and p.mame_version='0.287' and p.plugin_version='0.4.0'
     and clock_timestamp()>=s.starts_at and clock_timestamp()<s.ends_at and w.final_deadline_at<=s.ends_at
     and k.status='published' and k.pack_id=$3 and k.competition_manifest_sha256=$4
    for update of w,p,k,m for share of s`,
    [owner, week, pack, manifest, rules.rom],
  );
  requireValue(p, 'NOT_ELIGIBLE', 403);
  const {
    rows: [g],
  } = await c.query(
    `with clock as (select date_trunc('milliseconds',clock_timestamp()) ts),
    limits as (select ts,hsl_attempt.window_at(ts,$11,$8) h from clock)
    insert into hsl_attempt.sessions(request_id,player_id,week_id,pack_id,manifest,policy,profile,public_key,issued,until_at,deliver_by,hide_at,client_version)
    select $1,$2,$3,$4,$5,$6,$7,$9,ts,h,h+interval '24 hours',$10,$12 from limits where ts<h
    on conflict(player_id,request_id) do nothing returning *`,
    [
      request,
      owner,
      week,
      pack,
      manifest,
      p.policy_fingerprint,
      profile,
      p.final_deadline_at,
      pub,
      p.public_freeze_at,
      p.public_start_at,
      data.client,
    ],
  );
  const grant =
    g ??
    (
      await c.query(
        'select * from hsl_attempt.sessions where request_id=$1 and player_id=$2 and revoked_at is null and until_at>clock_timestamp()',
        [request, owner],
      )
    ).rows[0];
  requireValue(grant, 'NOT_ELIGIBLE', 403);
  requireValue(
    grant.client_version === data.client &&
      grant.public_key === pub &&
      grant.week_id === week &&
      grant.policy === p.policy_fingerprint &&
      grant.profile === profile &&
      grant.pack_id === pack &&
      grant.manifest === manifest,
    'OPEN_CONFLICT',
    409,
  );
  return {
    status: g ? 201 : 200,
    value: {
      run: grant.id,
      owner,
      request,
      week,
      pack,
      manifest,
      profile,
      pub,
      policy: grant.policy,
      dips: p.dips,
      issued: +grant.issued,
      until: +grant.until_at,
      deliverBy: +grant.deliver_by,
    },
  };
}

async function submit(c: PoolClient, owner: string, data: RequestFields) {
  const run = data.run,
    n = Number(data.n);
  requireValue(typeof data.n === 'number', 'IDENTITY');
  requireValue(uuid(run) && Number.isSafeInteger(n) && n > 0 && n <= 2147483647, 'IDENTITY');
  const body = decode(data.body, 4096),
    signature = decode(data.sig, 64),
    hash = sha(body);
  // Lock the week first, as in administration. Read the session in a fresh statement after any wait.
  const lock = await c.query(
    'select w.id from public.weeks w join hsl_attempt.sessions s on s.week_id=w.id where s.id=$1 and s.player_id=$2 for update of w',
    [run, owner],
  );
  requireValue(lock.rowCount, 'OWNER', 403);
  const {
    rows: [g],
  } = await c.query(
    'select *,transaction_timestamp() as received from hsl_attempt.sessions where id=$1 and player_id=$2',
    [run, owner],
  );
  requireValue(g, 'OWNER', 403);
  requireValue(
    signature.length === 64 && verify(null, body, publicKey(g.public_key), signature),
    'SIGNATURE',
    422,
  );
  let o;
  try {
    o = JSON.parse(body.toString('utf8'));
  } catch {
    throw new Denied(422, 'BODY');
  }
  requireValue(o && typeof o === 'object', 'BODY');
  const rules = profiles.get(g.profile);
  requireValue(rules, 'PROFILE', 422);
  const { begin, end, score, startLo, startHi, endLo, endHi } = o;
  const canonical = JSON.stringify({
    domain: 'hsl.attempt/1',
    run,
    n,
    owner,
    week: g.week_id,
    profile: g.profile,
    policy: g.policy,
    begin,
    end,
    score,
    startLo,
    startHi,
    endLo,
    endHi,
  });
  requireValue(Buffer.from(canonical).equals(body), 'BODY', 422);
  const existing = (
    await c.query(
      `select r.submission_id,r.digest,s.submitted_at from hsl_attempt.results r
    join public.submissions s on s.id=r.submission_id where r.session_id=$1 and r.ordinal=$2`,
      [run, n],
    )
  ).rows[0];
  if (existing) {
    requireValue(existing.digest === hash, 'CONTENT_CONFLICT', 409);
    return {
      status: 200,
      value: {
        ok: true,
        verdict: 'duplicate',
        owner,
        run,
        n,
        hash,
        receipt: existing.submission_id,
        acceptedAt: existing.submitted_at,
      },
    };
  }
  requireValue(
    [begin, end, score, startLo, startHi, endLo, endHi].every(Number.isSafeInteger) &&
      begin > 0 &&
      end > begin &&
      score > 0 &&
      score % rules.step === 0 &&
      score <= rules.maxDelta * (end - begin) &&
      startLo >= +g.issued &&
      startLo <= startHi &&
      endLo > startLo &&
      endHi > startHi &&
      endHi - endLo === startHi - startLo &&
      endHi < +g.until_at,
    'INVALID_RESULT',
    422,
  );
  requireValue(!g.revoked_at, 'REVOKED', 410);
  requireValue(+g.received < +g.deliver_by, 'EXPIRED', 410);
  requireValue(endLo <= +g.received, 'FUTURE', 422);
  // Ordinals may arrive out of order. Completed attempts in a single run cannot overlap.
  const overlap = await c.query(
    `select 1 from (
    select ordinal,convert_from(body,'UTF8')::jsonb as event from hsl_attempt.results where session_id=$1
  ) prior where (ordinal<$2 and ((event->>'end')::bigint >= $3 or (event->>'endLo')::bigint > $5))
             or (ordinal>$2 and ((event->>'begin')::bigint <= $4 or (event->>'startLo')::bigint < $6)) limit 1`,
    [run, n, begin, end, startLo, endLo],
  );
  requireValue(!overlap.rowCount, 'OVERLAP', 409);
  const receipt = randomUUID();
  await c.query(
    'insert into hsl_attempt.results(session_id,ordinal,submission_id,body,signature) values($1,$2,$3,$4,$5)',
    [run, n, receipt, body, signature],
  );
  const {
    rows: [s],
  } = await c.query(
    `insert into public.submissions(id,week_id,player_id,score,source,rom_name,mame_version,client_version,detected_at,
    launcher_pack_id,competition_integrity_version,competition_manifest_sha256,competition_policy_fingerprint,duplicate_key)
    values ($1,$2,$3,$4,'mame_memory',$10,'0.287',$11,$5,$6,3,$7,$8,$9) returning submitted_at`,
    [
      receipt,
      g.week_id,
      owner,
      score,
      new Date(endHi),
      g.pack_id,
      g.manifest,
      g.policy,
      'hsl:attempt:' + sha(run + '/' + n),
      rules.rom,
      g.client_version ?? '0.3.1',
    ],
  );
  return {
    status: 201,
    value: { ok: true, verdict: 'accepted', owner, run, n, hash, receipt, acceptedAt: s.submitted_at },
  };
}

export async function attemptRequest(
  req: Request,
  action: 'open' | 'submit' | 'moderate' | 'revoke',
  target?: string,
) {
  let data: RequestFields = {};
  let owner: string | undefined;
  try {
    const admin = action === 'moderate' || action === 'revoke';
    const client =
      admin && !req.headers.has('authorization')
        ? await createCookieAuthenticatedClient()
        : createBearerAuthenticatedClient(req);
    requireValue(client, 'AUTH', 401);
    const auth = await client.auth.getUser();
    if (auth.error && (!auth.error.status || auth.error.status >= 500)) throw Error('Auth unavailable');
    requireValue(!auth.error && auth.data.user?.id, 'AUTH', 401);
    const userId = auth.data.user.id;
    requireValue(
      req.headers.get('content-type') === 'application/json' &&
        Number(req.headers.get('content-length')) <= 12000,
      'FORMAT',
    );
    const raw = await req.text();
    requireValue(Buffer.byteLength(raw) <= 12000, 'FORMAT');
    data = JSON.parse(raw);
    requireValue(data && typeof data === 'object' && !Array.isArray(data), 'FORMAT');
    // The wire envelope is flat. Reject duplicate keys and nested values before dispatch.
    const keys = Object.keys(data);
    const fields =
      action === 'open'
        ? keys.length === 1
          ? ['run']
          : ['request', 'week', 'pack', 'manifest', 'client', 'profile', 'pub']
        : action === 'submit'
          ? ['run', 'n', 'body', 'sig']
          : action === 'revoke'
            ? ['reason']
            : ['reason', 'operation', 'isValid'];
    const tokens = raw.match(/"(?:[^"\\]|\\.)*"\s*:/g) ?? [];
    requireValue(
      tokens.length === keys.length &&
        keys.every((k) => fields.includes(k) && ['string', 'number', 'boolean'].includes(typeof data[k])),
      'FORMAT',
    );
    const result = await transaction(async (c) => {
      const {
        rows: [actor],
      } = await c.query(
        'select id as actor,is_admin from public.profiles where id=$1 and anonymized_at is null for share',
        [userId],
      );
      requireValue(actor, 'AUTH', 401);
      owner = actor.actor;
      if (action === 'moderate' || action === 'revoke') {
        requireValue(actor.is_admin, 'FORBIDDEN', 403);
        requireValue(
          uuid(target) &&
            typeof data.reason === 'string' &&
            data.reason.trim().length > 0 &&
            data.reason.length <= 500,
          'REASON',
        );
        const operation = action === 'revoke' ? 'revoke' : (data.operation ?? 'validity');
        requireValue(
          action === 'revoke' || ['validity', 'review', 'resolve'].includes(operation),
          'OPERATION',
        );
        const validity = operation === 'validity' ? data.isValid : null;
        requireValue(operation !== 'validity' || typeof validity === 'boolean', 'VALIDITY');
        const {
          rows: [audit],
        } = await c.query('select hsl_attempt.administer($1,$2,$3,$4,$5) as id', [
          actor.actor,
          target,
          operation,
          data.reason.trim(),
          validity,
        ]);
        return { status: 200, value: { ok: true, audit: audit.id, operation, target, isValid: validity } };
      }
      if (action === 'open' && keys.length === 1) {
        requireValue(uuid(data.run), 'REQUEST');
        const {
          rows: [session],
        } = await c.query(
          'select revoked_at is not null as revoked from hsl_attempt.sessions where id=$1 and player_id=$2',
          [data.run, actor.actor],
        );
        requireValue(session, 'OWNER', 403);
        return { status: 200, value: { run: data.run, owner, revoked: session.revoked } };
      }
      return (action === 'open' ? open : submit)(c, actor.actor, data);
    });
    return Response.json(result.value, { status: result.status });
  } catch (e) {
    if (e instanceof Denied)
      return Response.json(
        {
          ok: false,
          code: e.message,
          owner,
          run: data?.run,
          n: data?.n,
          hash: typeof data?.body === 'string' ? sha(Buffer.from(data.body, 'base64')) : undefined,
        },
        { status: e.status },
      );
    if (e instanceof SyntaxError) return Response.json({ ok: false, code: 'FORMAT' }, { status: 400 });
    if (
      e instanceof Error &&
      ['RATIFIED', 'NO_CHANGE', 'UNKNOWN_TARGET', 'ALREADY_REVOKED', 'REVIEW_STATE'].includes(e.message)
    )
      return Response.json({ ok: false, code: e.message }, { status: 409 });
    console.error('attempt transaction', (e as { code?: string }).code);
    return Response.json({ ok: false, code: 'UNAVAILABLE' }, { status: 503 });
  }
}

// Only the authenticated admin page calls this. Keep keys, envelopes and player data private.
export async function attemptModeration(week: string, actor: string) {
  return transaction(async (c) => {
    const { rows } = await c.query<{ id: string; run: string; n: number; revoked: boolean; review: boolean }>(
      `
      select r.submission_id id,r.session_id run,r.ordinal n,s.revoked_at is not null revoked,
        coalesce((select kind='review' from hsl_attempt.actions a
          where a.submission_id=r.submission_id order by seq desc limit 1),false) review
      from hsl_attempt.results r join hsl_attempt.sessions s on s.id=r.session_id
      where s.week_id=$1 and exists(select from public.profiles where id=$2 and is_admin and anonymized_at is null)
    `,
      [week, actor],
    );
    return new Map(rows.map((row) => [row.id, row]));
  });
}
