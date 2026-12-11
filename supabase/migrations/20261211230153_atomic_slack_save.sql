-- Commit the receipt and the requested change together before acknowledging Slack.
-- A null result means Slack already delivered the event.
create function public.accept_slack_command(receipt text, workspace text, sender text, operation text, content text)
returns boolean language plpgsql security invoker set search_path='' as $$
begin
  if not public.claim_slack_event(receipt) then return null; end if;
  return public.slack_command(workspace, sender, operation, content);
end $$;
revoke execute on function public.accept_slack_command(text,text,text,text,text) from public,anon,authenticated;
grant execute on function public.accept_slack_command(text,text,text,text,text) to service_role;
