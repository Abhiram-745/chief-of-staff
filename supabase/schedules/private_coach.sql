-- MANUAL, never part of database migration. This script enables App Home only.
-- Run transport_preflight.sql first as the same operator. Do not alter the
-- existing private-coach-inbox job or enable project polling by implication.
do $$
declare
  job_name constant text:='chief-private-home';
  job_command constant text:='select chief_private.pilot_tick()';
begin
  if not exists(select from chief_private.pilot p join chief_private.installs i
      on i.company=p.company and i.team=p.allowed_team where not i.revoking)
    or exists(select from chief_private.installs i where not exists
      (select from chief_private.pilot p where p.company=i.company and p.allowed_team=i.team))
    or not exists(select from pg_extension where extname='pg_cron')
    or not chief_private.net_locked()
    then raise exception 'Check approved installations and scheduler availability'; end if;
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
