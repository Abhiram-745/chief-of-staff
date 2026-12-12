create schema if not exists chief_private;
revoke all on schema chief_private from public, anon, authenticated;

create table chief_private.installs (
  company uuid primary key references public.companies on delete cascade,
  team text unique not null check(team ~ '^T[A-Z0-9]+$'),
  bot text not null,
  sealed text not null,
  installed timestamptz not null default clock_timestamp(),
  revoking boolean not null default false
);
create table chief_private.oauth (
  company uuid primary key references public.companies on delete cascade,
  admin uuid not null references auth.users on delete cascade,
  digest text not null unique,
  consumed boolean not null default false,
  expires timestamptz not null default now()+interval '5 minutes'
);
alter table chief_private.installs enable row level security;
alter table chief_private.oauth enable row level security;

-- Old single-workspace pairings have no verified installation. Keep existing inbox items.
-- Adding the validated constraint fails safely if any legacy pairing still needs review.
alter table public.slack_links add constraint linked_install foreign key(company_id)
  references chief_private.installs(company) on delete cascade;

create function public.install_status(target uuid)
returns jsonb language sql stable security definer set search_path='' as $$
  select jsonb_build_object('team',team,'revoking',revoking)
  from chief_private.installs where company=target and exists (
    select 1 from public.manager_spaces where company_id=target and manager_id=auth.uid()
  )
$$;
revoke execute on function public.install_status(uuid) from public,anon;
grant execute on function public.install_status(uuid) to authenticated;

-- Only the edge service can enter this function. The actor comes from Auth's verified user.
create function public.manage_install(action text, actor uuid, target uuid, nonce text default null,
  workspace text default null, bot_id text default null, ciphertext text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare current_install chief_private.installs;
begin
  perform 1 from public.companies where id=target and owner_id=actor for update;
  if not found then return null; end if;
  if action='start' and not exists(select from chief_private.installs where company=target) then
    insert into chief_private.oauth(company,admin,digest) values(target,actor,nonce)
    on conflict(company) do update set digest=excluded.digest,expires=excluded.expires,admin=excluded.admin,consumed=false;
    return 'true';
  elsif action='consume' then
    update chief_private.oauth set consumed=true where company=target and admin=actor and digest=nonce and expires>now() and not consumed;
    return to_jsonb(found);
  elsif action='install' then
    delete from chief_private.oauth where company=target and admin=actor and digest=nonce and expires>now() and consumed;
    if not found then return 'false'; end if;
    insert into chief_private.installs(company,team,bot,sealed) values(target,workspace,bot_id,ciphertext)
      on conflict do nothing;
    return to_jsonb(found);
  elsif action='disconnect' then
    delete from chief_private.oauth where company=target;
    update chief_private.installs set revoking=true where company=target returning * into current_install;
    delete from public.slack_links where company_id=target;
    if current_install.company is not null then return to_jsonb(current_install); end if;
  end if;
  return null;
end $$;

create function public.slack_route(workspace text, sender text, allow_link boolean)
returns jsonb language sql stable security definer set search_path='' as $$
 select to_jsonb(i) from chief_private.installs i
 where team=workspace and not revoking and (allow_link or exists (
   select 1 from public.slack_links l where l.company_id=i.company and l.team=i.team and l.actor=sender
 ))
$$;

create function public.retire_install(workspace text, receipt text, event_time bigint, bot_ids text[], expected text)
returns boolean language plpgsql security definer set search_path='' as $$
begin
  if not public.claim_slack_event(receipt) then return false; end if;
  delete from chief_private.installs where team=workspace
    and (expected is null or sealed=expected)
    and (bot_ids is null or bot=any(bot_ids))
    and (event_time is null or floor(extract(epoch from installed))<=event_time);
  return found;
end $$;

create or replace function public.start_slack_link(target uuid)
returns uuid language plpgsql security definer set search_path='' as $$
declare result uuid:=gen_random_uuid();
begin
  perform 1 from chief_private.installs where company=target and not revoking
    and exists(select from public.manager_spaces where company_id=target and manager_id=auth.uid()) for share;
  if not found then raise exception 'Installation required'; end if;
  insert into public.slack_links(company_id,manager_id,code,expires_at)
    values(target,auth.uid(),result,now()+interval '10 minutes')
    on conflict(company_id,manager_id) do update set code=result,expires_at=excluded.expires_at
    where public.slack_links.actor is null;
  if not found then raise exception 'Already linked'; end if;
  return result;
end $$;

create or replace function public.slack_command(workspace text,sender text,operation text,content text)
returns boolean language plpgsql security definer set search_path='' as $$
declare target uuid;
begin
  select company into target from chief_private.installs where team=workspace and not revoking for share;
  if target is null then return false; end if;
  if operation='link' then
    update public.slack_links set team=workspace,actor=sender,code=null,expires_at=null
      where company_id=target and code=content::uuid and expires_at>now() and actor is null;
  elsif operation='save' then
    insert into public.slack_inbox(company_id,manager_id,excerpt)
      select company_id,manager_id,content from public.slack_links
      where company_id=target and team=workspace and actor=sender;
  else return false;
  end if;
  return found;
exception when unique_violation or invalid_text_representation then return false;
end $$;

revoke execute on function public.manage_install(text,uuid,uuid,text,text,text,text),
 public.slack_route(text,text,boolean),public.retire_install(text,text,bigint,text[],text)
 from public,anon,authenticated;
grant execute on function public.manage_install(text,uuid,uuid,text,text,text,text),
 public.slack_route(text,text,boolean),public.retire_install(text,text,bigint,text[],text)
 to service_role;

-- Bound new writes, without changing earlier snapshots.
alter table public.manager_spaces add constraint dashboard_size
  check(octet_length(dashboard::text)<=1048576) not valid;
alter table public.company_invites add constraint recipient_format
  check(length(email)<=254 and email ~ '^[^[:space:]@]+@[^[:space:]@]+[.][^[:space:]@]+$') not valid;
