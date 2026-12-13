-- The database, not an LLM, decides whether a task needs attention. A deadline
-- is a local calendar date. A null deadline can never be considered overdue.
create function chief_private.work_kind(facts jsonb, local_day date)
returns text language sql immutable set search_path='' as $$
  select case when facts->>'closed'='true' then 'done'
    when facts->>'blocked'='true' then 'blocked'
    when (facts->>'due')::date<local_day then 'overdue'
    else 'upcoming' end
$$;

-- Accept a complete, bounded observation only under the worker's live lease.
-- Missing issues have left the authorized set. They are never inferred done.
create function public.work_observe(nonce uuid, project_info jsonb, issues jsonb)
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
    and project_info->>'url' ~ '^https://linear[.]app/[a-zA-Z0-9_-]+/project/[^[:space:]]+$'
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
      and fact->>'url' ~ '^https://linear[.]app/[a-zA-Z0-9_-]+/issue/[a-zA-Z0-9_-]+$'
      and (fact->'due'='null'::jsonb or chief_private.valid_day(fact->'due'))
      and jsonb_typeof(fact->'blocked')='boolean' and jsonb_typeof(fact->'closed')='boolean'
      and jsonb_typeof(fact->'blocks')='boolean') is not true
    then raise exception 'Invalid issue projection'; end if;
    category:=chief_private.work_kind(fact,local_day);
    select * into prev from chief_private.work_items where generation=s.generation and issue=(fact->>'id')::uuid for update;
    if prev.facts=fact and prev.kind=category then continue; end if;
    note:=case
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
    new_risk:=prev.kind in ('upcoming','done') and category in ('overdue','blocked');
    insert into chief_private.work_items as w(generation,issue,facts,kind,change_note)
      values(s.generation,(fact->>'id')::uuid,fact,category,note)
      on conflict(generation,issue) do update set
        facts=excluded.facts,kind=excluded.kind,change_note=excluded.change_note,
        version=gen_random_uuid(),patches=0,patch_after=null,draft=null,recipient=null,recipient_binding=null,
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

create function chief_private.work_public(w chief_private.work_items) returns jsonb
language sql stable set search_path='' as $$
  select jsonb_build_object('id',w.id,'version',w.version,'facts',w.facts-'id','kind',w.kind,
    'change',w.change_note,'resolved',w.resolved_at,'snoozed',w.snoozed_until,
    'draft',w.draft,'approved',w.approved_at,'sent',w.send_state,
    'delivery',w.delivery,'delivered',w.delivered_at)
$$;

-- The same projection backs Today and the private review. Neither provider
-- credentials, job tickets nor the Slack recipient directory leave the server.
create function public.work_today(target uuid) returns jsonb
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
  state:=case when s.generation is null or s.status='authorizing' then 'disconnected'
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
    'status',state,
    'project',case when paired and state not in ('permission','reconnect') then s.project->>'name' end,
    'projectUrl',case when paired and state='live' then s.project->>'url' end,
    'checked',s.checked_at,'next',s.next_check,'retryAfter',s.provider_retry_at,'alerts',s.alerts,'items',items);
end $$;

create function chief_private.work_window(prefs jsonb, now_at timestamptz, last_card timestamptz, last_day date)
returns boolean language plpgsql stable set search_path='' as $$
declare moment timestamp:=now_at at time zone (prefs->>'zone');
  begins time:=(prefs->>'begins')::time; ends time:=(prefs->>'ends')::time;
begin
  if moment is null or prefs->>'paused'<>'false' or last_card>now_at-interval '4 hours' then return false; end if;
  if prefs->>'quiet'='true' and
    (case when begins<ends then moment::time>=begins and moment::time<ends
      else moment::time>=begins or moment::time<ends end) then return false; end if;
  if prefs->>'digest'='true' and (moment::time<(prefs->>'digestAt')::time or last_day=moment::date)
    then return false; end if;
  return true;
end $$;

-- Commit a unique send attempt before contacting Slack. Only a definitive
-- rejection may be retried. A lost acknowledgement never repeats a DM.
create function public.work_card(nonce uuid)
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
    return jsonb_build_object('route',route,'actor',actor_id,'patch',true,'item',chief_private.work_public(j),
      'dm',j.dm,'ts',j.message_ts,'project',s.project->>'name','technique',p->>'technique');
  end if;
  if not chief_private.work_window(p,now_at,s.last_card,s.last_card_day) then return null; end if;
  select * into j from chief_private.work_items where generation=s.generation
    and kind in ('blocked','overdue') and resolved_at is null and delivery='ready'
    and coalesce(retry_at,'-infinity')<=now_at and coalesce(snoozed_until,'-infinity')<=now_at
    order by (facts->>'blocks')::boolean desc, facts->>'due',issue limit 1 for update;
  if not found then return null; end if;
  update chief_private.work_items set delivery='posting',attempt=gen_random_uuid(),attempt_version=version,attempts=attempts+1,
    snoozed_until=null,retry_at=now_at+interval '2 minutes' where id=j.id returning * into j;
  update chief_private.work_sources set last_card=now_at,last_card_day=(now_at at time zone (p->>'zone'))::date
    where generation=s.generation;
  perform chief_private.work_log(s,'card_claimed',j.id);
  return jsonb_build_object('route',route,'actor',actor_id,'attempt',j.attempt,'item',chief_private.work_public(j),
    'dm',j.dm,'ts',j.message_ts,'project',s.project->>'name','technique',p->>'technique');
end $$;

create function public.work_receipt(attempt_id uuid,outcome text,channel_id text default null,ts text default null,delay_seconds integer default 60)
returns boolean language plpgsql security definer set search_path='' as $$
declare s chief_private.work_sources; j chief_private.work_items; state text;
begin
  select w.* into s from chief_private.work_sources w join chief_private.work_items i using(generation)
    where i.attempt=attempt_id for update of w;
  if not found then return false; end if;
  select * into j from chief_private.work_items where attempt=attempt_id and delivery='posting' for update;
  if not found then return false; end if;
  state:=case when outcome='sent' and channel_id ~ '^D[A-Z0-9]+$' and ts ~ '^[0-9]+[.][0-9]+$' then 'sent'
    when outcome='retry' and j.attempts<3 then 'ready'
    when outcome in ('retry','failed') then 'failed' else 'unknown' end;
  update chief_private.work_items set delivery=state,
    posted_version=case when state='sent' then attempt_version else posted_version end,
    retry_at=case when state='ready' then clock_timestamp()+make_interval(secs=>greatest(60,least(delay_seconds,86400))) end,
    dm=case when state='sent' then channel_id else dm end,
    message_ts=case when state='sent' then ts else message_ts end,
    delivered_at=case when state='sent' then clock_timestamp() else delivered_at end where id=j.id;
  if state='ready' then
    update chief_private.work_sources set last_card=null,last_card_day=null,
      slack_retry_at=clock_timestamp()+make_interval(secs=>greatest(60,least(delay_seconds,86400)))
      where generation=s.generation;
  end if;
  perform chief_private.work_log(s,'card_'||state,j.id);
  return true;
end $$;
revoke all on function chief_private.work_public(chief_private.work_items),chief_private.work_kind(jsonb,date),
  chief_private.work_window(jsonb,timestamptz,timestamptz,date) from public,anon,authenticated,service_role;
revoke all on function public.work_today(uuid) from public,anon,service_role;
grant execute on function public.work_today(uuid) to authenticated;
revoke all on function public.work_observe(uuid,jsonb,jsonb),public.work_card(uuid),
  public.work_receipt(uuid,text,text,text,integer) from public,anon,authenticated;
grant execute on function public.work_observe(uuid,jsonb,jsonb),public.work_card(uuid),
  public.work_receipt(uuid,text,text,text,integer) to service_role;

-- A late or failed refresh never authorizes another message. Retrying an edit
-- can only target the same stored DM and timestamp. No client supplies either.
create function public.work_patched(item_id uuid, expected uuid) returns boolean
language plpgsql security definer set search_path='' as $$
begin
  update chief_private.work_items set posted_version=expected,patch_after=null,patches=0
    where id=item_id and version=expected and dm is not null and message_ts is not null;
  return found;
end $$;

-- Keep Slack Home low-noise. An opt-in manager sees a count and can open the
-- latest private review on demand. No project titles, drafts or issue IDs.
create function public.work_home(target uuid,who uuid,link uuid) returns jsonb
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
    from chief_private.work_items where generation=s.generation and kind in ('overdue','blocked')
      and resolved_at is null and coalesce(snoozed_until,'-infinity')<=statement_timestamp()
      and send_state is null;
  if suggestions is null then return null; end if;
  return jsonb_build_object('count',jsonb_array_length(suggestions),'first',suggestions->0);
end $$;
revoke all on function public.work_patched(uuid,uuid),public.work_home(uuid,uuid,uuid) from public,anon,authenticated;
grant execute on function public.work_patched(uuid,uuid),public.work_home(uuid,uuid,uuid) to service_role;
