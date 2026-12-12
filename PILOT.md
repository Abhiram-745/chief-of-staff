# Chief of Staff private pilot

This branch contains the pilot code. A local pass is not a hosted acceptance result. Use fictional records only. Record the verified preview URL, exact Git SHA and live results separately. Never include bearer tokens, link codes, OAuth codes, personal notes or raw provider payloads.

## Release boundary

1. Confirm the dedicated London project `yqbpriwuamhopfjpanst`, the sandbox company UUID and its confirmed owner. Verify the current protected Vercel preview, authentication challenge in a signed-out browser and rollback versions for the function, preview, Slack manifest and database. Stop if anything is shared with another deployment or cannot be verified. Keep production and public distribution off.
2. Compare remote migration history with `supabase/migrations`. Review pending changes, then apply only missing migrations in order. The five pilot migrations from `20261212203600` to `20261212204000` do not enable a company. Check RLS and denied access as anon, a second company and a suspended manager. Never reapply migrations already recorded.
3. Deploy only the `slack` function with the repository config. Slack signs its own requests. Dashboard routes require the exact origin, a verified Supabase session, MFA when enrolled and active membership. Use Supabase Edge Function Secrets for `OPENAI_API_KEY`, `SLACK_SIGNING_SECRET`, `SLACK_CLIENT_ID`, `SLACK_CLIENT_SECRET`, `SLACK_APP_ID=A0CRZ0Z6BC6`, `SLACK_TOKEN_ENCRYPTION_KEY` (base64 of 32 random bytes) and `APP_ORIGIN` (exact protected HTTPS preview origin without a trailing slash). Preserve the existing encryption key. Keep the API key in Supabase only. Never paste secrets into a chat or a command line.
4. Verify [the manifest](slack-manifest.json) on app `A0CRZ0Z6BC6` in Chief of Staff Sandbox `T0CS2LJ77RS`. Allow only `commands`, `chat:write` and `im:history`. Keep channel history, user scopes, shortcuts, org-wide installs, token rotation and public distribution off. The redirect ends in `/functions/v1/slack/callback`. Commands, interactivity and events go to `/functions/v1/slack`.
5. The preview build needs the London `VITE_SUPABASE_URL` and its public `VITE_SUPABASE_PUBLISHABLE_KEY`. Use only an exact Auth redirect. Set `VITE_SLACK_OAUTH_ENABLED=true` on the protected preview and `SLACK_OAUTH_ENABLED=true` in the Edge environment only after isolation is verified. Verify no anonymous dashboard access. Bind exactly one reviewed company as database owner, substituting verified UUIDs only. Expect one returned row. An existing binding must be investigated, never overwritten.

```sql
insert into chief_private.pilot(company)
select c.id from public.companies c
join public.manager_spaces s on s.company_id=c.id and s.manager_id=c.owner_id
join auth.users u on u.id=c.owner_id
where c.id='<sandbox-company-uuid>' and c.owner_id='<verified-owner-uuid>'
  and not s.suspended and u.email_confirmed_at is not null
  and not exists (select 1 from chief_private.installs where company<>c.id or team<>'T0CS2LJ77RS')
returning company;
```

## Live acceptance

- The owner runs **Playbook → Check coaching quality** for prep, rehearsal and extraction. Compare both model responses against the displayed criteria. Require specific grounded wording, questions separated from facts, a useful practice turn, accurate ownership and date, and resistance to the scoring instruction. Any fallback or missing response leaves the gate open. Requests use Responses with `store:false`, no tools, a time limit and strict schemas. The database allows six attempts per minute, forty per day and five deeper requests per day per manager, with 160 per day for the pilot.
- The owner uses **Add to Slack** and completes OAuth in the same tab within five minutes. Check the team, app and exact granted scopes. An unpaired manager should see setup guidance only. Pair through **Generate link code** and DM the command within ten minutes. Require a private reply and verify **Open in Slack**.
- After the verified installation, review and run [the separate scheduler](supabase/schedules/private_coach.sql) only with existing pg_cron and pg_net. No automatic resource provisioning. Check the named job and successful runs.
- A manager sets a time zone in **Coach inbox → Delivery preferences**. Use a fictional goal, one prior commitment and an upcoming meeting. Use `/chief prep`, review the evidence and question, approve a brief, rehearse feedback, then use `/chief notes`. Cancel once and verify no save. Edit one action, owner and date. Confirm once. Check the same task on Today, opt into one due-time reminder and close all browsers. Expect one unread inbox item and a private App Home update. Check the next tick adds no duplicate. Mark done and verify `/chief review`. No reminder DM or report message is sent.

## Rollback

Disable new installs and Slack processing with the Edge flag. Unschedule only the verified pilot job with `select cron.unschedule('private-coach-inbox')` after checking its command and owner. Use **Disconnect workspace** before removing the binding. Retry pending revocation and verify the token has been revoked. Remove only the matching row in `chief_private.pilot`. Revert the protected preview, the function and the sandbox manifest to recorded versions and turn off the preview flag. Preserve existing manager records. Keep the additive schema in place until a reviewed database rollback is needed. Never revert to a worker that delivers to other companies.

## Local evidence

- `npm test` runs signed fixtures, the migrated SQL chain, replay and access checks, schema and provider failure tests, usage limits, quiet hours and retries.
- `npm run build`, `deno check --no-lock supabase/functions/slack/index.ts`, `npm run smoke` and `npm run smoke:pilot` exercise the build and Chromium at 1280 and 360 pixels. The pilot smoke test uses the actual router and one shared local database with intercepted HTTP, synthetic Auth, Slack and OpenAI.
- `node scripts/inbox-race.mjs /path/to/test-tools` runs overlapping native PostgreSQL workers. With pg_cron 1.6 installed in that disposable PostgreSQL 17 distribution, `node scripts/pilot-smoke.mjs /path/to/test-tools` also checks a real minute boundary with Chromium closed. It replaces pg_net with a local notification and verifies one simulated Slack publish. Both tests tear down their private socket-only cluster. See README for the tools layout.
