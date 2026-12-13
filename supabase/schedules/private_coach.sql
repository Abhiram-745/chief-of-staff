-- Run only after verifying the approved installs and encrypted source config.
-- Keep the existing private inbox job and its previous recipients intact.
do $$
begin
  if not exists(select from chief_private.pilot p join chief_private.installs i
      on i.company=p.company and i.team=p.allowed_team where not i.revoking)
    or exists(select from chief_private.installs i where not exists
      (select from chief_private.pilot p where p.company=i.company and p.allowed_team=i.team))
    or not exists(select from pg_extension where extname='pg_cron')
    or not exists(select from pg_extension where extname='pg_net')
    then raise exception 'Check approved installations and scheduler availability'; end if;
  if exists(select from cron.job where jobname in ('chief-private-home','chief-project-check')
      and (username<>current_user or database<>current_database() or command<>case jobname
        when 'chief-private-home' then 'select chief_private.pilot_tick()'
        else 'select chief_private.work_tick()' end))
    then raise exception 'Review existing schedule before activation'; end if;
  perform cron.schedule('chief-private-home','* * * * *','select chief_private.pilot_tick()');
  perform cron.schedule('chief-project-check','* * * * *','select chief_private.work_tick()');
end $$;
