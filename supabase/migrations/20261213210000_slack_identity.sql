-- A Slack member of the installed, approved workspace gets a private manager
-- account from their Slack user id. A confirmed Slack email links an existing
-- member of this company only. It never creates a login under that address
-- and never attaches someone to another company. Suspension keeps the actor
-- out until the owner restores that membership.

create table chief_private.slack_revoked (
  company_id uuid not null references public.companies on delete cascade,
  manager_id uuid not null,
  actor text not null check(actor ~ '^U[A-Z0-9]{0,31}$'),
  primary key (company_id, actor)
);
alter table chief_private.slack_revoked enable row level security;
revoke all on chief_private.slack_revoked from public, anon, authenticated, service_role;

-- GoTrue's auth.users columns differ from the local test catalog. Insert only
-- columns that exist, and never a password a person could sign in with.
create function chief_private.insert_slack_identity(who uuid, mail text, meta jsonb)
returns void language plpgsql security definer set search_path='' as $$
declare
  columns text := 'id, email, email_confirmed_at';
  values text := quote_literal(who) || ',' || quote_literal(mail) || ',clock_timestamp()';
  col text;
  extras text[] := array['confirmation_token','recovery_token','email_change_token_new','email_change','email_change_token_current','phone_change','phone_change_token','reauthentication_token'];
begin
  if exists (select 1 from information_schema.columns where table_schema='auth' and table_name='users' and column_name='raw_app_meta_data') then
    columns := columns || ', raw_app_meta_data';
    values := values || ',' || quote_literal(meta::text) || '::jsonb';
  end if;
  if exists (select 1 from information_schema.columns where table_schema='auth' and table_name='users' and column_name='encrypted_password') then
    columns := columns || ', encrypted_password';
    values := values || ',' || quote_literal('!' || gen_random_uuid()::text);
  end if;
  if exists (select 1 from information_schema.columns where table_schema='auth' and table_name='users' and column_name='aud') then
    columns := columns || ', aud';
    values := values || ',' || quote_literal('authenticated');
  end if;
  if exists (select 1 from information_schema.columns where table_schema='auth' and table_name='users' and column_name='role') then
    columns := columns || ', role';
    values := values || ',' || quote_literal('authenticated');
  end if;
  if exists (select 1 from information_schema.columns where table_schema='auth' and table_name='users' and column_name='instance_id') then
    columns := columns || ', instance_id';
    values := values || ',' || quote_literal('00000000-0000-0000-0000-000000000000') || '::uuid';
  end if;
  if exists (select 1 from information_schema.columns where table_schema='auth' and table_name='users' and column_name='created_at') then
    columns := columns || ', created_at';
    values := values || ',clock_timestamp()';
  end if;
  if exists (select 1 from information_schema.columns where table_schema='auth' and table_name='users' and column_name='updated_at') then
    columns := columns || ', updated_at';
    values := values || ',clock_timestamp()';
  end if;
  foreach col in array extras loop
    if exists (select 1 from information_schema.columns where table_schema='auth' and table_name='users' and column_name=col) then
      columns := columns || ', ' || quote_ident(col);
      values := values || ',' || quote_literal('');
    end if;
  end loop;
  execute 'insert into auth.users (' || columns || ') values (' || values || ')';
end $$;
revoke all on function chief_private.insert_slack_identity(uuid,text,jsonb) from public, anon, authenticated, service_role;

create function public.agent_provision(workspace text, sender text, display_name text, verified_email text default null)
returns uuid language plpgsql security definer set search_path='' as $$
declare
  i chief_private.installs;
  who uuid;
  binding uuid;
  mail text;
  label text;
  synthetic text;
  meta jsonb;
  matches bigint;
begin
  if sender !~ '^U[A-Z0-9]{1,31}$' or workspace is null then return null; end if;
  select a.* into i from chief_private.installs a
    join chief_private.pilot p on p.company=a.company and p.allowed_team=a.team
    where a.team=workspace and not a.revoking
    for update of a;
  if not found then return null; end if;
  if exists(select from chief_private.slack_revoked where company_id=i.company and actor=sender) then
    return null;
  end if;
  select l.binding into binding from public.slack_links l
    where l.team=workspace and l.actor=sender and l.company_id=i.company
      and chief_private.pilot_member(i.company, l.manager_id, l.binding);
  if found then return binding; end if;
  if exists(select from public.slack_links where team=workspace and actor=sender) then return null; end if;

  mail := nullif(lower(btrim(verified_email)), '');
  if mail is null or length(mail) not between 3 and 254 or mail !~ '^[^@[:space:]]+@[^@[:space:]]+$' then
    mail := null;
  end if;
  if mail is not null and exists(
    select from public.manager_spaces s join auth.users u on u.id=s.manager_id
    where s.company_id=i.company and s.suspended and u.email_confirmed_at is not null and lower(u.email)=mail
  ) then return null; end if;

  if mail is not null then
    select count(*) into matches from public.manager_spaces s join auth.users u on u.id=s.manager_id
      where s.company_id=i.company and not s.suspended and u.email_confirmed_at is not null and lower(u.email)=mail;
    if matches=1 then
      select s.manager_id into strict who from public.manager_spaces s join auth.users u on u.id=s.manager_id
        where s.company_id=i.company and not s.suspended and u.email_confirmed_at is not null and lower(u.email)=mail
        for update of s;
      update public.slack_links set team=workspace, actor=sender, code=null, expires_at=null, binding=gen_random_uuid()
        where company_id=i.company and manager_id=who and actor is null
        returning public.slack_links.binding into binding;
      if found then return binding; end if;
      if not exists(select from public.slack_links where company_id=i.company and manager_id=who) then
        insert into public.slack_links(company_id, manager_id, team, actor)
          values(i.company, who, workspace, sender)
          returning public.slack_links.binding into binding;
        return binding;
      end if;
    end if;
  end if;

  label := btrim(regexp_replace(coalesce(display_name, ''), '[[:cntrl:]]', '', 'g'));
  label := left(label, 100);
  if length(label) < 1 then label := 'Manager'; end if;
  synthetic := lower(sender) || '.' || lower(workspace) || '@identity.invalid';
  if exists(select from auth.users u join public.manager_spaces s on s.manager_id=u.id
    where lower(u.email)=synthetic and s.company_id<>i.company) then return null; end if;
  select id into who from auth.users where lower(email)=synthetic;
  if who is null then
    who := gen_random_uuid();
    meta := jsonb_build_object('chief_slack', jsonb_build_object('team', workspace, 'actor', sender));
    perform chief_private.insert_slack_identity(who, synthetic, meta);
  end if;
  insert into public.manager_spaces(company_id, manager_id, display_name)
    values(i.company, who, label)
    on conflict (company_id, manager_id) do nothing;
  if not chief_private.pilot_member(i.company, who, null) then return null; end if;
  insert into public.slack_links(company_id, manager_id, team, actor)
    values(i.company, who, workspace, sender)
    on conflict (team, actor) do nothing
    returning public.slack_links.binding into binding;
  if binding is null then
    select l.binding into binding from public.slack_links l
      where l.team=workspace and l.actor=sender and l.company_id=i.company
        and chief_private.pilot_member(i.company, l.manager_id, l.binding);
  end if;
  return binding;
exception when unique_violation then
  select l.binding into binding from public.slack_links l
    where l.team=workspace and l.actor=sender and l.company_id=i.company
      and chief_private.pilot_member(i.company, l.manager_id, l.binding);
  return binding;
end $$;
revoke all on function public.agent_provision(text,text,text,text) from public, anon, authenticated;
grant execute on function public.agent_provision(text,text,text,text) to service_role;

-- Retire the email challenge. A stale caller must not bind an account by address.
create or replace function public.agent_pair(workspace text, sender text, operation text, challenge uuid, verified_email text default null)
returns boolean language plpgsql security definer set search_path='' as $$
begin
  return false;
end $$;

-- Remember the Slack actor before the link row is removed, so suspension
-- cannot be skipped by opening a second account.
create or replace function public.change_access(target uuid, member uuid, paused boolean)
returns boolean language plpgsql security definer set search_path='' as $$
begin
  perform chief_private.require_session();
  update public.manager_spaces s set suspended=paused
    from public.companies c where c.id=target and c.id=s.company_id and c.owner_id=auth.uid()
    and member<>c.owner_id and s.manager_id=member and s.suspended<>paused;
  if not found then return false; end if;
  if paused then
    insert into chief_private.slack_revoked(company_id, manager_id, actor)
      select l.company_id, l.manager_id, l.actor from public.slack_links l
      where l.company_id=target and l.manager_id=member and l.actor is not null
      on conflict (company_id, actor) do update set manager_id=excluded.manager_id;
    delete from public.slack_links where company_id=target and manager_id=member;
  else
    delete from chief_private.slack_revoked where company_id=target and manager_id=member;
  end if;
  insert into chief_private.admin_events(company, kind)
    values(target, case when paused then 'access_paused' else 'access_restored' end);
  return true;
end $$;
