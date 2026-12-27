import { notFound } from 'next/navigation';
import { inLab } from '@/lib/api/attempts';
import { buildLeaderboardFromSubmissions } from '@/lib/data/submissions';
export const dynamic = 'force-dynamic';
export default async function Ensayo({ searchParams }: { searchParams: Promise<{ week?: string }> }) {
  const week = (await searchParams).week ?? '7e8576e0-cab6-495c-9030-8e405d31dcad';
  if (!/^[a-f0-9]{8}-(?:[a-f0-9]{4}-){3}[a-f0-9]{12}$/.test(week)) notFound();
  if (process.env.HSL_F3_LAB !== 'local') notFound();
  const { rows: [game] } = await inLab(c => c.query(
    'select title from public.games g join public.weeks w on w.game_id=g.id where w.id=$1', [week],
  ));
  if (!game) notFound();
  const data = await inLab(
    async (c) =>
      (
        await c.query(
          `select s.id,s.player_id,s.score::integer,s.is_valid,s.is_hidden,
    s.submitted_at::text,w.status, to_jsonb(p) profiles from public.submissions s
    join public.profiles p on s.player_id=p.id
    join public.weeks w on w.id=s.week_id where s.week_id=$1 and s.competition_integrity_version=3
      and s.is_valid and (not s.is_hidden or (w.status in ('closed','published') and now()>=w.final_deadline_at)) order by s.submitted_at desc`,
          [week],
        )
      ).rows,
  );
  const leaderboard = buildLeaderboardFromSubmissions(data, data[0]?.status ?? 'active');
  return (
    <section className="mx-auto max-w-3xl py-10">
      <p className="text-sm font-bold uppercase tracking-widest">F3 · Clasificación local de prueba</p>
      <h1 className="my-5 text-4xl font-bold">{game.title}</h1>
      <table className="w-full text-left">
        <thead>
          <tr>
            {['Puesto', 'Jugador', 'Partidas', 'Mejor marca'].map((t) => (
              <th key={t} className="p-3">
                {t}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {leaderboard.map((e) => (
            <tr key={e.player.id} className="border-y text-lg">
              <td className="p-3">{e.rank}</td>
              <td className="p-3">{e.player.username}</td>
              <td className="p-3">{e.uploads}</td>
              <td className="p-3 font-bold">{e.bestScore}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {!data.length && <p className="my-5">Todavía no hay puntuaciones.</p>}
      <h2 className="mt-10 text-xl font-bold">Últimas partidas aceptadas</h2>
      {data.slice(0, 8).map((r) => (
        <p key={r.id} className="flex justify-between border-b py-3">
          <span>
            {r.profiles.username} · {r.score} puntos
          </span>
          <code>{r.id}</code>
        </p>
      ))}
    </section>
  );
}
