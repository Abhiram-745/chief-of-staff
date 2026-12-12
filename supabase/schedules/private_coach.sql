-- Operator step for the verified London sandbox only. No extension creation,
-- installation or activation by migrations. See PILOT.md before running.
do $$
begin
  if not exists (select 1 from chief_private.pilot p join chief_private.installs i
      on i.company=p.company where i.team='T0CS2LJ77RS' and not i.revoking)
    or exists(select from chief_private.installs where team<>'T0CS2LJ77RS')
    or not exists(select from pg_extension where extname='pg_cron')
    or not exists(select from pg_extension where extname='pg_net')
    then raise exception 'Verify sandbox installation and available extensions'; end if;
  if exists(select from cron.job where jobname='private-coach-inbox'
      and (username<>current_user or command<>'select chief_private.pilot_tick()'))
    then raise exception 'Review existing schedule before activation'; end if;
  perform cron.schedule('private-coach-inbox','* * * * *','select chief_private.pilot_tick()');
end $$;
