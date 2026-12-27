const { connect } = require('./postgres.cjs');
const path = require('node:path');
const fs = require('node:fs');
const crypto = require('node:crypto');

async function create() {
  const folder = path.join(__dirname, 'human');
  fs.mkdirSync(folder, { recursive: true });
  const c = await connect();
  try {
    await c.query('begin');
    const owner = crypto.randomUUID(),
      token = crypto.randomBytes(32).toString('hex');
    const name = 'pruebaf2';
    await c.query('insert into auth.users values ($1)', [owner]);
    await c.query('insert into public.profiles(id,username,initials) values($1,$2,$3)', [owner, name, 'QA2']);
    await c.query(
      'insert into public.season_memberships(season_id,player_id) select season_id,$1 from public.weeks where id=$2',
      [owner, '7e8576e0-cab6-495c-9030-8e405d31dcad'],
    );
    await c.query("insert into hsl_lab.tokens values ($1,$2,now()+interval '24 hours')", [
      crypto.createHash('sha256').update(token).digest('hex'),
      owner,
    ]);
    fs.writeFileSync(
      path.join(folder, 'player.json'),
      JSON.stringify({
        owner,
        token,
        name,
        receipt: require('./provenance.json'),
        library: path.join(__dirname, 'library/Space Invaders'),
      }),
      { flag: 'wx' },
    );
    await c.query('commit');
  } finally {
    await c.end();
  }
}
create().catch((e) => {
  console.error(e.message);
  process.exitCode = 1;
});
