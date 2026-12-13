-- Jobs are scoped by current installation + link. No timer or external
-- service is enabled by applying this migration.
alter table chief_private.performance_jobs add column run_key text;
create unique index performance_once on chief_private.performance_jobs(company_id,manager_id,run_key)
  where run_key is not null and state not in ('cancelled','failed');
-- coach_usage is a rolling 24-hour cost reservation. Weekly interruptions
-- must survive its daily cleanup. Count even an uncertain Slack receipt.
alter table chief_private.meetings add column version uuid not null default gen_random_uuid();
create function chief_private.meeting_version() returns trigger language plpgsql set search_path='' as $$
begin
  if (new.starts_at,new.ends_at,new.report_id,new.cancelled,new.held_at) is distinct from
    (old.starts_at,old.ends_at,old.report_id,old.cancelled,old.held_at) then new.version:=gen_random_uuid(); end if;
  return new;
end $$;
create trigger refresh_meeting before update on chief_private.meetings for each row execute function chief_private.meeting_version();
revoke all on function chief_private.meeting_version() from public,anon,authenticated,service_role;

alter table chief_private.signals add column delivery_binding uuid,
  add column dm text check(dm ~ '^D[A-Z0-9]{1,31}$'),
  add column message_ts text check(message_ts ~ '^[0-9]{6,16}[.][0-9]{1,9}$');

create table chief_private.tap_usage(
  company_id uuid not null, manager_id uuid not null,
  job_id uuid primary key references chief_private.performance_jobs on delete cascade,
  reserved_at timestamptz not null,
  foreign key(company_id,manager_id) references public.manager_spaces on delete cascade
);
create index taps_week on chief_private.tap_usage(company_id,manager_id,reserved_at);
alter table chief_private.tap_usage enable row level security;
revoke all on chief_private.tap_usage from public,anon,authenticated,service_role;

create function chief_private.rule_inputs(tenant uuid,member uuid,person uuid,cid uuid,point timestamptz)
returns jsonb language plpgsql stable set search_path='' as $$
declare prefs jsonb:=chief_private.preferences(tenant,member); items jsonb; start_on date;
begin
  if not chief_private.direct(tenant,member,person) then return null; end if;
  if cid is not null then
    if not exists(select from chief_private.connections c join chief_private.work_grants g on c.id=g.connection_id
      where c.company_id=tenant and c.status='active' and c.id=cid and g.manager_id=member and g.report_id=person
      and chief_private.pilot_member(tenant,c.authorised_by,c.binding)) then return null; end if;
    select jsonb_agg(payload_json order by external_id) into items from
      (select payload_json,external_id from chief_private.signal_events e where e.company_id=tenant and e.manager_id=member
        and e.person_id=person and e.connection_id=cid and e.expires_at>point order by e.occurred_at desc limit 100) events;
  else
    select max(effective_from) into start_on from chief_private.reporting_lines where company_id=tenant and manager_id=member
      and report_person_id=person and effective_from<=point::date and (effective_to is null or effective_to>point::date);
    select jsonb_agg(v order by v->>'id') into items from (
      select jsonb_build_object('id',id,'title',left(text,180),'due',due_date,'confirmed',true,'kind','commitment',
        'updated',confirmed_at,'owner',owner_type,'done',false) v from chief_private.commitments where
        company_id=tenant and manager_id=member and report_id=person and status='open' and confirmed_by=member
      union all select jsonb_build_object('id',id,'title',left(title,180),'kind','goal','done',true,'delivered',true,'updated',updated_at)
        from chief_private.goals where company_id=tenant and manager_id=member and person_id=person and status='closed'
        and updated_at>point-interval '7 days'
      union all select jsonb_build_object('id','meeting:'||person::text,'title','1:1 history','kind','meeting',
        'updated',greatest(start_on::timestamptz,max(held_at)),'done',false) from chief_private.meetings where
          company_id=tenant and manager_id=member and report_id=person and held_at<=point and not cancelled
    ) known;
  end if;
  return jsonb_build_object('today',(point at time zone coalesce(prefs->>'zone','UTC'))::date,'asOf',point,'items',coalesce(items,'[]'));
end $$;

-- Apply only IDs from the same current snapshot. No provider URL or user
-- names are accepted from a rule result. A changed observation loses the race.
create function public.evaluate_job(ticket uuid,snapshot jsonb default null,results jsonb default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare j chief_private.performance_jobs; person uuid; cid uuid; data jsonb; rowdata jsonb; proof jsonb; code text;
  keys text[]:='{}'; point timestamptz:=statement_timestamp();
begin
  select * into j from chief_private.performance_jobs where lease=ticket and lane='work' and kind='rules'
    and state='running' and lease_until>point and expires_at>point;
  if not found or not chief_private.pilot_member(j.company_id,j.manager_id,j.binding) then return null; end if;
  person:=(j.details->>'report')::uuid; cid:=(j.details->>'connection')::uuid;
  if snapshot is null then return chief_private.rule_inputs(j.company_id,j.manager_id,person,cid,point); end if;
  perform 1 from public.manager_spaces where company_id=j.company_id and manager_id=j.manager_id and not suspended for update;
  if not found then return null; end if;
  if cid is not null then perform 1 from chief_private.connections where id=cid for share; end if;
  data:=chief_private.rule_inputs(j.company_id,j.manager_id,person,cid,point);
  if data is null or data-'asOf' is distinct from snapshot-'asOf'
    or (jsonb_typeof(results)='array' and jsonb_array_length(results)<=6) is not true then return null; end if;
  for rowdata in select value from jsonb_array_elements(results) loop
    if not chief_private.valid_text(rowdata->'why',250,true) or not chief_private.valid_text(rowdata->'unknown',300,true)
       or jsonb_array_length(rowdata->'ids') not between 1 and 3 then raise exception 'Invalid recommendation'; end if;
    select jsonb_agg(v order by v->>'id') into proof from jsonb_array_elements(data->'items') v
      where (rowdata->'ids')?(v->>'id');
    if jsonb_array_length(proof) is distinct from jsonb_array_length(rowdata->'ids') then raise exception 'Evidence changed'; end if;
    code:=person::text||':'||coalesce(cid::text,'private')||':'||(rowdata->>'kind')||':'||
      encode(sha256(convert_to((rowdata->'ids')::text,'UTF8')),'hex');
    keys:=array_append(keys,code);
    insert into chief_private.signals as s(company_id,manager_id,report_id,connection_id,kind,severity,evidence_json,unknowns_text,why_now,dedupe_key)
      values(j.company_id,j.manager_id,person,cid,rowdata->>'kind',
        case when rowdata->>'kind'='recognise' then 'positive' else 'attention' end,proof,rowdata->>'unknown',rowdata->>'why',code)
      on conflict(company_id,manager_id,dedupe_key) do update set observed_at=point,
        version=case when s.evidence_json=excluded.evidence_json then s.version else gen_random_uuid() end,
        draft=case when s.evidence_json=excluded.evidence_json then s.draft end,evidence_json=excluded.evidence_json;
  end loop;
  delete from chief_private.signals s where company_id=j.company_id and manager_id=j.manager_id and report_id=person
    and connection_id is not distinct from cid and not dedupe_key=any(keys);
  return 'true';
end $$;
revoke all on function chief_private.rule_inputs(uuid,uuid,uuid,uuid,timestamptz),public.evaluate_job(uuid,jsonb,jsonb)
  from public,anon,authenticated,service_role;
grant execute on function public.evaluate_job(uuid,jsonb,jsonb) to service_role;

-- Retrieve one versioned technique and one explicitly retained note in this
-- relationship. This exact-topic retrieval has no external embedding cost.
create function chief_private.coaching_context(tenant uuid,member uuid,person uuid,topic_name text)
returns jsonb language sql stable set search_path='' as $$
 select jsonb_build_object('id',p.id,'name',p.display_name,
   'today',(now() at time zone coalesce(chief_private.preferences(tenant,member)->>'zone','UTC'))::date,
   'goal',(select left(title,400) from chief_private.goals where company_id=tenant and manager_id=member and person_id=person
      and status in ('open','at_risk') order by updated_at desc limit 1),
   'commitments',coalesce((select jsonb_agg(v) from (select jsonb_build_object('id',id,'text',text,'owner',owner_type,'date',due_date) v
      from chief_private.commitments where company_id=tenant and manager_id=member and report_id=person
       and status='open' and confirmed_by=member order by due_date limit 3) c),'[]'),
   'memory',(select left(content,320) from chief_private.memory_notes where company_id=tenant and manager_id=member
      and report_id=person and expires_at>now() and visibility='manager' order by confirmed_at desc limit 1),
   'skill',(select left(coalesce(o.content,k.content),600) from chief_private.playbook_chunks k
      left join chief_private.playbook_overlays o using(company_id,programme_slug,version,topic)
      where k.company_id=tenant and k.topic=topic_name order by (k.programme_slug='starter'),k.version desc limit 1),
   'evidence',coalesce((select jsonb_agg(v) from (select e.payload_json v from chief_private.signal_events e
      join chief_private.connections c on c.company_id=e.company_id and c.id=e.connection_id and c.status='active'
      where e.company_id=tenant and e.manager_id=member and e.person_id=person and e.expires_at>now()
      and e.payload_json->>'done'='false' order by e.occurred_at desc limit 3) f),'[]'))
 from chief_private.people p where p.company_id=tenant and p.manager_id=member and p.id=person and chief_private.direct(tenant,member,person)
$$;
revoke all on function chief_private.coaching_context(uuid,uuid,uuid,text) from public,anon,authenticated,service_role;

-- Compare-and-swap for both clients. A role is necessary even for a valid
-- Slack identity. Browser callers never provide another manager's identity.
create function chief_private.decide(tenant uuid,member uuid,operation text,subject uuid,expected uuid,d jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare s chief_private.signals; m chief_private.meetings; f chief_private.flows; person uuid; receipt uuid; c uuid;
begin
  perform 1 from public.manager_spaces where company_id=tenant and manager_id=member and not suspended for update;
  if not found or d is null or jsonb_typeof(d)<>'object' then return null; end if;
  if operation='toggle' then
    if (jsonb_typeof(d->'enabled')='boolean' and d-array['enabled','kind']='{}'::jsonb) is not true then return null; end if;
    if (d->>'kind'='exec_digest' and not chief_private.has_role(tenant,member,array['owner','exec']))
      or (d->>'kind'<>'exec_digest' and not chief_private.has_role(tenant,member,array['manager'])) then return null; end if;
    if d->>'enabled'='true' and (chief_private.preferences(tenant,member)->>'zone' is null or not exists(
      select from public.slack_links l where l.company_id=tenant and l.manager_id=member and l.actor is not null
      and chief_private.pilot_member(tenant,member,l.binding))) then return null; end if;
    update chief_private.flows set enabled=(d->>'enabled')::boolean,version=gen_random_uuid()
      where company_id=tenant and manager_id=member and version=expected and kind=d->>'kind' returning * into f;
    if not found then return null; end if;
    return jsonb_build_object('enabled',f.enabled,'version',f.version);
  end if;
  if not chief_private.has_role(tenant,member,array['manager']) then return null; end if;
  if operation in ('snooze','dismiss','resolve','edit') then
    select * into s from chief_private.signals where company_id=tenant and manager_id=member and id=subject
      and version=expected and state not in ('acted','dismissed') for update;
    if not found or not chief_private.direct(tenant,member,s.report_id)
      or not chief_private.evidence_current(s,statement_timestamp())
      or (s.connection_id is not null and not exists(select from chief_private.connections where company_id=tenant and id=s.connection_id and status='active'))
      then return null; end if;
    if operation='edit' and (chief_private.valid_text(d->'text',900,true) and d-'text'='{}'::jsonb) is not true then return null; end if;
    update chief_private.signals set state=case operation when 'snooze' then 'snoozed' when 'dismiss' then 'dismissed'
        when 'resolve' then 'acted' else state end,
      draft=case when operation='edit' then d->>'text' else draft end,
      snoozed_until=case when operation='snooze' then now()+interval '24 hours' when operation='edit' then snoozed_until end,
      version=gen_random_uuid() where id=s.id returning * into s;
    return jsonb_build_object('state',s.state,'version',s.version);
  elsif operation='goal' then
    update chief_private.goals set status=d->>'status',updated_at=clock_timestamp()
      where company_id=tenant and manager_id=member and id=subject and status=d->>'from'
        and d->>'status' in ('closed','at_risk','open') and chief_private.direct(tenant,member,person_id);
    return to_jsonb(found);
  elsif operation='complete' then
    update chief_private.commitments set status='done',completed_at=clock_timestamp() where company_id=tenant and manager_id=member
      and id=subject and status='open' and source<>'dashboard' and chief_private.direct(tenant,member,report_id);
    return to_jsonb(found);
  elsif operation='confirm' then
    if (d->'confirmed'='true'::jsonb and d->>'owner' in ('Me','Report') and chief_private.valid_day(d->'date')
      and chief_private.valid_text(d->'text',500,true) and d-array['confirmed','owner','date','text','remember','origin']='{}'::jsonb
      and d->>'origin' in ('slack','manual','drive') and jsonb_typeof(d->'remember')='boolean') is not true then return null; end if;
    select * into m from chief_private.meetings where id=subject and company_id=tenant and manager_id=member
      and not cancelled and held_at is null and starts_at<=now() and version=expected for update;
    if not found or not chief_private.direct(tenant,member,m.report_id) then return null; end if;
    if d->>'origin'='drive' then
      select id into c from chief_private.connections where company_id=tenant and manager_id=member and provider='googledrive' and status='active';
      if not found then return null; end if;
    end if;
    if m.origin='dashboard' then
      select (public.pilot_write(tenant,member,l.binding,'capture:'||m.id::text,sp.revision,'complete',m.external_event_id,
        (d-array['origin','remember'])||jsonb_build_object('opening','','version',chief_private.preferences(tenant,member)->'version'))->>'task')::uuid
        into receipt from public.manager_spaces sp join public.slack_links l using(company_id,manager_id)
        where sp.company_id=tenant and sp.manager_id=member and chief_private.pilot_member(tenant,member,l.binding);
      if receipt is null then return null; end if;
    else
      insert into chief_private.commitments(company_id,manager_id,report_id,owner_type,text,due_date,source,source_key,confirmed_by)
      values(tenant,member,m.report_id,d->>'owner',d->>'text',(d->>'date')::date,d->>'origin',m.id::text,member)
      returning id into receipt;
      update chief_private.meetings set held_at=clock_timestamp() where id=m.id;
    end if;
    if d->>'remember'='true' then
      insert into chief_private.memory_notes(company_id,manager_id,report_id,content,source,connection_id)
        values(tenant,member,m.report_id,d->>'text',case when c is null then 'confirmed' else 'drive' end,c);
    end if;
    return jsonb_build_object('saved',receipt);
  end if;
  return null;
end $$;
create function public.performance_action(target uuid,operation text,subject uuid default null,expected uuid default null,details jsonb default '{}')
returns jsonb language plpgsql security definer set search_path='' as $$
begin
  perform chief_private.require_session();
  return chief_private.decide(target,auth.uid(),operation,subject,expected,details);
end $$;
revoke all on function chief_private.decide(uuid,uuid,text,uuid,uuid,jsonb),public.performance_action(uuid,text,uuid,uuid,jsonb)
  from public,anon,authenticated,service_role;
grant execute on function public.performance_action(uuid,text,uuid,uuid,jsonb) to authenticated;

-- The same evidence version must still be present at dispatch. This also
-- invalidates a queued card on a local completion or change of reporting line.
create function chief_private.evidence_current(s chief_private.signals,point timestamptz)
returns boolean language sql stable set search_path='' as $$
 select coalesce((chief_private.rule_inputs(s.company_id,s.manager_id,s.report_id,s.connection_id,point)->'items')
     @> s.evidence_json,false) and jsonb_array_length(s.evidence_json)>0
$$;

create function chief_private.tap_window(tenant uuid,member uuid,prefs jsonb,point timestamptz)
returns boolean language sql stable set search_path='' as $$
  select count(*) filter(where (reserved_at at time zone (prefs->>'zone'))>=date_trunc('week',point at time zone (prefs->>'zone')))<3
    and chief_private.work_window(prefs,point,max(reserved_at),(max(reserved_at) at time zone (prefs->>'zone'))::date)
    from chief_private.tap_usage where company_id=tenant and manager_id=member and reserved_at>point-interval '8 days'
$$;

create function chief_private.once(point timestamptz,tenant uuid,member uuid,link uuid,installation uuid,job_type text,
  options jsonb, identity_key text,lifetime interval)
returns int language plpgsql set search_path='' as $$
declare job uuid;
begin
  -- Called under the planner transaction lock. Retain failed/ambiguous
  -- occurrences. Only a cancelled, never-sent job can be reconsidered.
  if exists(select from chief_private.performance_jobs where company_id=tenant and manager_id=member and
     run_key=identity_key and state<>'cancelled') then return 0; end if;
  job:=chief_private.enqueue(tenant,member,link,installation,'work',job_type,options,lifetime);
  update chief_private.performance_jobs set run_key=identity_key,created_at=point,expires_at=point+lifetime where id=job;
  return 1;
end $$;

create function chief_private.plan_at(point timestamptz) returns int language plpgsql set search_path='' as $$
declare l record; f chief_private.flows; m chief_private.meetings; s chief_private.signals; r record;
  prefs jsonb; moment timestamp; n int:=0; d jsonb; cid uuid; weekday integer; health jsonb;
begin
  if not pg_try_advisory_xact_lock(181436,551) then return 0; end if;
  for cid in select id from chief_private.connections where status='pending' and expires_at<point order by id limit 30 loop
    perform chief_private.close_connection(cid);
  end loop;
  delete from chief_private.calendar_batches where expires_at<=point;
  delete from chief_private.slack_pairing where expires_at<=point;
  delete from chief_private.memory_notes where expires_at<=point;
  delete from chief_private.signal_events where expires_at<=point;
  delete from chief_private.signals s0 where s0.connection_id is not null and exists(
    select from jsonb_array_elements(s0.evidence_json) item where not exists(
      select from chief_private.signal_events e where e.company_id=s0.company_id and e.manager_id=s0.manager_id
        and e.connection_id=s0.connection_id and e.person_id=s0.report_id and e.external_id=item->>'id'));
  delete from chief_private.performance_jobs where expires_at<point-interval '14 days';
  update chief_private.performance_jobs set details='{}',state=case when state='sending' then 'unknown' else 'cancelled' end
    where expires_at<=point and state in ('queued','running','sending');
  for l in select a.company_id t,a.manager_id u,a.binding b,i.grant_id g from public.slack_links a
    join chief_private.installs i on a.company_id=i.company and a.team=i.team
    where a.actor is not null and not i.revoking and chief_private.pilot_member(a.company_id,a.manager_id,a.binding)
      and exists(select from chief_private.flows f0 where f0.company_id=a.company_id and f0.manager_id=a.manager_id and f0.enabled)
    order by a.company_id,a.manager_id loop
    prefs:=chief_private.preferences(l.t,l.u);
    moment:=point at time zone (prefs->>'zone'); weekday:=extract(isodow from moment);
    if moment is null or prefs->>'paused'<>'false' then continue; end if;
    for f in select * from chief_private.flows where company_id=l.t and manager_id=l.u and enabled
        order by kind loop
      if not chief_private.has_role(l.t,l.u,case when f.kind='exec_digest' then array['owner','exec'] else array['manager'] end)
        then continue; end if;
      d:=jsonb_build_object('flow',f.version,'day',moment::date);
      if f.kind='shoulder_tap' then
        -- A ticket can cross a threshold with no new webhook. Re-evaluate
        -- recent, authorised facts and confirmed local work every hour.
        for r in select p.id person,null::uuid source from chief_private.people p
            where p.company_id=l.t and p.manager_id=l.u and chief_private.direct(l.t,l.u,p.id)
          union select distinct e.person_id,e.connection_id from chief_private.signal_events e
            join chief_private.connections c on c.company_id=e.company_id and c.id=e.connection_id
            where e.company_id=l.t and e.manager_id=l.u and c.status in ('active','stale')
            and chief_private.direct(l.t,l.u,e.person_id) loop
          n:=n+chief_private.once(point,l.t,l.u,l.b,l.g,'rules',jsonb_build_object('report',r.person,'connection',r.source),
            concat_ws(':','evaluate',r.person,r.source,floor(extract(epoch from point)/3600)),interval '45 minutes');
        end loop;
        if not chief_private.tap_window(l.t,l.u,prefs,point) then continue; end if;
        for s in select * from chief_private.signals a where company_id=l.t and manager_id=l.u
            and (state='new' or (state='snoozed' and snoozed_until<=point))
            and chief_private.evidence_current(a,point) order by severity,observed_at,id limit 8 loop
          n:=n+chief_private.once(point,l.t,l.u,l.b,l.g,f.kind,d||jsonb_build_object('signal',s.id,'version',s.version,'connection',s.connection_id),
            concat_ws(':',f.kind,s.id,coalesce(s.snoozed_until::text,'initial')),interval '20 minutes');
          exit;
        end loop;
        continue;
      end if;
      if not chief_private.work_window(prefs||'{"digest":false}',point,null,null) then continue; end if;
      if f.kind in ('pre_1on1','post_1on1') then
        for m in select * from chief_private.meetings where company_id=l.t and manager_id=l.u
            and not cancelled and held_at is null and chief_private.direct(l.t,l.u,report_id)
            and ((f.kind='pre_1on1' and brief_sent_at is null and starts_at>point and starts_at<=point+interval '45 minutes')
             or (f.kind='post_1on1' and ends_at<=point and ends_at>point-interval '24 hours'))
            order by starts_at limit 15 loop
          cid:=null;
          if m.origin='calendar' then
            select id into cid from chief_private.connections where company_id=l.t and manager_id=l.u
              and provider='googlecalendar' and status in ('active','stale') and binding=l.b;
            if cid is null then continue; end if;
          end if;
          n:=n+chief_private.once(point,l.t,l.u,l.b,l.g,f.kind,d||jsonb_build_object('meeting',m.id,'version',m.version,'connection',cid),
            concat_ws(':',f.kind,m.id,m.version),interval '20 minutes');
        end loop;
      elsif (f.kind='monday_plan' and weekday=1 and moment::time>='08:30')
         or (f.kind='friday_wrap' and weekday=5 and moment::time>='16:00')
         or (f.kind='exec_digest' and weekday=1 and moment::time>='08:00') then
        if f.kind='exec_digest' then
          health:=chief_private.weekly_health(l.t,l.u);
          if health->'org' is null then continue; end if;
          insert into chief_private.exec_rollups(company_id,week_start,team_key,metrics_json)
            values(l.t,moment::date,'org',health->'org') on conflict(company_id,manager_id,week_start,team_key)
            do update set metrics_json=excluded.metrics_json;
        end if;
        n:=n+chief_private.once(point,l.t,l.u,l.b,l.g,f.kind,d,f.kind||':'||moment::date::text,interval '20 minutes');
      end if;
    end loop;
  end loop;
  return n;
end $$;
create function public.performance_plan() returns integer language sql security definer set search_path='' as $$
  select chief_private.plan_at(statement_timestamp())
$$;

create function public.job_destination(ticket uuid)
returns jsonb language sql security definer set search_path='' as $$
  select public.pilot_route(l.team,l.actor)||jsonb_build_object('actor',l.actor)
  from chief_private.performance_jobs j join public.slack_links l on l.company_id=j.company_id
    and l.manager_id=j.manager_id and l.binding=j.binding
    join chief_private.installs i on i.company=l.company_id and i.team=l.team and i.grant_id=j.grant_id
  where j.lease=ticket and j.lease_until>clock_timestamp() and j.expires_at>clock_timestamp() and j.lane='work'
    and j.state in ('running','sending') and not i.revoking and chief_private.pilot_member(l.company_id,l.manager_id,l.binding)
$$;

revoke all on function chief_private.evidence_current(chief_private.signals,timestamptz),
  chief_private.tap_window(uuid,uuid,jsonb,timestamptz),chief_private.once(timestamptz,uuid,uuid,uuid,uuid,text,jsonb,text,interval),
  chief_private.plan_at(timestamptz),public.performance_plan(),public.job_destination(uuid) from public,anon,authenticated,service_role;
grant execute on function public.performance_plan(),public.job_destination(uuid) to service_role;


create function chief_private.flow_context(j chief_private.performance_jobs,point timestamptz)
returns jsonb language plpgsql stable set search_path='' as $$
declare t uuid:=j.company_id; u uuid:=j.manager_id; prefs jsonb:=chief_private.preferences(t,u);
  moment timestamp:=point at time zone (prefs->>'zone'); x jsonb; m chief_private.meetings; s chief_private.signals;
  view_data jsonb; ctx jsonb; c chief_private.connections; sources jsonb;
begin
  if j.binding is null or not chief_private.pilot_member(t,u,j.binding)
    or not exists(select from chief_private.flows where company_id=t and manager_id=u and kind=j.kind
      and enabled and version=(j.details->>'flow')::uuid)
    or not chief_private.work_window(prefs||'{"digest":false}',point,null,null) then return null; end if;
  x:=jsonb_build_object('kind',j.kind,'today',moment::date,'zone',prefs->>'zone','technique',prefs->>'technique');
  if j.kind='exec_digest' then
    if moment::date<>(j.details->>'day')::date or extract(isodow from moment)<>1 or moment::time<'08:00' then return null; end if;
    ctx:=chief_private.weekly_health(t,u);
    if ctx->'org' is null then return null; end if;
    return x||jsonb_build_object('org',ctx->'org');
  end if;
  if not chief_private.has_role(t,u,array['manager']) then return null; end if;
  if j.kind in ('monday_plan','friday_wrap') then
    if moment::date<>(j.details->>'day')::date or
        (j.kind='monday_plan' and (extract(isodow from moment)<>1 or moment::time<'08:30')) or
        (j.kind='friday_wrap' and (extract(isodow from moment)<>5 or moment::time<'16:00')) then return null; end if;
    return x||jsonb_build_object(
      'open',(select count(*) from chief_private.commitments where company_id=t and manager_id=u and status='open' and chief_private.direct(t,u,report_id)),
      'due',(select count(*) from chief_private.commitments where company_id=t and manager_id=u and status='open' and due_date<=moment::date+6 and chief_private.direct(t,u,report_id)),
      'done',(select count(*) from chief_private.commitments where company_id=t and manager_id=u and status='done' and completed_at>point-interval '7 days' and chief_private.direct(t,u,report_id)),
      'upcoming',(select count(*) from chief_private.meetings where company_id=t and manager_id=u and not cancelled
        and starts_at between point and point+interval '7 days' and chief_private.direct(t,u,report_id)));
  end if;
  if j.details->>'connection' is not null then
    select * into c from chief_private.connections where company_id=t and id=(j.details->>'connection')::uuid
      and status='active' and chief_private.pilot_member(t,authorised_by,binding);
    if not found then return null; end if;
  end if;
  if j.kind='shoulder_tap' then
    if not chief_private.tap_window(t,u,prefs,point) then return null; end if;
    select * into s from chief_private.signals where company_id=t and manager_id=u and id=(j.details->>'signal')::uuid
      and version=(j.details->>'version')::uuid and connection_id is not distinct from c.id
      and (state='new' or (state='snoozed' and snoozed_until<=point));
    if not found or not chief_private.evidence_current(s,point) then return null; end if;
    ctx:=chief_private.coaching_context(t,u,s.report_id,case when s.kind='recognise' then 'recognise' else 'blocker' end);
    if ctx is null then return null; end if;
    x:=x||jsonb_build_object('signal',jsonb_build_object('id',s.id,'version',s.version,'kind',s.kind,'why',s.why_now,
      'unknown',s.unknowns_text,'evidence',s.evidence_json),'context',ctx-'memory'-'evidence');
    if c.id is null then return x; end if;
    view_data:=s.evidence_json;
  elsif j.kind in ('pre_1on1','post_1on1') then
    select * into m from chief_private.meetings where company_id=t and manager_id=u and id=(j.details->>'meeting')::uuid
      and version=(j.details->>'version')::uuid and held_at is null and not cancelled;
    if not found or not chief_private.direct(t,u,m.report_id)
      or (j.kind='pre_1on1' and (m.brief_sent_at is not null or m.starts_at<=point or m.starts_at>point+interval '45 minutes'))
      or (j.kind='post_1on1' and (m.ends_at>point or m.ends_at<=point-interval '24 hours')) then return null; end if;
    if m.origin='calendar' then
      if c.id is null or c.provider<>'googlecalendar' or c.manager_id<>u then return null; end if;
      x:=x||jsonb_build_object('calendar',jsonb_build_object('id',m.external_event_id,'start',m.starts_at,'end',m.ends_at,
        'series',m.series_id,'peer',(select email from chief_private.people where company_id=t and manager_id=u and id=m.report_id)));
    end if;
    ctx:=chief_private.coaching_context(t,u,m.report_id,prefs->>'technique');
    if ctx is null then return null; end if;
    x:=x||jsonb_build_object('meeting',m.id,'version',m.version,'start',m.starts_at);
    if j.kind='post_1on1' then return x||jsonb_build_object('name',ctx->'name'); end if;
    x:=x||jsonb_build_object('context',ctx);
    view_data:=ctx->'evidence';
  else return null;
  end if;
  if jsonb_array_length(view_data)=0 then return x; end if;
  -- Re-read only the exact resources in the card using verified accounts.
  -- Account IDs and assigned actors never go to Slack or to the model.
  select jsonb_agg(jsonb_build_object('ref',chief_private.connection_ref(a),'resource',a.resource,
      'actor',g.external_actor,'fact',e.payload_json) order by e.id) into sources
    from chief_private.signal_events e join chief_private.connections a on a.id=e.connection_id and a.company_id=e.company_id
    join chief_private.work_grants g on g.company_id=a.company_id and g.connection_id=a.id and g.manager_id=u and g.report_id=e.person_id
    where e.company_id=t and e.manager_id=u and e.person_id=coalesce(s.report_id,m.report_id)
      and (s.id is null or a.id=s.connection_id) and e.expires_at>point and a.status='active'
      and chief_private.pilot_member(t,a.authorised_by,a.binding) and view_data @> jsonb_build_array(e.payload_json);
  if jsonb_array_length(sources) is distinct from jsonb_array_length(view_data) then return null; end if;
  return x||jsonb_build_object('sources',sources);
end $$;

create function public.flow_delivery(ticket uuid,operation text,fingerprint text default null,posted jsonb default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare j chief_private.performance_jobs; data jsonb; code text; point timestamptz;
begin
  select * into j from chief_private.performance_jobs where lease=ticket and lane='work' and state in ('running','sending')
    and expires_at>clock_timestamp() and lease_until>clock_timestamp() for update;
  if not found or j.manager_id is null then return null; end if;
  if operation='sent' and j.state='sending' and j.details->>'reserved'=fingerprint then
    if j.kind='shoulder_tap' then
      update chief_private.signals set state='sent',snoozed_until=null,delivery_binding=j.binding,
        dm=posted->>'dm',message_ts=posted->>'ts' where company_id=j.company_id
        and manager_id=j.manager_id and id=(j.details->>'signal')::uuid and version=(j.details->>'version')::uuid
        and state in ('new','snoozed');
    elsif j.kind='pre_1on1' then
      update chief_private.meetings set brief_sent_at=clock_timestamp() where company_id=j.company_id
        and manager_id=j.manager_id and id=(j.details->>'meeting')::uuid and version=(j.details->>'version')::uuid;
    end if;
    return 'true';
  end if;
  if operation='reserve' then
    if j.state<>'sending' or j.details?'reserved' then return null; end if;
    -- Serialize the final weekly quota / cooldown decision across workers.
    perform 1 from public.manager_spaces where company_id=j.company_id and manager_id=j.manager_id and not suspended for update;
    if not found then return null; end if;
  elsif operation<>'inspect' or j.state<>'running' then return null; end if;
  point:=clock_timestamp();
  if j.lease_until<=point or public.job_destination(ticket) is null then return null; end if;
  data:=chief_private.flow_context(j,point);
  if data is null then return null; end if;
  code:=encode(sha256(convert_to(data::text,'UTF8')),'hex');
  if operation='inspect' then return data||jsonb_build_object('fingerprint',code); end if;
  if code is distinct from fingerprint then return null; end if;
  if j.kind='shoulder_tap' then
    insert into chief_private.tap_usage values(j.company_id,j.manager_id,j.id,point);
  end if;
  update chief_private.performance_jobs set details=details||jsonb_build_object('reserved',code) where id=j.id;
  return 'true';
end $$;
revoke all on function chief_private.flow_context(chief_private.performance_jobs,timestamptz),public.flow_delivery(uuid,text,text,jsonb)
  from public,anon,authenticated,service_role;
grant execute on function public.flow_delivery(uuid,text,text,jsonb) to service_role;


-- Live, minimum-necessary projections shared by signed Slack and the web.
create function chief_private.current_records(tenant uuid,member uuid)
returns jsonb language plpgsql stable set search_path='' as $$
declare data jsonb:=chief_private.manager_overview(tenant,member);
begin
  if data is null then return null; end if;
  -- Include a meeting version for capture, never a calendar identifier.
  return data||jsonb_build_object(
    'people',coalesce((select jsonb_agg(p||jsonb_build_object('meetings',coalesce((select jsonb_agg(v||jsonb_build_object('version',m.version)
      order by m.starts_at) from jsonb_array_elements(p->'meetings') v join chief_private.meetings m
      on m.id=(v->>'id')::uuid and m.company_id=tenant and m.manager_id=member),'[]'))) from jsonb_array_elements(data->'people') p),'[]'),
    'signals',coalesce((select jsonb_agg(v) from jsonb_array_elements(data->'signals') v join chief_private.signals s
      on s.id=(v->>'id')::uuid and s.company_id=tenant and s.manager_id=member
      where chief_private.evidence_current(s,statement_timestamp())),'[]'));
end $$;
create or replace function public.performance_overview(target uuid,section text default 'manager')
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  perform chief_private.require_session();
  if section='manager' then return chief_private.current_records(target,auth.uid()); end if;
  if section='exec' then return chief_private.weekly_health(target,auth.uid()); end if;
  return null;
end $$;

create function public.performance_slack(target uuid,who uuid,link uuid,operation text,
  subject uuid default null,expected uuid default null,details jsonb default '{}',receipt text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare s chief_private.signals; m chief_private.meetings; data jsonb; topic text;
begin
  if link is null or not chief_private.pilot_member(target,who,link) then return null; end if;
  if operation='overview' then return chief_private.current_records(target,who); end if;
  if operation='exec' then return chief_private.weekly_health(target,who); end if;
  if operation in ('edit','snooze','resolve','dismiss','confirm','complete','toggle') then
    perform 1 from public.slack_links where company_id=target and manager_id=who and binding=link for share;
    if not found or receipt is null or length(receipt) not between 8 and 96
      or not public.claim_slack_event('flow:'||receipt) then return null; end if;
    return chief_private.decide(target,who,operation,subject,expected,details);
  end if;
  if not chief_private.has_role(target,who,array['manager']) then return null; end if;
  if operation='drive' then
    return (select chief_private.connection_ref(c) from chief_private.connections c where c.company_id=target
      and c.manager_id=who and c.binding=link and c.provider='googledrive' and c.status='active');
  end if;
  topic:=case when details->>'topic' in ('feedback','blocker','delegation','recognise') then details->>'topic'
      else chief_private.preferences(target,who)->>'technique' end;
  if operation='skill' then
    return (select to_jsonb(left(coalesce(o.content,k.content),600)) from chief_private.playbook_chunks k
      left join chief_private.playbook_overlays o using(company_id,programme_slug,version,topic)
      where k.company_id=target and k.topic=details->>'topic' order by (k.programme_slug='starter'),k.version desc limit 1);
  end if;
  if operation='context' then return chief_private.coaching_context(target,who,subject,topic); end if;
  if operation='meeting' then
    select * into m from chief_private.meetings where id=subject and company_id=target and manager_id=who and not cancelled
      and version=expected and held_at is null;
    if not found or not chief_private.direct(target,who,m.report_id) then return null; end if;
    return jsonb_build_object('context',chief_private.coaching_context(target,who,m.report_id,topic),'start',m.starts_at,
      'canCapture',m.starts_at<=now(),'id',m.id,'version',m.version);
  end if;
  if operation='signal' then
    select * into s from chief_private.signals where company_id=target and manager_id=who and id=subject
      and version=expected and state not in ('acted','dismissed');
    if not found or not chief_private.evidence_current(s,statement_timestamp()) then return null; end if;
    return jsonb_build_object('id',s.id,'version',s.version,'kind',s.kind,'why',s.why_now,'unknown',s.unknowns_text,
      'evidence',s.evidence_json,'draft',s.draft,'context',chief_private.coaching_context(target,who,s.report_id,
        case when s.kind='recognise' then 'recognise' else topic end));
  end if;
  return null;
end $$;
revoke all on function chief_private.current_records(uuid,uuid),public.performance_slack(uuid,uuid,uuid,text,uuid,uuid,jsonb,text)
 from public,anon,authenticated,service_role;
grant execute on function public.performance_slack(uuid,uuid,uuid,text,uuid,uuid,jsonb,text) to service_role;

-- One-use capability for the fixed worker endpoint. Stored hashed; the timer
-- has no long-lived credential. Installing this function does not schedule it.
create table chief_private.flow_wakes(
  company_id uuid not null references public.companies on delete cascade,
  proof bytea primary key,expires_at timestamptz not null
);
create index wake_company on chief_private.flow_wakes(company_id);
alter table chief_private.flow_wakes enable row level security;
revoke all on chief_private.flow_wakes from public,anon,authenticated,service_role;
create function chief_private.flow_tick() returns boolean language plpgsql security definer set search_path='' as $$
declare tenant uuid; nonce uuid:=gen_random_uuid();
begin
  if to_regprocedure('chief_private.net_locked()') is null then return false; end if;
  if not chief_private.net_locked() or not pg_try_advisory_xact_lock(181436,552) then return false; end if;
  delete from chief_private.flow_wakes where expires_at<=clock_timestamp();
  if exists(select from chief_private.flow_wakes) then return false; end if;
  select company into tenant from chief_private.pilot p order by company limit 1;
  if tenant is null then return false; end if;
  insert into chief_private.flow_wakes values(tenant,sha256(convert_to(nonce::text,'utf8')),clock_timestamp()+interval '45 seconds');
  perform net.http_post(url:='https://yqbpriwuamhopfjpanst.supabase.co/functions/v1/worker',
    body:=jsonb_build_object('ticket',nonce),timeout_milliseconds:=45000);
  return true;
end $$;
create function public.consume_flow_wake(ticket uuid) returns boolean language plpgsql security definer set search_path='' as $$
begin
  delete from chief_private.flow_wakes where proof=sha256(convert_to(ticket::text,'utf8')) and expires_at>clock_timestamp();
  return found;
end $$;
revoke all on function chief_private.flow_tick(),public.consume_flow_wake(uuid) from public,anon,authenticated,service_role;
grant execute on function public.consume_flow_wake(uuid) to service_role;


-- A changed task cannot be delivered just because its webhook was delayed.
-- Withdraw only the exact observation checked in this active job. A newer
-- signed delivery that raced the worker is never overwritten.
create function public.flow_changed(ticket uuid,cid uuid,fact jsonb,reason text)
returns boolean language plpgsql security definer set search_path='' as $$
declare j chief_private.performance_jobs; data jsonb;
begin
  select * into j from chief_private.performance_jobs where lease=ticket and lane='work' and state='running'
    and expires_at>clock_timestamp() and lease_until>clock_timestamp() for update;
  if not found then return false; end if;
  data:=chief_private.flow_context(j,statement_timestamp());
  if data is null then return false; end if;
  if reason='calendar' and data?'calendar' and data->'calendar'=fact and cid=(j.details->>'connection')::uuid then
    update chief_private.meetings set cancelled=true where company_id=j.company_id and manager_id=j.manager_id
      and id=(j.details->>'meeting')::uuid and version=(j.details->>'version')::uuid and origin='calendar' and held_at is null;
    return found;
  end if;
  if not exists(select from jsonb_array_elements(data->'sources') v where v#>>'{ref,id}'=cid::text and v->'fact'=fact)
    then return false; end if;
  if reason='expired' then return chief_private.close_connection(cid,true); end if;
  if reason='stale' then
    update chief_private.connections set status='stale' where company_id=j.company_id and id=cid and status='active';
    return found;
  end if;
  if reason='changed' then
    delete from chief_private.signal_events where company_id=j.company_id and manager_id=j.manager_id
      and connection_id=cid and payload_json=fact;
    if not found then return false; end if;
    delete from chief_private.signals where company_id=j.company_id and manager_id=j.manager_id and connection_id=cid
      and evidence_json @> jsonb_build_array(fact);
    return true;
  end if;
  return false;
end $$;
revoke all on function public.flow_changed(uuid,uuid,jsonb,text) from public,anon,authenticated;
grant execute on function public.flow_changed(uuid,uuid,jsonb,text) to service_role;

-- Reflect explicit decisions on the original bot DM. Post destinations are
-- issued only by Slack. Client actions cannot supply a channel, ts or actor.
create function chief_private.queue_card_patch() returns trigger language plpgsql security definer set search_path='' as $$
declare installation uuid;
begin
  if new.dm is null or new.message_ts is null or new.delivery_binding is null
    or not chief_private.pilot_member(new.company_id,new.manager_id,new.delivery_binding) then return null; end if;
  select grant_id into installation from chief_private.installs where company=new.company_id and not revoking;
  if installation is not null then
    perform chief_private.enqueue(new.company_id,new.manager_id,new.delivery_binding,installation,'work','patch',
      jsonb_build_object('signal',new.id,'version',new.version),interval '15 minutes');
  end if;
  return null;
end $$;
create trigger update_card after update of version on chief_private.signals for each row
  when (new.version<>old.version) execute function chief_private.queue_card_patch();
create function public.performance_patch(ticket uuid) returns jsonb language sql security definer set search_path='' as $$
  select jsonb_build_object('dm',s.dm,'ts',s.message_ts,'id',s.id,'version',s.version,'state',s.state,'hasDraft',s.draft is not null)
  from chief_private.performance_jobs j join chief_private.signals s on s.company_id=j.company_id and s.manager_id=j.manager_id
    and s.id=(j.details->>'signal')::uuid and s.version=(j.details->>'version')::uuid and j.binding=s.delivery_binding
  where j.kind='patch' and j.lane='work' and j.lease=ticket and j.state='sending'
    and j.lease_until>clock_timestamp() and j.expires_at>clock_timestamp() and public.job_destination(ticket) is not null
    and chief_private.evidence_current(s,statement_timestamp()) and s.dm is not null and s.message_ts is not null
    and exists(select from chief_private.flows f where f.company_id=j.company_id and f.manager_id=j.manager_id and f.kind='shoulder_tap' and f.enabled)
    and chief_private.preferences(j.company_id,j.manager_id)->>'paused'='false'
$$;
revoke all on function chief_private.queue_card_patch(),public.performance_patch(uuid) from public,anon,authenticated,service_role;
grant execute on function public.performance_patch(uuid) to service_role;
