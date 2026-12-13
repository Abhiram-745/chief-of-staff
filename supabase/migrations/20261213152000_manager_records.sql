-- Performance OS. Raw rows stay in the private schema with default-deny RLS.
-- Explicit projections below require a live session. No direct client writes.
create table chief_private.member_roles (
  company_id uuid not null, manager_id uuid not null,
  role text not null check(role in ('owner','manager','exec','people_admin','coach')),
  expires_at timestamptz,
  primary key(company_id,manager_id,role),
  foreign key(company_id,manager_id) references public.manager_spaces on delete cascade,
  check(role<>'coach' or expires_at is not null)
);
create table chief_private.people (
  company_id uuid not null, manager_id uuid not null, id uuid not null default gen_random_uuid(),
  slack_user_id text check(slack_user_id ~ '^U[A-Z0-9]{1,31}$'),
  email text check(length(email)<=254 and email=lower(email)),
  display_name text not null check(length(btrim(display_name)) between 1 and 100),
  role_title text not null default '' check(length(role_title)<=100),
  active boolean not null default true, is_manager boolean not null default false,
  team_key text check(length(team_key) between 1 and 64),
  origin text not null check(origin in ('member','dashboard','calendar','manual')),
  external_key text not null check(length(external_key) between 1 and 256),
  created_at timestamptz not null default clock_timestamp(),
  primary key(company_id,manager_id,id),
  unique(company_id,manager_id,origin,external_key),
  foreign key(company_id,manager_id) references public.manager_spaces on delete cascade,
  check((origin='member')=is_manager)
);
create unique index people_member on chief_private.people(company_id,manager_id) where is_manager;
create unique index people_email on chief_private.people(company_id,manager_id,email) where active and not is_manager;
create index people_group on chief_private.people(company_id,team_key) where is_manager;
create table chief_private.reporting_lines (
  company_id uuid not null, manager_id uuid not null, manager_person_id uuid not null, report_person_id uuid not null,
  effective_from date not null default current_date, effective_to date,
  primary key(company_id,manager_id,report_person_id,effective_from),
  foreign key(company_id,manager_id,manager_person_id) references chief_private.people on delete cascade,
  foreign key(company_id,manager_id,report_person_id) references chief_private.people on delete cascade,
  check(report_person_id<>manager_person_id and (effective_to is null or effective_to>=effective_from))
);
create index reporting_manager on chief_private.reporting_lines(company_id,manager_id,manager_person_id);
create unique index reporting_current on chief_private.reporting_lines(company_id,manager_id,report_person_id) where effective_to is null;
create table chief_private.goals(
  company_id uuid not null, manager_id uuid not null, person_id uuid not null,
  id uuid primary key default gen_random_uuid(),
  title text not null check(length(btrim(title)) between 1 and 1200),
  status text not null default 'open' check(status in ('open','at_risk','closed','archived')),
  target_date date, updated_at timestamptz not null default now(),
  source_key text not null,
  unique(company_id,manager_id,person_id,source_key),
  foreign key(company_id,manager_id,person_id) references chief_private.people on delete cascade
);
create table chief_private.commitments(
  company_id uuid not null, manager_id uuid not null, report_id uuid not null,
  id uuid primary key default gen_random_uuid(),
  owner_type text not null check(owner_type in ('Me','Report')),
  text text not null check(length(btrim(text)) between 1 and 500),
  due_date date not null, status text not null default 'open' check(status in ('open','done','cancelled')),
  source text not null check(source in ('dashboard','slack','drive','manual')),
  source_key text not null, confirmed_by uuid not null, confirmed_at timestamptz not null default now(),
  completed_at timestamptz,
  foreign key(company_id,manager_id,report_id) references chief_private.people on delete cascade,
  check(confirmed_by=manager_id),
  unique(company_id,manager_id,source,source_key)
);
create index commitment_report on chief_private.commitments(company_id,manager_id,report_id,status,due_date);
create table chief_private.meetings (
  company_id uuid not null, manager_id uuid not null, report_id uuid not null,
  id uuid primary key default gen_random_uuid(),
  external_event_id text not null check(length(external_event_id) between 1 and 500),
  series_id text, starts_at timestamptz not null, ends_at timestamptz not null,
  brief_sent_at timestamptz, notes_ref text, held_at timestamptz, cancelled boolean not null default false,
  origin text not null check(origin in ('dashboard','calendar','manual')),
  check(ends_at>starts_at),
  unique(company_id,manager_id,origin,external_event_id),
  foreign key(company_id,manager_id,report_id) references chief_private.people on delete cascade
);
create index meetings_report on chief_private.meetings(company_id,manager_id,report_id,starts_at);
create index meetings_due on chief_private.meetings(starts_at) where not cancelled;
create table chief_private.connections (
  company_id uuid not null references public.companies on delete cascade,
  id uuid primary key default gen_random_uuid(),
  scope text not null check(scope in ('org','manager')), manager_id uuid,
  provider text not null check(provider in ('linear','jira','github','hubspot','notion','googlecalendar','gmail','googledrive')),
  composio_user_id text not null, connected_account_id text unique, config_id text not null,
  status text not null check(status in ('pending','active','stale','revoking','revoked','reconnect')),
  last_ok_at timestamptz, created_at timestamptz not null default now(),
  authorised_by uuid not null, binding uuid, resource text check(length(resource)<=180),
  foreign key(company_id,manager_id) references public.manager_spaces on delete cascade,
  foreign key(company_id,authorised_by) references public.manager_spaces on delete cascade,
  check((scope='org' and manager_id is null and provider in ('linear','jira','github','hubspot','notion')
      and composio_user_id='org:'||company_id::text)
    or (scope='manager' and manager_id is not null and manager_id=authorised_by and provider in ('googlecalendar','gmail','googledrive')
      and composio_user_id='mgr:'||company_id::text||':'||manager_id::text)),
  unique(company_id,id)
);
create unique index connections_current on chief_private.connections(company_id,manager_id,provider)
  nulls not distinct where status<>'revoked';
create index connection_authoriser on chief_private.connections(company_id,authorised_by);
create table chief_private.signal_events (
  company_id uuid not null, manager_id uuid not null, person_id uuid not null,
  id uuid primary key default gen_random_uuid(), connection_id uuid not null, provider text not null,
  external_id text not null check(length(external_id) between 1 and 180),
  payload_json jsonb not null check(jsonb_typeof(payload_json)='object' and octet_length(payload_json::text)<=4096),
  occurred_at timestamptz not null, expires_at timestamptz not null default now()+interval '7 days',
  unique(company_id,manager_id,connection_id,external_id),
  foreign key(company_id,manager_id,person_id) references chief_private.people on delete cascade,
  foreign key(company_id,connection_id) references chief_private.connections(company_id,id) on delete cascade
);
create index events_person on chief_private.signal_events(company_id,manager_id,person_id,occurred_at);
create index events_connection on chief_private.signal_events(company_id,connection_id);
create index events_expiry on chief_private.signal_events(expires_at);
create table chief_private.signals (
  company_id uuid not null, manager_id uuid not null, report_id uuid not null,
  id uuid primary key default gen_random_uuid(), kind text not null
   check(kind in ('carry','blocker','gap','commitment','stalled_pr','recognise')),
  severity text not null check(severity in ('attention','positive')),
  evidence_json jsonb not null check(jsonb_typeof(evidence_json)='array' and octet_length(evidence_json::text)<=8192),
  unknowns_text text not null, why_now text not null,
  state text not null default 'new' check(state in ('new','sent','acted','dismissed','snoozed')),
  snoozed_until timestamptz, dedupe_key text not null, observed_at timestamptz not null default now(),
  version uuid not null default gen_random_uuid(), draft text check(length(draft)<=900),
  connection_id uuid,
  unique(company_id,manager_id,dedupe_key),
  foreign key(company_id,manager_id,report_id) references chief_private.people on delete cascade,
  foreign key(company_id,connection_id) references chief_private.connections(company_id,id) on delete cascade
);
create index signals_report on chief_private.signals(company_id,manager_id,report_id,state);
create index signals_connection on chief_private.signals(company_id,connection_id);
create table chief_private.flows (
  company_id uuid not null references public.companies on delete cascade,
  manager_id uuid, kind text not null check(kind in ('pre_1on1','post_1on1','monday_plan','friday_wrap','exec_digest','shoulder_tap')),
  schedule_cron text, enabled boolean not null default false,
  delivery_channel text not null default 'slack_dm' check(delivery_channel='slack_dm'),
  version uuid not null default gen_random_uuid(),
  unique nulls not distinct (company_id,manager_id,kind),
  foreign key(company_id,manager_id) references public.manager_spaces on delete cascade
);
create table chief_private.memory_notes(
  company_id uuid not null, manager_id uuid not null, report_id uuid not null,
  id uuid primary key default gen_random_uuid(), content text not null check(length(btrim(content)) between 1 and 1200),
  source text not null check(source in ('confirmed','drive','slack')), connection_id uuid,
  visibility text not null default 'manager' check(visibility='manager'),
  confirmed_at timestamptz not null default clock_timestamp(), expires_at timestamptz not null default now()+interval '30 days',
  foreign key(company_id,manager_id,report_id) references chief_private.people on delete cascade,
  foreign key(company_id,connection_id) references chief_private.connections(company_id,id) on delete cascade
);
create index memory_report on chief_private.memory_notes(company_id,manager_id,report_id,confirmed_at);
create index memory_connection on chief_private.memory_notes(company_id,connection_id);
create index memory_expiry on chief_private.memory_notes(expires_at);
create table chief_private.playbook_chunks (
  company_id uuid not null references public.companies on delete cascade,
  programme_slug text not null, version integer not null check(version>0), topic text not null, title text not null, content text not null,
  primary key(company_id,programme_slug,version,topic)
);
create table chief_private.playbook_overlays (
  company_id uuid not null, programme_slug text not null, version integer not null, topic text not null,
  content text not null check(length(content) between 1 and 600),
  primary key(company_id,programme_slug,version,topic),
  foreign key(company_id,programme_slug,version,topic) references chief_private.playbook_chunks on delete cascade
);
-- pgvector may be installed in extensions or public. Resolve the extension,
-- never a type supplied on a caller-controlled search path.
do $$
declare ns text;
begin
  select n.nspname into strict ns from pg_extension e join pg_namespace n on n.oid=e.extnamespace where e.extname='vector';
  execute format('alter table chief_private.memory_notes add column embedding %I.vector(1536)',ns);
  execute format('alter table chief_private.playbook_chunks add column embedding %I.vector(1536)',ns);
end $$;
create table chief_private.exec_rollups (
  company_id uuid not null references public.companies on delete cascade,
  week_start date not null, team_key text not null, manager_id uuid,
  metrics_json jsonb not null check(jsonb_typeof(metrics_json)='object'),
  unique nulls not distinct (company_id,manager_id,week_start,team_key),
  foreign key(company_id,manager_id) references public.manager_spaces on delete cascade
);

do $$
declare relation text;
begin
  foreach relation in array array['member_roles','people','reporting_lines','goals','commitments','meetings','connections',
    'signal_events','signals','flows','memory_notes','playbook_chunks','playbook_overlays','exec_rollups'] loop
    execute format('alter table chief_private.%I enable row level security',relation);
    execute format('revoke all on table chief_private.%I from public,anon,authenticated,service_role',relation);
  end loop;
end $$;

create function chief_private.has_role(tenant uuid, member uuid, roles text[])
returns boolean language sql stable security definer set search_path='' as $$
  select exists(select from chief_private.member_roles r join public.manager_spaces s using(company_id,manager_id)
    join public.companies c on c.id=s.company_id join auth.users u on u.id=s.manager_id
    where r.company_id=tenant and r.manager_id=member and not s.suspended and u.email_confirmed_at is not null
    and r.role=any(roles) and (r.expires_at is null or r.expires_at>statement_timestamp())
    and (r.role<>'owner' or c.owner_id=r.manager_id))
$$;
create function chief_private.direct(tenant uuid,member uuid,person uuid)
returns boolean language sql stable security definer set search_path='' as $$
  select chief_private.has_role(tenant,member,array['manager']) and exists(
    select from chief_private.reporting_lines l join chief_private.people p
      on p.company_id=l.company_id and p.manager_id=l.manager_id and p.id=l.report_person_id
    join chief_private.people m on m.company_id=l.company_id and m.manager_id=l.manager_id and m.id=l.manager_person_id
    where l.company_id=tenant and l.manager_id=member and l.report_person_id=person
      and p.active and not p.is_manager and m.active and m.is_manager
      and l.effective_from<=current_date and (l.effective_to is null or l.effective_to>current_date))
$$;
revoke all on function chief_private.has_role(uuid,uuid,text[]),chief_private.direct(uuid,uuid,uuid)
  from public,anon,authenticated,service_role;

-- Compatibility bridge. Each source has its own key space. Never copy notes,
-- freeform manager updates or rehearsal drafts from the legacy snapshot.
create function chief_private.sync_records(space public.manager_spaces, initial boolean)
returns void language plpgsql security definer set search_path='' as $$
declare
  tenant uuid:=space.company_id; member uuid:=space.manager_id; d jsonb:=space.dashboard;
  manager_person uuid; person uuid; item jsonb; zone text;
  event_start timestamptz; event_end timestamptz; finish boolean;
begin
  if initial then
    insert into chief_private.member_roles(company_id,manager_id,role) values(tenant,member,'manager') on conflict do nothing;
    insert into chief_private.member_roles(company_id,manager_id,role)
      select tenant,member,'owner' from public.companies where id=tenant and owner_id=member on conflict do nothing;
    insert into chief_private.playbook_chunks(company_id,programme_slug,version,topic,title,content)
      select tenant,'starter',1,topic,title,content from (values
        ('blocker','Ask before solving','What is getting in the way? Ask which decision or resource would help before offering to fix anything.'),
        ('feedback','Start with an observation','Describe one observable event. Ask what the other person saw. Agree a concrete next step and when to check back.'),
        ('delegation','Agree the decision','Name the intended outcome and agree which decisions the other person can take independently.'),
        ('recognise','Make appreciation specific','Name the work that changed, ask what helped, and recognise the contribution privately.')
      ) starter(topic,title,content) on conflict do nothing;
    insert into chief_private.flows(company_id,manager_id,kind,schedule_cron)
      select tenant,member,kind,schedule from (values
        ('pre_1on1',null),('post_1on1',null),('shoulder_tap',null),
        ('monday_plan','30 8 * * 1'),('friday_wrap','0 16 * * 5'),('exec_digest','0 8 * * 1')
      ) defaults(kind,schedule) on conflict do nothing;
  end if;
  insert into chief_private.people(company_id,manager_id,display_name,origin,external_key,is_manager,active)
    values(tenant,member,space.display_name,'member','self',true,not space.suspended)
    on conflict(company_id,manager_id,origin,external_key) do update
      set display_name=excluded.display_name,active=excluded.active returning id into manager_person;
  if space.suspended then return; end if;
  zone:=coalesce(chief_private.preferences(tenant,member)->>'zone','UTC');
  update chief_private.people p set active=false where company_id=tenant and manager_id=member and origin='dashboard'
    and not exists(select from jsonb_array_elements(d->'people') v where v->>'id'=p.external_key);
  for item in select value from jsonb_array_elements(d->'people') loop
    insert into chief_private.people(company_id,manager_id,origin,external_key,display_name,role_title)
      values(tenant,member,'dashboard',item->>'id',item->>'name',item->>'role')
      on conflict(company_id,manager_id,origin,external_key) do update
        set display_name=excluded.display_name,role_title=excluded.role_title,active=true returning id into person;
    insert into chief_private.reporting_lines(company_id,manager_id,manager_person_id,report_person_id)
      values(tenant,member,manager_person,person) on conflict do nothing;
    if length(btrim(coalesce(item->>'goal','')))>0 then
      insert into chief_private.goals as g(company_id,manager_id,person_id,source_key,title)
        values(tenant,member,person,'dashboard',item->>'goal')
        on conflict(company_id,manager_id,person_id,source_key) do update
          set title=excluded.title,updated_at=clock_timestamp(),status='open'
          where g.title is distinct from excluded.title or g.status='archived';
    else
      update chief_private.goals set status='archived' where company_id=tenant and manager_id=member
        and person_id=person and source_key='dashboard';
    end if;
  end loop;
  update chief_private.meetings m set cancelled=true where company_id=tenant and manager_id=member and origin='dashboard'
    and not exists(select from jsonb_array_elements(d->'meetings') v where v->>'id'=m.external_event_id);
  for item in select value from jsonb_array_elements(d->'meetings') loop
    select p.id into strict person from chief_private.people p where company_id=tenant and manager_id=member
      and origin='dashboard' and external_key=item->>'person' and active;
    event_start:=((item->>'date')::date+(item->>'start')::time) at time zone zone;
    event_end:=event_start+make_interval(mins=>(item->>'minutes')::int);
    insert into chief_private.meetings as m(company_id,manager_id,report_id,origin,external_event_id,starts_at,ends_at,held_at)
      values(tenant,member,person,'dashboard',item->>'id',event_start,event_end,case when item->>'finished'='true' then event_end end)
      on conflict(company_id,manager_id,origin,external_event_id) do update
        set report_id=person,starts_at=excluded.starts_at,ends_at=excluded.ends_at,held_at=excluded.held_at,cancelled=false,
          brief_sent_at=case when m.starts_at=excluded.starts_at and m.report_id=person then m.brief_sent_at end;
  end loop;
  update chief_private.commitments c set status='cancelled' where company_id=tenant and manager_id=member and source='dashboard'
    and not exists(select from jsonb_array_elements(d->'tasks') v where v->>'id'=c.source_key);
  for item in select value from jsonb_array_elements(d->'tasks') loop
    select p.id into strict person from chief_private.people p where company_id=tenant and manager_id=member
      and origin='dashboard' and external_key=item->>'person' and active;
    finish:=coalesce(item->>'done'='true',false);
    insert into chief_private.commitments as c(company_id,manager_id,report_id,source,source_key,owner_type,text,due_date,status,confirmed_by,completed_at)
      values(tenant,member,person,'dashboard',item->>'id',item->>'owner',item->>'text',(item->>'date')::date,
        case when finish then 'done' else 'open' end,member,case when finish then coalesce((item->>'completed')::date,now()) end)
      on conflict(company_id,manager_id,source,source_key) do update set
        report_id=person,owner_type=excluded.owner_type,text=excluded.text,due_date=excluded.due_date,status=excluded.status,
        completed_at=case when finish then coalesce(c.completed_at,excluded.completed_at) end,
        confirmed_at=case when (c.report_id,c.owner_type,c.text,c.due_date) is distinct from
          (person,excluded.owner_type,excluded.text,excluded.due_date) then now() else c.confirmed_at end;
  end loop;
end $$;
create function chief_private.records_changed() returns trigger language plpgsql security definer set search_path='' as $$
begin
  perform chief_private.sync_records(new,tg_op='INSERT');
  return new;
end $$;
revoke all on function chief_private.sync_records(public.manager_spaces,boolean),chief_private.records_changed()
  from public,anon,authenticated,service_role;
create trigger manager_projection after insert or update of dashboard,display_name,suspended on public.manager_spaces
  for each row execute function chief_private.records_changed();
-- No dashboard update, reminder delivery or automatic flow activation during backfill.
do $$
declare s public.manager_spaces;
begin
  for s in select * from public.manager_spaces for update loop
    perform chief_private.sync_records(s,true);
  end loop;
end $$;

-- Programmatic access is through the same aggregate for Slack and the web.
-- Suppress each denominator independently. If a small team could be isolated
-- by subtracting other teams from the whole org, withhold the team breakdown.
create function chief_private.weekly_health(tenant uuid, reader uuid)
returns jsonb language sql stable security definer set search_path='' as $$
with cohort as (
 select p.manager_id,coalesce(p.team_key,'Unassigned') team,
   (select count(*) from chief_private.people r where r.company_id=tenant and r.manager_id=p.manager_id
    and chief_private.direct(tenant,p.manager_id,r.id)) reports,
   (select count(distinct m.report_id) from chief_private.meetings m where m.company_id=tenant
    and m.manager_id=p.manager_id and m.held_at between statement_timestamp()-interval '21 days' and statement_timestamp()
    and not m.cancelled and chief_private.direct(tenant,p.manager_id,m.report_id)) covered,
   (select count(*) from chief_private.commitments c where c.company_id=tenant and c.manager_id=p.manager_id and c.status<>'cancelled'
    and c.due_date between current_date-27 and current_date and chief_private.direct(tenant,p.manager_id,c.report_id)) due,
   (select count(*) from chief_private.commitments c where c.company_id=tenant and c.manager_id=p.manager_id and c.status='done'
    and c.due_date between current_date-27 and current_date and chief_private.direct(tenant,p.manager_id,c.report_id)) done,
   exists(select from chief_private.goals g where g.company_id=tenant and g.manager_id=p.manager_id and g.status='at_risk'
     and chief_private.direct(tenant,p.manager_id,g.person_id)) as risk,
   exists(select from chief_private.flows f where f.company_id=tenant and f.manager_id=p.manager_id and f.enabled
     and f.kind<>'exec_digest') as enrolled,
   exists(select from chief_private.signals s where s.company_id=tenant and s.manager_id=p.manager_id
     and s.state in ('new','sent') and s.severity='attention' and chief_private.direct(tenant,p.manager_id,s.report_id)) as attention
 from chief_private.people p where p.company_id=tenant and p.is_manager and p.active
   and chief_private.has_role(tenant,p.manager_id,array['manager'])
   and chief_private.has_role(tenant,reader,array['exec','owner'])
), metrics as (
 select team,count(*) n,jsonb_build_object(
   'activeManagers',count(*),
   'coverage',case when count(*) filter(where reports>0)>=5 then round(sum(covered)*100/nullif(sum(reports),0)) end,
   'followThrough',case when count(*) filter(where due>0)>=5 then round(sum(done)*100/nullif(sum(due),0)) end,
   'goalsAtRisk',case when count(*) filter(where reports>0)>=5 then count(*) filter(where risk) end,
   'support',case when count(*) filter(where reports>0)>=5 then count(*) filter(where attention) end,
   'flowAdoption',round(count(*) filter(where enrolled)*100.0/count(*))) data
 from cohort group by grouping sets ((),(team)) having count(*)>0
)
select case when not chief_private.has_role(tenant,reader,array['owner','exec']) then null
  when coalesce((select n from metrics where team is null),0)<5 then '{"suppressed":true,"minimum":5}'::jsonb
  else jsonb_build_object('minimum',5,'week',date_trunc('week',current_date)::date,
    'org',(select data from metrics where team is null),
    'teams',case when not exists(select from metrics where team is not null and (n<5 or team='Unassigned'))
      then (select jsonb_agg(data||jsonb_build_object('team',team) order by team) from metrics where team is not null) end) end
$$;
revoke all on function chief_private.weekly_health(uuid,uuid) from public,anon,authenticated,service_role;

create function chief_private.manager_overview(tenant uuid,reader uuid)
returns jsonb language plpgsql stable security definer set search_path='' as $$
declare manager boolean:=chief_private.has_role(tenant,reader,array['manager']);
  executive boolean:=chief_private.has_role(tenant,reader,array['exec','owner']);
begin
  if not manager and not executive then return null; end if;
  return jsonb_build_object(
    'exec',executive,'manager',manager,'owner',chief_private.has_role(tenant,reader,array['owner']),
    'people',coalesce((select jsonb_agg(jsonb_build_object('id',p.id,'name',p.display_name,'role',p.role_title,
      'origin',p.origin,'localId',case when p.origin='dashboard' then p.external_key end,
      'goals',coalesce((select jsonb_agg(jsonb_build_object('id',g.id,'title',g.title,'status',g.status,'date',g.target_date))
        from chief_private.goals g where g.company_id=tenant and g.manager_id=reader and g.person_id=p.id and g.status<>'archived'),'[]'),
      'meetings',coalesce((select jsonb_agg(jsonb_build_object('id',m.id,'start',m.starts_at,'end',m.ends_at,'held',m.held_at,'origin',m.origin,
        'localId',case when m.origin='dashboard' then m.external_event_id end) order by m.starts_at)
        from chief_private.meetings m where m.company_id=tenant and m.manager_id=reader and m.report_id=p.id
          and not m.cancelled and m.held_at is null and m.ends_at>now()-interval '7 days'),'[]'),
      'commitments',coalesce((select jsonb_agg(jsonb_build_object('id',c.id,'text',c.text,'owner',c.owner_type,'date',c.due_date,'source',c.source)
        order by c.due_date) from chief_private.commitments c where c.company_id=tenant and c.manager_id=reader and c.report_id=p.id and c.status='open'),'[]')
      ) order by p.display_name,p.id) from chief_private.people p where p.company_id=tenant and manager_id=reader and manager
      and chief_private.direct(tenant,reader,p.id)),'[]'),
    'flows',coalesce((select jsonb_agg(jsonb_build_object('kind',f.kind,'enabled',f.enabled,'version',f.version) order by f.kind)
      from chief_private.flows f where company_id=tenant and manager_id=reader and
        ((manager and f.kind<>'exec_digest') or (executive and f.kind='exec_digest'))),'[]'),
    'connections',coalesce((select jsonb_agg(jsonb_build_object('provider',c.provider,'scope',c.scope,'status',c.status,
      'checked',c.last_ok_at,'resource',c.resource) order by c.provider)
      from chief_private.connections c where c.company_id=tenant and c.status<>'revoked' and
       ((c.manager_id=reader and manager) or (c.scope='org' and chief_private.has_role(tenant,reader,array['owner'])))),'[]'),
    'signals',coalesce((select jsonb_agg(jsonb_build_object('id',s.id,'report',s.report_id,'kind',s.kind,'version',s.version,
        'state',s.state,'evidence',s.evidence_json,'why',s.why_now,'unknown',s.unknowns_text,'draft',s.draft,'until',s.snoozed_until)
      order by s.observed_at desc) from chief_private.signals s where s.company_id=tenant and s.manager_id=reader and manager
        and chief_private.direct(tenant,reader,s.report_id) and s.state<>'dismissed' and
        (s.connection_id is null or exists(select from chief_private.connections c where c.id=s.connection_id
          and c.company_id=tenant and c.status='active'))),'[]'));
end $$;
revoke all on function chief_private.manager_overview(uuid,uuid) from public,anon,authenticated,service_role;

create function public.performance_overview(target uuid,section text default 'manager')
returns jsonb language plpgsql stable security definer set search_path='' as $$
begin
  perform chief_private.require_session();
  if section='manager' then return chief_private.manager_overview(target,auth.uid()); end if;
  if section='exec' then return chief_private.weekly_health(target,auth.uid()); end if;
  return null;
end $$;
revoke all on function public.performance_overview(uuid,text) from public,anon,authenticated;
grant execute on function public.performance_overview(uuid,text) to authenticated;
