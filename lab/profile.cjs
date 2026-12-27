const { connect } = require('./postgres.cjs');
const path = require('node:path');
const fs = require('node:fs');
const crypto = require('node:crypto');

async function create() {
  const pac = process.argv[2] === 'pac';
  const folder = path.join(__dirname, pac ? 'human-pac' : 'human');
  const library = path.join(__dirname, pac ? 'library/Pac-Man' : 'library/Space Invaders');
  const pack = require(path.join(library, 'pack.json'));
  fs.mkdirSync(folder, { recursive: true });
  const c = await connect();
  try {
    await c.query('begin');
    const owner = crypto.randomUUID(),
      token = crypto.randomBytes(32).toString('hex');
    const name = pac ? 'pacf3' : 'invf3';
    await c.query('insert into auth.users values ($1)', [owner]);
    await c.query('insert into public.profiles(id,username,initials) values($1,$2,$3)', [
      owner,
      name,
      pac ? 'QA2' : 'QA3',
    ]);
    await c.query(
      'insert into public.season_memberships(season_id,player_id) select season_id,$1 from public.weeks where id=$2',
      [owner, pack.weekId],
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
        receipt: require(pac ? './pac-receipt.json' : './provenance.json'),
        title: pac ? 'Pac-Man (Midway)' : 'Space Invaders',
        details: pac
          ? 'Laboratorio · 1 jugador · 3 vidas · Extra a los 10.000'
          : 'R2 · 1 jugador · 3 vidas · Extra a los 1.500',
        library,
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
