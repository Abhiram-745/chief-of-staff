-- Require a confirmed user and a live session. An enrolled account must also
-- prove its second factor, including on sessions created before enrollment.
create function public.session_ready()
returns boolean language sql stable security definer set search_path='' as $$
  select exists (
    select from auth.sessions s join auth.users u on u.id=s.user_id
    where u.id=auth.uid() and u.email_confirmed_at is not null
      and s.id::text=auth.jwt()->>'session_id'
      and (s.not_after is null or s.not_after>now())
      and (auth.jwt()->>'aal'='aal2' or not exists (
        select from auth.mfa_factors f where f.user_id=u.id and f.status='verified'
      ))
  )
$$;
revoke all on function public.session_ready() from public,anon;
grant execute on function public.session_ready() to authenticated;

create policy verified_session on public.companies as restrictive for all to authenticated using ((select public.session_ready()));
create policy verified_session on public.manager_spaces as restrictive for all to authenticated using ((select public.session_ready()));
create policy verified_session on public.slack_links as restrictive for all to authenticated using ((select public.session_ready()));
create policy verified_session on public.slack_inbox as restrictive for all to authenticated using ((select public.session_ready()));

-- SECURITY DEFINER endpoints bypass RLS. Keep the original implementations
-- private, with a common authorization check before every browser entry point.
create function chief_private.require_session() returns void
language plpgsql security definer set search_path='' as $$
begin
  if not public.session_ready() then
    raise exception 'Session verification required' using errcode='42501';
  end if;
end $$;
alter function public.join_company(text,text,uuid) set schema chief_private;
alter function public.save_dashboard(uuid,bigint,jsonb) set schema chief_private;
alter function public.invite_manager(uuid,text) set schema chief_private;
alter function public.install_status(uuid) set schema chief_private;
alter function public.start_slack_link(uuid) set schema chief_private;
alter function public.admin_activity(uuid) set schema chief_private;
revoke all on function chief_private.require_session(),chief_private.join_company(text,text,uuid),
 chief_private.save_dashboard(uuid,bigint,jsonb),chief_private.invite_manager(uuid,text),
 chief_private.install_status(uuid),chief_private.start_slack_link(uuid),chief_private.admin_activity(uuid)
 from public,anon,authenticated;

create function public.join_company(manager_name text,company_name text,invitation uuid default null)
returns uuid language plpgsql security definer set search_path='' as $$
begin
  perform chief_private.require_session();
  return chief_private.join_company(manager_name,company_name,invitation);
end $$;
create function public.invite_manager(target uuid,recipient text)
returns uuid language plpgsql security definer set search_path='' as $$
begin
  perform chief_private.require_session();
  return chief_private.invite_manager(target,recipient);
end $$;
create function public.save_dashboard(target uuid,expected bigint,payload jsonb)
returns bigint language plpgsql security definer set search_path='' as $$
begin
  perform chief_private.require_session();
  return chief_private.save_dashboard(target,expected,payload);
end $$;
create function public.install_status(target uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  perform chief_private.require_session();
  return chief_private.install_status(target);
end $$;
create function public.start_slack_link(target uuid)
returns uuid language plpgsql security definer set search_path='' as $$
begin
  perform chief_private.require_session();
  return chief_private.start_slack_link(target);
end $$;
create function public.admin_activity(target uuid)
returns table(kind text,occurred_at timestamptz) language plpgsql stable security definer set search_path='' as $$
begin
  perform chief_private.require_session();
  return query select * from chief_private.admin_activity(target);
end $$;

create function public.pending_invites(target uuid)
returns table(recipient text,expires timestamptz) language plpgsql stable security definer set search_path='' as $$
begin
  perform chief_private.require_session();
  return query select i.email,i.expires_at from public.company_invites i
    join public.companies c on c.id=i.company_id
    where c.id=target and c.owner_id=auth.uid() and i.expires_at>now()
    order by i.expires_at;
end $$;
create function public.cancel_invite(target uuid,recipient text,expires timestamptz)
returns boolean language plpgsql security definer set search_path='' as $$
begin
  perform chief_private.require_session();
  delete from public.company_invites i using public.companies c
    where c.id=target and c.owner_id=auth.uid() and i.company_id=c.id
      and i.email=recipient and i.expires_at=expires and i.expires_at>now();
  return found;
end $$;

revoke all on function public.join_company(text,text,uuid),public.invite_manager(uuid,text),
 public.save_dashboard(uuid,bigint,jsonb),public.install_status(uuid),public.start_slack_link(uuid),
 public.admin_activity(uuid),public.pending_invites(uuid),public.cancel_invite(uuid,text,timestamptz)
 from public,anon;
grant execute on function public.join_company(text,text,uuid),public.invite_manager(uuid,text),
 public.save_dashboard(uuid,bigint,jsonb),public.install_status(uuid),public.start_slack_link(uuid),
 public.admin_activity(uuid),public.pending_invites(uuid),public.cancel_invite(uuid,text,timestamptz)
 to authenticated;
