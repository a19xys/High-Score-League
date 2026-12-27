create schema hsl_lab;
create table hsl_lab.tokens(digest text primary key, actor uuid not null references public.profiles, expires timestamptz not null);
grant service_role to f2_web;
grant usage on schema hsl_lab,extensions to service_role;
grant select on hsl_lab.tokens to service_role;
grant select on public.profiles,public.season_memberships,public.games,public.weeks,public.seasons,
 public.launcher_packs,public.week_competition_policies,public.submissions to service_role;
grant update(id) on public.weeks,public.seasons,public.season_memberships,public.profiles to service_role;
grant update(status) on public.launcher_packs to service_role;
grant update(frozen_at) on public.week_competition_policies to service_role;
grant insert on public.submissions to service_role;
insert into auth.users values ('a0000000-0000-4000-8000-000000000001'),('a0000000-0000-4000-8000-000000000002');
insert into public.profiles(id,username,initials) values ('a0000000-0000-4000-8000-000000000001','jugadorf2','FQA'),('a0000000-0000-4000-8000-000000000002','observador','OBS');
insert into auth.users values ('a0000000-0000-4000-8000-000000000003');
insert into public.profiles(id,username,initials,is_admin) values ('a0000000-0000-4000-8000-000000000003','adminf2','ADM',true);
insert into public.seasons(id,name,slug,status,starts_at,ends_at) values
 ('16da66c8-9267-48ea-b8b5-faea5f1d481c','Pruebas F2','ensayo-f2','active',now()-interval '2 days',now()+interval '9 days');
insert into public.games(id,title,rom_name) values ('22222222-2222-4222-8222-222222222204','Space Invaders','invaders');
insert into public.weeks(id,game_id,season_id,status,week_number,public_start_at,public_freeze_at,final_deadline_at)
 values ('7e8576e0-cab6-495c-9030-8e405d31dcad','22222222-2222-4222-8222-222222222204','16da66c8-9267-48ea-b8b5-faea5f1d481c','active',1,now()-interval '1 day',now()+interval '5 days',now()+interval '6 days');
insert into public.season_memberships(season_id,player_id) select id,'a0000000-0000-4000-8000-000000000001' from public.seasons;
insert into public.launcher_packs(pack_id,week_id,sha256,size_bytes,competition_manifest_sha256) values
 ('space-invaders-s1-w1-r2','7e8576e0-cab6-495c-9030-8e405d31dcad','181e0f344087f3511d4826b93b9ed45510b205eccdb014370042b42b1de3cb69',37130293,'782a2ca4b8a818dd44ec6279951022c9e6c804b5e7051877d6a762753bd02d53');
update public.launcher_packs set status='published' where pack_id='space-invaders-s1-w1-r2';
insert into public.week_competition_policies(week_id,mode,launcher_pack_id,evidence_version,guard_version,rom_name,mame_version,plugin_version,dips)
select week_id,'attempt',pack_id,3,3,'invaders','0.287','0.4.0','[{"portTag":":IN2","mask":3,"value":0},{"portTag":":IN2","mask":8,"value":0}]'::jsonb from public.launcher_packs;
