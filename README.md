# Chief of Staff

A manager coaching prototype with a React dashboard and a Slack bot for one internal test workspace. Use fictional examples. The signed-in dashboard stores private manager data in Supabase. The fictional demo uses separate local browser storage.

## Dashboard

Use Node 22 or newer. Run `npm ci`, then `npm run dev`. Run `npm test` for signed Slack fixtures and `npm run build` for the Vercel static build in `dist`. Set `VITE_SUPABASE_URL` and `VITE_SUPABASE_PUBLISHABLE_KEY` in the build environment for the Chief of Staff London project. Only its public URL and publishable key belong in the browser. Add the dashboard origin to Supabase Auth redirect URLs for email confirmation. Without that project configuration, the dashboard runs in demo mode. Select **Try the demo** and **Slack sandbox** to practise with fictional data.

After email confirmation, create a company or join with a code supplied by an owner. **Invite manager** generates a single-use code for one verified email, valid for 48 hours. Share the code privately. Each membership has its own private dashboard, even for the owner. Switch workspace to join another company. Save conflicts require refreshing the stale dashboard. For the product scope see [the plan](PRODUCT_AND_ARCHITECTURE.md).

## Install in a Slack development workspace

1. Use the dedicated Chief of Staff Supabase project and create a Slack app **from scratch** at [Slack Apps](https://api.slack.com/apps). Choose the internal workspace. From Basic Information, collect the app ID and signing secret. Use Copy member ID in Slack to get each enrolled test manager's ID. Find the workspace ID in the Slack web URL after `/client/`.
2. In Supabase Edge Function secrets, set the following names. The bot token comes after install. Keep secrets out of Vercel client variables, repository files and chat.

| Setting | Value |
|---|---|
| SLACK_SIGNING_SECRET | Signing secret from Basic Information |
| SLACK_APP_ID | App ID beginning with A |
| SLACK_TEAM_ID | Workspace ID beginning with T |
| SLACK_MANAGER_IDS | Comma-separated Slack member IDs allowed to use the bot |
| SLACK_CHANNEL_IDS | Optional comma-separated C IDs of verified internal pilot channels approved for shortcut prefill. Omit for a blank form everywhere. |
| SLACK_BOT_TOKEN | Bot User OAuth Token from OAuth & Permissions after installation |

3. The London project already has the migrations and Slack function. For future releases, run these commands with the Supabase CLI signed in from the repository root.

```sh
supabase link --project-ref yqbpriwuamhopfjpanst
supabase db push
supabase functions deploy slack
```

The endpoint accepts Slack-signed requests using the function-specific JWT setting in supabase/config.toml. Hosted Supabase supplies SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY. The signing secret and allowlist must be available before Slack checks the callback URL.

4. In the Slack app's **App Manifest** editor, select JSON. Paste [slack-manifest.json](slack-manifest.json) for the London project. Save and verify the Events API URL. Install the app to the development workspace, then add SLACK_BOT_TOKEN to the Supabase secrets. Reinstall after changing scopes.
5. Optionally set VITE_SLACK_APP_ID and VITE_SLACK_TEAM_ID to the public IDs in the dashboard build environment and rebuild. **Open in Slack** then launches the bot. The demo still offers the fictional sandbox.

## Verify in Slack

- Run `/chief Waiting on a reviewer`, add an agreed goal, and prepare a brief. Use Back to correct the inputs. The result stays inside the manager's modal.
- Select **Prepare a conversation** on a fictional update in an approved internal channel. Check that the form contains the excerpt. Try a different channel and verify it opens blank. Slack includes the selected message in the incoming shortcut payload even when prefill is disabled. Review the channel list whenever sharing changes and remove channels before enabling Slack Connect.
- DM the app `help` and then a short fictional update. Expect one private reply for each. The bot ignores other users and bot messages. It uses up to 1,200 characters of each update and posts no channel replies.

## Save a Slack update to the dashboard

1. In the signed-in dashboard open **Slack inbox** and choose **Generate link code**. Send the displayed command directly to the app in Slack within ten minutes. Use only your own code. Each Slack account links to a single manager workspace at a time.
2. DM the app an ordinary update. The bot answers privately using the coaching playbook. Slack retains messages according to its workspace settings. The database records only an event ID and receipt time for duplicate suppression.
3. DM `save: Waiting on design feedback` to explicitly save up to 1,200 characters. The function commits the receipt and excerpt together. A duplicate event cannot create a second inbox item. A failed reply may leave a successful save without a confirmation, so refresh the inbox before resending.
4. Press **Refresh**, select a direct report, then **Review update**. Edit the excerpt before saving it to that person’s profile and preparing the brief. Closing the form leaves the profile untouched.
5. **Delete from inbox** removes the excerpt from the inbox only. The separate profile copy can be edited in People. **Disconnect** stops future saves and keeps existing items. Receipts older than one day are removed at the next claim.

The bot uses templates. Review [Slack distribution requirements](https://slack.com/terms-of-service/api) before customer rollout.
