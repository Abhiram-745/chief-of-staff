-- Commit the event and the privileged change in the same transaction.
create table chief_private.admin_events (
  company uuid not null references public.companies(id) on delete cascade,
  kind text not null check(kind in ('connected','disconnect_requested','disconnected','invite_issued')),
  occurred_at timestamptz not null default clock_timestamp()
);
create index admin_events_recent on chief_private.admin_events(company,occurred_at desc);
alter table chief_private.admin_events enable row level security;
revoke all on chief_private.admin_events from public,anon,authenticated,service_role;

create function chief_private.record_admin_event()
returns trigger language plpgsql security definer set search_path='' as $$
declare target uuid; event_kind text;
begin
  if tg_table_name='company_invites' then
    target:=new.company_id;
    event_kind:='invite_issued';
  elsif tg_op='DELETE' then
    target:=old.company;
    event_kind:='disconnected';
  elsif tg_op='INSERT' then
    target:=new.company;
    event_kind:='connected';
  else
    if old.revoking or not new.revoking then return null; end if;
    target:=new.company;
    event_kind:='disconnect_requested';
  end if;
  -- A cascading company deletion must not recreate events.
  insert into chief_private.admin_events(company,kind)
    select id,event_kind from public.companies where id=target;
  return null;
end $$;
revoke execute on function chief_private.record_admin_event() from public,anon,authenticated,service_role;

create trigger audit_connection after insert or update of revoking or delete on chief_private.installs
  for each row execute function chief_private.record_admin_event();
create trigger audit_invitation after insert or update on public.company_invites
  for each row execute function chief_private.record_admin_event();

create function public.admin_activity(target uuid)
returns table(kind text, occurred_at timestamptz)
language sql stable security definer set search_path='' as $$
  select e.kind,e.occurred_at from chief_private.admin_events e
    join public.companies c on c.id=e.company
    where e.company=target and c.owner_id=auth.uid()
    order by e.occurred_at desc limit 15
$$;
revoke execute on function public.admin_activity(uuid) from public,anon;
grant execute on function public.admin_activity(uuid) to authenticated;
