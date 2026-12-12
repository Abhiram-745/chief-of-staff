-- The scheduled row becomes the private inbox item in one transaction.
-- No queue carrying notes, external send, or separate acknowledgement write.
create table chief_private.coach_deliveries (
  company_id uuid not null,
  manager_id uuid not null,
  kind text not null check (kind in ('brief','reminder')),
  source_id text not null check (length(source_id) between 1 and 64),
  primary key(company_id,manager_id,kind,source_id),
  foreign key(company_id,manager_id) references public.manager_spaces on delete cascade,
  person_index integer not null,
  person_name text not null,
  local_day date not null,
  zone text not null,
  due_at timestamptz not null,
  approved_at timestamptz not null default statement_timestamp(),
  -- Explicit manager inputs for a brief, or the approved task projection.
  inputs jsonb not null,
  status text not null default 'pending' check (status in
    ('pending','paused','cancelled','completed','expired','delivered')),
  delivered_at timestamptz,
  opened_at timestamptz,
  message text,
  check ((status='delivered')=(delivered_at is not null)),
  check ((status='delivered')=(message is not null)),
  check (opened_at is null or delivered_at is not null)
);
alter table chief_private.coach_deliveries enable row level security;
revoke all on chief_private.coach_deliveries from public,anon,authenticated,service_role;
create index coach_due on chief_private.coach_deliveries(due_at) where status='pending';

-- Recheck identity, timing and the exact approved projection. A later edit
-- must never silently change what the manager authorised.
create function chief_private.coach_invalidated(j chief_private.coach_deliveries, snapshot jsonb)
returns text language plpgsql stable set search_path='' as $$
declare item jsonb;
begin
  select value into item from jsonb_array_elements(snapshot->(
    case when j.kind='brief' then 'meetings' else 'tasks' end))
    where value->>'id'=j.source_id;
  if item is null or item->>'person' is distinct from j.person_index::text
    or snapshot->'people'->(j.person_index)->>'name' is distinct from j.person_name
    then return 'cancelled'; end if;
  if item->>'done'='true' or item->>'finished'='true' then return 'completed'; end if;
  if item->>'date' is distinct from to_char(j.local_day,'YYYY-MM-DD')
    or (j.kind='brief' and item->>'start' is distinct from j.inputs->>'start')
    or (j.kind='reminder' and (item->>'owner' is distinct from j.inputs->>'owner'
        or item->>'text' is distinct from j.inputs->>'text'
        or item->>'meetingId' is distinct from j.inputs->>'meetingId'))
    then return 'cancelled'; end if;
  return null;
end $$;

-- Terminal cancellation even if membership is restored or a completed task
-- is reopened before the next sweep. All writers lock membership first.
create function chief_private.invalidate_coach() returns trigger
language plpgsql security definer set search_path='' as $$
declare j chief_private.coach_deliveries; reason text;
begin
  for j in select * from chief_private.coach_deliveries
    where company_id=new.company_id and manager_id=new.manager_id
      and status in ('pending','paused') for update loop
    reason:=case when new.suspended then 'cancelled'
      else chief_private.coach_invalidated(j,new.dashboard) end;
    if reason is not null then
      update chief_private.coach_deliveries set status=reason
        where company_id=j.company_id and manager_id=j.manager_id
          and kind=j.kind and source_id=j.source_id;
    end if;
  end loop;
  return new;
end $$;
create trigger invalidate_coach after update of suspended,dashboard on public.manager_spaces
  for each row execute function chief_private.invalidate_coach();

create function public.coach_inbox(target uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare who uuid:=auth.uid();
begin
  perform chief_private.require_session();
  if not exists(select from public.manager_spaces where company_id=target and manager_id=who and not suspended)
    then raise exception 'Workspace unavailable' using errcode='42501'; end if;
  return coalesce((select jsonb_agg(jsonb_build_object(
    'kind',kind,'source',source_id,'name',person_name,'status',status,
    'due',due_at,'delivered',delivered_at,'opened',opened_at,'message',message,
    'inputs',inputs) order by delivered_at desc nulls last,due_at)
    from chief_private.coach_deliveries where company_id=target and manager_id=who),'[]'::jsonb);
end $$;

create function public.coach_command(target uuid, job_kind text, source text,
  operation text, details jsonb default '{}') returns void
language plpgsql security definer set search_path='' as $$
declare
  who uuid:=auth.uid();
  space public.manager_spaces;
  item jsonb;
  person integer;
  payload jsonb;
  zone_name text:=details->>'zone';
  wall_time timestamp;
  scheduled timestamptz;
  existing chief_private.coach_deliveries;
begin
  perform chief_private.require_session();
  select * into space from public.manager_spaces
    where company_id=target and manager_id=who and not suspended for update;
  if not found then raise exception 'Workspace unavailable' using errcode='42501'; end if;
  if (job_kind in ('brief','reminder') and length(source) between 1 and 64
      and jsonb_typeof(details)='object') is not true then raise exception 'Invalid request'; end if;

  select * into existing from chief_private.coach_deliveries
    where company_id=target and manager_id=who and kind=job_kind and source_id=source for update;
  if operation='schedule' then
    if (details->'revision'=to_jsonb(space.revision) and details->'confirmed'='true'::jsonb
      and length(zone_name) between 1 and 80
      and exists(select from pg_catalog.pg_timezone_names where name=zone_name)) is not true
      then raise exception 'Review the current workspace and confirm'; end if;
    select value into item from jsonb_array_elements(space.dashboard->(
      case when job_kind='brief' then 'meetings' else 'tasks' end)) where value->>'id'=source;
    if item is null or item->>'done'='true' or item->>'finished'='true'
      then raise exception 'Item unavailable'; end if;
    person:=(item->>'person')::integer;
    if job_kind='brief' then
      if (chief_private.valid_text(details->'commitment',500,true)
        and chief_private.valid_text(details->'question',500,true)
        and length(btrim(details->>'question'))>1
        and right(btrim(details->>'question'),1)='?'
        and details-array['revision','confirmed','zone','commitment','question']='{}'::jsonb) is not true
        then raise exception 'Confirm a commitment and an open question'; end if;
      wall_time:=(item->>'date')::date+(item->>'start')::time;
      payload:=jsonb_build_object('commitment',btrim(details->>'commitment'),
        'question',btrim(details->>'question'),'start',item->>'start');
    else
      if (details->>'time' ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
        and details-array['revision','confirmed','zone','time']='{}'::jsonb
        and exists(select from jsonb_array_elements(space.dashboard->'meetings') m
          where m->>'id'=item->>'meetingId' and m->>'finished'='true'
            and m->'person'=item->'person')) is not true
        then raise exception 'Review the agreed 1:1 follow-up'; end if;
      wall_time:=(item->>'date')::date+(details->>'time')::time;
      payload:=jsonb_build_object('text',item->>'text','owner',item->>'owner','meetingId',item->>'meetingId');
    end if;
    scheduled:=wall_time at time zone zone_name;
    if scheduled is null or (scheduled at time zone zone_name)<>wall_time
      then raise exception 'Invalid local time'; end if;
    if existing.source_id is not null then
      -- Network retries are harmless. No command can rearm a terminal row.
      if existing.inputs=payload and existing.due_at=scheduled-
         (case when job_kind='brief' then interval '30 minutes' else interval '0' end)
         and existing.status in ('pending','delivered') then return; end if;
      raise exception 'Schedule already exists';
    end if;
    if scheduled<=clock_timestamp() then raise exception 'Choose a future time'; end if;
    if job_kind='brief' then scheduled:=scheduled-interval '30 minutes'; end if;
    insert into chief_private.coach_deliveries
      (company_id,manager_id,kind,source_id,person_index,person_name,local_day,zone,due_at,inputs)
      values(target,who,job_kind,source,person,space.dashboard->'people'->person->>'name',
        wall_time::date,zone_name,scheduled,payload);
    return;
  end if;
  if existing.source_id is null then raise exception 'Schedule unavailable'; end if;
  if operation='read' and existing.status='delivered' then
    update chief_private.coach_deliveries set opened_at=coalesce(opened_at,clock_timestamp())
      where company_id=target and manager_id=who and kind=job_kind and source_id=source;
  elsif operation in ('pause','resume','cancel') and existing.status in ('pending','paused') then
    update chief_private.coach_deliveries set status=
      case operation when 'pause' then 'paused' when 'resume' then 'pending' else 'cancelled' end
      where company_id=target and manager_id=who and kind=job_kind and source_id=source;
  elsif operation='cancel' and existing.status='cancelled' then return;
  else raise exception 'Schedule changed'; end if;
end $$;

-- Only an internal SQL scheduler may tick. An injected timestamp allows
-- deterministic tests without changing the project's clock or exposing an RPC.
create function chief_private.deliver_coach(as_of timestamptz default statement_timestamp())
returns integer language plpgsql set search_path='' as $$
declare
  rec record;
  j chief_private.coach_deliveries;
  reason text;
  delivered integer:=0;
  body text;
begin
  for rec in
    select d as job,s.dashboard from chief_private.coach_deliveries d
    join public.manager_spaces s using (company_id,manager_id)
    where d.status='pending' and d.due_at<=as_of and not s.suspended
    order by d.due_at,d.company_id,d.manager_id,d.kind,d.source_id
    limit 100 for update of s,d skip locked
  loop
    j:=rec.job;
    reason:=chief_private.coach_invalidated(j,rec.dashboard);
    if j.kind='brief' and j.due_at+interval '30 minutes'<=as_of then reason:='expired'; end if;
    if reason is not null then
      update chief_private.coach_deliveries set status=reason
        where company_id=j.company_id and manager_id=j.manager_id and kind=j.kind and source_id=j.source_id;
      continue;
    end if;
    body:=case when j.kind='brief' then
      format('Last time we agreed on “%s”. What changed from your perspective? What could I take off your plate?',j.inputs->>'commitment')
      else j.inputs->>'text' end;
    update chief_private.coach_deliveries set status='delivered',delivered_at=as_of,message=body
      where company_id=j.company_id and manager_id=j.manager_id and kind=j.kind
        and source_id=j.source_id and status='pending';
    if found then delivered:=delivered+1; end if;
  end loop;
  return delivered;
end $$;
revoke all on function chief_private.coach_invalidated(chief_private.coach_deliveries,jsonb),
 chief_private.invalidate_coach(),chief_private.deliver_coach(timestamptz)
 from public,anon,authenticated,service_role;
revoke all on function public.coach_inbox(uuid),public.coach_command(uuid,text,text,text,jsonb)
 from public,anon,service_role;
grant execute on function public.coach_inbox(uuid),public.coach_command(uuid,text,text,text,jsonb)
 to authenticated;
