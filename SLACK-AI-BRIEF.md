# Slack bot AI upgrade: brief for the coding agent

Reference only. This branch must never be merged.

## Goal
Make the Performance OS Slack bot's AI coaching excellent and reliable.
- Free-text DMs get a real, specific, well-formatted coaching answer. Today they get a static menu: "I haven't saved this message…" plus buttons.
- Prep 1:1, rehearse feedback (multi-turn role-play plus a short debrief), record outcome / 1:1 notes, review follow-ups, digest and explain all give practical answers grounded in context. When the dashboard has no data, they still work from the manager's message alone. The owner's dashboard is currently empty: no people, goals or 1:1s.
- The bot never goes silent: model timeouts, one retry, a graceful playbook fallback, and a postMessage fallback if streaming fails.
- Every existing security and privacy rule stays, as listed under Guardrails.

The owner wants it to be impressive.

## 4. How the AI pipeline works (main)
1. Slack sends events to `supabase/functions/slack/index.ts`, then `app.js createApp`, then `handler.js slackHandler`.
   - The handler checks the HMAC (5-minute window) and the team/app allowlist.
   - For event_callback, `classify(event)` in `agent.js` picks one of home / welcome / menu / save / agent / stop / metadata.
   - `backend.enqueue` then calls RPC `slack_enqueue` (SQL in migration 20261213151000_slack_agent.sql). That dedupes on event_id via `claim_slack_event`, applies the rate limit, and inserts into `chief_private.performance_jobs` and the pgmq queue `performance_slack`.
   - Any input text is sealed (encrypted) in the job. Plain message text is never stored.
2. After enqueue, the slack function drains the queue itself with `waitUntil(tick())` and `_shared/queue.js drain`.
   - pg_net is NOT enabled and there is no cron job for the Slack queue, so failed jobs are only retried when a later event arrives.
   - `performance_queue` handles leases. It marks the job 'sending' before posting, so an ambiguous post is never replayed.
3. `agent.js agentQueue.run(job)` resolves the session through `route()` in app.js.
   - On first contact, `route()` auto-provisions: it calls users.info and RPC `agent_provision`, which links by a confirmed Slack email or creates a synthetic account.
   - Then it dispatches by kind. For kind `agent`, `stream()` calls `answer()`, which builds context from `s.read("home")` and `s.performance(...)`, then calls `s.generate()`.
4. `s.generate` calls `_shared/responses.js coach()`, which talks to the OpenAI Responses API.
   - Endpoint: https://api.openai.com/v1/responses.
   - Model `gpt-5.4-mini` (or `gpt-5.4` when deeper). Strict JSON schema per kind, `store:false`, no tools, 11.5 s timeout.
   - Each kind has its own instructions and field limits. `parse()` validates the output strictly and rejects links, mentions and scoring words.
   - Budget: `pilot_reserve` RPC with OPENAI_DAILY_BUDGET_CENTS (1–10000). The per-manager limits are **6 per minute and 40 per day**, and 160 per day per company. Mind these when testing.
   - On any problem it falls back to `local()`, a scripted playbook, labelled "Scripted playbook · AI unavailable".
5. Replies stream into the DM thread with chat.startStream, appendStream and stopStream. The assistant status is set with agents.sessions.setStatus.
6. Buttons and modals (Prepare my 1:1, Rehearse feedback, Record outcome, Review follow-ups) are handled in `interactions.js` and `views.js`, which use views.open and need a real trigger_id. Those modal flows also call `coach()`, through `coaching.js`.
7. The `worker` function, path /worker, needs operator auth. It drains the work lane: patch, calendar, revoke, flows. It imports `slack/app.js`, so **whenever any slack/*.js or _shared file changes, redeploy slack, worker and composio together**. composio imports slack/composio.js and slack/oauth.js.

## 5. What Codex changed on wip/slack-ai-upgrade
Codex used model gpt-6.2-astra at medium reasoning. It hit the ChatGPT usage limit mid-run.
- **New `supabase/functions/_shared/dmCoaching.js`:**
  - Task instructions for new DM kinds: conversation, meeting_prep, feedback_opening, followups, weekly_digest, roleplay, practice_debrief.
  - Field schemas: headline, approach, listen_for, wording, next_steps[] (1–3); roleplay {reply}; debrief {landed, risk, wording}.
  - Scripted fallbacks in `dmPlaybook`.
- **New `supabase/functions/slack/thread.js`:**
  - `threadReadAllowed(scope, body)` limits conversations.replies to the signed job's own DM channel, thread_ts and latest message, with limit 15.
  - `readTurn(s, job)` reads the thread through conversations.replies. It rebuilds the role-play history (only lines from the manager and the bot, at most 8 turns) and returns the current message text, so the text is never stored.
- **`_shared/responses.js`:**
  - Merges the dmTasks instructions and fields, and supports next_steps arrays in the schema and in `parse()`.
  - The DM projection sends manager_message, practice history, summary, confirmed memory, goal, evidence and follow-ups.
  - `unsafe()` regex now rejects any @, < or > character.
  - Input limit raised to 3000 characters for DM kinds and capture_extract.
  - Timeout raised to 20 s.
  - Codex was refactoring the request/fallback block. **Check whether a real retry on 5xx or timeout exists. It probably does not yet.**
- **`slack/agent.js` (large rewrite):**
  - `classify` now routes ANY other DM text to {kind:"agent", mode:"conversation", thread, message: ts}. Only menu, help, link and save stay on the menu path.
  - Prefixes allow up to 3000 characters. Long inputs pass the message ts instead of sealed text.
  - New `modes` map, `render()` to Slack mrkdwn (headline, *How to approach it*, *Listen for*, *Try saying*, *Next steps*), and `slackText` sanitiser.
  - `coachingContext` matches a named person from the manager's message against dashboard people.
  - `answer()` handles role-play (an active "rehearse:" thread; "debrief", "stop" or "end" gives a debrief) and notes capture.
  - `stream()`: if answer() throws, it uses the playbook. If streaming fails, it falls back to one chat.postMessage in the thread. It converts * to ** for the stream's Markdown.
  - The old `answer` / `stream` paths were removed.
- **`slack/app.js`:** `session()` and `route()` take a `scope` (the job data). conversations.replies is allowed only when the session is linked and threadReadAllowed passes. `proxy(ref, method, body, scope)`.
- **`slack/composio.js`:** adds conversations.replies to allowedMethods and queryMethods, sent via proxy GET with query params and the threadReadAllowed guard.
- **`slack/handler.js`:** acks and ignores events where is_ext_shared_channel is set.
- **Tests:** agent.test.js (+125 lines, new DM, role-play and fallback tests), instabox, oauth, pilot-fixture, pilot, slackbot-fixture.
- **Test result:** 110 tests, **109 pass, 1 fails**: `tests/pilot.test.js` "signed private pilot loop …", assertion at line ~228.
  - It asserts every recorded Slack call is either chat.postMessage to DM123 or a views.* call.
  - The new flow adds other methods (auth.test, conversations.replies, assistant/agents status, stream calls, or a postMessage with thread_ts).
  - Decide whether that is a privacy regression or a test that needs updating. Likely: update the test to allow the new DM-scoped methods, after confirming every one targets DM123.

## 6. Live DM tests of the WIP
**None were run.** Codex stopped before a reviewed pass was ready. No WIP code was deployed, so there are no example replies from the new code yet. Earlier reference replies from main:
- 17:33:50 UK time and 17:47:56 UK time, reply to "hey": "I haven't saved this message. Use a suggested prompt, or type "save: " before an update to keep it privately. | Your chief of staff | Add a person, a goal and a 1:1 on the dashboard. Then come back here for private coaching. …" with the menu buttons. This is the static menu the user dislikes.
- Older scripted replies seen when AI was unavailable said "Scripted playbook · AI unavailable".

Known issues to watch:
- The streaming API's support for thread_ts in DMs is unverified.
- `unsafe()` now rejects any "@", so an email address in the model text throws, and the reply falls back to the playbook.
- `readTurn` calls auth.test on every turn, which adds latency.
- Every model call reserves budget. Retries must not burn the 6-per-minute limit.

## 7. What's left, in priority order, with acceptance criteria
1. **Finish the WIP so it passes:** `npm test` all green. Fix or update the pilot.test.js line ~228 assertion, keeping the guarantee that every Slack call goes only to the actor's DM or views.
2. **Reliability:**
   - coach(): one retry with short backoff on 5xx, timeout or unparseable output, without a second budget reservation, and a total cap of about 20 s.
   - Every agent job ends in exactly one visible reply: AI answer, playbook fallback with a note, or a polite error.
   - Unit tests cover timeout, 5xx then success, 5xx twice then fallback, stream failure then postMessage, and budget unset then fallback.
3. **Free-text quality:** for real manager questions, the reply has a clear headline, 2–4 concrete bullets, exact suggested wording in quotes and 1–3 next steps, at roughly 120–250 words, in correct Slack mrkdwn with no literal ** or broken formatting. It must use the manager's names and details, and data from the dashboard when present. Examples:
   - "how do I tell Sam his code reviews are too slow without demotivating him?"
   - "Priya seems disengaged lately and our 1:1 is tomorrow, what should I ask?"
4. **Role-play:**
   - "rehearse: I need to tell Sam his reviews are blocking the team" starts the practice.
   - Each manager reply in that thread gets an in-character response of 1–3 sentences that stays consistent.
   - "debrief" returns What landed / One risk / Try this line, then ends the practice.
   - The text of the turns is never written to the database.
5. **Other flows:** prep: (with and without a named person), notes: (one proposed action, owner, date and check; nothing saved), digest:, explain:, and the four suggested prompts all produce good replies even with an empty dashboard. The buttons and modals still work: the existing tests pass, and a real click by the user needs to be confirmed.

## Scope for this PR
- Do items 1–5 above. Do NOT deploy anything, and do not do item 6 or item 7: there are no secrets in your environment, and the owner verifies live after review.
- Unit tests: `npm test` (node --test with PGlite, about 2–4 min).
- `readTurn` reads the real thread from Slack, so design it to degrade gracefully, for example by falling back to sealed input when conversations.replies is unavailable, and test that.

## Guardrails (all must hold)
- Custom Edge Slack handler with HMAC and a 5-minute window. Sealed tokens. RLS everywhere.
- No channels:history and no new Slack scopes.
- No scoring or ranking of employees.
- The LLM never gets tools or raw Composio access.
- No message text is stored, except a deliberate "save:".
- Only DM destinations: every Slack call targets the actor's own DM, or views.
- No secrets in code or commits. Never edit old migration files; add new ones only.
- Don't change the OpenAI model names in responses.js.
- Don't touch vercel.json, the CSP or the build guard.
- Whenever any slack/*.js or _shared file changes, the slack, worker and composio functions must all still import cleanly, because they share code.
