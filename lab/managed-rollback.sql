-- QA only. Disposable SQL fixture, not a validation of application signatures.
begin;
set local statement_timeout = '10s';
do $$
begin
 if exists(select from public.profiles) or exists(select from public.weeks) or exists(select from public.submissions) then
   raise exception 'Requires empty QA project';
 end if;
 if exists(select from pg_roles where rolname in ('anon','authenticated') and has_schema_privilege(oid,'hsl_attempt','usage')) then
   raise exception 'Unexpected client permission';
 end if;
end $$;
insert into auth.users(id) values ('f4000000-0000-4000-8000-000000000001');
insert into public.profiles(id,username,initials)
values ('f4000000-0000-4000-8000-000000000001','fixtureqa','QAT');
insert into public.seasons(id,name,slug,status,starts_at,ends_at)
values ('f4000000-0000-4000-8000-000000000002','Synthetic QA','synthetic-qa','active',now()-interval '2 days',now()+interval '8 days');
insert into public.games(id,title,rom_name) values ('f4000000-0000-4000-8000-000000000003','Test QA','invaders');
insert into public.weeks(id,game_id,season_id,status,week_number,public_start_at,public_freeze_at,final_deadline_at)
select 'f4000000-0000-4000-8000-000000000004',g.id,s.id,'active',1,now()-interval '1 day',now()+interval '5 days',now()+interval '6 days'
from public.games g cross join public.seasons s;
insert into public.season_memberships(season_id,player_id) select s.id,p.id from public.seasons s cross join public.profiles p;
insert into public.launcher_packs(pack_id,week_id,sha256,size_bytes,competition_manifest_sha256)
select 'synthetic-qa-r1',id,repeat('a',64),100,repeat('b',64) from public.weeks;
update public.launcher_packs set status='published' where pack_id='synthetic-qa-r1';
insert into public.week_competition_policies(week_id,mode,launcher_pack_id,evidence_version,guard_version,rom_name,mame_version,plugin_version,dips)
select week_id,'attempt',pack_id,3,3,'invaders','0.287','0.4.0','[{"portTag":":IN2","mask":3,"value":0},{"portTag":":IN2","mask":8,"value":0}]'::jsonb from public.launcher_packs;
set local role service_role;
select w.id from public.weeks w join public.seasons s on w.season_id=s.id join public.season_memberships m on m.season_id=s.id
 join public.week_competition_policies p on p.week_id=w.id join public.launcher_packs k on k.week_id=w.id
 where k.pack_id='synthetic-qa-r1' for update of w,p,k,m for share of s;
insert into hsl_attempt.sessions(request_id,player_id,week_id,pack_id,manifest,policy,profile,public_key,issued,until_at,deliver_by,client_version)
select gen_random_uuid(),m.player_id,w.id,p.launcher_pack_id,repeat('b',64),p.policy_fingerprint,
'mame-0.287/hsl-0.4.0/invaders-game-mode-final-v1','synthetic-key',now()-interval '1 min',
hsl_attempt.window_at(now()-interval '1 min',w.public_start_at,w.final_deadline_at),now()+interval '27 hours 59 minutes','0.3.2'
from public.weeks w join public.week_competition_policies p on p.week_id=w.id join public.season_memberships m on m.season_id=w.season_id;
insert into hsl_attempt.results(session_id,ordinal,submission_id,body,signature)
 select id,1,gen_random_uuid(),convert_to('{"score":120}','UTF8'),decode(repeat('00',64),'hex') from hsl_attempt.sessions;
insert into public.submissions(id,week_id,player_id,score,source,rom_name,mame_version,client_version,detected_at,
 launcher_pack_id,competition_integrity_version,competition_manifest_sha256,competition_policy_fingerprint,duplicate_key)
 select r.submission_id,g.week_id,g.player_id,120,'mame_memory','invaders','0.287',g.client_version,now(),g.pack_id,3,g.manifest,g.policy,'hsl:attempt:'||r.digest
 from hsl_attempt.results r join hsl_attempt.sessions g on r.session_id=g.id;
set constraints all immediate;
do $$
begin
 if (select count(*) from public.submissions s join hsl_attempt.results r on r.submission_id=s.id
 join public.week_competition_policies p on p.week_id=s.week_id where p.frozen_at is not null and s.score=120 and s.is_valid and not s.is_hidden)<>1 then
 raise exception 'missing accepted result';
 end if;
 begin
   insert into hsl_attempt.results(session_id,ordinal,submission_id,body,signature) select session_id,ordinal,gen_random_uuid(),body,signature from hsl_attempt.results;
   raise exception 'duplicate accepted';
 exception when unique_violation then null;
 end;
end $$;
select current_user as actor, (select count(*) from hsl_attempt.results) as receipts,
 (select count(*) from public.submissions) as accepted, frozen_at is not null as frozen from public.week_competition_policies;
rollback;
