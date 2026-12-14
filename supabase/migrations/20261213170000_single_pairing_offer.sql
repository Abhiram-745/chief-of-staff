-- A fresh pairing offer is skipped for 30 seconds, so one first visit posts one welcome.
create or replace function public.agent_pair(workspace text,sender text,operation text,challenge uuid,verified_email text default null)
returns boolean language plpgsql security definer set search_path='' as $$
declare i chief_private.installs; who uuid; fp bytea:=sha256(convert_to(challenge::text,'UTF8'));
begin
  if (sender ~ '^U[A-Z0-9]{1,31}$' and challenge is not null) is not true then return false; end if;
  select a.* into i from chief_private.installs a join chief_private.pilot p on p.company=a.company and p.allowed_team=a.team
    where a.team=workspace and not a.revoking for share of a;
  if not found or exists(select from public.slack_links where team=workspace and actor=sender) then return false; end if;
  if operation='issue' then
    -- Opening Messages and sending the first DM arrive within seconds of each
    -- other. One welcome only: a new offer would also replace the first button's code.
    if exists(select from chief_private.slack_pairing where company_id=i.company and actor=sender
      and grant_id=i.grant_id and expires_at>clock_timestamp()+interval '4 minutes 30 seconds') then return false; end if;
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
