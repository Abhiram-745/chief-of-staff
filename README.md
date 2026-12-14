# Chief of Staff

A private operating assistant for managers. Today collects commitments and 1:1s. The Slack pilot adds private review and follow-through when authorized. Use only fictional information during validation. [Check the verified London state, disabled integrations and protected preview requirements](PILOT.md) before any hosted work.

## Try the fictional tasks

Run `npm ci` and `npm run dev` with Node 24. Open `/sample` at the local URL, or choose **Connections → Open sample** in the approved test company. No work-tool account is required. This page is separate from your workspace, even in a signed-in tab.

- In **Friday release**, open **REL-42** to see why QA sign-off is blocked. Select **Review draft** and edit the question using the playbook tip. Saving changes only the current sample.
- **Snooze 24h** moves the card to Upcoming. **Reset** restores the initial state. Switch to **Onboarding guide** for an overdue review. **Mark resolved** moves it to Done.
- Switching, resetting or reloading clears the sample. It has no provider connection, durable delivery, analytics or staff sending. **Exit sample** returns to the normal dashboard or sign-in page. Keep the host protected.

## Dashboard

Use `npm test` for the database and signed integration tests and `npm run build` for static output in `dist`. A protected Vercel preview requires the London `VITE_SUPABASE_URL` and public `VITE_SUPABASE_PUBLISHABLE_KEY`. Run `node scripts/vercel-env.mjs` in the configured environment before building. Keep optional provider switches off. The normal sign-in screen is free of demo and model tests. The separate browser-storage demo is available at `/demo`.

Workspace owners with existing dashboard accounts can expand **Workspace owner sign in** and enter their email and password. Once signed in, they can create a company or join with a code supplied by an owner. **Invite manager** generates a single-use code for one verified email, valid for 48 hours. Share the code privately. Each membership has its own private dashboard, even for the owner. Switch workspace to join another company. Save conflicts require refreshing the stale dashboard. For the product scope see [the plan](PRODUCT_AND_ARCHITECTURE.md).

## Private Slack pilot

Connection is currently paused. After separate scope and release approval for Chief of Staff Sandbox, the company owner opens **Connections → Add to Slack** in the protected preview. Any member of the connected workspace can DM the Performance OS bot from its **Messages** tab. Performance OS creates or links a private account from their Slack identity. No email sign-up is required to use the bot. Open App Home or use `/chief` for prep, rehearsal, what is slipping, notes and review. A plain DM opens the menu. The explicit `save: UPDATE` command saves one excerpt for review on the dashboard. No channel shortcut, history pull or report messaging is enabled.

Select a meeting to check prior commitments and the goal. Review the opening, practise it or opt in to a private brief. After the conversation, review the proposed action, owner and date before confirming. The same private commitment is then visible to that manager on the dashboard and in the connected bot. Reminders require separate approval. A manager can mark the task done from either surface. Sharing on the dashboard only copies selected fields after preview.

See [PILOT.md](PILOT.md) before connecting hosted services. The setup defaults to disabled. No production rollout is part of this pilot.

## Manager workflows

- **Today** puts Needs attention first, then Upcoming and Done. A due follow-up can be completed or carried forward. Open Connections for Slack setup and Notifications for quiet hours, paused delivery and reminders. A brief shows the person's current update, goal and open commitments. Choose weekly or fortnightly when creating a meeting. Recording its outcome creates the next future slot in local time, skipping missed weeks and avoiding duplicate slots. Stop repeating from the brief. The separate Calendar pilot imports explicitly confirmed recurring 1:1s in Slack.
- **Routines** defaults to Coach. Run a one-time preview or open settings and enable Agent per routine. Agent prepares private suggestions while the dashboard is open. Pause, snooze until tomorrow or return to Coach. The 1:1 preview uses the next 24 hours and skips saved drafts. Weekly review includes overdue actions, today through the following six days, and tasks completed in the past seven days with recorded completion dates. These are template-based previews. No remote worker, model provider, Slack push or background schedule is involved.
- **Playbook** lets a manager practise feedback, delegation and blocker conversations. Practice progress persists in the manager's dashboard. Wording goes into a brief only after explicit review and save.
- **People** shows the source and date of newly reviewed updates. Clearing the profile update leaves previously saved drafts, recaps and inbox copies intact.
- **Security** supports authenticator app enrollment, ending other sessions, and owner-only invitation cancellation and manager suspension. Suspension retains private records and removes Slack pairing. Restoring access does not reconnect Slack. The dashboard checks membership on visibility changes and every minute while visible. Already displayed or copied information cannot be recalled.

### Before expanding access

Keep customer access and live Slack grants off. The current London migration history already includes session checks, snapshot validation and member suspension. Verify the intended protection and exact Auth redirect on the new preview. Use separate test fixtures for hosted MFA enrollment, factor loss, recovery and sign-out of other devices. Keep demo and production records separate. See [security evidence and remaining gaps](SECURITY-CHECKLIST.md).

## Private coaching

**Search or log** on Today searches locally for a person, goal, update or task. Select a person to review an update before saving it. The signed-in pilot's **Scripted playbook** works locally for 1:1 prep, rehearsal and proposing a follow-up. It draws on the selected report's context and commitments. Review and edit the action, owner and date before saving. Confirm scheduling separately. A model and Slack are optional. A protected server-enabled build requires a separate operator review. See [the pilot gates](PILOT.md).

## Optional InstaBox diagnostic

The [server-only function](supabase/functions/instabox/index.ts) is disabled by default. It is separate from the dashboard, Slack and normal manager routines. Run `node --test tests/instabox.test.js` for simulated lifecycle tests and the local synthetic calculation. Requires Python 3.

Only after approval, use a dedicated, empty free account with a scoped key for `machines:read`, `machines:write` and `machines:delete`. Store `INSTABOX_API_KEY` in London Supabase Edge Functions secrets. Only enable `INSTABOX_SMOKE_ENABLED=true` for the test window. Never set these in Vite or Vercel. Deploy only the instabox function with JWT verification enabled. From a trusted server use an empty POST to `https://yqbpriwuamhopfjpanst.supabase.co/functions/v1/instabox` with the service role bearer and `X-Chief-Job: synthetic-review`. Disable the flag immediately after testing.

The function checks [usage](https://instabox.sh/docs/api-reference/usage/your-storage-use-limits-this-months-cost-and-credit-balance) before creation. It requests one restricted, outbound-blocked Linux sandbox without guest secrets, a 120-second deletion deadline and a five-second fixed calculation using fictional values. Success requires confirmed deletion. For an unconfirmed result, check the dedicated account for a remaining `chief-check-` sandbox before retrying. Unknown status is not proof of deletion. Customer data and general-purpose execution remain out of scope.

## Private coach practice

On the protected host sign out and open `/demo`. Choose **Try the demo → Today → Try private coach → Enable for this 1:1**. A build without public Supabase configuration starts directly in the demo. This fictional practice session is only available in the demo. Signed-in workspaces use Notifications, described below. Keep access protection enabled on the host. The demo itself has no authentication and accepts fictional practice data only.

1. Enabling starts a fictional meeting scenario about Maya’s onboarding handoff. The meeting starts in about 20 minutes, inside the 30-minute preparation window. One brief draws on the same blocker exercise as Playbook, a confirmed manager commitment and a separate open question. Rehearse by editing the opening and choosing **Rehearse with Maya**.
2. **Finish sample 1:1** advances this scenario's clock by the remaining meeting time. Try **Use sample notes** or enter one commitment such as “I will find a reviewer by tomorrow at 2pm.” The parser recognises I, Alex or Maya with “will” or “’ll” and a local time for today, tomorrow or an ISO date. Multiple commitments require manual review.
3. Review and edit the action, owner and local time. **Confirm & schedule** is the only operation that saves an action. A reminder to the manager appears in the demo inbox even if Maya owns the action. **Jump to due time** simulates waiting. Pause delays delivery until resume. Marking done first suppresses delivery.
4. **Clear this practice session** is available when paused or complete. Resetting the demo clears the practice session too.

The clock, brief, confirmed action and delivery state share a tab session snapshot scoped by fictional company, manager and meeting. Notes, rehearsals and proposals are held in the dialog only. The timer runs in the open demo and checks again on visibility changes and reload in the same tab. Closing the tab can lose the session. There is no background worker, cross-device delivery, database write, Slack send, microphone access or employee rating. This sandbox does not provide a server security boundary.

The practice session is scripted. Its clock and tab state are separate from the signed-in coaching adapter and server scheduler. The optional model adapter runs only in the Edge function. Local regression tests intercept provider requests.

## Signed-in notifications

In a signed-in workspace, open **Notifications** from the sidebar. Each brief and reminder requires confirmation. A shortcut on Today opens your private unread items.

- **Schedule a private brief** for a future 1:1. Check the prior commitment and add a separate unresolved question. The approved opening or a playbook template appears in the inbox 30 minutes before the meeting, or on the first check within that window. A missed brief expires when the meeting starts. Opening it in the 1:1 editor preserves existing drafts.
- After **Record outcome → Complete 1:1**, choose **Set reminder** on the saved follow-up in Today or Follow-ups, or **Schedule a reminder** in the inbox. Review the saved action, owner, due date and local time, then select **Confirm reminder**. The server copies the action from the manager’s saved snapshot. The reminder goes only to that manager, even for a report-owned action.
- Pause defers delivery. Resume allows an overdue reminder at the next tick. Cancellation is permanent for that item. Completion, deleting or rescheduling the source, changing the approved action or suspending the membership stops pending delivery. Reopening a task or restoring access never reactivates an old schedule. Delivered items are historical, with a separate **Mark read** action.

The [migration](supabase/migrations/20261212170045_private_coach.sql) adds a private RLS table and session-checked RPCs. The manager identity comes from Auth. Each company, manager, item kind and source ID has one row. A tick locks the membership and schedule, skips locks held by other transactions, checks the current source and turns the pending row into the notification. Rollback leaves it eligible for retry. Batches are capped at 100. The browser refreshes on opening, visibility changes and every 30 seconds while visible. Browser refresh never delivers anything.

The [in-app minute timer](supabase/migrations/20261212170111_coach_timer.sql) runs on PostgreSQL with pg_cron. The [optional App Home schedule](supabase/schedules/private_coach.sql) is disabled in London. It requires a separate operator decision and restricted transport. Keep both provider polling and Slack messages off.

### Local verification

`npm test` covers delivery, tenant and role boundaries with a synthetic Auth catalog. `npm run smoke` runs the dashboard, demo, and a closed-browser test using local PGlite. Chromium exits before each injected clock tick. Each subsequent visit launches a new process and signs in again. The fixture intercepts Supabase HTTP requests and executes the inbox and dashboard functions in PostgreSQL.

For the optional two-connection race on Linux x64, use a disposable directory containing `pg@8.16.3` and `@embedded-postgres/linux-x64@17.12.0-beta.19` installed under `node_modules` with the bundled symlinks hydrated. Run `node scripts/inbox-race.mjs /path/to/test-tools` as a non-root user. It starts an isolated PostgreSQL cluster with TCP disabled, runs the same browser journey with overlapping transactions, checks a concurrent membership suspension, then stops and removes the cluster. It accepts no database URL. The race invokes the worker directly. For real local scheduler tests, include the pg_cron 1.6 extension in the disposable PostgreSQL 17 installation and follow [the native test commands](PILOT.md#reproduce-the-local-checks).

Run `npm run smoke:sample` after building to test the release assets and offline sample. `npm run smoke:work` checks the fictional worker with intercepted Slack, two dispatch attempts, signed review, dashboard sync and disconnect. `npm run smoke:pilot` checks the isolated Slack coaching and reminder workflow. Use `CHIEF_TEST_SHOTS` with a private local directory for fictional browser captures. Test scripts never require provider credentials.
