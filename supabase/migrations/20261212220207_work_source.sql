-- A Linear grant is personal. It never belongs to the installer or the owner.
-- All operations that expose a credential or a worker lease are service only.
create table chief_private.work_sources (
  company_id uuid not null,
  manager_id uuid not null,
  primary key(company_id,manager_id),
  foreign key(company_id,manager_id) references public.manager_spaces on delete cascade,
  binding uuid not null,
  generation uuid unique not null default gen_random_uuid(),
  sealed text,
  oauth_hash text unique,
  verifier text,
  expires timestamptz,
  status text not null check(status in
    ('authorizing','select','checking','live','stale','reconnect','permission','capacity','revoking','stopped')),
  project jsonb,
  alerts boolean not null default false,
  checked_at timestamptz,
  next_check timestamptz,
  attempted_at timestamptz,
  failures integer not null default 0,
  ticket uuid unique,
  lease_until timestamptz,
  claimed boolean not null default false,
  provider_retry_at timestamptz,
  slack_retry_at timestamptz,
  last_card timestamptz,
  last_card_day date
);
create index work_due on chief_private.work_sources(next_check) where next_check is not null;
create table chief_private.work_items (
  id uuid primary key default gen_random_uuid(),
  generation uuid references chief_private.work_sources(generation) on delete cascade not null,
  issue uuid not null,
  unique(generation,issue),
  facts jsonb not null,
  kind text not null check(kind in ('blocked','overdue','upcoming','done')),
  change_note text not null,
  version uuid not null default gen_random_uuid(),
  resolved_at timestamptz,
  snoozed_until timestamptz,
  draft text,
  recipient text,
  recipient_binding uuid,
  approved_at timestamptz,
  approved_hash text,
  send_state text check(send_state in ('sending','sent','failed','unknown')),
  delivery text not null default 'ready' check(delivery in ('ready','posting','sent','unknown','failed')),
  attempt uuid,
  attempts integer not null default 0,
  retry_at timestamptz,
  dm text,
  message_ts text,
  delivered_at timestamptz,
  posted_version uuid,
  attempt_version uuid,
  patches integer not null default 0,
  patch_after timestamptz
);
-- No message text, token, owner name or task title in operational audit.
create table chief_private.work_events (
  company_id uuid not null, manager_id uuid not null,
  foreign key(company_id,manager_id) references public.manager_spaces on delete cascade,
  item uuid, kind text not null check(length(kind) between 1 and 40),
  approval_hash text, happened_at timestamptz not null default clock_timestamp()
);
create index work_events_recent on chief_private.work_events(company_id,manager_id,happened_at);
alter table chief_private.work_sources enable row level security;
alter table chief_private.work_items enable row level security;
alter table chief_private.work_events enable row level security;
revoke all on chief_private.work_sources,chief_private.work_items,chief_private.work_events
  from public,anon,authenticated,service_role;

create function chief_private.work_log(s chief_private.work_sources, event text, item_id uuid default null, digest text default null)
returns void language sql set search_path='' as $$
 insert into chief_private.work_events(company_id,manager_id,item,kind,approval_hash)
 values(s.company_id,s.manager_id,item_id,event,digest)
$$;

-- On unlink or suspension stop delivery immediately and remove the projection.
-- Keep only the sealed grant until the worker revokes it or an operator intervenes.
create function chief_private.stop_source(target uuid,who uuid) returns void
language plpgsql set search_path='' as $$
declare s chief_private.work_sources;
begin
  select * into s from chief_private.work_sources where company_id=target and manager_id=who for update;
  if not found then return; end if;
  perform chief_private.work_log(s,'disconnect');
  if s.sealed is null then
    delete from chief_private.work_sources where generation=s.generation;
    return;
  end if;
  delete from chief_private.work_items where generation=s.generation;
  update chief_private.work_sources set status='revoking',alerts=false,project=null,
    verifier=null,oauth_hash=null,expires=null,next_check=statement_timestamp(),
    failures=0,ticket=null,lease_until=null,claimed=false where generation=s.generation;
end $$;
create function chief_private.unlink_source() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  if exists(select from public.manager_spaces where company_id=old.company_id and manager_id=old.manager_id)
    then perform chief_private.stop_source(old.company_id,old.manager_id); end if;
  return old;
end $$;
create trigger unlink_work after delete on public.slack_links
  for each row execute function chief_private.unlink_source();

-- State and PKCE are short lived, single use and scoped to the current pairing.
create function public.work_connect(target uuid, who uuid, operation text, details jsonb default '{}')
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  s chief_private.work_sources;
  pairing uuid;
  at_time timestamptz:=clock_timestamp();
begin
  perform 1 from public.manager_spaces where company_id=target and manager_id=who and not suspended for update;
  if not found or not chief_private.pilot_member(target,who,null) then return null; end if;
  select binding into pairing from public.slack_links where company_id=target and manager_id=who and actor is not null for share;
  select * into s from chief_private.work_sources where company_id=target and manager_id=who for update;
  if operation='disconnect' then
    perform chief_private.stop_source(target,who);
    return 'true';
  end if;
  if pairing is null or not chief_private.pilot_member(target,who,pairing) then return null; end if;
  if operation='start' then
    if s.generation is not null and s.status not in ('authorizing','reconnect') then return null; end if;
    if (select count(*)>=5 from chief_private.work_events where company_id=target and manager_id=who
          and kind='oauth_started' and happened_at>at_time-interval '5 minutes') then return null; end if;
    if (length(details->>'hash')=44 and length(details->>'proof') between 43 and 128) is not true then return null; end if;
    delete from chief_private.work_sources where generation=s.generation;
    insert into chief_private.work_sources(company_id,manager_id,binding,status,oauth_hash,verifier,expires)
      values(target,who,pairing,'authorizing',details->>'hash',details->>'proof',at_time+interval '5 minutes')
      returning * into s;
    perform chief_private.work_log(s,'oauth_started');
    return 'true';
  end if;
  if s.generation is null or pairing<>s.binding then return null; end if;
  if operation='consume' and s.status='authorizing' and s.oauth_hash=details->>'hash'
      and s.expires>at_time and s.verifier is not null then
    update chief_private.work_sources set verifier=null,oauth_hash=null where generation=s.generation;
    return jsonb_build_object('proof',s.verifier,'generation',s.generation);
  elsif operation='grant' and s.status='authorizing' and s.verifier is null and s.expires>at_time
      and s.generation=(details->>'generation')::uuid and length(details->>'sealed') between 40 and 16384 then
    update chief_private.work_sources set sealed=details->>'sealed',status='select',expires=null
      where generation=s.generation;
    perform chief_private.work_log(s,'connected');
    return 'true';
  elsif operation='select' and s.status='select' and s.sealed is not null
      and (details->'project' ? 'id' or details->'project' ? 'slugId')
      and jsonb_typeof(details->'alerts')='boolean'
      and chief_private.preferences(target,who)->>'zone' is not null then
    update chief_private.work_sources set project=details->'project',alerts=(details->>'alerts')::boolean,
      status='checking',next_check=at_time where generation=s.generation;
    perform chief_private.work_log(s,case when details->>'alerts'='true' then 'selected_with_alerts' else 'selected' end);
    return 'true';
  elsif operation='alerts' and s.project is not null and jsonb_typeof(details->'alerts')='boolean' then
    update chief_private.work_sources set alerts=(details->>'alerts')::boolean where generation=s.generation;
    perform chief_private.work_log(s,case when details->>'alerts'='true' then 'opt_in' else 'opt_out' end);
    return 'true';
  elsif operation='retry' and s.status in ('live','checking','stale','permission','capacity','stopped')
      and coalesce(s.provider_retry_at,'-infinity')<=at_time and coalesce(s.lease_until,'-infinity')<at_time and coalesce(s.attempted_at,'-infinity')<at_time-interval '1 minute' then
    update chief_private.work_sources set failures=0,next_check=at_time,status='checking'
      where generation=s.generation;
    return 'true';
  end if;
  return null;
end $$;

-- Durable jobs. A lost HTTP dispatch can be leased again after 90 seconds.
-- The ticket has no authority after expiry, replacement, pause or unlink.
create function chief_private.issue_work(as_of timestamptz, only_target uuid default null, only_who uuid default null)
returns setof uuid language sql set search_path='' as $$
 update chief_private.work_sources s set ticket=gen_random_uuid(),claimed=false,
    lease_until=as_of+interval '90 seconds',attempted_at=as_of,
    failures=q.failures+1, next_check=case when q.failures<4 then
      as_of+interval '1 minute' * (2^q.failures) end
 from (select w.generation,w.failures from chief_private.work_sources w
    where (only_target is null or w.company_id=only_target) and (only_who is null or w.manager_id=only_who)
      and (w.status='revoking' or coalesce(w.provider_retry_at,'-infinity')<=as_of)
      and w.next_check<=as_of and coalesce(w.lease_until,'-infinity')<=as_of and w.failures<5
      and (w.status='revoking' or (w.status in ('checking','live','stale')
        and chief_private.pilot_member(w.company_id,w.manager_id,w.binding)
        and not coalesce((chief_private.preferences(w.company_id,w.manager_id)->>'paused')::boolean,false)))
    order by w.next_check limit 10 for update skip locked) q
 where s.generation=q.generation returning s.ticket
$$;
create function public.work_request(target uuid,who uuid)
returns uuid language sql security definer set search_path='' as $$
 select * from chief_private.issue_work(statement_timestamp(),target,who)
$$;
create function public.work_lease(nonce uuid, operation text, details jsonb default '{}')
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  s chief_private.work_sources;
  prefs jsonb;
  at_time timestamptz:=clock_timestamp();
  state text;
begin
  select * into s from chief_private.work_sources where ticket=nonce and lease_until>at_time for update;
  if not found then return null; end if;
  prefs:=chief_private.preferences(s.company_id,s.manager_id);
  if s.status<>'revoking' and not chief_private.pilot_member(s.company_id,s.manager_id,s.binding)
    then return null; end if;
  -- Persist a rotated credential even if the manager paused mid-exchange.
  -- A pause must not lose the only valid refresh token or exhaust retries.
  if s.status<>'revoking' and (prefs->>'paused')::boolean and operation<>'renew' then
    update chief_private.work_sources set ticket=null,lease_until=null,claimed=false,
      failures=greatest(0,failures-1),next_check=at_time where ticket=nonce;
    return null;
  end if;
  if operation='claim' and not s.claimed then
    update chief_private.work_sources set claimed=true where ticket=nonce;
    return jsonb_build_object('company',s.company_id,'manager',s.manager_id,'generation',s.generation,
      'sealed',s.sealed,'project',s.project,'revoke',s.status='revoking','zone',prefs->>'zone');
  elsif not s.claimed then return null;
  elsif operation='renew' and s.status<>'revoking' and length(details->>'sealed') between 40 and 16384 then
    update chief_private.work_sources set sealed=details->>'sealed' where ticket=nonce;
    return 'true';
  elsif operation='active' and s.status<>'revoking' then return 'true';
  elsif operation='revoked' and s.status='revoking' then
    perform chief_private.work_log(s,'revoked');
    delete from chief_private.work_sources where ticket=nonce;
    return 'true';
  elsif operation='fail' then
    state:=case when s.status='revoking' then 'revoking'
      when details->>'reason' in ('reconnect','permission','capacity') then details->>'reason'
      when s.failures>=5 then 'stopped' else 'stale' end;
    update chief_private.work_sources set ticket=null,lease_until=null,claimed=false,status=state,
      next_check=case when state in ('stale','revoking') then
       case when s.failures<5 then greatest(next_check,at_time+make_interval(secs=>least(86400,coalesce((details->>'delay')::int,0)))) end end,
      provider_retry_at=case when state='stale' and coalesce((details->>'delay')::int,0)>0
        then at_time+make_interval(secs=>least(86400,(details->>'delay')::int)) end,
      alerts=case when state='reconnect' then false else alerts end,
      sealed=case when state='reconnect' then null else sealed end
      where ticket=nonce;
    if state in ('permission','reconnect') then
      delete from chief_private.work_items where generation=s.generation;
    end if;
    perform chief_private.work_log(s,'sync_'||state);
    return 'true';
  end if;
  return null;
end $$;
revoke all on function chief_private.work_log(chief_private.work_sources,text,uuid,text),
 chief_private.stop_source(uuid,uuid),chief_private.unlink_source(),
 chief_private.issue_work(timestamptz,uuid,uuid) from public,anon,authenticated,service_role;
revoke all on function public.work_connect(uuid,uuid,text,jsonb),public.work_request(uuid,uuid),
 public.work_lease(uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.work_connect(uuid,uuid,text,jsonb),public.work_request(uuid,uuid),
 public.work_lease(uuid,text,jsonb) to service_role;
