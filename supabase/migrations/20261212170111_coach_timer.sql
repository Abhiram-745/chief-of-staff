-- One server clock for opt-in in-app notifications. Local databases without
-- pg_cron run the worker directly in tests. Never take over a different job.
do $schedule$
begin
  if not exists (select from pg_catalog.pg_extension where extname = 'pg_cron') then
    raise notice 'pg_cron unavailable, no private coach timer installed';
    return;
  end if;
  if exists (select from cron.job where jobname = 'private-coach-inbox') then
    raise exception 'existing job';
  end if;
  perform cron.schedule('private-coach-inbox', '* * * * *',
    'select chief_private.deliver_coach()');
  if not exists (select from cron.job where jobname = 'private-coach-inbox'
    and active and username = current_user and database = current_database()
    and schedule = '* * * * *' and command = 'select chief_private.deliver_coach()') then
    raise exception 'schedule registration failed';
  end if;
end $schedule$;
