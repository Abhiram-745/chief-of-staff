-- Coalesce changes for one manager into a single replacement App Home view.
-- No Slack messages, bearer tokens, notes, or employee content in the outbox.
create table chief_private.home_refresh (
  company_id uuid not null,
  manager_id uuid not null,
  primary key(company_id,manager_id),
  foreign key(company_id,manager_id) references public.slack_links on delete cascade,
  available timestamptz not null default statement_timestamp(),
  attempts integer not null default 0,
  ticket uuid unique,
  expires timestamptz,
  consumed boolean not null default false
);
alter table chief_private.home_refresh enable row level security;
revoke all on chief_private.home_refresh from public,anon,authenticated,service_role;

create function chief_private.refresh_home() returns trigger
language plpgsql security definer set search_path='' as $$
begin
  insert into chief_private.home_refresh(company_id,manager_id)
    select l.company_id,l.manager_id from public.slack_links l
      join chief_private.pilot p on p.company=l.company_id
      where l.company_id=new.company_id and l.manager_id=new.manager_id
        and l.actor is not null and l.team=p.allowed_team
    on conflict(company_id,manager_id) do update set
      attempts=0,available=statement_timestamp(),ticket=null,expires=null,consumed=false;
  return null;
end $$;
create trigger coach_home after update of delivered_at,opened_at on chief_private.coach_deliveries
  for each row when (new.delivered_at is distinct from old.delivered_at or new.opened_at is distinct from old.opened_at)
  execute function chief_private.refresh_home();
create trigger dashboard_home after update of revision on public.manager_spaces
  for each row when (new.revision<>old.revision) execute function chief_private.refresh_home();

-- Only a privileged scheduler can issue a short-lived ticket. The HTTP call
-- wakes the Edge function. It gets no target, Slack actor, or message from HTTP.
create function chief_private.issue_home(as_of timestamptz)
returns setof uuid language sql set search_path='' as $$
  update chief_private.home_refresh j set ticket=gen_random_uuid(),consumed=false,
    expires=as_of+interval '45 seconds',available=as_of+interval '1 minute'*(2^j.attempts),
    attempts=j.attempts+1
  from (select q.company_id,q.manager_id from chief_private.home_refresh q
    join chief_private.pilot p on p.company=q.company_id
    join public.slack_links l using(company_id,manager_id)
    where q.available<=as_of and q.attempts<5 and chief_private.pilot_member(q.company_id,q.manager_id,l.binding)
    order by q.available limit 20 for update of q skip locked) due
  where j.company_id=due.company_id and j.manager_id=due.manager_id returning j.ticket
$$;

create function public.pilot_home_ticket(nonce uuid,acknowledge boolean default false)
returns jsonb language plpgsql security definer set search_path='' as $$
declare job chief_private.home_refresh; actor text; team_id text; route jsonb;
begin
  if acknowledge then
    delete from chief_private.home_refresh where ticket=nonce and consumed;
    return to_jsonb(found);
  end if;
  update chief_private.home_refresh set consumed=true
    where ticket=nonce and expires>clock_timestamp() and not consumed returning * into job;
  if not found then return null; end if;
  select l.actor,l.team into actor,team_id from public.slack_links l
    where l.company_id=job.company_id and l.manager_id=job.manager_id;
  if actor is null then return null; end if;
  route:=public.pilot_route(team_id,actor);
  if route->>'manager' is distinct from job.manager_id::text then return null; end if;
  return route||jsonb_build_object('actor',actor);
end $$;

-- pg_net is only needed when the operator enables the sandbox schedule.
-- A transient dispatch outage cannot roll back the private inbox transaction.
create function chief_private.pilot_tick()
returns integer language plpgsql set search_path='' as $$
declare target uuid; count_due integer; nonce uuid;
begin
  count_due:=0;
  for target in select company from chief_private.pilot loop
    count_due:=count_due+chief_private.deliver_due(statement_timestamp(),target);
  end loop;
  begin
    for nonce in select * from chief_private.issue_home(statement_timestamp()) loop
      perform net.http_post(
        url:='https://yqbpriwuamhopfjpanst.supabase.co/functions/v1/slack/home-sync',
        body:=jsonb_build_object('ticket',nonce),timeout_milliseconds:=12000);
    end loop;
  exception when others then
    raise warning 'App Home refresh unavailable. Check pg_net and the outbox.';
  end;
  return count_due;
end $$;

revoke all on function chief_private.refresh_home(),chief_private.issue_home(timestamptz),
 chief_private.pilot_tick() from public,anon,authenticated,service_role;
revoke all on function public.pilot_home_ticket(uuid,boolean) from public,anon,authenticated;
grant execute on function public.pilot_home_ticket(uuid,boolean) to service_role;
