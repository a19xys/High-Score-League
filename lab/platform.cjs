// Local black-box tests only. No configuration inherited from the ordinary launcher.
const fs = require('node:fs'),
  path = require('node:path'),
  http = require('node:http');
const { spawn } = require('node:child_process'),
  crypto = require('node:crypto');
const q = require('./db-private.json'),
  host = '127.0.0.1',
  base = 'http://' + host + ':56644';
const tools = path.resolve(__dirname, '../../tools');
const secret = crypto.createHmac('sha256', q.owner).update('test-only').digest('hex');
const encode = (x) => Buffer.from(JSON.stringify(x)).toString('base64url');
function jwt(role) {
  const body =
    encode({ alg: 'HS256', typ: 'JWT' }) +
    '.' +
    encode({
      role,
      iss: 'supabase',
      exp: role === 'anon' ? 2082758400 : Math.floor(Date.now() / 1000) + 86400,
    });
  return body + '.' + crypto.createHmac('sha256', secret).update(body).digest('base64url');
}
const playerEmail = 'player@example.invalid';
const playerPassword = () => crypto.createHmac('sha256', q.owner).update('player').digest('hex');
const url = (name, password) => 'postgres://' + name + ':' + password + '@127.0.0.1:56643/hsl_f3';
const env = {
  NEXT_PUBLIC_SUPABASE_URL: base,
  NEXT_PUBLIC_SUPABASE_ANON_KEY: jwt('anon'),
  SUPABASE_SERVICE_ROLE_KEY: jwt('service_role'),
  HSL_ATTEMPT_DATABASE_URL: url('f3_web', q.api),
};
module.exports = { env, platform, playerEmail, playerPassword };
if (require.main === module) platform(process.argv[2]);
function platform(mode) {
  const run = (file, cwd, opts, args = []) => {
    const child = spawn(path.join(tools, file), args, {
      cwd,
      env: { SystemRoot: process.env.SystemRoot, Path: process.env.Path, TEMP: process.env.TEMP, ...opts },
      windowsHide: true,
      stdio: 'inherit',
    });
    if (require.main === module) child.on('exit', (code) => process.exit(code ?? 1));
    return child;
  };
  if (['auth', 'migrate'].includes(mode)) {
    const cwd = path.join(
      tools,
      fs.readdirSync(tools).find((x) => x.startsWith('auth-')),
    );
    return run(
      'gotrue.exe',
      cwd,
      {
        GOTRUE_JWT_SECRET: secret,
        GOTRUE_JWT_EXP: '14400',
        GOTRUE_JWT_AUD: 'authenticated',
        GOTRUE_JWT_DEFAULT_GROUP_NAME: 'authenticated',
        GOTRUE_JWT_ADMIN_ROLES: 'service_role',
        GOTRUE_DB_DRIVER: 'postgres',
        DB_NAMESPACE: 'auth',
        DATABASE_URL: url('lab_owner', q.owner) + '?sslmode=disable&search_path=auth',
        API_EXTERNAL_URL: base + '/auth/v1',
        GOTRUE_API_HOST: host,
        PORT: '56645',
        GOTRUE_API_PORT: '56645',
        GOTRUE_SITE_URL: 'http://127.0.0.1:36643',
        GOTRUE_MAILER_AUTOCONFIRM: 'true',
        GOTRUE_EXTERNAL_EMAIL_ENABLED: 'true',
      },
      [mode === 'auth' ? 'serve' : 'migrate'],
    );
  } else if (mode === 'rest') {
    return run('rest14.18/postgrest.exe', tools, {
      Path:
        path.join(__dirname, 'node_modules/@embedded-postgres/windows-x64/native/bin') +
        path.delimiter +
        process.env.Path,
      PGRST_DB_URI: url('authenticator', q.api),
      PGRST_DB_ANON_ROLE: 'anon',
      PGRST_JWT_SECRET: secret,
      PGRST_SERVER_HOST: host,
      PGRST_SERVER_PORT: '56646',
      PGRST_DB_SCHEMAS: 'public',
    });
  } else if (mode === 'gateway') {
    http
      .createServer((req, res) => {
        const m = /^\/(auth|rest)\/v1(\/.*)$/.exec(req.url);
        if (req.headers.host !== host + ':56644' || !m) {
          res.writeHead(404);
          res.end();
          return;
        }
        // A browser must pass preflight before sending credentials. Keep this gateway local.
        const origin = req.headers.origin;
        if (origin && !['http://localhost:36643', 'http://127.0.0.1:36643'].includes(origin)) {
          res.writeHead(403);
          res.end();
          return;
        }
        const cors = origin ? { 'access-control-allow-origin': origin, vary: 'Origin' } : {};
        if (req.method === 'OPTIONS' && origin) {
          res.writeHead(204, {
            ...cors,
            'access-control-allow-methods': 'GET, POST, PATCH, PUT, DELETE, HEAD, OPTIONS',
            'access-control-allow-headers':
              'apikey, authorization, content-type, x-client-info, x-supabase-api-version, accept-profile, content-profile, prefer, range',
          });
          res.end();
          return;
        }
        const upstream = http.request(
          {
            hostname: host,
            port: m[1] === 'auth' ? 56645 : 56646,
            path: m[2],
            method: req.method,
            headers: req.headers,
          },
          (r) => {
            delete r.headers['access-control-allow-origin'];
            res.writeHead(r.statusCode, { ...r.headers, ...cors });
            r.pipe(res);
          },
        );
        upstream.on('error', () => {
          res.writeHead(503);
          res.end();
        });
        req.pipe(upstream);
      })
      .listen(56644, host);
  } else if (mode === 'accounts') {
    const { createClient } = require('@supabase/supabase-js');
    const client = (key) =>
      createClient(base, key, { auth: { persistSession: false, autoRefreshToken: false } });
    const admin = client(env.SUPABASE_SERVICE_ROLE_KEY);
    (async () => {
      for (const [i, name] of ['player', 'other', 'admin'].entries()) {
        const id = 'a0000000-0000-4000-8000-00000000000' + (i + 1);
        const email = name + '@example.invalid',
          password = crypto.createHmac('sha256', q.owner).update(name).digest('hex');
        const result = await admin.auth.admin.createUser({ id, email, password, email_confirm: true });
        if (result.error && !['email_exists', 'user_already_exists'].includes(result.error.code))
          throw result.error;
        const signed = await client(env.NEXT_PUBLIC_SUPABASE_ANON_KEY).auth.signInWithPassword({
          email,
          password,
        });
        if (signed.error || signed.data.user.id !== id) throw signed.error || Error('identity');
        q[name] = signed.data.session.access_token;
        console.log('verified', name);
      }
      fs.writeFileSync(path.join(__dirname, 'db-private.json'), JSON.stringify(q));
    })().catch((e) => {
      console.error(e.message);
      process.exitCode = 1;
    });
  } else if (mode === 'web') {
    for (const k of Object.keys(process.env))
      if (/SUPABASE|VERCEL|HSL_|DATABASE_URL|AWS_|^PG/.test(k)) delete process.env[k];
    Object.assign(process.env, env, { NODE_ENV: 'production', NEXT_TELEMETRY_DISABLED: '1' });
    process.chdir(path.join(__dirname, '..'));
    require('next/dist/server/lib/start-server').startServer({
      dir: process.cwd(),
      hostname: host,
      port: 36643,
      isDev: false,
    });
  }
}
