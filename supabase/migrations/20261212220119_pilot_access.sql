-- No hosted company is enabled by this migration. An operator binds precisely
-- a reviewed company and approved Slack team in the dedicated project. Removing it stops all routing.
do $preflight$
begin
  if exists (select from chief_private.installs) then
    raise exception 'Review existing installations before changing routing';
  end if;
end $preflight$;

create table chief_private.pilot (
  company uuid primary key references public.companies(id) on delete cascade,
  allowed_team text unique not null check (allowed_team ~ '^T[A-Z0-9]{1,31}$'),
  starts timestamptz[] not null default '{}'
);
alter table chief_private.pilot enable row level security;
revoke all on chief_private.pilot from public, anon, authenticated, service_role;

-- A protected operator can bind a fresh, single-owner company without direct
-- SQL access. Require the exact, expiring authorization from admin-only Auth
-- app_metadata. User-editable metadata is deliberately ignored. This cannot
-- replace a mapping, move an installation or enroll an existing team.
create function public.bind_empty_pilot(target uuid, actor uuid, workspace text)
returns boolean language plpgsql security definer set search_path='' as $$
declare approval jsonb;
begin
  if workspace is null or workspace !~ '^T[A-Z0-9]{1,31}$' then return false; end if;
  select u.raw_app_meta_data->'chief_pilot' into approval
    from public.companies c join public.manager_spaces s on c.id=s.company_id and c.owner_id=s.manager_id
    join auth.users u on u.id=s.manager_id
    where c.id=target and c.owner_id=actor and not s.suspended and s.revision=0
      and u.email_confirmed_at is not null
      and not exists(select from public.manager_spaces m where m.company_id=target and m.manager_id<>actor)
      and not exists(select from chief_private.installs i where i.company=target or i.team=workspace)
      and not exists(select from public.company_invites v where v.company_id=target)
    for update of c,s;
  if (approval->>'company'=target::text and approval->>'team'=workspace
     and (approval->>'expires')::timestamptz between clock_timestamp() and clock_timestamp()+interval '15 minutes')
     is not true then return false; end if;
  insert into chief_private.pilot(company,allowed_team) values(target,workspace) on conflict do nothing;
  return found;
end $$;
revoke all on function public.bind_empty_pilot(uuid,uuid,text) from public,anon,authenticated;
grant execute on function public.bind_empty_pilot(uuid,uuid,text) to service_role;

-- A view opened before an unlink must not be usable after the actor pairs again.
alter table public.slack_links add column binding uuid not null default gen_random_uuid();
revoke select(binding) on public.slack_links from public, anon, authenticated;

create table chief_private.coach_preferences (
  company_id uuid not null,
  manager_id uuid not null,
  primary key(company_id,manager_id),
  foreign key(company_id,manager_id) references public.manager_spaces on delete cascade,
  version integer not null default 1,
  technique text not null check (technique in ('feedback','blocker','delegation')),
  zone text not null,
  quiet boolean not null,
  begins time not null,
  ends time not null,
  digest boolean not null,
  digest_at time not null,
  paused boolean not null
);
alter table chief_private.coach_preferences enable row level security;
revoke all on chief_private.coach_preferences from public, anon, authenticated, service_role;

create function chief_private.preferences(target uuid, who uuid)
returns jsonb language sql stable set search_path='' as $$
  select coalesce((select jsonb_build_object(
    'version',p.version,'technique',p.technique,'zone',p.zone,
    'quiet',p.quiet,'begins',to_char(p.begins,'HH24:MI'),'ends',to_char(p.ends,'HH24:MI'),
    'digest',p.digest,'digestAt',to_char(p.digest_at,'HH24:MI'),'paused',p.paused)
    from chief_private.coach_preferences p where p.company_id=target and p.manager_id=who),
    '{"version":0,"technique":"blocker","zone":null,"quiet":false,"begins":"18:00","ends":"08:00","digest":false,"digestAt":"16:00","paused":false}'::jsonb)
$$;
create function public.coach_preferences(target uuid, settings jsonb default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  who uuid:=auth.uid();
  times text:='^([01][0-9]|2[0-3]):[0-5][0-9]$';
begin
  perform chief_private.require_session();
  perform 1 from public.manager_spaces s where s.company_id=target and s.manager_id=who
    and not s.suspended for update;
  if not found then raise exception 'Workspace unavailable' using errcode='42501'; end if;
  if settings is not null then
    if (jsonb_typeof(settings)='object'
        and settings-'version'-'technique'-'zone'-'quiet'-'begins'-'ends'-'digest'-'digestAt'-'paused'='{}'::jsonb
        and settings->'version'=chief_private.preferences(target,who)->'version'
        and settings->>'technique' in ('feedback','blocker','delegation')
        and length(settings->>'zone') between 1 and 80
        and exists (select from pg_catalog.pg_timezone_names where name=settings->>'zone')
        and jsonb_typeof(settings->'quiet')='boolean'
        and jsonb_typeof(settings->'digest')='boolean'
        and jsonb_typeof(settings->'paused')='boolean'
        and settings->>'begins' ~ times and settings->>'ends' ~ times
        and settings->>'digestAt' ~ times
        and (settings->>'quiet'='false' or settings->>'begins'<>settings->>'ends')
    ) is not true then raise exception 'Review preferences and retry'; end if;
    insert into chief_private.coach_preferences as p
      (company_id,manager_id,technique,zone,quiet,begins,ends,digest,digest_at,paused)
    values(target,who,settings->>'technique',settings->>'zone',(settings->>'quiet')::boolean,
      (settings->>'begins')::time,(settings->>'ends')::time,(settings->>'digest')::boolean,
      (settings->>'digestAt')::time,(settings->>'paused')::boolean)
    on conflict (company_id,manager_id) do update set
      version=p.version+1,technique=excluded.technique,zone=excluded.zone,
      quiet=excluded.quiet,begins=excluded.begins,ends=excluded.ends,digest=excluded.digest,
      digest_at=excluded.digest_at,paused=excluded.paused;
  end if;
  return chief_private.preferences(target,who);
end $$;

-- A service credential is necessary but never sufficient. Authenticate the
-- manager first (session_ready or signed Slack actor + current link).
create function chief_private.pilot_member(target uuid,who uuid,link uuid)
returns boolean language sql stable set search_path='' as $$
  select exists(select from chief_private.pilot p join public.manager_spaces s
    on p.company=s.company_id join auth.users u on u.id=s.manager_id
    where p.company=target and s.manager_id=who and not s.suspended and u.email_confirmed_at is not null
    and (link is null or exists(select from public.slack_links l
      join chief_private.installs i on l.company_id=i.company and i.team=l.team
      where l.company_id=target and l.manager_id=who and l.binding=link and l.actor is not null
        and l.team=p.allowed_team and not i.revoking)))
$$;
create function public.pilot_access(target uuid)
returns boolean language plpgsql stable security definer set search_path='' as $$
begin
  perform chief_private.require_session();
  return chief_private.pilot_member(target,auth.uid(),null);
end $$;

-- A locked owner check before start, consume, install AND disconnect. Existing
-- generic installation functions remain service-only. No token enters a client.
create function public.pilot_install(action text, actor uuid, target uuid, nonce text default null,
  workspace text default null, bot_id text default null, ciphertext text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare permitted text; result jsonb; recent timestamptz[];
begin
  select allowed_team into permitted from chief_private.pilot where company=target for update;
  if not found or not chief_private.pilot_member(target,actor,null)
    or (action='install' and workspace is distinct from permitted)
    or exists(select from chief_private.installs where company=target and team<>permitted)
    then return null; end if;
  if action='start' then
    if not exists(select from public.companies where id=target and owner_id=actor) then return null; end if;
    select array(select t from unnest(starts) t where t>statement_timestamp()-interval '5 minutes')
      into recent from chief_private.pilot where company=target;
    if cardinality(recent)>=5 then return null; end if;
    update chief_private.pilot set starts=array_append(recent,statement_timestamp()) where company=target;
  end if;
  result:=public.manage_install(action,actor,target,nonce,workspace,bot_id,ciphertext);
  if action in ('start','consume') then
    return case when result='true'::jsonb then to_jsonb(permitted) end;
  end if;
  return result;
end $$;

-- An unpaired sender gets only the ability to receive setup instructions.
-- A receipt and its signed event are uniquely identified across Edge instances.
create function public.pilot_route(workspace text,sender text,receipt text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare result jsonb;
begin
  if workspace is null or sender !~ '^U[A-Z0-9]{1,31}$' then return null; end if;
  select jsonb_build_object('company',i.company,'team',i.team,'sealed',i.sealed,
      'manager',l.manager_id,'binding',l.binding) into result
    from chief_private.installs i join chief_private.pilot p on i.company=p.company
    left join public.slack_links l on l.team=i.team and l.company_id=i.company and l.actor=sender
      and chief_private.pilot_member(i.company,l.manager_id,l.binding)
    where i.team=workspace and i.team=p.allowed_team and not i.revoking;
  if result is null then return null; end if;
  if receipt is not null and not public.claim_slack_event(receipt) then return '{"duplicate":true}'; end if;
  return result;
end $$;

-- Only counts and times, never prompts or generated content. Reserve 5 or 20
-- cents per attempt (including failures) against a shared, rolling 24h cap.
-- This is an application estimate, independent of provider billing. At most 6
-- attempts/minute, 40/day, 5 deep/day per manager and 160/day for the pilot.
create table chief_private.coach_usage (
  company_id uuid not null,
  manager_id uuid not null,
  foreign key(company_id,manager_id) references public.manager_spaces on delete cascade,
  requested timestamptz not null default clock_timestamp(),
  deeper boolean not null
);
create index coach_usage_window on chief_private.coach_usage(company_id,requested);
alter table chief_private.coach_usage enable row level security;
revoke all on chief_private.coach_usage from public,anon,authenticated,service_role;

create function public.pilot_reserve(target uuid,who uuid,link uuid,deeper boolean,budget_cents integer default 0)
returns boolean language plpgsql security definer set search_path='' as $$
begin
  perform 1 from chief_private.pilot where company=target for update;
  if not found or not chief_private.pilot_member(target,who,link) then return false; end if;
  if budget_cents is null or budget_cents not between 1 and 10000 or deeper is null then return false; end if;
  perform pg_advisory_xact_lock(181436,543);
  delete from chief_private.coach_usage where requested<=clock_timestamp()-interval '1 day';
  if (select coalesce(sum(case when u.deeper then 20 else 5 end),0)
    from chief_private.coach_usage u) + (case when deeper then 20 else 5 end) > budget_cents
    then return false; end if;
  if (select count(*)>=160 or count(*) filter(where manager_id=who)>=40
    or count(*) filter(where manager_id=who and requested>clock_timestamp()-interval '1 minute')>=6
    or (pilot_reserve.deeper and count(*) filter(where manager_id=who and coach_usage.deeper)>=5)
    from chief_private.coach_usage where company_id=target) then return false; end if;
  insert into chief_private.coach_usage(company_id,manager_id,deeper) values(target,who,deeper);
  return true;
end $$;

revoke all on function chief_private.preferences(uuid,uuid),chief_private.pilot_member(uuid,uuid,uuid)
  from public,anon,authenticated,service_role;
revoke all on function public.coach_preferences(uuid,jsonb),public.pilot_access(uuid)
  from public,anon,service_role;
grant execute on function public.coach_preferences(uuid,jsonb),public.pilot_access(uuid) to authenticated;
revoke all on function public.pilot_install(text,uuid,uuid,text,text,text,text),
  public.pilot_route(text,text,text),public.pilot_reserve(uuid,uuid,uuid,boolean,integer) from public,anon,authenticated;
grant execute on function public.pilot_install(text,uuid,uuid,text,text,text,text),
  public.pilot_route(text,text,text),public.pilot_reserve(uuid,uuid,uuid,boolean,integer) to service_role;
