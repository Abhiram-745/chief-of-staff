-- Composio owns the Slack OAuth exchange. Only an authenticated pilot owner
-- can bind a server-created, encrypted, private connected-account reference.
-- Existing install/team uniqueness, revocation and signed routing are retained.
alter table chief_private.oauth add column broker_sealed text;

create function public.slack_broker(target uuid,actor uuid,operation text,nonce text default null,ciphertext text default null)
returns jsonb language plpgsql security definer set search_path='' as $$
declare allowed text; r chief_private.oauth; result jsonb;
begin
  select p.allowed_team into allowed from chief_private.pilot p where p.company=target for update;
  if not found or not chief_private.pilot_member(target,actor,null)
    or not exists(select from public.companies where id=target and owner_id=actor)
    then return null; end if;
  select * into r from chief_private.oauth where company=target for update;
  if operation='status' then
    return jsonb_build_object('pending',r.broker_sealed is not null,'team',allowed);
  elsif operation='start' then
    if r.broker_sealed is not null or length(coalesce(nonce,''))<>44 then return null; end if;
    result:=public.pilot_install('start',actor,target,nonce);
    if result is null then return null; end if;
    return jsonb_build_object('team',result);
  elsif operation='cancel' then
    -- Invalidate the browser grant before revocation. Keep the sealed reference
    -- if a transient failure requires the owner to retry cancellation.
    update chief_private.oauth set consumed=true,expires=least(expires,clock_timestamp())
      where company=target and broker_sealed is not null and (nonce is null or digest=nonce)
      returning * into r;
    if not found then return null; end if;
    return jsonb_build_object('team',allowed,'sealed',r.broker_sealed);
  elsif operation='cleared' then
    delete from chief_private.oauth where company=target and consumed and broker_sealed=ciphertext
      and expires<=clock_timestamp();
    return to_jsonb(found);
  end if;
  if r.admin is distinct from actor or r.digest is distinct from nonce or r.expires<=clock_timestamp()
    then return null; end if;
  if operation='bind' and not r.consumed and r.broker_sealed is null and length(ciphertext) between 40 and 4096 then
    update chief_private.oauth set broker_sealed=ciphertext where company=target;
    return 'true';
  elsif operation='consume' and r.broker_sealed is not null then
    result:=public.pilot_install('consume',actor,target,nonce);
    if result is null then return null; end if;
    return jsonb_build_object('team',result,'sealed',r.broker_sealed);
  end if;
  return null;
end $$;
revoke all on function public.slack_broker(uuid,uuid,text,text,text) from public,anon,authenticated;
grant execute on function public.slack_broker(uuid,uuid,text,text,text) to service_role;

-- Additional pilot source. Keep OAuth and provider identifiers out of manager
-- snapshots, messages and operational logs. Composio retains the OAuth tokens.
alter table chief_private.work_sources add column provider text not null default 'linear'
  check(provider in ('linear','todoist'));
alter table chief_private.work_items add column coaching text
  check(coaching in ('decision','support','scope','timing'));

-- Start and bind use the existing single-use, rate-limited, pairing-bound
-- authorization flow. The sealed account reference is retained on cancellation
-- for revocation. The browser never supplies the account to be connected.
create function public.todoist_link(target uuid,who uuid,operation text,details jsonb default '{}')
returns jsonb language plpgsql security definer set search_path='' as $$
declare s chief_private.work_sources; r jsonb;
begin
  perform 1 from public.manager_spaces where company_id=target and manager_id=who and not suspended for update;
  if not found or not chief_private.pilot_member(target,who,null) then return null; end if;
  select * into s from chief_private.work_sources where company_id=target and manager_id=who for update;
  if operation='status' then
    return to_jsonb(exists(select from public.slack_links l where l.company_id=target and l.manager_id=who
      and l.actor is not null and chief_private.pilot_member(target,who,l.binding)));
  end if;
  if operation='start' then
    if s.generation is not null and (s.provider<>'todoist' or s.sealed is not null
        or (s.status='authorizing' and s.expires>clock_timestamp())) then return null; end if;
    if public.work_connect(target,who,'start',details) is distinct from 'true'::jsonb then return null; end if;
    update chief_private.work_sources set provider='todoist' where company_id=target and manager_id=who
       returning * into s;
    return jsonb_build_object('generation',s.generation);
  end if;
  if s.generation is null or s.provider<>'todoist' then return null; end if;
  if operation='disconnect' then return public.work_connect(target,who,'disconnect'); end if;
  if not chief_private.pilot_member(target,who,s.binding) then return null; end if;
  if operation='bind' then
    if (s.status='authorizing' and s.sealed is null and s.expires>clock_timestamp()
        and s.generation=(details->>'generation')::uuid and s.oauth_hash=details->>'hash'
        and length(details->>'sealed') between 40 and 4096) is not true then return null; end if;
    update chief_private.work_sources set sealed=details->>'sealed' where generation=s.generation;
    return 'true';
  elsif operation='consume' and s.sealed is not null then
    r:=public.work_connect(target,who,'consume',details);
    if r is null then return null; end if;
    return jsonb_build_object('generation',s.generation,'sealed',s.sealed);
  elsif operation='grant' and s.sealed is not null and s.verifier is null then
    return public.work_connect(target,who,'grant',
      jsonb_build_object('sealed',s.sealed,'generation',details->>'generation'));
  elsif operation='abort' and s.status='authorizing' and s.generation=(details->>'generation')::uuid then
    return public.work_connect(target,who,'disconnect');
  elsif operation='select' then
    if (details->'project'->>'id' ~ '^[a-zA-Z0-9]{6,64}$' and (details->'project')-'id'='{}'::jsonb) is not true
      then return null; end if;
    return public.work_connect(target,who,'select',details);
  elsif operation in ('retry','alerts') and s.status not in ('revoking','authorizing','reconnect') then
    return public.work_connect(target,who,operation,details);
  end if;
  return null;
end $$;
revoke all on function public.todoist_link(uuid,uuid,text,jsonb) from public,anon,authenticated;
grant execute on function public.todoist_link(uuid,uuid,text,jsonb) to service_role;

-- Keep calendar classification and projected attention separate. A task with
-- a future deadline can still need review if a previous due date moved out.
create function chief_private.work_risk(w chief_private.work_items)
returns boolean language sql immutable set search_path='' as $$
  select w.kind in ('overdue','blocked') or (w.kind='upcoming' and w.facts?'slippedFrom')
$$;
revoke all on function chief_private.work_risk(chief_private.work_items) from public,anon,authenticated,service_role;

-- Never report automatic checks from a same-name cron job alone. The optional
-- preflight is supplied only where the operator has secured pg_net.
create function chief_private.project_checks_active() returns boolean
language plpgsql stable set search_path='' as $$
begin
  if not exists(select from pg_extension where extname='pg_cron') or
    to_regprocedure('chief_private.net_locked()') is null then return false; end if;
  return chief_private.net_locked() and exists(select from cron.job where jobname='chief-project-check'
    and active and username=current_user and database=current_database()
    and command='select chief_private.work_tick()' and schedule='* * * * *');
end $$;
revoke all on function chief_private.project_checks_active() from public,anon,authenticated,service_role;

create or replace function public.work_lease(nonce uuid, operation text, details jsonb default '{}')
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  s chief_private.work_sources;
  prefs jsonb;
  at_time timestamptz:=clock_timestamp();
  state text;
begin
  select * into s from chief_private.work_sources where ticket=nonce and lease_until>at_time for update;
  if not found then return null; end if;
  prefs:=chief_private.preferences(s.company_id,s.manager_id);
  if s.status<>'revoking' and not chief_private.pilot_member(s.company_id,s.manager_id,s.binding)
    then return null; end if;
  -- Persist a rotated credential even if the manager paused mid-exchange.
  -- A pause must not lose the only valid refresh token or exhaust retries.
  if s.status<>'revoking' and (prefs->>'paused')::boolean and operation<>'renew' then
    update chief_private.work_sources set ticket=null,lease_until=null,claimed=false,
      failures=greatest(0,failures-1),next_check=at_time where ticket=nonce;
    return null;
  end if;
  if operation='claim' and not s.claimed then
    update chief_private.work_sources set claimed=true where ticket=nonce;
    return jsonb_build_object('company',s.company_id,'manager',s.manager_id,'generation',s.generation,
      'provider',s.provider,'sealed',s.sealed,'project',s.project,'revoke',s.status='revoking','zone',prefs->>'zone');
  elsif not s.claimed then return null;
  elsif operation='renew' and s.status<>'revoking' and length(details->>'sealed') between 40 and 16384 then
    update chief_private.work_sources set sealed=details->>'sealed' where ticket=nonce;
    return 'true';
  elsif operation='active' and s.status<>'revoking' then return 'true';
  elsif operation='revoked' and s.status='revoking' then
    perform chief_private.work_log(s,'revoked');
    delete from chief_private.work_sources where ticket=nonce;
    return 'true';
  elsif operation='fail' then
    state:=case when s.status='revoking' then 'revoking'
      when details->>'reason' in ('reconnect','permission','capacity') then details->>'reason'
      when s.failures>=5 then 'stopped' else 'stale' end;
    update chief_private.work_sources set ticket=null,lease_until=null,claimed=false,status=state,
      next_check=case when state in ('stale','revoking') then
       case when s.failures<5 then greatest(next_check,at_time+make_interval(secs=>least(86400,coalesce((details->>'delay')::int,0)))) end end,
      provider_retry_at=case when state='stale' and coalesce((details->>'delay')::int,0)>0
        then at_time+make_interval(secs=>least(86400,(details->>'delay')::int)) end,
      alerts=case when state='reconnect' then false else alerts end,
      sealed=case when state='reconnect' and s.provider='linear' then null else sealed end
      where ticket=nonce;
    if state in ('permission','reconnect') then
      delete from chief_private.work_items where generation=s.generation;
    end if;
    perform chief_private.work_log(s,'sync_'||state);
    return 'true';
  end if;
  return null;
end $$;

create or replace function public.work_observe(nonce uuid, project_info jsonb, issues jsonb)
returns boolean language plpgsql security definer set search_path='' as $$
declare
  s chief_private.work_sources;
  prefs jsonb;
  now_at timestamptz:=clock_timestamp();
  local_day date;
  fact jsonb;
  prev chief_private.work_items;
  category text;
  note text;
  new_risk boolean;
begin
  select * into s from chief_private.work_sources where ticket=nonce and claimed
    and lease_until>now_at and status in ('checking','stale','live') for update;
  if not found or not chief_private.pilot_member(s.company_id,s.manager_id,s.binding) then return false; end if;
  prefs:=chief_private.preferences(s.company_id,s.manager_id);
  if prefs->>'zone' is null or prefs->>'paused'='true' then
    update chief_private.work_sources set ticket=null,lease_until=null,claimed=false,
      failures=greatest(0,failures-1),next_check=now_at where ticket=nonce;
    return false;
  end if;
  local_day:=(now_at at time zone (prefs->>'zone'))::date;
  if (project_info ?& array['id','name','url','slugId']
    and project_info-array['id','name','url','slugId']='{}'::jsonb
    and (case when s.project?'id' then s.project->>'id'=project_info->>'id'
              else s.project->>'slugId'=project_info->>'slugId' end)
    and ((s.provider='linear' and project_info->>'url' ~ '^https://linear[.]app/[a-zA-Z0-9_-]+/project/[^[:space:]]+$')
      or (s.provider='todoist' and project_info->>'id' ~ '^[a-zA-Z0-9]{6,64}$'
        and project_info->>'slugId'=project_info->>'id'
        and project_info->>'url'='https://app.todoist.com/app/project/'||(project_info->>'id')))
    and chief_private.valid_text(project_info->'name',100,true)
    and jsonb_typeof(issues)='array' and jsonb_array_length(issues)<=100
    and jsonb_array_length(issues)=(select count(distinct value->>'id') from jsonb_array_elements(issues)))
    is not true then raise exception 'Incomplete project'; end if;
  for fact in select value from jsonb_array_elements(issues) loop
    if (fact ?& array['id','title','url','key','owner','due','state','closed','blocked','blocks']
      and fact-array['id','title','url','key','owner','due','state','closed','blocked','blocks']='{}'::jsonb
      and chief_private.valid_text(fact->'title',180,true)
      and chief_private.valid_text(fact->'owner',80,true)
      and chief_private.valid_text(fact->'state',60,true)
      and ((s.provider='linear' and fact->>'url' ~ '^https://linear[.]app/[a-zA-Z0-9_-]+/issue/[a-zA-Z0-9_-]+$')
        or (s.provider='todoist' and fact->>'key' ~ '^[a-zA-Z0-9]{6,64}$'
          and fact->>'url'='https://app.todoist.com/app/task/'||(fact->>'key')
          and fact->>'owner'='You' and fact->'blocks'='false'::jsonb
          and fact->>'state'=case when fact->>'closed'='true' then 'Completed'
            when fact->>'blocked'='true' then 'Blocked' else 'Open' end))
      and (fact->'due'='null'::jsonb or chief_private.valid_day(fact->'due'))
      and jsonb_typeof(fact->'blocked')='boolean' and jsonb_typeof(fact->'closed')='boolean'
      and jsonb_typeof(fact->'blocks')='boolean') is not true
    then raise exception 'Invalid issue projection'; end if;
    category:=chief_private.work_kind(fact,local_day);
    select * into prev from chief_private.work_items where generation=s.generation and issue=(fact->>'id')::uuid for update;
    if s.provider='todoist' then
      fact:=fact||'{"provider":"todoist"}'::jsonb;
      if category='upcoming' and prev.kind is not null and prev.kind<>'done' then
        if (fact->>'due')::date>(prev.facts->>'due')::date then
          fact:=fact||jsonb_build_object('slippedFrom',prev.facts->>'due');
        elsif prev.facts?'slippedFrom' and fact->>'due'=prev.facts->>'due' then
          fact:=fact||jsonb_build_object('slippedFrom',prev.facts->>'slippedFrom');
        end if;
      end if;
    end if;
    if prev.facts=fact and prev.kind=category then continue; end if;
    note:=case
      when s.provider='todoist' then case
        when category='blocked' then 'Marked blocked in Todoist'
        when category='overdue' then 'The due date passed while this task was still open'
        when category='done' then 'Completed in Todoist'
        when fact?'slippedFrom' then 'The date moved from '||(fact->>'slippedFrom')||' to '||(fact->>'due')
        when chief_private.work_risk(prev) then 'Back on track in Todoist'
        else 'Open in Todoist' end
      when prev.kind is distinct from category then case category
        when 'blocked' then 'Linear marks this task as blocked'
        when 'overdue' then 'The deadline passed and the issue is still open'
        when 'done' then 'Completed in Linear'
        when 'upcoming' then case when prev.kind is null then 'Open in Linear' else 'Back on track in Linear' end end
      when prev.facts->'due' is distinct from fact->'due' then 'Deadline changed in Linear'
      when prev.facts->'owner' is distinct from fact->'owner' then 'Owner changed in Linear'
      when prev.facts->'state' is distinct from fact->'state' then 'Status changed to '||(fact->>'state')
      else 'Issue updated in Linear' end;
    -- A different title or owner invalidates a draft but must not send a second
    -- alert. Only leaving the risk state and re-entering starts a fresh episode.
    new_risk:=prev.kind is not null and not chief_private.work_risk(prev)
      and (category in ('overdue','blocked') or fact?'slippedFrom');
    insert into chief_private.work_items as w(generation,issue,facts,kind,change_note)
      values(s.generation,(fact->>'id')::uuid,fact,category,note)
      on conflict(generation,issue) do update set
        facts=excluded.facts,kind=excluded.kind,change_note=excluded.change_note,
        version=gen_random_uuid(),patches=0,patch_after=null,coaching=null,draft=null,recipient=null,recipient_binding=null,
        approved_at=case when w.send_state in ('sending','unknown','sent') then w.approved_at end,
        approved_hash=case when w.send_state in ('sending','unknown','sent') then w.approved_hash end,
        send_state=case when w.send_state in ('sending','unknown','sent') then w.send_state end,
        snoozed_until=case when not new_risk then w.snoozed_until end,
        resolved_at=case when not new_risk then w.resolved_at end,
        delivery=case when new_risk then 'ready' else w.delivery end,
        attempts=case when new_risk then 0 else w.attempts end,
        attempt=case when not new_risk then w.attempt end,
        retry_at=case when not new_risk then w.retry_at end;
  end loop;
  delete from chief_private.work_items w where generation=s.generation
    and not exists (select from jsonb_array_elements(issues) f where (f->>'id')::uuid=w.issue);
  update chief_private.work_sources set status='live',checked_at=now_at,project=project_info,
    failures=0,provider_retry_at=null,next_check=now_at+interval '5 minutes' where ticket=nonce;
  if s.status<>'live' then perform chief_private.work_log(s,'sync_restored'); end if;
  return true;
end $$;

create or replace function chief_private.work_public(w chief_private.work_items) returns jsonb
language sql stable set search_path='' as $$
  select jsonb_build_object('id',w.id,'version',w.version,'facts',w.facts-'id','kind',
      case when w.kind='upcoming' and w.facts?'slippedFrom' then 'slipped' else w.kind end,
    'coaching',w.coaching,
    'change',w.change_note,'resolved',w.resolved_at,'snoozed',w.snoozed_until,
    'draft',w.draft,'approved',w.approved_at,'sent',w.send_state,
    'delivery',w.delivery,'delivered',w.delivered_at)
$$;

create or replace function public.work_today(target uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare
  who uuid:=auth.uid();
  s chief_private.work_sources;
  paired boolean;
  state text;
  items jsonb:='[]';
begin
  perform chief_private.require_session();
  if not chief_private.pilot_member(target,who,null) then raise exception 'Unavailable' using errcode='42501'; end if;
  paired:=exists(select from public.slack_links l where l.company_id=target and l.manager_id=who
    and l.actor is not null and chief_private.pilot_member(target,who,l.binding));
  select * into s from chief_private.work_sources where company_id=target and manager_id=who;
  state:=case when s.generation is null or (s.status='authorizing' and s.provider='linear') then 'disconnected'
    when s.failures>=5 and s.next_check is null and coalesce(s.lease_until,'-infinity')<=statement_timestamp()
      and s.status in ('live','checking','stale') then 'stopped'
    when s.status='live' and s.checked_at<statement_timestamp()-interval '10 minutes' then 'stale'
    else s.status end;
  if paired and state='live' and chief_private.pilot_member(target,who,s.binding) then
    select coalesce(jsonb_agg(chief_private.work_public(w) order by w.facts->>'due',w.facts->>'key'),'[]')
      into items from chief_private.work_items w where w.generation=s.generation;
  end if;
  return jsonb_build_object('paired',paired,'installed',exists(select from chief_private.installs i
      join chief_private.pilot p on p.company=i.company and p.allowed_team=i.team
      where i.company=target and not i.revoking),
    'status',state,'provider',s.provider,
    'automatic',case when s.provider='todoist' then chief_private.project_checks_active() else false end,
    'project',case when paired and state not in ('permission','reconnect') then s.project->>'name' end,
    'projectUrl',case when paired and state='live' then s.project->>'url' end,
    'checked',s.checked_at,'next',s.next_check,'retryAfter',s.provider_retry_at,'alerts',s.alerts,'items',items);
end $$;

create or replace function public.work_card(nonce uuid)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  s chief_private.work_sources;
  p jsonb;
  j chief_private.work_items;
  now_at timestamptz:=clock_timestamp();
  route jsonb;
  actor_id text;
begin
  select * into s from chief_private.work_sources where ticket=nonce and claimed
    and status='live' and lease_until>now_at and checked_at>=attempted_at
    and checked_at>now_at-interval '1 minute' for update;
  if not found then return null; end if;
  update chief_private.work_sources set ticket=null,lease_until=null,claimed=false where ticket=nonce;
  if not s.alerts or not chief_private.pilot_member(s.company_id,s.manager_id,s.binding) then return null; end if;
  p:=chief_private.preferences(s.company_id,s.manager_id);
  if s.slack_retry_at>now_at or not chief_private.work_window(p||'{"digest":false}'::jsonb,now_at,null,null)
    then return null; end if;
  select l.actor,public.pilot_route(l.team,l.actor) into actor_id,route from public.slack_links l
    where l.company_id=s.company_id and l.manager_id=s.manager_id and l.binding=s.binding;
  if route->>'binding' is distinct from s.binding::text then return null; end if;
  -- Reconcile a changed web decision or source fact in the *same* private
  -- message. Never use chat.postMessage for a patch. Keep retries bounded.
  select * into j from chief_private.work_items where generation=s.generation
    and dm is not null and message_ts is not null and posted_version is distinct from version
    and (delivery='sent' or (delivery='ready' and (snoozed_until>now_at or resolved_at is not null)))
    and patches<3 and coalesce(patch_after,'-infinity')<=now_at
    order by delivered_at limit 1 for update;
  if found then
    update chief_private.work_items set patches=patches+1,patch_after=now_at+interval '5 minutes'*(2^patches) where id=j.id;
    return jsonb_build_object('route',route,'actor',actor_id,'observed',s.checked_at,'patch',true,'item',chief_private.work_public(j),
      'dm',j.dm,'ts',j.message_ts,'project',s.project->>'name','technique',p->>'technique');
  end if;
  if not chief_private.work_window(p,now_at,s.last_card,s.last_card_day) then return null; end if;
  select * into j from chief_private.work_items where generation=s.generation
    and chief_private.work_risk(work_items) and resolved_at is null and delivery='ready'
    and coalesce(retry_at,'-infinity')<=now_at and coalesce(snoozed_until,'-infinity')<=now_at
    order by (facts->>'blocks')::boolean desc, facts->>'due',issue limit 1 for update;
  if not found then return null; end if;
  update chief_private.work_items set delivery='posting',attempt=gen_random_uuid(),attempt_version=version,attempts=attempts+1,
    snoozed_until=null,retry_at=now_at+interval '2 minutes' where id=j.id returning * into j;
  update chief_private.work_sources set last_card=now_at,last_card_day=(now_at at time zone (p->>'zone'))::date
    where generation=s.generation;
  perform chief_private.work_log(s,'card_claimed',j.id);
  return jsonb_build_object('route',route,'actor',actor_id,'observed',s.checked_at,'attempt',j.attempt,'item',chief_private.work_public(j),
    'dm',j.dm,'ts',j.message_ts,'project',s.project->>'name','technique',p->>'technique');
end $$;

create or replace function public.work_home(target uuid,who uuid,link uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
declare s chief_private.work_sources; suggestions jsonb;
begin
  if link is null or not chief_private.pilot_member(target,who,link) then return null; end if;
  select * into s from chief_private.work_sources where company_id=target and manager_id=who
    and binding=link and alerts;
  if not found or chief_private.preferences(target,who)->>'paused'='true' then return null; end if;
  if s.status<>'live' or s.checked_at<statement_timestamp()-interval '10 minutes'
    then return '{"stale":true}'; end if;
  select jsonb_agg(jsonb_build_object('id',id,'version',version)
    order by (facts->>'blocks')::boolean desc,facts->>'due',issue) into suggestions
    from chief_private.work_items where generation=s.generation and chief_private.work_risk(work_items)
      and resolved_at is null and coalesce(snoozed_until,'-infinity')<=statement_timestamp()
      and send_state is null;
  if suggestions is null then return null; end if;
  return jsonb_build_object('count',jsonb_array_length(suggestions),'first',suggestions->0);
end $$;

create or replace function public.work_action(target uuid,who uuid,link uuid,receipt text,operation text,item_id uuid,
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
  if not found or not chief_private.work_risk(w) or w.resolved_at is not null then return null; end if;
  -- A stale read button can only open the current evidence. Mutations must
  -- match the exact version that was reviewed, on both surfaces.
  if w.version<>expected and operation<>'review' then return '{"changed":true}'; end if;
  p:=chief_private.preferences(target,who);
  if operation is null or (s.provider='todoist' and (operation='send' or person is not null)) then return null; end if;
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

create or replace function chief_private.work_tick()
returns integer language plpgsql set search_path='' as $$
declare nonce uuid; dispatched integer:=0;
begin
  update chief_private.work_items set delivery='unknown' where delivery='posting' and retry_at<=statement_timestamp();
  update chief_private.work_items set send_state='unknown' where send_state='sending' and approved_at<statement_timestamp()-interval '2 minutes';
  -- Expired links must revoke their own provider reference, never a replacement.
  update chief_private.work_sources set status='revoking',alerts=false,
    verifier=null,oauth_hash=null,expires=null,next_check=statement_timestamp()
    where status='authorizing' and provider='todoist' and sealed is not null and expires<statement_timestamp();
  delete from chief_private.work_sources where status='authorizing' and sealed is null and expires<statement_timestamp();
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


-- A last authorization check after model inference. Access changes, a new
-- observation, opt-out, snoozing and a concurrent resolution invalidate the
-- prepared recommendation before any private post. The model can choose
-- approved wording only. A model response cannot add facts or recipients.
create function public.todoist_delivery(item_id uuid, expected uuid, attempt_id uuid, choice text,
  observed timestamptz, denial text default null, backoff integer default 60)
returns jsonb language plpgsql security definer set search_path='' as $$
declare
  s chief_private.work_sources;
  w chief_private.work_items;
  at_time timestamptz:=clock_timestamp();
  prefs jsonb;
begin
  select src.* into s from chief_private.work_sources src
    join chief_private.work_items i using(generation)
    where i.id=item_id and src.provider='todoist' and src.status='live' and src.alerts
      and src.checked_at=observed and src.checked_at>at_time-interval '1 minute' for update of src;
  if not found or not chief_private.pilot_member(s.company_id,s.manager_id,s.binding) then return null; end if;
  -- A suspended or revoked grant at the final gate must not leave a visible,
  -- actionable snapshot until the next poll. A late failure may never replace
  -- the result of a more recent successful observation.
  if denial in ('reconnect','permission','stale','capacity') and s.ticket is null then
    update chief_private.work_sources set status=denial,
      alerts=case when denial='reconnect' then false else alerts end,
      failures=1,
      next_check=case when denial='stale' then at_time+make_interval(secs=>greatest(60,least(backoff,86400))) end,
      provider_retry_at=case when denial='stale' then at_time+make_interval(secs=>greatest(60,least(backoff,86400))) end
      where generation=s.generation;
    if denial in ('permission','reconnect') then
      delete from chief_private.work_items where generation=s.generation;
    end if;
    perform chief_private.work_log(s,'sync_'||denial);
    return null;
  elsif denial is not null then return null;
  end if;
  prefs:=chief_private.preferences(s.company_id,s.manager_id);
  if not chief_private.work_window(prefs||'{"digest":false}'::jsonb,at_time,null,null) then return null; end if;
  select * into w from chief_private.work_items where id=item_id and generation=s.generation and version=expected for update;
  if not found then return null; end if;
  if attempt_id is null then
    if w.dm is null or w.message_ts is null or w.posted_version=w.version then return null; end if;
  else
    if (w.delivery='posting' and w.attempt=attempt_id and w.attempt_version=w.version
        and w.retry_at>at_time and w.resolved_at is null and w.snoozed_until is null
        and chief_private.work_risk(w)) is not true then return null; end if;
    if choice is not null and w.coaching is null and w.draft is null then
      update chief_private.work_items set coaching=choice where id=item_id returning * into w;
    end if;
  end if;
  return chief_private.work_public(w);
end $$;
revoke all on function public.todoist_delivery(uuid,uuid,uuid,text,timestamptz,text,integer) from public,anon,authenticated;
grant execute on function public.todoist_delivery(uuid,uuid,uuid,text,timestamptz,text,integer) to service_role;
