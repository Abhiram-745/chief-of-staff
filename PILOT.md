# Performance OS protected pilot

## Checkpoint on 13 December 2026

The repository is ahead of London. Use fictional fixtures only. Keep public distribution, production, staff sending, live Linear, model spending and VM creation off. The steps below describe a future operator-controlled release. No hosted changes were made to apply these phases.

| Surface | Last verified state |
| --- | --- |
| Supabase | Dedicated project `yqbpriwuamhopfjpanst` in `eu-west-2` reported healthy. All 20 previously recorded versions and names matched through `20261212220227_work_actions.sql`. |
| Edge | Deployed `slack` v16 matched the 15 files at `4155a66fa29fdf110e3a3e48de92ef2b605413f2`. Its health route reported Slack and Linear disabled. The agent, connections and worker changes below are local/Git only. |
| Access | The approved fictional company exists with no Slack installation or work source. Retain that binding. A service-only readiness check reported `access_required` for both Slackbot and Todoist. No live grant or customer task has been tested. |
| Scheduling | The existing `private-coach-inbox` timer was active. No App Home or project schedule was active. London lacked `pg_net`. Local pg_cron tests substitute a private SQL capture for HTTP. |
| Web | Protected deployment of this commit remains unverified. Today supports the existing follow-up and Todoist workflows. The new normalised data and aggregate APIs, Slack Home and Flows still need their full React views. |

## Remaining pilot work

### Engineering

- [ ] Connect React Today to the new manager signal and completed-action projections. Merge existing follow-ups once by stable ID. Carry draft edits, snooze, dismissal and resolution across both clients using the current record version. Cover stale edits, revoked access, loading and retry states.
- [ ] Wire People to confirmed reporting lines, goals, calendar meetings and non-dashboard commitments. Keep existing dashboard records and manual 1:1 workflows available. Check repeated imports, moved or cancelled meetings and expired connections.
- [ ] Add the server-backed Flows toggles to the web UI. Distinguish them from the existing browser-only Routines previews. Show opt-in, time zone, quiet hours, pause, scheduler availability and failed deliveries accurately.
- [ ] Build the owner and manager Connections UI for the new catalogue. Include consent, project selection, separate owner assignment and manager mapping, calendar rescan, reconnect, disconnect and pending revocation. Keep Slack and Todoist setup intact. Add reviewed trigger provisioning and a way to confirm the resource and last verified event.
- [ ] Build the Exec tabs for Org, Team, Manager consistency and Programme progress from the aggregate API. Verify expired roles, the minimum cohort of five and suppression of small groups. Present recorded adoption and follow-through accurately. Training completion needs its own verified data.
- [ ] Test the finished screens in light and dark modes at 390 and 1440 pixels, with keyboard navigation, focus restoration, mobile dialogs and browser reloads. Retain the existing 360 and 1280 pixel regression journeys.
- [ ] Review controlled connector support before enabling it. GitHub and Jira need real payload and permission checks. The existing GitHub profile is for read access to public data only. Calendar candidate selection and single-document Drive extraction need provider validation. Gmail, HubSpot and Notion only have consent profiles. Leave Linear disconnected.
- [ ] Review Sam's approved programme, versions and company overlays. The current implementation retrieves a starter skill by topic and scoped confirmed context. Vector search has no populated embeddings. Evaluate safe coaching output with fictional cases before enabling a model budget.
- [ ] Exercise redacted operational monitoring and recovery for delayed queues, failed revocations, lost acknowledgements and provider limits. Check retention, expiry and removal of derived data. Review remaining [security evidence and gaps](SECURITY-CHECKLIST.md).

### Owner and operator gates

- [ ] Reconcile the six local migrations and the v16 Edge baseline. Approve, deploy and verify the London changes as described below. Preserve existing records, bindings and encryption keys.
- [ ] Verify the protected Preview build and exact origin. Resolve Composio access, configure only approved toolkits and signing secrets, and obtain explicit approval for the requested Slack scopes.
- [ ] Approve restricted scheduling and verify real worker health. Choose a single authorized work source and one fictional project for the test. Prove the Slack install, verified pairing, one private card with the browser closed, cross-client decisions, quiet hours, retry, revocation and tenant isolation. Cached Slack Home should show counts and meeting times. Report details require **View privately**.
- [ ] Keep model access optional, staff sending disabled and production out of scope. The live pilot remains unverified until the above checks pass.

## Reconcile London before deployment

1. Verify the project ID, region, health and migration ledger again. Use the project-scoped Management API with a protected operator session. Compare `GET /v1/projects/yqbpriwuamhopfjpanst`, `GET /v1/projects/yqbpriwuamhopfjpanst/database/migrations` and `GET /v1/projects/yqbpriwuamhopfjpanst/functions` on `api.supabase.com`. Compare the deployed Slack bundle with the v16 baseline and review the diff to the release SHA. Stop on unexpected drift. Keep the existing binding and token encryption key.
2. Verify pgcrypto, pgmq, vector and pg_cron are enabled. Test the exact migration chain in an isolated database first. Review a recoverable backup. After approval, apply only missing versions in the following order with the migrations endpoint `POST /v1/projects/yqbpriwuamhopfjpanst/database/migrations` using each file's version, name and SQL as the query. Verify the ledger after each step. Do not replay versions, reset the database or run a blanket push.
   - `20261213095500_composio_pilot.sql`
   - `20261213151000_slack_agent.sql`
   - `20261213152000_manager_records.sql`
   - `20261213153000_composio_connections.sql`
   - `20261213154500_private_flows.sql`
   - `20261213160000_performance_views.sql`
3. Configure the reviewed secrets below with switches off. Deploy only the named functions from the verified checkout after approval. The pinned CLI uses the existing authorized operator session. The config allows signed webhooks and single-use wakes through the gateway. The handlers enforce signature, session, service or one-time ticket checks by route.

```sh
supabase functions deploy composio --project-ref yqbpriwuamhopfjpanst --no-verify-jwt
supabase functions deploy worker --project-ref yqbpriwuamhopfjpanst --no-verify-jwt
supabase functions deploy slack --project-ref yqbpriwuamhopfjpanst --no-verify-jwt
```

4. Verify new bundle hashes, `GET /functions/v1/slack/health`, protected `POST /functions/v1/slack/source-readiness`, and anonymous rejection for the worker, connect and webhook endpoints. Never print provider replies, tokens, OAuth grants, request bodies, tickets or personal data.

## Private configuration

Use [London Edge Function Secrets](https://supabase.com/dashboard/project/yqbpriwuamhopfjpanst/settings/functions). Enter credentials only in the approved secret stores. The commented server settings in [.env.example](.env.example) are names only.

- Preserve `SLACK_TOKEN_ENCRYPTION_KEY`. Check the names `SLACK_APP_ID`, `SLACK_CLIENT_ID`, `COMPOSIO_API_KEY` and `OPENAI_API_KEY`, which were present. Key presence does not verify access. Resolve the Composio project or permission error using the project's API Keys and Auth Configs pages. If a key must be supplied, put it directly under `COMPOSIO_API_KEY` in London Edge secrets. Never expose it to the browser. Set `APP_ORIGIN` to the exact protected HTTPS preview origin, with no path or trailing slash.
- In [Slack Basic Information](https://api.slack.com/apps/A0CRZ0Z6BC6/general), use the Signing Secret for `SLACK_SIGNING_SECRET` in London. Put the OAuth client ID and client secret for this exact Slack app into a **custom Slackbot OAuth2 auth config** in [Composio](https://platform.composio.dev/). Pin its ID under `COMPOSIO_SLACKBOT_AUTH_CONFIG_ID`. Slack OAuth & Permissions must redirect to `https://backend.composio.dev/api/v1/auth-apps/add`. Composio performs OAuth. Slack signs events and interactions directly.
- Review [slack-manifest.json](slack-manifest.json) with the workspace owner before any grant. The exact seven bot scopes are `commands`, `chat:write`, `im:history`, `assistant:write`, `im:write`, `users:read`, `users:read.email`. The only user scope is `emoji:read`. Never add channel history or any other user scope. Retain only the approved sandbox for this test. Use `https://yqbpriwuamhopfjpanst.supabase.co/functions/v1/slack` for Events, Interactivity and `/chief`.
- Register Composio V3 signed webhooks at `https://yqbpriwuamhopfjpanst.supabase.co/functions/v1/composio/events`. Set `COMPOSIO_WEBHOOK_SECRET` directly in London. Select only an authorized resource and trigger from [events.js](supabase/functions/composio/events.js), with the exact consent profile in [providers.js](supabase/functions/composio/providers.js). The owner allocates an external actor to a manager. Only that manager can map it to a current report. Do not enable collection until both choices can be reviewed.
- Pin only approved `COMPOSIO_<TOOLKIT>_AUTH_CONFIG_ID` names. The Todoist path requires `data:read` and one private project. Google Calendar requires calendar events read-only. Drive reads only a manager-selected short document. Gmail, HubSpot and Notion have connection profiles only. No mail ingestion. No live Linear. Composio returns to the matching London function path `/functions/v1/slack/callback`, `/functions/v1/slack/todoist/callback` or `/functions/v1/composio/callback`. Preserve the dynamic challenge query and complete consent in the same tab.
- Keep `SLACK_OAUTH_ENABLED` off and `OPENAI_DAILY_BUDGET_CENTS` absent until explicitly approved. The optional server coach uses GPT-5.4 mini and GPT-5.4 for deeper requests. Its budget is an estimated application cap. The fallback is scripted. Replace starter material only with reviewed, versioned playbook chunks and overlays.

## Protected preview handoff for Dot

1. Select only Vercel project `prj_5KDrjmGiFdcB3RXsvjU6Ew7mfldy` in team `team_unbeVj1zXB579yOyfraepzjz`. Use the exact Git SHA in the handoff and Node 24. Verify Deployment Protection before building. No production target or public alias.
2. Review **Settings → Environment Variables → Preview**. Only the public names in [.env.example](.env.example) belong to the dashboard. Use `https://yqbpriwuamhopfjpanst.supabase.co` and the project's publishable key. Keep both switches false. With an authorized Vercel environment run `node scripts/preview-settings.mjs` for names only. Remove an unsupported, confirmed preview-only setting with `node scripts/preview-settings.mjs --remove VITE_EXACT_CONFIRMED_NAME`. Never alter production or inherited settings. The build guard handles verified platform ID mirrors and rejects unknown public names.
3. From the repo root with an authorized Vercel CLI, GitHub access and VERCEL_TOKEN in the operator shell only, run `node scripts/protected-preview.mjs "$(git rev-parse HEAD)"` to check the project link and protection. Repeat with `--deploy` appended for a new Preview from the tracked files at that SHA. Do not redeploy a Production target. The deployment metadata key is `pilotCommit`. Check the SHA, anonymous access protection, CSP, frame denial and no-referrer headers on reload at `/`, `/today` and `/sample`. Add the exact protected origin to [Auth redirect settings](https://supabase.com/dashboard/project/yqbpriwuamhopfjpanst/auth/url-configuration) and Edge `APP_ORIGIN` only after approval. No wildcard.

## Scheduling, acceptance and rollback

Keep the existing inbox timer. After transport approval, an operator must restrict pg_net and run [the preflight](supabase/schedules/transport_preflight.sql). Stop on false. After explicit scope approval, enable the two Slack installation switches on Edge and the protected preview. Use **Workspace owner sign in** with the existing fictional owner account, then open **Connections → Add to Slack**. As a member of the connected workspace, DM the Performance OS bot from its **Messages** tab to get a private account automatically. Confirm the actual workspace and scopes before proceeding.

When the worker and installation are verified, review [private_flows.sql](supabase/schedules/private_flows.sql) for the one-use worker wake. [private_projects.sql](supabase/schedules/private_projects.sql) handles optional Todoist checks separately. [private_coach.sql](supabase/schedules/private_coach.sql) handles counts-only Home refreshes. No schedule or extension should be added merely to test the web build.

Use a fictional blocked task, verify one private bot DM with the browser closed, edit privately, snooze and resolve across clients. Verify a confirmed 1:1, quiet hours, pause, stale data, revocation and a second tenant. No staff messages. Inspect unknown deliveries before retrying. For rollback pause flows, verify the exact new schedule name, owner, database and command before disabling it, revoke authorized grants while the worker is available, then switch integrations off. Restore a compatible protected preview or Edge bundle. Preserve the encryption key, original inbox timer, migration ledger and manager records.

## Reproduce the local checks

Run `npm test`, `npm run build`, `npm run smoke`, `npm run smoke:pilot`, `npm run smoke:work`, `npm run smoke:todoist`, and `npm run smoke:sample`. Check all three entrypoints with `deno check --no-lock supabase/functions/{slack,composio,worker}/index.ts`. Run `bash scripts/security.sh` for redacted Gitleaks and the offline OSV lockfile scan.

For the [disposable PostgreSQL 17 setup](README.md#local-verification) include vector and pg_cron. Supply the upstream pgmq v1.5.1 SQL file matched by the SHA-256 in [the fixture](tests/fixture.js) via `CHIEF_PGMQ_SQL`. Run `node scripts/flow-race.mjs /path/to/test-tools` for overlapping workers with a real local minute tick and intercepted transports. No hosted credentials are needed.
