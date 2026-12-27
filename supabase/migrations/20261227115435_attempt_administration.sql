-- Retiring an attempt pack blocks openings only. Retain the guards for protected_v2.
create or replace function public.guard_week_competition_policy()
returns trigger
language plpgsql
set search_path = ''
as $$
declare
  canonical_manifest text;
  target_pack_status text;
begin
  if tg_op = 'DELETE' then
    if old.frozen_at is not null then
      raise exception 'frozen competition policy cannot be deleted'
        using errcode = '23514';
    end if;
    return old;
  end if;

  if tg_op = 'UPDATE' and old.frozen_at is not null then
    if new.week_id is distinct from old.week_id
        or new.launcher_pack_id is distinct from old.launcher_pack_id
        or new.policy_version is distinct from old.policy_version
        or new.mode is distinct from old.mode
        or new.evidence_version is distinct from old.evidence_version
        or new.guard_version is distinct from old.guard_version
        or new.rom_name is distinct from old.rom_name
        or new.mame_version is distinct from old.mame_version
        or new.plugin_version is distinct from old.plugin_version
        or new.source is distinct from old.source
        or new.dips is distinct from old.dips
        or new.frozen_at is distinct from old.frozen_at then
      raise exception 'frozen competition policy is immutable'
        using errcode = '23514';
    end if;
  end if;

  select pack.competition_manifest_sha256, pack.status
  into canonical_manifest, target_pack_status
  from public.launcher_packs pack
  where pack.pack_id = new.launcher_pack_id
    and pack.week_id = new.week_id
  for update;

  if not found or canonical_manifest is null
      or canonical_manifest !~ '^[0-9a-f]{64}$' then
    raise exception 'protected policy requires a canonical pack manifest for the same week'
      using errcode = '23514';
  end if;

  if target_pack_status = 'disabled' then
    if tg_op = 'INSERT' then
      raise exception 'new or retargeted competition policy cannot use a disabled pack'
        using errcode = '23514';
    elsif new.launcher_pack_id is distinct from old.launcher_pack_id
        or (old.frozen_at is null and not (
          old.mode='attempt' and new.frozen_at is not null and
          (to_jsonb(old)-'frozen_at'-'updated_at')=(to_jsonb(new)-'frozen_at'-'updated_at')
        )) then
      raise exception 'new or retargeted competition policy cannot use a disabled pack'
        using errcode = '23514';
    end if;
  end if;

  new.policy_fingerprint := public.compute_week_competition_policy_fingerprint(
    new.policy_version,
    new.mode,
    new.week_id,
    new.launcher_pack_id,
    new.evidence_version,
    new.guard_version,
    new.rom_name,
    new.mame_version,
    new.plugin_version,
    new.source,
    new.dips
  );

  return new;
end;
$$;

create or replace function public.guard_launcher_pack_lifecycle()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  if tg_op = 'INSERT' then
    if new.status <> 'draft' then
      raise exception 'launcher packs must begin as draft' using errcode = '23514';
    end if;
    new.published_at := null;
    return new;
  end if;

  if exists (
    select 1
    from public.week_competition_policies policy
    where policy.launcher_pack_id = old.pack_id
      and policy.week_id = old.week_id
  ) and new.competition_manifest_sha256 is null then
    raise exception 'a protected policy pack requires its canonical manifest'
      using errcode = '23514';
  end if;

  if old.status = 'draft' then
    if new.status not in ('draft', 'published') then
      raise exception 'invalid launcher pack transition from draft' using errcode = '23514';
    end if;
    if new.status = 'published' then
      new.published_at := now();
    else
      new.published_at := null;
    end if;
    return new;
  end if;

  if new.status not in ('published', 'disabled') then
    raise exception 'published launcher packs cannot return to draft' using errcode = '23514';
  end if;

  if old.status = 'published' and new.status = 'disabled' and exists (
    select 1
    from public.week_competition_policies policy
    where policy.launcher_pack_id = old.pack_id
      and policy.week_id = old.week_id
      and policy.mode <> 'attempt' and policy.frozen_at is null
  ) then
    raise exception 'an unfrozen competition policy pack cannot be disabled'
      using errcode = '23514';
  end if;

  if new.pack_id is distinct from old.pack_id
    or new.week_id is distinct from old.week_id
    or new.size_bytes is distinct from old.size_bytes
    or new.sha256 is distinct from old.sha256
    or new.competition_manifest_sha256 is distinct from old.competition_manifest_sha256
    or new.published_at is distinct from old.published_at then
    raise exception 'published launcher pack identity and bytes are immutable' using errcode = '23514';
  end if;

  return new;
end;
$$;

-- Admission starts with the authenticated request transaction, even under contention.
create or replace function hsl_attempt.guard_insert() returns trigger language plpgsql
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
   or p.policy_fingerprint<>g.policy or g.revoked_at is not null or transaction_timestamp()>=g.deliver_by
   or new.detected_at is null or new.detected_at<g.issued or new.detected_at>=g.until_at
   then raise exception 'attempt mismatch'; end if;
 new.is_hidden:=g.hide_at is not null and new.detected_at>=g.hide_at;
 update public.week_competition_policies set frozen_at=statement_timestamp()
 where week_id=new.week_id and frozen_at is null;
 return new;
end $$;

-- One administrative journal. An unresolved review blocks ratification, not ordinary play.
create table hsl_attempt.actions (
  seq bigint generated always as identity primary key,
  at_time timestamptz not null default clock_timestamp(),
  actor uuid not null references public.profiles(id),
  session_id uuid not null references hsl_attempt.sessions(id),
  submission_id uuid references public.submissions(id),
  kind text not null check (kind in ('revoke','review','resolve','validity')),
  reason text not null check (length(trim(reason)) between 1 and 500),
  before_valid boolean, after_valid boolean,
  check ((kind='revoke')=(submission_id is null))
);
alter table hsl_attempt.actions enable row level security;
create index actions_target on hsl_attempt.actions(submission_id,seq desc);
revoke all on hsl_attempt.actions from public, anon, authenticated, service_role;
revoke update(revoked_at) on hsl_attempt.sessions from service_role;

-- Row locks on the week serialize administration with openings and first acceptance.
create function hsl_attempt.administer(who uuid, target uuid, operation text, why text, validity boolean)
returns bigint language plpgsql security definer set search_path='' as $$
declare
  sid uuid; result_id uuid; w public.weeks; prior boolean; ticket bigint; pending boolean;
begin
  if not exists (select from public.profiles where id=who and is_admin and anonymized_at is null for share)
    then raise exception 'NOT_ADMIN'; end if;
  if why is null or length(trim(why)) not between 1 and 500 then raise exception 'REASON'; end if;
  if operation='revoke' then sid:=target;
  else
    result_id:=target;
    select session_id into sid from hsl_attempt.results where submission_id=target;
  end if;
  select weeks.* into w from public.weeks weeks join hsl_attempt.sessions g on g.week_id=weeks.id
    where g.id=sid for update of weeks;
  if not found then raise exception 'UNKNOWN_TARGET'; end if;
  if w.status='published' or exists(select from public.weekly_results where week_id=w.id)
    then raise exception 'RATIFIED'; end if;
  if operation='revoke' then
    update hsl_attempt.sessions set revoked_at=clock_timestamp() where id=sid and revoked_at is null;
    if not found then raise exception 'ALREADY_REVOKED'; end if;
  else
    select is_valid into strict prior from public.submissions where id=target for update;
    select kind='review' into pending from hsl_attempt.actions where submission_id=target order by seq desc limit 1;
    if operation='validity' then
      if validity is null or prior=validity then raise exception 'NO_CHANGE'; end if;
      update public.submissions set is_valid=validity where id=target;
    elsif operation in ('review','resolve') then
      if (operation='resolve')<>coalesce(pending,false) then raise exception 'REVIEW_STATE'; end if;
      validity:=prior;
    else raise exception 'OPERATION'; end if;
  end if;
  insert into hsl_attempt.actions(actor,session_id,submission_id,kind,reason,before_valid,after_valid)
    values(who,sid,result_id,operation,trim(why),prior,validity) returning seq into ticket;
  return ticket;
end $$;

-- Existing direct UPDATE privileges for historical rows cannot moderate attempt scores.
create function hsl_attempt.only_adjudicated() returns trigger language plpgsql set search_path='' as $$
begin
  if new.is_hidden is distinct from old.is_hidden or new.submitted_at is distinct from old.submitted_at
     or (new.is_valid is distinct from old.is_valid and current_user<>(
       select pg_get_userbyid(proowner) from pg_proc where oid='hsl_attempt.administer(uuid,uuid,text,text,boolean)'::regprocedure
     )) then raise exception 'AUDIT_REQUIRED'; end if;
  return new;
end $$;
create trigger require_attempt_audit before update on public.submissions
  for each row when (old.competition_integrity_version=3) execute function hsl_attempt.only_adjudicated();

create function hsl_attempt.check_ratification() returns trigger language plpgsql
security definer set search_path='' as $$
declare w public.weeks;
begin
  if tg_table_name='weeks' then w:=new;
  else select * into strict w from public.weeks where id=new.week_id for update; end if;
  if not exists(select from public.week_competition_policies where week_id=w.id and mode='attempt') then return new; end if;
  if w.final_deadline_at is null or transaction_timestamp()<w.final_deadline_at+interval '24 hours'
    then raise exception 'DELIVERY_WINDOW'; end if;
  if exists(select from (
    select distinct on (a.submission_id) a.kind from hsl_attempt.actions a
    join hsl_attempt.sessions g on g.id=a.session_id
    where g.week_id=w.id and a.submission_id is not null order by a.submission_id,a.seq desc
  ) latest where kind='review') then raise exception 'UNRESOLVED'; end if;
  return new;
end $$;
create trigger guard_attempt_ratification before insert or update on public.weekly_results
  for each row execute function hsl_attempt.check_ratification();
create trigger guard_attempt_publication before update of status on public.weeks
  for each row when (new.status='published' and old.status is distinct from new.status)
  execute function hsl_attempt.check_ratification();

-- Compare against UTC instants using a single clock sample, with exclusive upper bounds.
create function hsl_attempt.window_at(t timestamptz, begins timestamptz, closes timestamptz)
returns timestamptz language sql immutable strict set search_path='' as $$
  select case when t>=begins and t<closes then least(t+interval '4 hours',closes) end
$$;
revoke execute on all functions in schema hsl_attempt from public,anon,authenticated;
grant execute on function hsl_attempt.window_at(timestamptz,timestamptz,timestamptz),
 hsl_attempt.administer(uuid,uuid,text,text,boolean) to service_role;

