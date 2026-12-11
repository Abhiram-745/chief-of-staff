# Chief of Staff

A manager coaching prototype with a React dashboard and a Slack bot for one internal test workspace. Use fictional examples. The dashboard stores demo information in the browser. Slack briefs use the same coaching rules, with no transfer of employee content into browser storage.

## Dashboard

Use Node 22 or newer. Run `npm ci`, then `npm run dev`. Run `npm test` for signed Slack fixtures and `npm run build` for the Vercel static build in `dist`. Select **Slack sandbox** to practise without credentials. For the product scope see [the plan](PRODUCT_AND_ARCHITECTURE.md).

## Install in a Slack development workspace

1. Create a dedicated Supabase project and a Slack app **from scratch** at [Slack Apps](https://api.slack.com/apps). Choose the internal workspace. From Basic Information, collect the app ID and signing secret. Use Copy member ID in Slack to get each enrolled test manager's ID. Find the workspace ID in the Slack web URL after `/client/`.
2. In Supabase Edge Function secrets, set the following names. The bot token comes after install. Keep secrets out of Vercel client variables, repository files and chat.

| Setting | Value |
|---|---|
| SLACK_SIGNING_SECRET | Signing secret from Basic Information |
| SLACK_APP_ID | App ID beginning with A |
| SLACK_TEAM_ID | Workspace ID beginning with T |
| SLACK_MANAGER_IDS | Comma-separated Slack member IDs allowed to use the bot |
| SLACK_CHANNEL_IDS | Optional comma-separated C IDs of verified internal pilot channels approved for shortcut prefill. Omit for a blank form everywhere. |
| SLACK_BOT_TOKEN | Bot User OAuth Token from OAuth & Permissions after installation |

3. With the Supabase CLI signed in, run these commands in the repository root against the new project. Replace PROJECT_REF with its actual reference.

```sh
supabase link --project-ref PROJECT_REF
supabase db push
supabase functions deploy slack
```

The endpoint accepts Slack-signed requests using the function-specific JWT setting in supabase/config.toml. Hosted Supabase supplies SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY. The signing secret and allowlist must be available before Slack checks the callback URL.

4. In the Slack app's **App Manifest** editor, select JSON. Paste [slack-manifest.json](slack-manifest.json) with all three PROJECT_REF placeholders replaced. Save and verify the Events API URL. Install the app to the development workspace, then add SLACK_BOT_TOKEN to the Supabase secrets. Reinstall after changing scopes.
5. Optionally set VITE_SLACK_APP_ID and VITE_SLACK_TEAM_ID to the public IDs in the dashboard build environment and rebuild. **Open in Slack** then launches the bot. The Team updates section still offers the fictional sandbox.

## Verify in Slack

- Run `/chief Waiting on a reviewer`, add an agreed goal, and prepare a brief. Use Back to correct the inputs. The result stays inside the manager's modal.
- Select **Prepare a conversation** on a fictional update in an approved internal channel. Check that the form contains the excerpt. Try a different channel and verify it opens blank. Slack includes the selected message in the incoming shortcut payload even when prefill is disabled. Review the channel list whenever sharing changes and remove channels before enabling Slack Connect.
- DM the app `help` and then a short fictional update. Expect one private reply for each. The bot ignores other users and bot messages. It uses up to 1,200 characters of each update and posts no channel replies.

The bot uses templates. Slack retains DMs under the workspace's settings. The database stores event IDs and timestamps for duplicate suppression, purging entries older than a day at the next claim. A claimed DM is attempted once. A crash or Slack API failure after the claim can leave a DM unanswered. Send a new request to retry. Multi-workspace OAuth, guaranteed delivery, and dashboard synchronisation are outside this pilot. Review [Slack distribution requirements](https://slack.com/terms-of-service/api) before customer rollout.
