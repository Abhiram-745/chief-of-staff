-- Optional operator preflight. This is deliberately outside the migration chain.
-- Never install an extension, change the transport's permissions, make an
-- HTTP request or schedule a job here. Missing or permissive pg_net fails shut.
-- Run only after an operator has independently approved and restricted pg_net.
create or replace function chief_private.net_locked() returns boolean
language sql stable set search_path='' as $$
  select exists(select from pg_extension where extname='pg_net')
    and to_regprocedure('net.http_post(text,jsonb,jsonb,jsonb,integer)') is not null
    and not exists(
    select from pg_roles r where r.rolname in ('anon','authenticated','service_role') and (
      has_schema_privilege(r.oid,to_regnamespace('net'),'USAGE,CREATE')
      or exists(select from pg_proc p where p.pronamespace=to_regnamespace('net')
        and has_function_privilege(r.oid,p.oid,'EXECUTE'))
      or exists(select from pg_class t where t.relnamespace=to_regnamespace('net')
        and ((t.relkind in ('r','v','m','p') and has_table_privilege(r.oid,t.oid,'SELECT,INSERT,UPDATE,DELETE,TRUNCATE'))
          or (t.relkind='S' and has_sequence_privilege(r.oid,t.oid,'USAGE,SELECT,UPDATE'))))
    )
  )
$$;
revoke all on function chief_private.net_locked() from public,anon,authenticated,service_role;


-- A fresh deployment without pg_net returns false. No user-supplied URL,
-- ticket, provider state or HTTP response is accepted or returned.
select chief_private.net_locked() as restricted;
