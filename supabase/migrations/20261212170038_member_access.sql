-- Suspension preserves the private snapshot. The owner receives identity and
-- access state only, never a member's dashboard, notes, activity or Slack ID.
alter table public.manager_spaces add column suspended boolean not null default false;
create policy active_member on public.manager_spaces as restrictive for select to authenticated
 using (not suspended);
create policy active_inbox on public.slack_inbox as restrictive for all to authenticated
 using (exists(select from public.manager_spaces s where s.company_id=slack_inbox.company_id and s.manager_id=auth.uid()));
create policy active_link on public.slack_links as restrictive for all to authenticated
 using (exists(select from public.manager_spaces s where s.company_id=slack_links.company_id and s.manager_id=auth.uid()));

alter table chief_private.admin_events
  drop constraint admin_events_kind_check,
  add constraint admin_events_kind_check check(kind in (
    'connected','disconnect_requested','disconnected','invite_issued','invite_cancelled','access_paused','access_restored'));

create function public.company_access(target uuid)
returns table(member uuid,display_name text,paused boolean)
language plpgsql stable security definer set search_path='' as $$
begin
  perform chief_private.require_session();
  return query select s.manager_id,s.display_name,s.suspended
    from public.manager_spaces s join public.companies c on c.id=s.company_id
    where c.id=target and c.owner_id=auth.uid() and s.manager_id<>c.owner_id
    order by s.display_name,s.manager_id;
end $$;

create function public.change_access(target uuid,member uuid,paused boolean)
returns boolean language plpgsql security definer set search_path='' as $$
begin
  perform chief_private.require_session();
  update public.manager_spaces s set suspended=paused
    from public.companies c where c.id=target and c.id=s.company_id and c.owner_id=auth.uid()
    and member<>c.owner_id and s.manager_id=member and s.suspended<>paused;
  if not found then return false; end if;
  if paused then
    delete from public.slack_links where company_id=target and manager_id=member;
  end if;
  insert into chief_private.admin_events(company,kind)
    values(target,case when paused then 'access_paused' else 'access_restored' end);
  return true;
end $$;
revoke all on function public.company_access(uuid),public.change_access(uuid,uuid,boolean) from public,anon;
grant execute on function public.company_access(uuid),public.change_access(uuid,uuid,boolean) to authenticated;

create or replace function public.save_dashboard(target uuid,expected bigint,payload jsonb)
returns bigint language plpgsql security definer set search_path='' as $$
begin
  perform chief_private.require_session();
  perform 1 from public.manager_spaces where company_id=target and manager_id=auth.uid() and not suspended for update;
  if not found then raise exception 'Workspace changed or access revoked'; end if;
  return chief_private.save_dashboard(target,expected,payload);
end $$;
create or replace function public.start_slack_link(target uuid)
returns uuid language plpgsql security definer set search_path='' as $$
begin
  perform chief_private.require_session();
  perform 1 from public.manager_spaces where company_id=target and manager_id=auth.uid() and not suspended for share;
  if not found then raise exception 'Installation required'; end if;
  return chief_private.start_slack_link(target);
end $$;
create or replace function public.install_status(target uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  perform chief_private.require_session();
  if not exists(select from public.manager_spaces where company_id=target and manager_id=auth.uid() and not suspended)
    then return null; end if;
  return chief_private.install_status(target);
end $$;
create or replace function public.cancel_invite(target uuid,recipient text,expires timestamptz)
returns boolean language plpgsql security definer set search_path='' as $$
begin
  perform chief_private.require_session();
  delete from public.company_invites i using public.companies c
    where c.id=target and c.owner_id=auth.uid() and i.company_id=c.id
      and i.email=recipient and i.expires_at=expires and i.expires_at>now();
  if not found then return false; end if;
  insert into chief_private.admin_events(company,kind) values(target,'invite_cancelled');
  return true;
end $$;
