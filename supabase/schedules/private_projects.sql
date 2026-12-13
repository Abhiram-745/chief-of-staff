-- Operator-only, after approval of this transport and the sandbox installation.
-- Does not install pg_net, create a connection or change any manager's opt-in.
-- See transport_preflight.sql. A time-based job never uses a bearer credential.
do $$
declare
  job_name constant text:='chief-project-check';
  job_command constant text:='select chief_private.work_tick()';
begin
  if not exists(select from chief_private.pilot p join chief_private.installs i
      on i.company=p.company and i.team=p.allowed_team where not i.revoking)
    or exists(select from chief_private.installs i where not exists
      (select from chief_private.pilot p where p.company=i.company and p.allowed_team=i.team))
    or exists(select from chief_private.work_sources s where s.provider<>'todoist')
    or not exists(select from pg_extension where extname='pg_cron')
    or not chief_private.net_locked()
    then raise exception 'Check sandbox, source and restricted transport'; end if;
  if exists(select from cron.job where jobname=job_name) then
    if exists(select from cron.job where jobname=job_name and
       (username<>current_user or database<>current_database() or command<>job_command
        or schedule<>'* * * * *' or not active)) then
      raise exception 'Review existing schedule before activation';
    end if;
    return;
  end if;
  perform cron.schedule(job_name,'* * * * *',job_command);
  if not exists(select from cron.job where jobname=job_name and active
      and username=current_user and database=current_database()
      and command=job_command and schedule='* * * * *')
    then raise exception 'Schedule registration failed'; end if;
end $$;
