-- Accept the same confirmed projection from a verified session or paired Slack modal.
create function chief_private.apply_coach(target uuid, who uuid, job_kind text, source text,
  operation text, details jsonb default '{}') returns void
language plpgsql security definer set search_path='' as $$
declare
  space public.manager_spaces;
  item jsonb;
  person integer;
  payload jsonb;
  zone_name text:=details->>'zone';
  wall_time timestamp;
  scheduled timestamptz;
  evidence jsonb;
  fingerprint text;
  prefs jsonb;
  existing chief_private.coach_deliveries;
begin
  select * into space from public.manager_spaces
    where company_id=target and manager_id=who and not suspended for update;
  if not found then raise exception 'Workspace unavailable' using errcode='42501'; end if;
  if (job_kind in ('brief','reminder') and length(source) between 1 and 64
      and jsonb_typeof(details)='object') is not true then raise exception 'Invalid request'; end if;

  select * into existing from chief_private.coach_deliveries
    where company_id=target and manager_id=who and kind=job_kind and source_id=source for update;
  if operation='schedule' then
    prefs:=chief_private.preferences(target,who);
    if (coalesce(prefs->>'zone',zone_name)=zone_name
      and (not details?'version' or details->'version'=prefs->'version')
      and details->'revision'=to_jsonb(space.revision) and details->'confirmed'='true'::jsonb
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
        and details-array['revision','confirmed','zone','version','commitment','question','technique','opening','origin']='{}'::jsonb
        and chief_private.valid_text(details->'opening',600)
        and (not details?'technique' or details->>'technique' in ('blocker','feedback','delegation'))
        and (not details?'origin' or details->>'origin' in ('openai','demo','manual'))) is not true
        then raise exception 'Confirm a commitment and an open question'; end if;
      wall_time:=(item->>'date')::date+(item->>'start')::time;
      payload:=jsonb_build_object('commitment',btrim(details->>'commitment'),
        'question',btrim(details->>'question'),'start',item->>'start',
        'technique',coalesce(details->>'technique',prefs->>'technique'),
        'origin',coalesce(details->>'origin','manual'),
        'opening',nullif(btrim(details->>'opening'),''));
      evidence:=chief_private.evidence(space.dashboard,person);
      payload:=payload||jsonb_build_object('goal',evidence->>'goal');
      fingerprint:=encode(sha256(convert_to(evidence::text,'UTF8')),'hex');
    else
      if (details->>'time' ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'
        and details-array['revision','confirmed','zone','time','version']='{}'::jsonb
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
      (company_id,manager_id,kind,source_id,person_index,person_name,local_day,zone,due_at,inputs,evidence_hash)
      values(target,who,job_kind,source,person,space.dashboard->'people'->person->>'name',
        wall_time::date,zone_name,scheduled,payload,fingerprint);
    return;
  end if;
  if existing.source_id is null then raise exception 'Schedule unavailable'; end if;
  if operation='read' and existing.status='delivered' then
    update chief_private.coach_deliveries set opened_at=coalesce(opened_at,clock_timestamp())
      where company_id=target and manager_id=who and kind=job_kind and source_id=source;
  elsif operation='snooze' and existing.status='pending' then
    scheduled:=greatest(existing.due_at,statement_timestamp())+interval '15 minutes';
    if job_kind='brief' and scheduled>=existing.due_at+interval '30 minutes' then
      raise exception 'Too late to snooze before this meeting'; end if;
    update chief_private.coach_deliveries set snoozed_until=scheduled
      where company_id=target and manager_id=who and kind=job_kind and source_id=source;
  elsif operation in ('pause','resume','cancel') and existing.status in ('pending','paused') then
    update chief_private.coach_deliveries set status=
      case operation when 'pause' then 'paused' when 'resume' then 'pending' else 'cancelled' end
      where company_id=target and manager_id=who and kind=job_kind and source_id=source;
  elsif operation='cancel' and existing.status='cancelled' then return;
  else raise exception 'Schedule changed'; end if;
end $$;


revoke all on function chief_private.apply_coach(uuid,uuid,text,text,text,jsonb)
  from public,anon,authenticated,service_role;

create or replace function public.coach_command(target uuid, job_kind text, source text,
  operation text, details jsonb default '{}') returns void
language plpgsql security definer set search_path='' as $$
begin
  perform chief_private.require_session();
  perform chief_private.apply_coach(target,auth.uid(),job_kind,source,operation,details);
end $$;

-- Work in local wall time, including at a daylight-saving transition. Briefs
-- expire at the meeting. A reminder due after the digest joins the next one.
create function chief_private.delivery_window(j chief_private.coach_deliveries,
  p chief_private.coach_preferences, as_of timestamptz)
returns boolean language plpgsql stable set search_path='' as $$
declare
  local_now timestamp:=as_of at time zone p.zone;
  earliest timestamp:=coalesce(j.snoozed_until,j.due_at) at time zone p.zone;
  batch timestamp;
begin
  if p.quiet and (case when p.begins<p.ends
      then local_now::time>=p.begins and local_now::time<p.ends
      else local_now::time>=p.begins or local_now::time<p.ends end)
    then return false; end if;
  if p.digest and j.kind='reminder' then
    batch:=earliest::date+p.digest_at;
    if batch<earliest then batch:=batch+interval '1 day'; end if;
    if local_now<batch then return false; end if;
  end if;
  return true;
end $$;
revoke all on function chief_private.delivery_window(chief_private.coach_deliveries,
  chief_private.coach_preferences,timestamptz) from public,anon,authenticated,service_role;
-- Only the SQL scheduler may tick. An injected timestamp allows
-- deterministic tests without changing the project's clock or exposing an RPC.
create function chief_private.deliver_due(as_of timestamptz,only_company uuid)
returns integer language plpgsql set search_path='' as $$
declare
  rec record;
  j chief_private.coach_deliveries;
  reason text;
  delivered integer:=0;
  body text;
begin
  for rec in
    select d as job,s.dashboard,p.digest,p.zone as local_zone from chief_private.coach_deliveries d
    join public.manager_spaces s using (company_id,manager_id)
    left join chief_private.coach_preferences p using(company_id,manager_id)
    where d.status='pending' and d.due_at<=as_of and not s.suspended
      and (only_company is null or d.company_id=only_company)
      and ((d.kind='brief' and d.due_at+interval '30 minutes'<=as_of)
        or (not coalesce(p.paused,false) and coalesce(d.snoozed_until,d.due_at)<=as_of
          and (p.zone is null or chief_private.delivery_window(d,p,as_of))))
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
      coalesce(j.inputs->>'opening',
        format('Last time we agreed on “%s”. %s',j.inputs->>'commitment',
          case j.inputs->>'technique'
            when 'feedback' then 'What happened from your perspective?'
            when 'delegation' then 'Which decision would you like to own?'
            else 'What changed from your perspective? What could I take off your plate?' end))
      else j.inputs->>'text' end;
    update chief_private.coach_deliveries set status='delivered',delivered_at=as_of,message=body,
      digest_day=case when rec.digest and j.kind='reminder' then (as_of at time zone rec.local_zone)::date end
      where company_id=j.company_id and manager_id=j.manager_id and kind=j.kind
        and source_id=j.source_id and status='pending';
    if found then delivered:=delivered+1; end if;
  end loop;
  return delivered;
end $$;
revoke all on function chief_private.deliver_due(timestamptz,uuid) from public,anon,authenticated,service_role;
create or replace function chief_private.deliver_coach(as_of timestamptz default statement_timestamp())
returns integer language sql set search_path='' as $$
  select chief_private.deliver_due(as_of,null)
$$;
