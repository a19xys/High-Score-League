-- Separate attempt sessions from historical evidence and from the public leaderboard.
create schema hsl_attempt;
revoke all on schema hsl_attempt from public, anon, authenticated;
grant usage on schema hsl_attempt to service_role;
alter table public.week_competition_policies
 drop constraint week_competition_policies_mode_check,
 drop constraint week_competition_policies_evidence_version_check,
 drop constraint week_competition_policies_guard_version_check,
 add constraint competition_protocol check (
  (mode='protected_v2' and evidence_version=2 and guard_version=2) or
  (mode='attempt' and evidence_version=3 and guard_version=3));
create table hsl_attempt.sessions(
 id uuid primary key default gen_random_uuid(),
 request_id uuid not null, player_id uuid not null references public.profiles(id),
 week_id uuid not null references public.weeks(id), pack_id text not null,
 manifest text not null, policy text not null, profile text not null,
 public_key text not null, issued timestamptz not null, until_at timestamptz not null,
 deliver_by timestamptz not null, hide_at timestamptz, revoked_at timestamptz,
 unique(player_id, request_id), check(until_at>issued and until_at<=issued+interval '4 hours'),
 check(deliver_by=until_at+interval '24 hours'));
create index sessions_window on hsl_attempt.sessions(week_id,deliver_by);
create table hsl_attempt.results(
 session_id uuid not null references hsl_attempt.sessions(id), ordinal integer not null check(ordinal>0),
 submission_id uuid unique not null references public.submissions(id) deferrable initially deferred,
 body bytea not null check(octet_length(body) between 1 and 4096),
 signature bytea not null check(octet_length(signature)=64),
 digest text generated always as (encode(extensions.digest(body,'sha256'),'hex')) stored,
 primary key(session_id,ordinal));
alter table hsl_attempt.sessions enable row level security;
alter table hsl_attempt.results enable row level security;
grant select,insert on hsl_attempt.sessions,hsl_attempt.results to service_role;
grant update(revoked_at) on hsl_attempt.sessions to service_role;
revoke all on all tables in schema hsl_attempt from anon, authenticated, public;

-- Preserve the existing all-or-none constraint for older rows verbatim.
do $$
declare previous text;
begin
 select pg_get_expr(conbin,conrelid) into strict previous from pg_constraint
 where conrelid='public.submissions'::regclass and conname='submissions_competition_identity_all_or_none_check';
 alter table public.submissions drop constraint submissions_competition_identity_all_or_none_check;
 execute format('alter table public.submissions add constraint submissions_competition_identity_all_or_none_check
 check (case when competition_integrity_version=3 then (
 launcher_pack_id is not null and competition_manifest_sha256 is not null and
 competition_policy_fingerprint is not null and competition_run_id is null and competition_candidate_id is null)
 else (%s) end)',previous);
end $$;

create function hsl_attempt.restrict_changes() returns trigger language plpgsql
security definer set search_path='' as $$
declare w uuid;
begin
 if tg_table_name='weeks' then
  w:=old.id;
  if (new.season_id,new.game_id,new.public_start_at,new.public_freeze_at,new.final_deadline_at)
     is not distinct from (old.season_id,old.game_id,old.public_start_at,old.public_freeze_at,old.final_deadline_at)
     then return new; end if;
  if exists(select from public.week_competition_policies where week_id=w and mode='attempt' and frozen_at is not null)
    then raise exception 'attempt policy frozen'; end if;
 else
  w:=old.week_id;
  if tg_op='UPDATE' and (to_jsonb(new)-'frozen_at'-'updated_at')=(to_jsonb(old)-'frozen_at'-'updated_at')
     then return new; end if;
 end if;
 if exists(select from hsl_attempt.sessions where week_id=w and revoked_at is null and deliver_by>clock_timestamp())
   then raise exception 'outstanding attempt grants'; end if;
 if tg_op='DELETE' then return old; end if;
 return new;
end $$;
create trigger restrict_attempt_window before update on public.weeks for each row execute function hsl_attempt.restrict_changes();
create trigger restrict_attempt_rules before update or delete on public.week_competition_policies
 for each row execute function hsl_attempt.restrict_changes();

-- An old producer cannot opt in or downgrade the week. No fabricated v2 fields.
drop trigger submissions_guard_competition_integrity on public.submissions;
create trigger submissions_guard_competition_integrity before insert on public.submissions
 for each row when (new.competition_integrity_version is distinct from 3)
 execute function public.guard_submission_competition_integrity();
create function hsl_attempt.guard_insert() returns trigger language plpgsql
security definer set search_path='' as $$
declare p public.week_competition_policies; g hsl_attempt.sessions;
begin
 select * into p from public.week_competition_policies where week_id=new.week_id for update;
 if p.mode is distinct from 'attempt' then
  if new.competition_integrity_version=3 then raise exception 'wrong protocol'; end if;
  return new;
 end if;
 if new.competition_integrity_version is distinct from 3 then raise exception 'attempt required'; end if;
 select s.* into strict g from hsl_attempt.sessions s join hsl_attempt.results r on s.id=r.session_id
 where r.submission_id=new.id and new.score=(convert_from(r.body,'UTF8')::jsonb->>'score')::integer for update of s;
 if (g.week_id,g.player_id,g.policy,g.pack_id,g.manifest,p.rom_name,p.source,p.mame_version)
   is distinct from (new.week_id,new.player_id,new.competition_policy_fingerprint,new.launcher_pack_id,
       new.competition_manifest_sha256,new.rom_name,new.source,new.mame_version)
   or p.policy_fingerprint<>g.policy or g.revoked_at is not null or statement_timestamp()>=g.deliver_by
   or new.detected_at is null or new.detected_at<g.issued or new.detected_at>=g.until_at
   then raise exception 'attempt mismatch'; end if;
 new.is_hidden:=g.hide_at is not null and new.detected_at>=g.hide_at;
 update public.week_competition_policies set frozen_at=statement_timestamp()
 where week_id=new.week_id and frozen_at is null;
 return new;
end $$;
create trigger submissions_attempt_protocol before insert on public.submissions
 for each row execute function hsl_attempt.guard_insert();
revoke execute on all functions in schema hsl_attempt from public,anon,authenticated;
