# Chief of Staff

A manager coaching prototype with a React dashboard and an independently installed Slack bot for each customer workspace. Use fictional examples. The signed-in dashboard stores private manager data in Supabase. The fictional demo uses separate local browser storage.

## Dashboard

Use Node 22 or newer. Run `npm ci`, then `npm run dev`. Run `npm test` for signed Slack fixtures and `npm run build` for the Vercel static build in `dist`. Set `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` in the build environment for the Chief of Staff London project. Only its public URL and publishable key belong in the browser. Add the dashboard origin to Supabase Auth redirect URLs for email confirmation. Without that project configuration, the dashboard runs in demo mode. Select **Try the demo** and **Slack sandbox** to practise with fictional data.

After email confirmation, create a company or join with a code supplied by an owner. **Invite manager** generates a single-use code for one verified email, valid for 48 hours. Share the code privately. Each membership has its own private dashboard, even for the owner. Switch workspace to join another company. Save conflicts require refreshing the stale dashboard. For the product scope see [the plan](PRODUCT_AND_ARCHITECTURE.md).

## Vercel release

Import only this repository on main. The Vite build runs `node scripts/vercel-env.mjs && npm run build` and serves `dist`. The environment guard prevents an accidental demo-only release. The SPA rewrite, framing restrictions, CSP and referrer policy live in [vercel.json](vercel.json). Keep previews protected. The London project is the only allowed remote API origin.

1. Set **Vercel → Project Settings → Environment Variables** with `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY`. Optional public settings are `VITE_SLACK_APP_ID` for the bot deep link and `VITE_SLACK_OAUTH_ENABLED` for the owner install button. Keep the latter off until approval. Never add private tokens, service role keys, app secrets or encryption keys to Vercel.
2. Set the production HTTPS origin as the London Supabase Auth site URL and allow the exact email confirmation redirect. Keep email confirmation on. Test sign-up, confirmation, sign-in, invite acceptance, tenant isolation, reload, sign-out, direct navigation and security headers on the chosen host. Check logs for accidental payloads before onboarding customers.
3. Run `npm test` and the Vercel build before release. Tests exercise signed fixtures and migrations in an isolated PostgreSQL engine. For local fictional practice without deployment variables, run `npm run dev`. Keep real data out of the demo.

### Production origin handoff

Use the repository root, Node 24, the committed lockfile and the build settings in vercel.json. Set the public URL to `https://yqbpriwuamhopfjpanst.supabase.co` and use the matching London publishable key from Supabase. Leave Slack enable flags off. Use one stable production origin, designated here as `ORIGIN` (HTTPS scheme and hostname only, no trailing slash, path or wildcard). In Supabase Auth → URL Configuration, use that exact origin for Site URL and allow the exact root redirect `ORIGIN/` for email confirmation. The client passes `location.origin`. Do not allow preview wildcards. When Slack is separately approved, use the same origin without a trailing slash as the Supabase function setting `APP_ORIGIN`. The Slack callback stays on Supabase.

## Slack release gates

Keep the sandbox uninstalled until explicit approval for the three bot scopes. `commands` enables /chief and shortcuts, `chat:write` replies to bot DMs and `im:history` receives messages sent to this bot. No channel history, user tokens or history fetches. Keep public distribution disabled until separately approved. Customer workspaces require Slack distribution eligibility and their own Slack installation approval.

| Slack setting | London URL |
|---|---|
| OAuth v2 redirect | https://yqbpriwuamhopfjpanst.supabase.co/functions/v1/slack/callback |
| Events, interactivity, shortcut and /chief | https://yqbpriwuamhopfjpanst.supabase.co/functions/v1/slack |
| Dashboard administration only | https://yqbpriwuamhopfjpanst.supabase.co/functions/v1/slack/admin |

Configure **Supabase → London project → Edge Functions → Secrets** privately.

- `SLACK_APP_ID`, `SLACK_SIGNING_SECRET`, `SLACK_CLIENT_ID`, `SLACK_CLIENT_SECRET` come from Slack Basic Information.
- `SLACK_TOKEN_ENCRYPTION_KEY` is a securely generated base64 encoding of 32 random bytes. Keep a secure backup. Changing it requires re-encryption or disconnecting existing installations first.
- `APP_ORIGIN` is the exact production HTTPS dashboard origin without a trailing slash. `SLACK_OAUTH_ENABLED` defaults off. Both the server and Vercel enable flags must be set to true after approval for the button to work.
- Leave optional `SLACK_CHANNEL_IDS` unset for blank shortcut forms. Only explicitly approved internal channel IDs may be listed. Hosted functions supply `SUPABASE_URL`, `SUPABASE_ANON_KEY` and `SUPABASE_SERVICE_ROLE_KEY`.

Apply migrations in order and deploy the slack function with its dedicated config. Gateway JWT checking is off for Slack signatures. The admin route separately verifies the session with Supabase Auth and checks company ownership in SQL. After approval, review [the manifest](slack-manifest.json), verify the signed Events URL and test in the sandbox first. Keep org-wide installs and token rotation off for this version. Test uninstall, revoke, retry and reconnect before customer release.

The company owner selects **Slack inbox → Add to Slack**. Finish in the same tab within five minutes. The state digest is single-use and bound to this admin and company. Only one active installation can claim a Slack team. The database stores only AES-GCM ciphertext for the bot token, bound to both IDs. An unexpected grant or mapping conflict fails closed. Review any rejected grant in Slack before retrying. Never revoke a different company's installation to resolve a conflict.

**Disconnect workspace** disables routing and clears personal pairings immediately. It requests token revocation and retains the disabled mapping until confirmed. Retry a pending disconnect. Signed uninstall and matching bot revocation events also clear pairings. Existing saved notes remain private to their owners. Reinstallation requires fresh personal links.

## Verify in Slack after approval and personal linking

- Run `/chief Waiting on a reviewer`, add an agreed goal, and prepare a brief. Use Back to correct the inputs. The result stays inside the manager's modal.
- Select **Prepare a conversation** on a fictional update in an approved internal channel. Check that the form contains the excerpt. Try a different channel and verify it opens blank. Slack includes the selected message in the incoming shortcut payload even when prefill is disabled. Review the channel list whenever sharing changes and remove channels before enabling Slack Connect.
- DM the app `help` and then a short fictional update. Expect one private reply for each. The bot ignores other users and bot messages. It uses up to 1,200 characters of each update and posts no channel replies.

## Save a Slack update to the dashboard

1. In the signed-in dashboard open **Slack inbox** and choose **Generate link code**. Send the displayed command directly to the app in Slack within ten minutes. Use only your own code. Each Slack account links to a single manager workspace at a time.
2. DM the app an ordinary update. The bot answers privately using the coaching playbook. Slack retains messages according to its workspace settings. The database records only an event ID and receipt time for duplicate suppression.
3. DM `save: Waiting on design feedback` to explicitly save up to 1,200 characters. The function commits the receipt and excerpt together. A duplicate event cannot create a second inbox item. A failed reply may leave a successful save without a confirmation, so refresh the inbox before resending.
4. Press **Refresh**, select a direct report, then **Review update**. Edit the excerpt before saving it to that person’s profile and preparing the brief. Closing the form leaves the profile untouched.
5. **Delete from inbox** removes the excerpt from the inbox only. The separate profile copy can be edited in People. **Unlink my account** stops future saves and keeps existing items. Receipts older than one day are removed at the next claim.

The bot uses templates. Review [Slack distribution requirements](https://slack.com/terms-of-service/api) before customer rollout.

## From a save to a follow-up

While Slack installation is paused, sign in, add a direct report and open **Slack inbox → Try a manual save**. Enter `save: Waiting on design feedback` and choose **Preview save**. This temporary preview follows the same review path as a saved excerpt. Closing the inbox discards it. Demo data stays separate.

1. Select a person, review the update and choose **Save & prepare brief**. Confirm the update and goal before saving to the private profile. Edit the opening and choose **Record outcome**.
2. Enter private notes separately from the agreed action. Choose the owner and due date. **Complete 1:1** records a recap and a linked task together, then returns to Today.
3. Check the task off or choose **Carry forward** to set a later date. The original agreement stays in the recap. Open the task to check that agreement. **Follow-ups → Open** shows tasks beyond the Today list.
4. **Share…** starts empty. Select action, owner or due date and review the exact text. **Copy selected fields** writes to the system clipboard. You choose whether and where to paste it.

Company owners can inspect **Slack inbox → Company activity** and disconnect the workspace. Unlinking a personal account affects just that manager. London recorded the additive activity migration as `20261212111316_connection_audit.sql`. Do not reapply it there. It records new events only. See the [dated security checks and release gaps](SECURITY-CHECKLIST.md) for smoke tests and CI.

## Manager workflows

- **Today** opens the meeting list, due actions and routine controls. A brief shows the person's current update, goal and open commitments. Choose weekly or fortnightly when creating a meeting. Recording its outcome creates the next future slot in local time, skipping missed weeks and avoiding duplicate slots. Stop repeating from the brief. There is no calendar sync.
- **Routines** defaults to Coach. Run a one-time preview or open settings and enable Agent per routine. Agent prepares private suggestions while the dashboard is open. Pause, snooze until tomorrow or return to Coach. The 1:1 preview uses the next 24 hours and skips saved drafts. Weekly review includes overdue actions, today through the following six days, and tasks completed in the past seven days with recorded completion dates. These are template-based previews. No remote worker, model provider, Slack push or background schedule is involved.
- **Playbook** lets a manager practise feedback, delegation and blocker conversations. Practice progress persists in the manager's dashboard. Wording goes into a brief only after explicit review and save.
- **People** shows the source and date of newly reviewed updates. Clearing the profile update leaves previously saved drafts, recaps and inbox copies intact.
- **Security** supports authenticator app enrollment, ending other sessions, and owner-only invitation cancellation and manager suspension. Suspension retains private records and removes Slack pairing. Restoring access does not reconnect Slack. The dashboard checks membership on visibility changes and every minute while visible. Already displayed or copied information cannot be recalled.

### Rollout gates for the security changes

The new database and Edge changes require a coordinated release. Keep Slack installation disabled. Do not switch a live client to this version before testing these steps in an authorized environment.

1. Confirm the project supports TOTP enrollment and verification, and agree on a secure lost-device recovery process before enabling enrollment for customers. Verify that the migration role can read the Supabase Auth session and factor catalog. Existing clients without an MFA screen need an upgrade after enrollment.
2. Test the three migrations after `20261212111316` in timestamp order. Session guards check confirmed email, live session ID, expiry and AAL2 for users with a verified factor. The next migration validates new dashboard writes. Check compatibility with historical snapshot shapes before applying it. The final migration adds suspension and expands the allowed activity types without rewriting old event rows.
3. Release the Slack function with its session check for admin operations and the matching frontend. Test enrollment, wrong code, successful second sign-in, cancellation, sign-out of other devices, invite cancellation, suspension and recovery using temporary fixtures. Confirm the protected deployment uses the intended origin. The local browser tests simulate Auth and exercise the database in memory.
4. Keep live Slack grants, distribution, public launch and customer onboarding on their separate approval paths.

## Today

Search your own workspace by name, role, goal, update or task text. Use “overdue” for late actions or “next 1:1” for the next meeting. The search runs locally. **Log update** opens a person picker and a review form. Confirming replaces the selected person's latest context and opens their next meeting, creating a 30-minute meeting now if they have none scheduled. Existing openings stay intact. The completion percentage covers all saved follow-ups, and recent activity uses the dates of saved updates, completed tasks and meetings.

## Optional InstaBox diagnostic

The [server-only function](supabase/functions/instabox/index.ts) is disabled by default. It is separate from the dashboard, Slack and normal manager routines. Run `node --test tests/instabox.test.js` for simulated lifecycle tests and the local synthetic calculation. Requires Python 3.

Only after approval, use a dedicated, empty free account with a scoped key for `machines:read`, `machines:write` and `machines:delete`. Store `INSTABOX_API_KEY` in London Supabase Edge Functions secrets. Only enable `INSTABOX_SMOKE_ENABLED=true` for the test window. Never set these in Vite or Vercel. Deploy only the instabox function with JWT verification enabled. From a trusted server use an empty POST to `https://yqbpriwuamhopfjpanst.supabase.co/functions/v1/instabox` with the service role bearer and `X-Chief-Job: synthetic-review`. Disable the flag immediately after testing.

The function checks [usage](https://instabox.sh/docs/api-reference/usage/your-storage-use-limits-this-months-cost-and-credit-balance) before creation. It requests one restricted, outbound-blocked Linux sandbox without guest secrets, a 120-second deletion deadline and a five-second fixed calculation using fictional values. Success requires confirmed deletion. For an unconfirmed result, check the dedicated account for a remaining `chief-check-` sandbox before retrying. Unknown status is not proof of deletion. Customer data and general-purpose execution remain out of scope.

## Private coach practice

In a protected test build, choose **Try the demo → Today → Try private coach → Enable for this 1:1**. A build without public Supabase configuration starts directly in the demo. This fictional practice session is only available in the demo. Signed-in workspaces use the separate Coach inbox described below. Keep access protection enabled on the host. The demo itself has no authentication and accepts fictional practice data only.

1. Enabling starts a fictional meeting scenario about Maya’s onboarding handoff. The meeting starts in about 20 minutes, inside the 30-minute preparation window. One brief draws on the same blocker exercise as Playbook, a confirmed manager commitment and a separate open question. Rehearse by editing the opening and choosing **Rehearse with Maya**.
2. **Finish sample 1:1** advances this scenario's clock by the remaining meeting time. Try **Use sample notes** or enter one commitment such as “I will find a reviewer by tomorrow at 2pm.” The parser recognises I, Alex or Maya with “will” or “’ll” and a local time for today, tomorrow or an ISO date. Multiple commitments require manual review.
3. Review and edit the action, owner and local time. **Confirm & schedule** is the only operation that saves an action. A reminder to the manager appears in the demo inbox even if Maya owns the action. **Jump to due time** simulates waiting. Pause delays delivery until resume. Marking done first suppresses delivery.
4. **Clear this practice session** is available when paused or complete. Resetting the demo clears the practice session too.

The clock, brief, confirmed action and delivery state share a tab session snapshot scoped by fictional company, manager and meeting. Notes, rehearsals and proposals are held in the dialog only. The timer runs in the open demo and checks again on visibility changes and reload in the same tab. Closing the tab can lose the session. There is no background worker, cross-device delivery, database write, Slack send, microphone access or employee rating. This sandbox does not provide a server security boundary.

The local exercise is scripted. The optional server-only rehearsal adapter under `supabase/functions/_shared` has no deployed endpoint or configured model. Its test double receives just a fictional role and two coaching signals. The browser does not call that adapter. Run `npm test` for injected-clock, scope, adapter and existing regression tests. Run `npm run smoke` for local Chromium tests of the demo and simulated signed-in workflows at desktop and mobile sizes.

## Signed-in Coach inbox

This is separate from tab-only practice. In a signed-in workspace, open **Coach inbox** from the sidebar. Scheduling is off until the manager confirms each item. When a delivery arrives, **Today** shows a shortcut to the private inbox without displaying the contents.

- **Schedule a private brief** for a future 1:1. Check the prior commitment and add a separate unresolved question. A scripted blocker exercise appears in the inbox 30 minutes before the meeting, or on the first check within that window. A missed brief expires when the meeting starts. Opening it in the 1:1 editor preserves existing drafts.
- After **Record outcome → Complete 1:1**, choose **Set reminder** on the saved follow-up in Today or Follow-ups, or **Schedule a reminder** in the inbox. Review the saved action, owner, due date and local time, then select **Confirm reminder**. The server copies the action from the manager’s saved snapshot. The reminder goes only to that manager, even for a report-owned action.
- Pause defers delivery. Resume allows an overdue reminder at the next tick. Cancellation is permanent for that item. Completion, deleting or rescheduling the source, changing the approved action or suspending the membership stops pending delivery. Reopening a task or restoring access never reactivates an old schedule. Delivered items are historical, with a separate **Mark read** action.

The [migration](supabase/migrations/20261212170000_private_coach.sql) adds a private RLS table and session-checked RPCs. The manager identity comes from Auth. Each company, manager, item kind and source ID has one row. A tick locks the membership and schedule, skips locks held by other transactions, checks the current source and turns the pending row into the notification. Rollback leaves it eligible for retry. Batches are capped at 100. The browser refreshes on opening, visibility changes and once per minute while visible. Browser refresh never delivers anything.

For a future authorised release, apply the reviewed migrations in order and separately register [the minute schedule](supabase/schedules/private_coach.sql) as the migration owner with pg_cron enabled. Verify the named job and successful runs before enabling access. The schedule uses database time and the IANA zone captured at confirmation. Delivery is on the first available tick, subject to batch capacity. No outgoing sends, model credentials or external workers are needed. The existing server rehearsal adapter is independent of this scripted delivery path.

### Local verification

`npm test` covers delivery, tenant and role boundaries with a synthetic Auth catalog. `npm run smoke` runs the dashboard, demo, and a closed-browser test using local PGlite. Chromium exits before each injected clock tick. Each subsequent visit launches a new process and signs in again. The fixture intercepts Supabase HTTP requests and executes the inbox and dashboard functions in PostgreSQL.

For the optional two-connection race on Linux x64, use a disposable directory containing `pg@8.16.3` and `@embedded-postgres/linux-x64@17.12.0-beta.19` installed under `node_modules` with the bundled symlinks hydrated. Run `node scripts/inbox-race.mjs /path/to/test-tools` as a non-root user. It starts an isolated PostgreSQL cluster with TCP disabled, runs the same browser journey with overlapping transactions, checks a concurrent membership suspension, then stops and removes the cluster. It accepts no database URL. These tests invoke the SQL worker directly and do not register a cron job.
