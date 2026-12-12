-- Project only relevant fields. Never pass the dashboard or historical meeting
-- notes to a model, the Slack API, or the browser acting as another manager.
create function chief_private.evidence(snapshot jsonb,person integer)
returns jsonb language sql immutable set search_path='' as $$
  select jsonb_build_object(
    'goal',left(coalesce(snapshot->'people'->person->>'goal',''),400),
    'update',left(coalesce(snapshot->'people'->person->>'update',''),500),
    'commitments',coalesce((select jsonb_agg(jsonb_build_object(
      'text',left(t->>'text',240),'owner',t->>'owner','date',t->>'date','done',t->>'done'='true'))
      from (select value as t from jsonb_array_elements(snapshot->'tasks')
        where value->'person'=to_jsonb(person)
        order by coalesce(value->>'done','false')='true',
          case when value->>'done'='true' then value->>'date' end desc,
          value->>'date',value->>'id' limit 3) a),'[]'::jsonb))
$$;

alter table chief_private.coach_deliveries
  add column snoozed_until timestamptz,
  add column digest_day date,
  add column evidence_hash text;

create function chief_private.inbox_rows(target uuid,who uuid)
returns jsonb language sql stable set search_path='' as $$
  select coalesce(jsonb_agg(jsonb_build_object(
    'kind',kind,'source',source_id,'name',person_name,'status',status,'zone',zone,
    'due',due_at,'delivered',delivered_at,'opened',opened_at,'message',message,
    'snoozed',snoozed_until,'digestDay',digest_day,'inputs',inputs)
    order by delivered_at desc nulls last,due_at,source_id),'[]'::jsonb)
  from chief_private.coach_deliveries where company_id=target and manager_id=who
$$;
create or replace function public.coach_inbox(target uuid) returns jsonb
language plpgsql stable security definer set search_path='' as $$
begin
  perform chief_private.require_session();
  if not exists(select from public.manager_spaces where company_id=target and manager_id=auth.uid() and not suspended)
    then raise exception 'Workspace unavailable' using errcode='42501'; end if;
  return chief_private.inbox_rows(target,auth.uid());
end $$;

-- The Edge verifies an Auth session or Slack signature and resolves the user
-- from the current link. A view's private_metadata never identifies a manager.
create function public.pilot_read(target uuid,who uuid,link uuid,section text,source text default null)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare
  d jsonb;
  result jsonb;
  prefs jsonb;
  slot jsonb;
  point timestamp;
begin
  if not chief_private.pilot_member(target,who,link) then return null; end if;
  select s.dashboard,jsonb_build_object('revision',s.revision,'owner',c.owner_id=who)
    into d,result from public.manager_spaces s join public.companies c on s.company_id=c.id
    where s.company_id=target and s.manager_id=who;
  if section='guard' then return result; end if;
  prefs:=chief_private.preferences(target,who);
  point:=statement_timestamp() at time zone coalesce(prefs->>'zone','UTC');
  result:=result||jsonb_build_object('preferences',prefs,'today',point::date);
  if section='home' then
    return result||jsonb_build_object(
      'unread',(select count(distinct coalesce(digest_day::text,kind||':'||source_id))
        from chief_private.coach_deliveries where company_id=target and manager_id=who
          and status='delivered' and opened_at is null),
      'briefReady',exists(select from chief_private.coach_deliveries where company_id=target
        and manager_id=who and kind='brief' and status='delivered' and opened_at is null
        and due_at+interval '30 minutes'>statement_timestamp()),
      'followThrough',exists(select from jsonb_array_elements(d->'meetings') m
        where m->>'finished' is distinct from 'true'
          and (m->>'date')::date+(m->>'start')::time+(m->>'minutes')::integer*interval '1 minute'
              between point-interval '1 day' and point),
      'soon',exists(select from jsonb_array_elements(d->'meetings') m
        where m->>'finished' is distinct from 'true'
          and (m->>'date')::date+(m->>'start')::time between point and point+interval '1 day'),
      'overdue',(select count(*) from jsonb_array_elements(d->'tasks') t
        where t->>'done' is distinct from 'true' and (t->>'date')::date<point::date),
      'open',(select count(*) from jsonb_array_elements(d->'tasks') t where t->>'done' is distinct from 'true'),
      'upcoming',(select count(*) from jsonb_array_elements(d->'meetings') m where m->>'finished' is distinct from 'true'));
  elsif section='meetings' then
    return result||jsonb_build_object('meetings',coalesce((select jsonb_agg(jsonb_build_object(
        'id',m->>'id','name',d->'people'->((m->>'person')::integer)->>'name',
        'date',m->>'date','start',m->>'start','past',moment<=point) order by abs(extract(epoch from moment-point)))
      from (select value m,(value->>'date')::date+(value->>'start')::time moment
        from jsonb_array_elements(d->'meetings')
        where value->>'finished' is distinct from 'true') items),'[]'::jsonb));
  elsif section='context' then
    select value into slot from jsonb_array_elements(d->'meetings')
      where value->>'id'=source and value->>'finished' is distinct from 'true';
    if slot is null then return null; end if;
    return result||chief_private.evidence(d,(slot->>'person')::integer)||jsonb_build_object(
      'name',d->'people'->((slot->>'person')::integer)->>'name',
      'date',slot->>'date','start',slot->>'start','id',source,
      'past',(slot->>'date')::date+(slot->>'start')::time<=point,
      'scheduled',exists(select from chief_private.coach_deliveries
        where company_id=target and manager_id=who and kind='brief' and source_id=source));
  elsif section='review' then
    return result||jsonb_build_object('tasks',coalesce((select jsonb_agg(jsonb_build_object(
      'id',t->>'id','text',t->>'text','owner',t->>'owner','date',t->>'date',
      'name',d->'people'->((t->>'person')::integer)->>'name','done',coalesce(t->>'done'='true',false),
      'agreed',t?'meetingId','schedule',j.status) order by coalesce(t->>'done','false')='true',
       t->>'date',t->>'id')
      from jsonb_array_elements(d->'tasks') t left join chief_private.coach_deliveries j
        on j.company_id=target and j.manager_id=who and j.kind='reminder' and j.source_id=t->>'id'),
        '[]'::jsonb));
  elsif section='inbox' then
    return result||jsonb_build_object('items',chief_private.inbox_rows(target,who));
  end if;
  raise exception 'Unknown view';
end $$;

-- Changed context cancels a scheduled approval. No raw observation is copied
-- into the schedule. A previously delivered brief remains an approved record.
alter function chief_private.coach_invalidated(chief_private.coach_deliveries,jsonb) rename to source_invalidated;
create function chief_private.coach_invalidated(j chief_private.coach_deliveries, snapshot jsonb)
returns text language sql stable set search_path='' as $$
  select coalesce(chief_private.source_invalidated(j,snapshot),
    case when j.kind='brief' and j.evidence_hash is not null and j.evidence_hash<>
      encode(sha256(convert_to(chief_private.evidence(snapshot,j.person_index)::text,'UTF8')),'hex')
    then 'cancelled' end)
$$;
revoke all on function chief_private.evidence(jsonb,integer),chief_private.inbox_rows(uuid,uuid),
  chief_private.coach_invalidated(chief_private.coach_deliveries,jsonb) from public,anon,authenticated,service_role;
revoke all on function public.pilot_read(uuid,uuid,uuid,text,text) from public,anon,authenticated;
grant execute on function public.pilot_read(uuid,uuid,uuid,text,text) to service_role;
