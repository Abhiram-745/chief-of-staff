-- Only delivery identifiers are retained. No messages, goals or manager names.
create table public.slack_receipts (
  event_id text primary key,
  created_at timestamptz not null default now()
);
alter table public.slack_receipts enable row level security;
revoke all on public.slack_receipts from public, anon, authenticated;

create function public.claim_slack_event(receipt text)
returns boolean language plpgsql security invoker set search_path = ''
as $$
begin
  delete from public.slack_receipts where created_at < now() - interval '1 day';
  insert into public.slack_receipts (event_id) values (receipt)
    on conflict do nothing;
  return found;
end;
$$;
grant insert, select, delete on public.slack_receipts to service_role;
revoke execute on function public.claim_slack_event(text) from public, anon, authenticated;
grant execute on function public.claim_slack_event(text) to service_role;
