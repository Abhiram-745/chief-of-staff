-- Validate the calling role via PostgREST even when the gateway exchanges
-- a server key for a short-lived token. No data access or role escalation.
create function public.instabox_operator() returns boolean
language sql stable security invoker set search_path='' as $$
  select current_user = 'service_role'
$$;
revoke all on function public.instabox_operator() from public,anon,authenticated;
grant execute on function public.instabox_operator() to service_role;
