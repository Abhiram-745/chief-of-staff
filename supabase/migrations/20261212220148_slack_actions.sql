-- The link, manager and expected snapshot are checked inside the write, not
-- just when Slack opened the modal. Only an explicitly reviewed action can be
-- written. Notes provided for extraction never reach this function.
create function public.pilot_write(target uuid,who uuid,link uuid,receipt text,
  expected bigint,operation text,source text,details jsonb)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  s public.manager_spaces;
  d jsonb;
  prefs jsonb;
  local_now timestamp;
  pos integer;
  item jsonb;
  task_id uuid;
  next_day date;
  cadence integer;
  follow jsonb;
begin
  if link is null or length(receipt) not between 8 and 128
      or (details->'confirmed'='true'::jsonb and jsonb_typeof(details)='object'
          and length(source) between 1 and 64) is not true
    then raise exception 'Confirmation required'; end if;
  select * into s from public.manager_spaces
    where company_id=target and manager_id=who and not suspended for update;
  if not found then raise exception 'Unavailable' using errcode='42501'; end if;
  perform 1 from public.slack_links l join chief_private.installs i
    on i.company=l.company_id and i.team=l.team join chief_private.pilot p on p.company=i.company
    where l.company_id=target and l.manager_id=who and l.binding=link
      and i.team=p.allowed_team and not i.revoking for share of l,i,p;
  if not found or not chief_private.pilot_member(target,who,link)
    then raise exception 'Unlinked' using errcode='42501'; end if;
  if not public.claim_slack_event(receipt) then return '{"duplicate":true}'; end if;
  prefs:=chief_private.preferences(target,who);
  if s.revision is distinct from expected or details->'version' is distinct from prefs->'version'
    then raise exception 'Refresh and review'; end if;
  d:=s.dashboard;
  local_now:=statement_timestamp() at time zone coalesce(prefs->>'zone','UTC');
  if operation='complete' then
    if (details-array['confirmed','version','text','owner','date','opening']='{}'::jsonb
        and chief_private.valid_text(details->'text',500,true)
        and chief_private.valid_day(details->'date')
        and details->>'owner' in ('Me','Report')
        and chief_private.valid_text(details->'opening',600)
    ) is not true then raise exception 'Review follow-up'; end if;
    select ord-1, value into pos,item from jsonb_array_elements(d->'meetings') with ordinality m(value,ord)
      where value->>'id'=source and value->>'finished' is distinct from 'true';
    if not found then raise exception 'Meeting unavailable'; end if;
    task_id:=gen_random_uuid();
    follow:=jsonb_build_object('id',task_id,'person',item->'person','meetingId',source,
      'text',btrim(details->>'text'),'date',details->>'date','owner',details->>'owner');
    d:=jsonb_set(d,array['meetings',pos::text],item||jsonb_build_object(
      'finished',true,'agreement',follow->>'text','dateAgreed',follow->>'date','owner',follow->>'owner',
      'brief',coalesce(nullif(btrim(details->>'opening'),''),nullif(btrim(item->>'brief'),''),'No opening recorded.')));
    d:=jsonb_set(d,'{tasks}',jsonb_build_array(follow)||(d->'tasks'));
    cadence:=coalesce((item->>'repeat')::integer,0);
    if cadence in (7,14) then
      next_day:=(item->>'date')::date+cadence;
      while next_day+(item->>'start')::time<=local_now loop next_day:=next_day+cadence; end loop;
      if not exists(select from jsonb_array_elements(d->'meetings') m
          where m->'person'=item->'person' and m->>'date'=next_day::text and m->>'start'=item->>'start')
        then d:=jsonb_set(d,'{meetings}',(d->'meetings')||jsonb_build_array(
          jsonb_build_object('id',gen_random_uuid(),'person',item->'person','start',item->>'start',
            'minutes',item->'minutes','repeat',item->'repeat','date',next_day))); end if;
    end if;
  elsif operation='done' then
    select ord-1,value into pos,item from jsonb_array_elements(d->'tasks') with ordinality t(value,ord)
      where value->>'id'=source and value->>'done' is distinct from 'true';
    if not found then raise exception 'Action unavailable'; end if;
    d:=jsonb_set(d,array['tasks',pos::text],item||jsonb_build_object('done',true,'completed',local_now::date));
  elsif operation in ('schedule','pause','snooze','resume','cancel','read') then
    if operation='schedule' and prefs->>'zone' is null then raise exception 'Choose your time zone'; end if;
    perform chief_private.apply_coach(target,who,details->>'kind',source,operation,
      (details-'kind')||jsonb_build_object('revision',expected,'zone',prefs->>'zone'));
    return jsonb_build_object('revision',s.revision);
  else raise exception 'Unsupported action'; end if;
  -- Run the same validation and schedule invalidation triggers as dashboard updates.
  update public.manager_spaces set dashboard=d,revision=revision+1
    where company_id=target and manager_id=who;
  return jsonb_build_object('revision',s.revision+1,'task',task_id);
end $$;

-- Pairing and deliberate save: commands keep their original atomic receipt.
-- Lock membership before pairing so a suspension cannot leave a usable link.
create function public.pilot_dm(workspace text,sender text,receipt text,
  operation text,content text,link uuid)
returns boolean language plpgsql security definer set search_path='' as $$
declare target uuid; who uuid;
begin
  if workspace is null or sender !~ '^U[A-Z0-9]{1,31}$'
    or operation not in ('save','link') then return false; end if;
  select company into target from chief_private.pilot where allowed_team=workspace for share;
  if target is null then return false; end if;
  select s.manager_id into who from public.manager_spaces s join public.slack_links l using(company_id,manager_id)
    where s.company_id=target and not s.suspended
      and ((operation='link' and l.actor is null and l.code::text=lower(content) and l.expires_at>now())
        or (operation='save' and l.binding=link and l.actor=sender and l.team=workspace))
    for share of s;
  if not public.claim_slack_event(receipt) then return null; end if;
  if who is null or not chief_private.pilot_member(target,who,null) then return false; end if;
  perform 1 from chief_private.installs where company=target and team=workspace and not revoking for share;
  if not found then return false; end if;
  if operation='link' then
    return public.slack_command(workspace,sender,operation,content);
  end if;
  insert into public.slack_inbox(company_id,manager_id,excerpt)
    select company_id,manager_id,content from public.slack_links
      where binding=link and company_id=target and manager_id=who and team=workspace and actor=sender for share;
  return found;
end $$;

revoke all on function public.pilot_write(uuid,uuid,uuid,text,bigint,text,text,jsonb),
 public.pilot_dm(text,text,text,text,text,uuid) from public,anon,authenticated;
grant execute on function public.pilot_write(uuid,uuid,uuid,text,bigint,text,text,jsonb),
 public.pilot_dm(text,text,text,text,text,uuid) to service_role;
