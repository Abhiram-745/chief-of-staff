-- Operator only, after worker deploy, sandbox consent and transport preflight.
-- The scheduled SQL contains no credential, tenant input or user-controlled URL.
do $$
declare job_name constant text:='performance-private-flows';
  command_text constant text:='select chief_private.flow_tick()';
begin
  if not exists(select from pg_extension where extname='pg_cron')
    or to_regclass('pgmq.q_performance_slack') is null or to_regclass('pgmq.q_performance_work') is null
    or not exists(select from chief_private.installs i join chief_private.pilot p on p.company=i.company and p.allowed_team=i.team where not i.revoking)
    or not chief_private.net_locked() then raise exception 'Check installation, queue and restricted transport'; end if;
  if exists(select from cron.job where jobname=job_name) then
    if exists(select from cron.job where jobname=job_name and
       (username<>current_user or database<>current_database() or command<>command_text
        or schedule<>'* * * * *' or not active)) then
      raise exception 'Review existing schedule before activation';
    end if;
    return;
  end if;
  perform cron.schedule(job_name,'* * * * *',command_text);
end $$;
