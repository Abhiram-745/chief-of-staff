-- A queue message is a pointer, never a Slack body, credential or session.
-- The operator must have enabled pgmq. No timer, grant or tenant is activated.
select pgmq.create('performance_slack');
select pgmq.create('performance_work');
alter table chief_private.installs add column grant_id uuid not null default gen_random_uuid() unique;

create table chief_private.performance_jobs(
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies on delete cascade,
  manager_id uuid, binding uuid, grant_id uuid,
  lane text not null check(lane in ('slack','work')),
  kind text not null, details jsonb not null,
  created_at timestamptz not null default clock_timestamp(),
  expires_at timestamptz not null,
  lease uuid, lease_until timestamptz, message_id bigint,
  attempts integer not null default 0,
  state text not null default 'queued' check(state in ('queued','running','sending','done','cancelled','failed','unknown')),
  foreign key(company_id,manager_id) references public.manager_spaces on delete cascade
);
create index performance_manager on chief_private.performance_jobs(company_id,manager_id,created_at);
create index performance_expiry on chief_private.performance_jobs(expires_at);
create unique index performance_lease on chief_private.performance_jobs(lease) where lease is not null;
alter table chief_private.performance_jobs enable row level security;
revoke all on chief_private.performance_jobs from public,anon,authenticated,service_role;

create function chief_private.enqueue(tenant uuid, manager uuid, link_id uuid, installation uuid,
  lane text, kind text, details jsonb, lifetime interval)
returns uuid language plpgsql set search_path='' as $$
declare job_id uuid;
begin
  insert into chief_private.performance_jobs(company_id,manager_id,binding,grant_id,lane,kind,details,expires_at)
    values(tenant,manager,link_id,installation,lane,kind,details,clock_timestamp()+lifetime)
    returning id into job_id;
  perform pgmq.send('performance_'||lane,jsonb_build_object('id',job_id));
  return job_id;
end $$;
revoke all on function chief_private.enqueue(uuid,uuid,uuid,uuid,text,text,jsonb,interval) from public,anon,authenticated,service_role;

-- One write before ack. A real install is looked up by team, never by an
-- application-wide workspace constant. Uninstall/reinstall invalidates leases.
create function public.slack_enqueue(workspace text,sender text,receipt text,kind text,details jsonb)
returns boolean language plpgsql security definer set search_path='' as $$
declare i chief_private.installs; route jsonb;
begin
  if (receipt ~ '^[A-Za-z0-9]{1,80}$' and kind in ('home','welcome','menu','save','agent','stop','pair','metadata')
    and jsonb_typeof(details)='object' and octet_length(details::text)<=16000) is not true then return false; end if;
  select a.* into i from chief_private.installs a join chief_private.pilot p on a.company=p.company
    and a.team=p.allowed_team where a.team=workspace and not a.revoking for share of a,p;
  if not found then return null; end if;
  if not public.claim_slack_event('agent:'||workspace||':'||receipt) then return false; end if;
  if kind='metadata' then return false; end if;
  route:=public.pilot_route(workspace,sender);
  if route is null then return false; end if;
  if kind='stop' then
    update chief_private.performance_jobs j set state='cancelled',details='{}'
    where j.company_id=i.company and j.grant_id=i.grant_id and j.lane='slack' and j.kind='agent'
      and j.state in ('queued','running','sending')
      and j.details->>'actor'=sender and j.details->>'channel'=slack_enqueue.details->>'channel'
      and j.details->>'thread'=slack_enqueue.details->>'thread';
  end if;
  if (route->>'binding') is null and kind in ('agent','save') then
    kind:='menu'; details:=jsonb_build_object('channel',details->>'channel');
  end if;
  if (select count(*) from chief_private.performance_jobs j where j.company_id=i.company and j.lane='slack'
      and j.details->>'actor'=sender and j.created_at>clock_timestamp()-interval '1 minute'
      and j.state in ('queued','running'))>=20 and kind<>'stop' then return false; end if;
  perform chief_private.enqueue(i.company,(route->>'manager')::uuid,(route->>'binding')::uuid,i.grant_id,'slack',
    kind,details||jsonb_build_object('team',workspace,'actor',sender,'receipt',receipt),interval '5 minutes');
  return true;
end $$;
revoke all on function public.slack_enqueue(text,text,text,text,jsonb) from public,anon,authenticated;
grant execute on function public.slack_enqueue(text,text,text,text,jsonb) to service_role;

-- Fresh leases are unguessable and exclusive. After beginning an outbound
-- message, an inconclusive result is quarantined, never posted a second time.
create function public.performance_queue(lane_name text, operation text, ticket uuid default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare q text:='performance_'||lane_name; m record; j chief_private.performance_jobs; fresh boolean;
begin
  if lane_name not in ('slack','work') or lane_name is null then return null; end if;
  if operation='claim' then
    select * into m from pgmq.read(q,90,1);
    if not found then return null; end if;
    select * into j from chief_private.performance_jobs where id=(m.message->>'id')::uuid and lane=lane_name for update;
    if not found then perform pgmq.delete(q,m.msg_id); return '{"skip":true}'; end if;
  else
    select * into j from chief_private.performance_jobs where lease=ticket and lane=lane_name for update;
    if not found or j.lease_until<=clock_timestamp() then return null; end if;
  end if;
  fresh:=j.expires_at>clock_timestamp()
    and (j.grant_id is null or exists(select from chief_private.installs i join chief_private.pilot p
      on i.company=p.company and i.team=p.allowed_team where i.company=j.company_id and i.grant_id=j.grant_id and not i.revoking))
    and (j.manager_id is null or chief_private.pilot_member(j.company_id,j.manager_id,j.binding));
  if operation='claim' then
    if not fresh or j.attempts>=3 or j.state not in ('queued','running') then
      update chief_private.performance_jobs set details='{}',lease=null,lease_until=null,state=case
        when state='sending' then 'unknown' when state in ('queued','running') then case when fresh then 'failed' else 'cancelled' end
        else state end where id=j.id;
      perform pgmq.delete(q,m.msg_id);
      return '{"skip":true}';
    end if;
    update chief_private.performance_jobs set state='running',attempts=attempts+1,lease=gen_random_uuid(),
      message_id=m.msg_id,lease_until=clock_timestamp()+interval '85 seconds' where id=j.id returning * into j;
    return jsonb_build_object('ticket',j.lease,'id',j.id,'company',j.company_id,'manager',j.manager_id,
      'binding',j.binding,'kind',j.kind,'data',j.details,'attempt',j.attempts);
  end if;
  if operation='active' then return to_jsonb(fresh and j.state in ('running','sending')); end if;
  if operation='sending' and fresh and j.state='running' then
    update chief_private.performance_jobs set state='sending' where id=j.id;
    return 'true';
  end if;
  if operation not in ('done','failed','retry','unknown','cancelled') or operation is null then return null; end if;
  if operation='retry' and j.state='running' and j.attempts<3 and fresh then
    update chief_private.performance_jobs set state='queued',lease=null,lease_until=null where id=j.id;
    return 'true'; -- hidden until pgmq visibility timeout
  end if;
  perform pgmq.delete(q,j.message_id);
  update chief_private.performance_jobs set state=case when state='cancelled' then state
    when operation='retry' and state='sending' then 'unknown' when operation='retry' then 'failed' else operation end,
    details='{}', lease=null,lease_until=null where id=j.id;
  return 'true';
end $$;
revoke all on function public.performance_queue(text,text,uuid) from public,anon,authenticated;
grant execute on function public.performance_queue(text,text,uuid) to service_role;

-- Opaque, single-use DM button. The signed click must be by the same Slack
-- actor, with the same verified email as a confirmed active company member.
create table chief_private.slack_pairing(
  company_id uuid not null references public.companies on delete cascade,
  grant_id uuid not null references chief_private.installs(grant_id) on delete cascade,
  actor text not null, fingerprint bytea not null, expires_at timestamptz not null,
  primary key(company_id,actor)
);
create index pairing_grant on chief_private.slack_pairing(grant_id);
alter table chief_private.slack_pairing enable row level security;
revoke all on chief_private.slack_pairing from public,anon,authenticated,service_role;

create function public.agent_pair(workspace text,sender text,operation text,challenge uuid,verified_email text default null)
returns boolean language plpgsql security definer set search_path='' as $$
declare i chief_private.installs; who uuid; fp bytea:=sha256(convert_to(challenge::text,'UTF8'));
begin
  if (sender ~ '^U[A-Z0-9]{1,31}$' and challenge is not null) is not true then return false; end if;
  select a.* into i from chief_private.installs a join chief_private.pilot p on p.company=a.company and p.allowed_team=a.team
    where a.team=workspace and not a.revoking for share of a;
  if not found or exists(select from public.slack_links where team=workspace and actor=sender) then return false; end if;
  if operation='issue' then
    insert into chief_private.slack_pairing values(i.company,i.grant_id,sender,fp,clock_timestamp()+interval '5 minutes')
      on conflict(company_id,actor) do update set fingerprint=excluded.fingerprint,
        grant_id=excluded.grant_id,expires_at=excluded.expires_at;
    return true;
  end if;
  if operation is distinct from 'redeem' then return false; end if;
  delete from chief_private.slack_pairing where grant_id=i.grant_id and actor=sender and fingerprint=fp
    and expires_at>clock_timestamp();
  if not found or length(verified_email) not between 3 and 254 then return false; end if;
  select s.manager_id into who from public.manager_spaces s join auth.users u on u.id=s.manager_id
    where s.company_id=i.company and not s.suspended and u.email_confirmed_at is not null
      and lower(u.email)=lower(verified_email) for share of s,u;
  if who is null or not chief_private.pilot_member(i.company,who,null) then return false; end if;
  insert into public.slack_links(company_id,manager_id,team,actor) values(i.company,who,workspace,sender)
    on conflict(company_id,manager_id) do update set team=workspace,actor=sender,code=null,expires_at=null,binding=gen_random_uuid()
      where public.slack_links.actor is null;
  return found;
exception when unique_violation then return false;
end $$;
revoke all on function public.agent_pair(text,text,text,uuid,text) from public,anon,authenticated;
grant execute on function public.agent_pair(text,text,text,uuid,text) to service_role;

-- Refreshing Messages should never add a new welcome DM every time.
alter table public.slack_links add column welcomed_at timestamptz;
create function public.first_agent_welcome(workspace text,sender text,link_id uuid)
returns boolean language plpgsql security definer set search_path='' as $$
begin
  update public.slack_links set welcomed_at=clock_timestamp()
    where team=workspace and actor=sender and binding=link_id and welcomed_at is null
      and chief_private.pilot_member(company_id,manager_id,binding);
  return found;
end $$;
revoke all on function public.first_agent_welcome(text,text,uuid) from public,anon,authenticated;
grant execute on function public.first_agent_welcome(text,text,uuid) to service_role;
