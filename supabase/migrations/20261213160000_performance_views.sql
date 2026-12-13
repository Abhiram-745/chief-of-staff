-- Surface the confirmed scheduler configuration separately from opt-in.
-- A named cron entry on its own is insufficient.
create function chief_private.flow_schedule_active() returns boolean
language plpgsql stable set search_path='' as $$
begin
  if not exists(select from pg_extension where extname='pg_cron')
    or to_regprocedure('chief_private.net_locked()') is null then return false; end if;
  return chief_private.net_locked() and exists(select from cron.job where jobname='performance-private-flows'
    and active and username=current_user and database=current_database()
    and command='select chief_private.flow_tick()' and schedule='* * * * *');
end $$;
revoke all on function chief_private.flow_schedule_active() from public,anon,authenticated,service_role;

create or replace function chief_private.current_records(tenant uuid,member uuid)
returns jsonb language plpgsql stable set search_path='' as $$
declare data jsonb:=chief_private.manager_overview(tenant,member);
begin
  if data is null then return null; end if;
  -- Include a meeting version for capture, never a calendar identifier.
  return data||jsonb_build_object(
    'scheduled',chief_private.flow_schedule_active(),
    'paired',exists(select from public.slack_links l where l.company_id=tenant and l.manager_id=member and l.actor is not null
      and chief_private.pilot_member(tenant,member,l.binding)),
    'completed',coalesce((select jsonb_agg(row_data order by finished desc) from (
       select jsonb_build_object('id',c.id,'report',c.report_id,'text',c.text,'owner',c.owner_type,'at',c.completed_at) row_data,c.completed_at finished
       from chief_private.commitments c where c.company_id=tenant and c.manager_id=member
         and c.status='done' and c.source<>'dashboard' and chief_private.direct(tenant,member,c.report_id)
       order by c.completed_at desc limit 30) recent),'[]'),
    'people',coalesce((select jsonb_agg(p||jsonb_build_object('meetings',coalesce((select jsonb_agg(v||jsonb_build_object('version',m.version)
      order by m.starts_at) from jsonb_array_elements(p->'meetings') v join chief_private.meetings m
      on m.id=(v->>'id')::uuid and m.company_id=tenant and m.manager_id=member),'[]'))) from jsonb_array_elements(data->'people') p),'[]'),
    'signals',coalesce((select jsonb_agg(v||jsonb_build_object(
        'localTasks',coalesce((select jsonb_agg(c.source_key) from chief_private.commitments c
          where c.company_id=tenant and c.manager_id=member and c.report_id=s.report_id and c.source='dashboard'
            and s.kind='commitment' and exists(select from jsonb_array_elements(s.evidence_json) proof where proof->>'id'=c.id::text)),'[]'),
        'tool',(select provider from chief_private.connections where company_id=tenant and id=s.connection_id))
        order by s.observed_at desc) from jsonb_array_elements(data->'signals') v join chief_private.signals s
      on s.id=(v->>'id')::uuid and s.company_id=tenant and s.manager_id=member
      where chief_private.evidence_current(s,statement_timestamp())),'[]'));
end $$;
-- No private prompts, notes, identity lists or per-person measures are
-- included in programme progress. Only count managers with an active role.
create function chief_private.executive_view(tenant uuid,reader uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare result jsonb:=chief_private.weekly_health(tenant,reader); history jsonb; engagement jsonb;
begin
  if result is null or result->'org' is null then return result; end if;
  with cohort as (
    select p.manager_id,
      exists(select from chief_private.commitments c where c.company_id=tenant and c.manager_id=p.manager_id and c.status<>'cancelled'
        and c.confirmed_at>statement_timestamp()-interval '28 days' and chief_private.direct(tenant,p.manager_id,c.report_id)) engaged,
      exists(select from chief_private.meetings m where m.company_id=tenant and m.manager_id=p.manager_id and not m.cancelled
        and m.held_at between statement_timestamp()-interval '21 days' and statement_timestamp() and chief_private.direct(tenant,p.manager_id,m.report_id)) held,
      exists(select from chief_private.work_grants g join chief_private.connections a on g.connection_id=a.id and a.company_id=g.company_id
        where g.company_id=tenant and g.manager_id=p.manager_id and a.status='active' and chief_private.direct(tenant,p.manager_id,g.report_id)) linked,
      exists(select from chief_private.signals s where s.company_id=tenant and s.manager_id=p.manager_id and s.connection_id is not null
        and s.severity='attention' and s.state in ('new','sent') and chief_private.evidence_current(s,statement_timestamp())) risk
    from chief_private.people p where p.company_id=tenant and p.is_manager and p.active and chief_private.has_role(tenant,p.manager_id,array['manager'])
  )
  select jsonb_build_object(
    'agreements',round(count(*) filter(where engaged)*100.0/nullif(count(*),0)),
    'held',round(count(*) filter(where held)*100.0/nullif(count(*),0)),
    'projectRisk',case when count(*) filter(where linked)>=5 then count(*) filter(where linked and risk) end
  ) into engagement from cohort having count(*)>=5;
  select coalesce(jsonb_agg(jsonb_build_object('week',week_start,'coverage',metrics_json->'coverage',
    'followThrough',metrics_json->'followThrough') order by week_start),'[]') into history
    from chief_private.exec_rollups where company_id=tenant and manager_id is null and team_key='org'
      and week_start between current_date-55 and current_date-1 and (metrics_json->>'activeManagers')::int>=5;
  return result||jsonb_build_object('programme',engagement,'history',history);
end $$;
revoke all on function chief_private.executive_view(uuid,uuid) from public,anon,authenticated,service_role;

create or replace function public.performance_overview(target uuid,section text default 'manager')
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  perform chief_private.require_session();
  if section='manager' then return chief_private.current_records(target,auth.uid()); end if;
  if section='exec' then return chief_private.executive_view(target,auth.uid()); end if;
  return null;
end $$;
