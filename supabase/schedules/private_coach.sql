-- Separate operator step after release approval. Run as the migration owner
-- on a database with pg_cron enabled. Named schedule is safe to reapply.
select cron.schedule('private-coach-inbox','* * * * *',
  'select chief_private.deliver_coach()');
