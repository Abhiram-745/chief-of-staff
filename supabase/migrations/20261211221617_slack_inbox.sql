create table public.slack_links (
  company_id uuid not null,
  manager_id uuid not null,
  team text,
  actor text,
  code uuid unique,
  expires_at timestamptz,
  primary key(company_id,manager_id),
  unique(team,actor),
  foreign key(company_id,manager_id) references public.manager_spaces on delete cascade
);
create table public.slack_inbox (
  id uuid primary key default gen_random_uuid(),
  company_id uuid not null,
  manager_id uuid not null,
  excerpt text not null check(length(excerpt) between 1 and 1200),
  created_at timestamptz not null default now(),
  foreign key(company_id,manager_id) references public.manager_spaces on delete cascade
);
alter table public.slack_links enable row level security;
alter table public.slack_inbox enable row level security;
revoke all on public.slack_links, public.slack_inbox from public,anon,authenticated;
grant select(company_id,manager_id,actor),delete on public.slack_links to authenticated;
grant select,delete on public.slack_inbox to authenticated;
create policy own_link on public.slack_links for all to authenticated using(manager_id=(select auth.uid()));
create policy own_inbox on public.slack_inbox for all to authenticated using(manager_id=(select auth.uid()));

create function public.start_slack_link(target uuid)
returns uuid language plpgsql security definer set search_path='' as $$
declare result uuid := gen_random_uuid();
begin
  insert into public.slack_links(company_id,manager_id,code,expires_at)
    values(target,auth.uid(),result,now()+interval '10 minutes')
    on conflict(company_id,manager_id) do update set code=result,expires_at=excluded.expires_at
    where public.slack_links.actor is null;
  if not found then raise exception 'Already linked'; end if;
  return result;
end $$;

create function public.slack_command(workspace text, sender text, operation text, content text)
returns boolean language plpgsql security definer set search_path='' as $$
begin
  if operation='link' then
    update public.slack_links set team=workspace,actor=sender,code=null,expires_at=null
      where code=content::uuid and expires_at>now() and actor is null;
  elsif operation='save' then
    insert into public.slack_inbox(company_id,manager_id,excerpt)
      select company_id,manager_id,content from public.slack_links
      where team=workspace and actor=sender;
  else return false;
  end if;
  return found;
exception when unique_violation or invalid_text_representation then return false;
end $$;
revoke execute on function public.start_slack_link(uuid),public.slack_command(text,text,text,text) from public,anon,authenticated;
grant execute on function public.start_slack_link(uuid) to authenticated;
grant execute on function public.slack_command(text,text,text,text) to service_role;
