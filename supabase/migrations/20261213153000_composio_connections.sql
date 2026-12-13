-- Bearer credentials remain with Composio. The account, browser proof, issuer,
-- scope, authorised membership and matching Slack binding must agree at callback.
alter table chief_private.connections add column challenge_hash text,
  add column expires_at timestamptz, add column consumed_at timestamptz;
create index connection_expiry on chief_private.connections(expires_at) where status='pending';
create table chief_private.work_grants(
  company_id uuid not null, connection_id uuid not null, manager_id uuid not null,
  external_actor text not null check(external_actor ~ '^[a-zA-Z0-9._:@-]{1,128}$'), report_id uuid,
  primary key(company_id,connection_id,external_actor),
  foreign key(company_id,connection_id) references chief_private.connections(company_id,id) on delete cascade,
  foreign key(company_id,manager_id) references public.manager_spaces on delete cascade,
  foreign key(company_id,manager_id,report_id) references chief_private.people on delete cascade
);
create index grant_member on chief_private.work_grants(company_id,manager_id,report_id);
create table chief_private.calendar_batches(
  company_id uuid not null, manager_id uuid not null, connection_id uuid not null,
  id uuid primary key default gen_random_uuid(), candidates jsonb not null,
  expires_at timestamptz not null default clock_timestamp()+interval '15 minutes',
  foreign key(company_id,connection_id) references chief_private.connections(company_id,id) on delete cascade,
  foreign key(company_id,manager_id) references public.manager_spaces on delete cascade,
  unique(company_id,manager_id)
);
create index calendar_account on chief_private.calendar_batches(company_id,connection_id);
alter table chief_private.work_grants enable row level security;
alter table chief_private.calendar_batches enable row level security;
revoke all on chief_private.work_grants,chief_private.calendar_batches from public,anon,authenticated,service_role;

create function chief_private.connection_ref(c chief_private.connections) returns jsonb
language sql immutable set search_path='' as $$
  select jsonb_build_object('toolkit',c.provider,'config',c.config_id,'account',c.connected_account_id,
    'user',c.composio_user_id,'id',c.id)
$$;
create function chief_private.close_connection(cid uuid,expired boolean default false)
returns boolean language plpgsql set search_path='' as $$
declare c chief_private.connections;
begin
  select * into c from chief_private.connections where id=cid and status<>'revoked' for update;
  if not found then return false; end if;
  -- Withdraw local access first, independent of upstream availability.
  update chief_private.connections set status=case when c.connected_account_id is null then 'revoked'
    when expired then 'reconnect' else 'revoking' end,challenge_hash=null,expires_at=null where id=cid;
  delete from chief_private.signal_events where connection_id=cid;
  delete from chief_private.signals where connection_id=cid;
  delete from chief_private.memory_notes where connection_id=cid;
  delete from chief_private.calendar_batches where connection_id=cid;
  delete from chief_private.work_grants where connection_id=cid;
  if c.provider='googlecalendar' then
    update chief_private.meetings set cancelled=true,notes_ref=null where company_id=c.company_id
      and manager_id=c.manager_id and origin='calendar' and held_at is null;
  end if;
  if c.connected_account_id is not null and not expired and not exists(
    select from chief_private.performance_jobs where company_id=c.company_id and kind='revoke'
      and details->>'connection'=cid::text and state in ('queued','running') and expires_at>now()) then
    perform chief_private.enqueue(c.company_id,null,null,null,'work','revoke',jsonb_build_object('connection',cid),interval '1 day');
  end if;
  return true;
end $$;
create function chief_private.withdraw_tools() returns trigger language plpgsql security definer set search_path='' as $$
declare tenant uuid; member uuid; cid uuid;
begin
  if tg_table_name='installs' then
    tenant:=old.company;
  elsif tg_table_name='slack_links' then
    tenant:=old.company_id;member:=old.manager_id;
  else
    tenant:=new.company_id;member:=new.manager_id;
  end if;
  for cid in select id from chief_private.connections where company_id=tenant and status not in ('revoked','revoking')
      and (member is null or authorised_by=member) order by id loop
    perform chief_private.close_connection(cid);
  end loop;
  delete from chief_private.memory_notes where company_id=tenant and (member is null or manager_id=member);
  delete from chief_private.work_grants where company_id=tenant and (member is null or manager_id=member);
  delete from chief_private.signal_events where company_id=tenant and (member is null or manager_id=member);
  delete from chief_private.signals where company_id=tenant and connection_id is not null and (member is null or manager_id=member);
  update chief_private.flows set enabled=false,version=gen_random_uuid()
    where company_id=tenant and (member is null or manager_id=member) and enabled;
  update chief_private.performance_jobs set state='cancelled',details='{}'
    where company_id=tenant and kind<>'revoke' and (member is null or manager_id=member)
    and state in ('queued','running','sending');
  return null;
end $$;
create trigger withdraw_removed after delete on chief_private.installs for each row execute function chief_private.withdraw_tools();
create trigger withdraw_revoking after update of revoking on chief_private.installs for each row
  when (new.revoking and not old.revoking) execute function chief_private.withdraw_tools();
create trigger withdraw_unlinked after delete on public.slack_links for each row when(old.actor is not null)
  execute function chief_private.withdraw_tools();
create trigger withdraw_suspended after update of suspended on public.manager_spaces for each row
  when(new.suspended and not old.suspended) execute function chief_private.withdraw_tools();
revoke all on function chief_private.connection_ref(chief_private.connections),chief_private.close_connection(uuid,boolean),
 chief_private.withdraw_tools() from public,anon,authenticated,service_role;

create function public.tool_connection(target uuid,who uuid,tool text,operation text,details jsonb default '{}')
returns jsonb language plpgsql security definer set search_path='' as $$
declare org boolean:=tool in ('github','jira','linear','hubspot','notion'); link uuid;
  c chief_private.connections; member uuid:=case when not org then who end; user_ref text; g uuid;
begin
  if (org or tool in ('googlecalendar','gmail','googledrive')) is not true then return null; end if;
  perform 1 from public.manager_spaces where company_id=target and manager_id=who and not suspended for update;
  if not found or not chief_private.has_role(target,who,array[case when org then 'owner' else 'manager' end]) then return null; end if;
  select * into c from chief_private.connections where company_id=target and provider=tool
    and manager_id is not distinct from member and status<>'revoked' for update;
  if operation='disconnect' then return to_jsonb(chief_private.close_connection(c.id)); end if;
  select l.binding,i.grant_id into link,g from public.slack_links l join chief_private.installs i on i.company=l.company_id
    where l.company_id=target and l.manager_id=who and chief_private.pilot_member(target,who,l.binding);
  if link is null then return null; end if;
  if operation='status' then return to_jsonb(coalesce(c.status,'disconnected')); end if;
  if operation='start' then
    if c.id is not null or (details->>'config' ~ '^ac_[a-zA-Z0-9_-]{4,128}$' and length(details->>'hash')=44
      and (not org or length(details->>'resource') between 1 and 180)) is not true
      or (select count(*) from chief_private.connections where company_id=target and authorised_by=who
        and created_at>now()-interval '5 minutes')>=8 then return null; end if;
    user_ref:=case when org then 'org:'||target::text else 'mgr:'||target::text||':'||who::text end;
    insert into chief_private.connections(company_id,scope,manager_id,authorised_by,provider,config_id,composio_user_id,
      status,resource,binding,challenge_hash,expires_at)
      values(target,case when org then 'org' else 'manager' end,member,who,tool,details->>'config',user_ref,'pending',
        case when org then details->>'resource' end,link,details->>'hash',clock_timestamp()+interval '5 minutes')
      on conflict do nothing returning * into c;
    if not found then return null; end if;
    return chief_private.connection_ref(c);
  end if;
  if c.id is null or c.binding is distinct from link or c.authorised_by<>who then return null; end if;
  if operation='scan' and tool='googlecalendar' and c.status in ('active','stale') then
    if exists(select from chief_private.performance_jobs where company_id=target and manager_id=who and
      kind='calendar' and created_at>now()-interval '1 minute') then return null; end if;
    perform chief_private.enqueue(target,who,link,g,'work','calendar',jsonb_build_object('connection',c.id),interval '10 minutes');
    return 'true';
  end if;
  if c.status<>'pending' or c.challenge_hash is distinct from details->>'hash' or c.expires_at<=clock_timestamp() then return null; end if;
  if operation='abort' then return to_jsonb(chief_private.close_connection(c.id)); end if;
  if operation='bind' and c.connected_account_id is null and details->>'account' ~ '^ca_[a-zA-Z0-9_-]{4,128}$' then
    update chief_private.connections set connected_account_id=details->>'account' where id=c.id;
    return 'true';
  end if;
  if c.connected_account_id is null then return null; end if;
  if operation='consume' and c.consumed_at is null then
    update chief_private.connections set consumed_at=clock_timestamp() where id=c.id;
    return chief_private.connection_ref(c);
  elsif operation='activate' and c.consumed_at is not null and c.connected_account_id=details->>'account' then
    update chief_private.connections set status='active',last_ok_at=now(),challenge_hash=null,expires_at=null where id=c.id;
    if tool='googlecalendar' then
      perform chief_private.enqueue(target,who,link,g,'work','calendar',jsonb_build_object('connection',c.id),interval '10 minutes');
    end if;
    return 'true';
  end if;
  return null;
end $$;
revoke all on function public.tool_connection(uuid,uuid,text,text,jsonb) from public,anon,authenticated;
grant execute on function public.tool_connection(uuid,uuid,text,text,jsonb) to service_role;

-- Two independent choices. An owner allocates one identity in the selected
-- resource to a manager. Only that manager can choose their corresponding report.
create function public.tool_grant(target uuid,tool text,external_actor text,member uuid default null,person uuid default null,
  remove_access boolean default false)
returns boolean language plpgsql security definer set search_path='' as $$
declare c chief_private.connections; who uuid:=auth.uid(); a text:=tool_grant.external_actor; granted chief_private.work_grants;
begin
  perform chief_private.require_session();
  select * into c from chief_private.connections where company_id=target and provider=tool and scope='org'
    and status='active' for update;
  if not found or a is null or a !~ '^[a-zA-Z0-9._:@-]{1,128}$' then return false; end if;
  select * into granted from chief_private.work_grants g where g.company_id=target and g.connection_id=c.id and g.external_actor=a;
  if remove_access then
    if granted.manager_id is distinct from who and not chief_private.has_role(target,who,array['owner']) then return false; end if;
    delete from chief_private.work_grants g where g.connection_id=c.id and g.external_actor=a;
    delete from chief_private.signal_events where connection_id=c.id and manager_id=granted.manager_id and person_id=granted.report_id;
    delete from chief_private.signals where connection_id=c.id and manager_id=granted.manager_id and report_id=granted.report_id;
    return true;
  elsif member is not null and person is null then
    if not chief_private.has_role(target,who,array['owner']) or not chief_private.has_role(target,member,array['manager'])
      or granted.manager_id is not null then return false; end if;
    insert into chief_private.work_grants(company_id,connection_id,manager_id,external_actor) values(target,c.id,member,a);
    return true;
  elsif member is null and granted.manager_id=who and granted.report_id is null and chief_private.direct(target,who,person) then
    update chief_private.work_grants g set report_id=person where g.connection_id=c.id and g.external_actor=a;
    return true;
  end if;
  return false;
end $$;
create function public.tool_assignments(target uuid) returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  perform chief_private.require_session();
  return coalesce((select jsonb_agg(jsonb_build_object('provider',c.provider,'resource',c.resource,'actor',g.external_actor,
    'member',g.manager_id,'mine',g.manager_id=auth.uid(),'report',case when g.manager_id=auth.uid() then g.report_id end))
    from chief_private.work_grants g join chief_private.connections c on c.id=g.connection_id and c.company_id=g.company_id
    where c.status='active' and g.company_id=target and (chief_private.has_role(target,auth.uid(),array['owner'])
      or (g.manager_id=auth.uid() and chief_private.has_role(target,auth.uid(),array['manager'])))),'[]'::jsonb);
end $$;
revoke all on function public.tool_grant(uuid,text,text,uuid,uuid,boolean),public.tool_assignments(uuid) from public,anon,authenticated;
grant execute on function public.tool_grant(uuid,text,text,uuid,uuid,boolean),public.tool_assignments(uuid) to authenticated;

-- Only normalised, allowlisted facts are passed to this service-only transaction.
-- Bind the signed account and immutable user scope before touching any work.
create function public.tool_event(receipt text,account text,config text,identity text,tool text,occurred timestamptz,fact jsonb)
returns boolean language plpgsql security definer set search_path='' as $$
declare c chief_private.connections; g chief_private.work_grants; link uuid; installation uuid; event_id uuid;
begin
  if (receipt ~ '^[a-zA-Z0-9_-]{5,128}$' and occurred between now()-interval '24 hours' and now()+interval '5 minutes') is not true then return false; end if;
  select * into c from chief_private.connections where connected_account_id=account and config_id=config and provider=tool
    and (composio_user_id=identity or (identity is null and fact->>'kind'='expired'))
    and status in ('active','stale') for update;
  if not found or not public.claim_slack_event('composio:'||receipt) then return false; end if;
  if fact->>'kind'='expired' then return chief_private.close_connection(c.id,true); end if;
  if c.scope<>'org' or not chief_private.pilot_member(c.company_id,c.authorised_by,c.binding)
    or not chief_private.has_role(c.company_id,c.authorised_by,array['owner'])
    or (fact->>'resource'=c.resource and fact->>'kind' in ('ticket','pr','milestone')
      and fact->>'id' ~ '^[a-zA-Z0-9_:.#-]{1,180}$' and jsonb_typeof(fact->'done')='boolean'
      and jsonb_typeof(fact->'blocked')='boolean' and jsonb_typeof(fact->'carried')='boolean'
      and (fact->'due'='null'::jsonb or chief_private.valid_day(fact->'due'))
      and chief_private.valid_text(fact->'title',180,true) and fact->>'url' ~ '^https://'
      and (fact-array['resource','actor','kind','id','done','blocked','carried','due','title','url','updated','delivered'])='{}'::jsonb)
      is not true then return false; end if;
  -- A newer reassignment or closure withdraws the old person's evidence.
  if exists(select from chief_private.signal_events where connection_id=c.id and external_id=fact->>'id'
    and occurred_at>=occurred) then return false; end if;
  select * into g from chief_private.work_grants where company_id=c.company_id and connection_id=c.id
    and external_actor=fact->>'actor';
  delete from chief_private.signals s using chief_private.signal_events e
    where e.connection_id=c.id and e.external_id=fact->>'id' and s.connection_id=e.connection_id
      and s.report_id=e.person_id and s.manager_id=e.manager_id and
      (g.report_id is distinct from e.person_id or fact->>'done'='true' or (fact->>'blocked'='false' and s.kind='blocker'))
      and exists(select from jsonb_array_elements(s.evidence_json) v where v->>'id'=e.external_id);
  delete from chief_private.signal_events e where e.connection_id=c.id and e.external_id=fact->>'id' and g.report_id is distinct from e.person_id;
  if g.report_id is null or not chief_private.direct(c.company_id,g.manager_id,g.report_id) then return false; end if;
  select l.binding,i.grant_id into link,installation from public.slack_links l join chief_private.installs i on i.company=l.company_id
    where l.company_id=c.company_id and l.manager_id=g.manager_id and chief_private.pilot_member(l.company_id,l.manager_id,l.binding);
  if link is null then return false; end if;
  insert into chief_private.signal_events(company_id,manager_id,person_id,connection_id,provider,external_id,payload_json,occurred_at)
    values(c.company_id,g.manager_id,g.report_id,c.id,tool,fact->>'id',fact-array['actor','resource'],occurred)
    on conflict(company_id,manager_id,connection_id,external_id) do update set
      payload_json=excluded.payload_json,occurred_at=excluded.occurred_at,expires_at=excluded.expires_at,person_id=excluded.person_id
    returning id into event_id;
  update chief_private.connections set last_ok_at=now(),status='active' where id=c.id;
  perform chief_private.enqueue(c.company_id,g.manager_id,link,installation,'work','rules',
    jsonb_build_object('connection',c.id,'report',g.report_id,'event',event_id),interval '15 minutes');
  return true;
end $$;
revoke all on function public.tool_event(text,text,text,text,text,timestamptz,jsonb) from public,anon,authenticated;
grant execute on function public.tool_event(text,text,text,text,text,timestamptz,jsonb) to service_role;

-- A worker sees credentials only for its own fenced job. No generic broker proxy.
create function public.tool_job(ticket uuid,operation text,details jsonb default '{}')
returns jsonb language plpgsql security definer set search_path='' as $$
declare j chief_private.performance_jobs; c chief_private.connections; batch uuid;
begin
  select * into j from chief_private.performance_jobs where lease=ticket and lane='work' and lease_until>clock_timestamp()
    and expires_at>clock_timestamp() and state in ('running','sending');
  if not found then return null; end if;
  select * into c from chief_private.connections where company_id=j.company_id and id=(j.details->>'connection')::uuid for update;
  if not found then return null; end if;
  if j.kind='revoke' and c.status='revoking' then
    if operation='ref' then return chief_private.connection_ref(c); end if;
    if operation='revoked' then
      update chief_private.connections set status='revoked',connected_account_id=null where id=c.id;
      return 'true';
    end if;
    return null;
  end if;
  if c.status not in ('active','stale') or not chief_private.pilot_member(c.company_id,c.authorised_by,c.binding)
    or not chief_private.pilot_member(j.company_id,j.manager_id,j.binding) or
    (c.scope='manager' and (c.manager_id<>j.manager_id or c.binding<>j.binding)) then return null; end if;
  if operation='ref' then return chief_private.connection_ref(c); end if;
  if operation='expired' then return to_jsonb(chief_private.close_connection(c.id,true)); end if;
  if operation='stale' then
    update chief_private.connections set status='stale' where id=c.id;
    return 'true';
  end if;
  if operation='checked' then
    update chief_private.connections set status='active',last_ok_at=now() where id=c.id;
    return 'true';
  end if;
  if operation='propose' and j.kind='calendar' and c.provider='googlecalendar' and c.status='active'
      and jsonb_typeof(details->'candidates')='array' and jsonb_array_length(details->'candidates')<=10
      and octet_length(details::text)<60000 then
    insert into chief_private.calendar_batches(company_id,manager_id,connection_id,candidates)
      values(c.company_id,c.manager_id,c.id,details->'candidates')
      on conflict(company_id,manager_id) do update set id=gen_random_uuid(),connection_id=c.id,
        candidates=excluded.candidates,expires_at=excluded.expires_at returning id into batch;
    return to_jsonb(batch);
  end if;
  return null;
end $$;
revoke all on function public.tool_job(uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.tool_job(uuid,text,jsonb) to service_role;

create function public.calendar_review(target uuid,who uuid,link uuid,batch uuid,selection jsonb default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare b chief_private.calendar_batches; manager_person uuid; report uuid; candidate jsonb; slot jsonb; matched integer:=0;
begin
  if link is null or not chief_private.pilot_member(target,who,link) or not chief_private.has_role(target,who,array['manager']) then return null; end if;
  select a.* into b from chief_private.calendar_batches a join chief_private.connections c on a.connection_id=c.id
    and c.manager_id=a.manager_id and c.company_id=a.company_id and c.provider='googlecalendar' and c.status='active'
    and c.binding=link where a.company_id=target and a.manager_id=who and a.id=batch and a.expires_at>clock_timestamp()
    for update of a;
  if not found then return null; end if;
  if selection is null then return (select jsonb_agg(jsonb_build_object('id',v->>'id','name',v->>'name',
    'email',v->>'email','start',v->'meetings'->0->>'start','count',jsonb_array_length(v->'meetings')))
    from jsonb_array_elements(b.candidates) v); end if;
  if jsonb_typeof(selection)<>'array' or jsonb_array_length(selection)>10 then return null; end if;
  select id into strict manager_person from chief_private.people where company_id=target and manager_id=who and is_manager and active;
  for candidate in select value from jsonb_array_elements(b.candidates) where selection?(value->>'id') loop
    insert into chief_private.people(company_id,manager_id,origin,external_key,email,display_name)
      values(target,who,'calendar',candidate->>'email',candidate->>'email',candidate->>'name')
      on conflict(company_id,manager_id,email) where active and not is_manager
        do update set active=true returning id into report;
    insert into chief_private.reporting_lines(company_id,manager_id,manager_person_id,report_person_id)
      values(target,who,manager_person,report) on conflict do nothing;
    if not chief_private.direct(target,who,report) then raise exception 'Confirm current reports only'; end if;
    for slot in select value from jsonb_array_elements(candidate->'meetings') loop
      insert into chief_private.meetings as m(company_id,manager_id,report_id,external_event_id,series_id,origin,starts_at,ends_at)
        values(target,who,report,slot->>'id',slot->>'series','calendar',(slot->>'start')::timestamptz,(slot->>'end')::timestamptz)
        on conflict(company_id,manager_id,origin,external_event_id) do update set
          starts_at=excluded.starts_at,ends_at=excluded.ends_at,cancelled=false,
          brief_sent_at=case when m.starts_at=excluded.starts_at then m.brief_sent_at end where m.report_id=report;
    end loop;
    matched:=matched+1;
  end loop;
  if matched<>jsonb_array_length(selection) then raise exception 'Choose current calendar candidates'; end if;
  delete from chief_private.calendar_batches where id=b.id;
  return to_jsonb(matched);
end $$;
revoke all on function public.calendar_review(uuid,uuid,uuid,uuid,jsonb) from public,anon,authenticated;
grant execute on function public.calendar_review(uuid,uuid,uuid,uuid,jsonb) to service_role;
