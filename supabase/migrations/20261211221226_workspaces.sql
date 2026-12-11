create table public.companies (
  id uuid primary key default gen_random_uuid(),
  name text not null check(length(trim(name)) between 1 and 100),
  owner_id uuid not null references auth.users on delete cascade
);

-- A membership also owns the manager's private dashboard snapshot.
create table public.manager_spaces (
  company_id uuid references public.companies on delete cascade,
  manager_id uuid references auth.users on delete cascade,
  display_name text not null check(length(trim(display_name)) between 1 and 100),
  revision bigint not null default 0,
  dashboard jsonb not null default '{"people":[],"tasks":[],"meetings":[]}',
  primary key(company_id, manager_id),
  check (jsonb_typeof(dashboard) = 'object' and dashboard ?& array['people','tasks','meetings']
    and jsonb_typeof(dashboard->'people')='array'
    and jsonb_typeof(dashboard->'tasks')='array'
    and jsonb_typeof(dashboard->'meetings')='array')
);
create index manager_spaces_user on public.manager_spaces(manager_id);

create table public.company_invites (
  code uuid primary key default gen_random_uuid(),
  company_id uuid not null references public.companies on delete cascade,
  email text not null,
  expires_at timestamptz not null default now()+interval '48 hours',
  unique(company_id,email)
);
alter table public.companies enable row level security;
alter table public.manager_spaces enable row level security;
alter table public.company_invites enable row level security;
revoke all on public.companies, public.manager_spaces, public.company_invites from public, anon, authenticated;
grant select on public.companies, public.manager_spaces to authenticated;
create policy own_space on public.manager_spaces for select to authenticated using (manager_id=(select auth.uid()));
create policy member_company on public.companies for select to authenticated
  using (exists(select 1 from public.manager_spaces s where s.company_id=companies.id and s.manager_id=(select auth.uid())));

create function public.join_company(manager_name text, company_name text, invitation uuid default null)
returns uuid language plpgsql security definer set search_path='' as $$
declare target uuid;
begin
  if auth.uid() is null then raise exception 'Sign in required'; end if;
  if invitation is null then
    insert into public.companies(name,owner_id) values(trim(company_name),auth.uid()) returning id into target;
  else
    delete from public.company_invites where code=invitation and expires_at>now()
      and email=(select lower(email) from auth.users where id=auth.uid() and email_confirmed_at is not null)
      returning company_id into target;
    if target is null then raise exception 'Invalid or expired invitation'; end if;
  end if;
  insert into public.manager_spaces(company_id,manager_id,display_name) values(target,auth.uid(),trim(manager_name));
  return target;
end $$;

create function public.invite_manager(target uuid, recipient text)
returns uuid language plpgsql security definer set search_path='' as $$
declare result uuid;
begin
  if not exists(select 1 from public.companies where id=target and owner_id=auth.uid()) then raise exception 'Owner required'; end if;
  insert into public.company_invites(company_id,email) values(target,lower(trim(recipient)))
    on conflict(company_id,email) do update set code=gen_random_uuid(),expires_at=now()+interval '48 hours'
    returning code into result;
  return result;
end $$;

create function public.save_dashboard(target uuid, expected bigint, payload jsonb)
returns bigint language plpgsql security definer set search_path='' as $$
declare result bigint;
begin
  update public.manager_spaces set dashboard=payload,revision=revision+1
    where company_id=target and manager_id=auth.uid() and revision=expected returning revision into result;
  if result is null then raise exception 'Workspace changed or access revoked'; end if;
  return result;
end $$;
revoke execute on function public.join_company(text,text,uuid), public.invite_manager(uuid,text), public.save_dashboard(uuid,bigint,jsonb) from public,anon;
grant execute on function public.join_company(text,text,uuid), public.invite_manager(uuid,text), public.save_dashboard(uuid,bigint,jsonb) to authenticated;
