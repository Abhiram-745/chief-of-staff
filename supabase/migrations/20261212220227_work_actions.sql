-- Every review carries an opaque item/version pair. Changing the evidence,
-- link, recipient or text invalidates older buttons, including on retries.
create function public.work_action(target uuid,who uuid,link uuid,receipt text,operation text,item_id uuid,
  expected uuid,details jsonb default '{}')
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  s chief_private.work_sources;
  w chief_private.work_items;
  at_time timestamptz:=clock_timestamp();
  p jsonb;
  body text:=btrim(details->>'text');
  person text:=details->>'recipient';
  digest text;
  destination text;
  recipient_link uuid;
begin
  if link is null or expected is null or length(receipt) not between 8 and 128 or receipt is null then return null; end if;
  perform 1 from public.manager_spaces where company_id=target and manager_id=who and not suspended for share;
  if not found then return null; end if;
  perform 1 from public.slack_links l join chief_private.installs i on i.company=l.company_id and i.team=l.team
    where l.company_id=target and l.manager_id=who and l.binding=link and not i.revoking for share of l,i;
  if not found or not chief_private.pilot_member(target,who,link) then return null; end if;
  select * into s from chief_private.work_sources where company_id=target and manager_id=who
    and binding=link and status='live' and checked_at>at_time-interval '10 minutes' for update;
  if not found then return null; end if;
  if not public.claim_slack_event(receipt) then return '{"duplicate":true}'; end if;
  select * into w from chief_private.work_items where generation=s.generation and id=item_id for update;
  if not found or w.kind not in ('overdue','blocked') or w.resolved_at is not null then return null; end if;
  -- A stale read button can only open the current evidence. Mutations must
  -- match the exact version that was reviewed, on both surfaces.
  if w.version<>expected and operation<>'review' then return '{"changed":true}'; end if;
  p:=chief_private.preferences(target,who);
  if operation is null then return null; end if;
  if operation='edit' then
    if not coalesce(chief_private.valid_text(to_jsonb(body),900,true),false)
       or coalesce(w.send_state,'') in ('sending','sent','unknown') then return null; end if;
    if person is not null then
      select l.binding into recipient_link from public.slack_links l where l.company_id=target and l.actor=person
        and person ~ '^U[A-Z0-9]{1,31}$' and chief_private.pilot_member(target,l.manager_id,l.binding);
      if recipient_link is null then return '{"recipientDenied":true}'; end if;
    end if;
    update chief_private.work_items set draft=body,recipient=person,recipient_binding=recipient_link,approved_at=null,approved_hash=null,
      send_state=null,version=gen_random_uuid() where id=item_id returning * into w;
  elsif operation='snooze' then
    update chief_private.work_items set snoozed_until=at_time+interval '24 hours',version=gen_random_uuid(),
      delivery=case when delivery='sent' then 'ready' else delivery end,attempts=0
      where id=item_id returning * into w;
  elsif operation='resolve' then
    update chief_private.work_items set resolved_at=at_time,snoozed_until=null,version=gen_random_uuid()
      where id=item_id returning * into w;
  elsif operation in ('approve','send') then
    if w.draft is null or w.approved_at is not null or w.send_state is not null then return null; end if;
    if operation='send' then
      if not s.alerts or p->>'paused'<>'false' or (details->'confirmed'='true'::jsonb) is not true
        or w.recipient is null or w.snoozed_until>at_time
        or not chief_private.work_window(p||'{"digest":false}'::jsonb,at_time,null,null)
        then return null; end if;
      select l.actor into destination from public.slack_links l where l.company_id=target and l.actor=w.recipient and l.binding=w.recipient_binding
        and chief_private.pilot_member(target,l.manager_id,l.binding) for share;
      if destination is null then return null; end if;
    end if;
    digest:=encode(sha256(convert_to(jsonb_build_array(item_id,expected,w.recipient,w.draft)::text,'UTF8')),'hex');
    update chief_private.work_items set approved_at=at_time,approved_hash=digest,version=gen_random_uuid(),
      send_state=case when operation='send' then 'sending' end where id=item_id returning * into w;
  elsif operation<>'review' then return null;
  end if;
  if operation<>'review' then
    update chief_private.work_items set patches=0,patch_after=null where id=item_id;
    perform chief_private.work_log(s,operation,item_id,digest);
  end if;
  return jsonb_build_object('item',chief_private.work_public(w),'recipient',w.recipient,
    'approval',digest,'project',s.project->>'name','technique',p->>'technique',
    'dm',w.dm,'ts',w.message_ts);
end $$;

-- An approved staff message may be attempted once. Never replay a timeout.
create function public.work_sent(item_id uuid,approval text,outcome text)
returns boolean language plpgsql security definer set search_path='' as $$
declare w chief_private.work_items; s chief_private.work_sources;
begin
  if outcome not in ('sent','failed','unknown') or outcome is null then return false; end if;
  update chief_private.work_items set send_state=outcome where id=item_id
    and approved_hash=approval and send_state='sending' returning * into w;
  if not found then return false; end if;
  select * into s from chief_private.work_sources where generation=w.generation;
  perform chief_private.work_log(s,'message_'||outcome,item_id,approval);
  return true;
end $$;

-- Web can review, edit or dismiss. Only signed Slack interactions can approve.
create function public.work_review(target uuid,operation text,item_id uuid,expected uuid,body text default null)
returns boolean language plpgsql security definer set search_path='' as $$
declare pairing uuid; result jsonb;
begin
  perform chief_private.require_session();
  if operation not in ('edit','snooze','resolve') or operation is null then return false; end if;
  select binding into pairing from public.slack_links where company_id=target and manager_id=auth.uid();
  result:=public.work_action(target,auth.uid(),pairing,gen_random_uuid()::text,operation,item_id,expected,
    jsonb_build_object('text',body));
  return coalesce(result?'item',false);
end $$;

-- No identifying labels in health results. Review as the database operator.
create function chief_private.work_health() returns jsonb
language sql stable set search_path='' as $$
 select jsonb_build_object('sources',count(*),'stale',count(*) filter(where status in ('stale','stopped')
    or (status='live' and checked_at<now()-interval '10 minutes')),
    'exhausted',count(*) filter(where failures>=5 and next_check is null),
    'outdated_cards',(select count(*) from chief_private.work_items where patches>=3 and posted_version is distinct from version),
    'uncertain',(select count(*) from chief_private.work_items where delivery='unknown'
      or (delivery='posting' and retry_at<=now()) or send_state='unknown'
      or (send_state='sending' and approved_at<now()-interval '2 minutes')))
 from chief_private.work_sources
$$;

create function chief_private.work_tick()
returns integer language plpgsql set search_path='' as $$
declare nonce uuid; dispatched integer:=0;
begin
  update chief_private.work_items set delivery='unknown' where delivery='posting' and retry_at<=statement_timestamp();
  update chief_private.work_items set send_state='unknown' where send_state='sending' and approved_at<statement_timestamp()-interval '2 minutes';
  delete from chief_private.work_sources where status='authorizing' and expires<statement_timestamp();
  for nonce in select * from chief_private.issue_work(statement_timestamp()) loop
    begin
      perform net.http_post(url:='https://yqbpriwuamhopfjpanst.supabase.co/functions/v1/slack/work-sync',
        body:=jsonb_build_object('ticket',nonce),timeout_milliseconds:=45000);
      dispatched:=dispatched+1;
    exception when others then
      raise warning 'Work dispatch failed. Check pg_net and worker health.';
    end;
  end loop;
  return dispatched;
end $$;
revoke all on function chief_private.work_tick(),chief_private.work_health() from public,anon,authenticated,service_role;
revoke all on function public.work_review(uuid,text,uuid,uuid,text) from public,anon,service_role;
grant execute on function public.work_review(uuid,text,uuid,uuid,text) to authenticated;
revoke all on function public.work_action(uuid,uuid,uuid,text,text,uuid,uuid,jsonb),public.work_sent(uuid,text,text)
 from public,anon,authenticated;
grant execute on function public.work_action(uuid,uuid,uuid,text,text,uuid,uuid,jsonb),public.work_sent(uuid,text,text)
 to service_role;

-- Readiness probe for an operator with the project's service key. No rows,
-- actor IDs, project IDs, error bodies, message contents or tokens are exposed.
create function public.pilot_health() returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare
  has_cron boolean:=exists(select from pg_extension where extname='pg_cron');
  jobs jsonb:='{}'::jsonb;
begin
  if has_cron then
    select coalesce(jsonb_object_agg(jobname,active),'{}'::jsonb) into jobs
      from cron.job where database=current_database() and jobname in
        ('private-coach-inbox','chief-private-home','chief-project-check');
  end if;
  return chief_private.work_health()||jsonb_build_object(
    'cron',has_cron,'net',exists(select from pg_extension where extname='pg_net'),'schedules',jobs,
    'home_exhausted',(select count(*) from chief_private.home_refresh where attempts>=5),
    'installs',(select count(*) from chief_private.installs),
    'approved',(select count(*) from chief_private.pilot));
end $$;
revoke all on function public.pilot_health() from public,anon,authenticated;
grant execute on function public.pilot_health() to service_role;
