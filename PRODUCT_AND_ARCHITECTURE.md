# Chief of Staff for Managers

**Product and architecture plan · December 2026**

## First product

Sell a manager development programme to CEOs, COOs and Heads of People at Series A–D companies. The annual engagement combines live training, coaching and a Slack copilot that helps managers apply the same methods during their working week. The first outcome is better-prepared 1:1s and more reliable follow-through on the commitments managers and their reports agree together.

Start with one workflow. **Prepare → have the conversation → agree a next step → follow up.** Pilot it with a coaching cohort at Ocean Bottle and Gigaton once Slack distribution is authorised. At 100 clients, 2m–3m ARR implies 20k–30k per company annually in the same currency. Validate contract value, renewal intent and coach time per cohort. Sequoia’s services framework helps decide which work the service can take on. Fyxer’s Flows illustrate a useful way to show managers what a recurring routine does, when it runs and where it delivers. [Sequoia](https://sequoiacap.com/article/services-the-new-software) · [Fyxer Flows](https://www.fyxer.com/flows)

## The Slack experience

A manager sees a daily update that leaves a blocker unclear. They choose **Prepare a conversation** from the message menu. A private modal shows the selected excerpt and asks what they want help with. They can attach an agreed goal and choose whether the excerpt should be saved. The bot replies privately with a short, editable brief.

> Tuesday’s update left the blocker unclear. The agreed goal is a Thursday handoff. Start with “What’s getting in the way of Thursday, and what would help?” Ask whether the deadline, workload or support needs to change. Agree one owner and a date before you close.

The card distinguishes the evidence, the unanswered question and the suggested opening. **See context**, **Edit draft** and **Add follow-up** cover the next steps. An incomplete report is evidence about the update. Record a performance-related observation only if the manager confirms it against an agreed expectation. After the conversation, the manager confirms the action and due date. The employee receives a recap only after the manager reviews and sends it to that named recipient. [Slack message shortcuts](https://docs.slack.dev/interactivity/implementing-shortcuts/) · [Slack modals](https://docs.slack.dev/surfaces/modals/) · [Acas performance management](https://www.acas.org.uk/performance-management)

| | Coach mode | Agent mode |
|---|---|---|
| Trigger | Manager asks in a bot DM, from a shortcut or from the dashboard | Manager asks, or a routine they enabled reaches its scheduled trigger |
| 1:1 example | Draft a brief from selected context and offer a follow-up | Prepare beforehand, check confirmed commitments and stage a follow-up draft |
| Autonomous work | Retrieve allowed context and save the requested private draft | Create private drafts, organise confirmed follow-ups and add results to a private digest |
| What the manager sees | The answer and one next step | A quiet inbox with completed work, drafts to review and genuine blockers |
| Decisions | Confirm facts about a report and review any share or send | The same rules, with approval tied to the exact recipient, content and operation |

Default to Coach. Enable Agent mode **per routine** after showing the trigger, allowed sources, output destination, notification rule and a sample result. Offer pause, snooze and stop on Slack Home and the dashboard. Stopping a routine cancels queued work and pending sends. A manager can still see what ran and why.

### Attention budget

- Send routine results to Slack Home and the dashboard inbox. Start with proactive Slack pushes off. Managers can opt into a weekly digest during local working hours and choose whether a 1:1 briefing replaces it. Skip empty digests.
- Group by person and meeting. Give each occurrence one destination and each commitment one active reminder. Apply the cap across routines. Direct answers to manager requests are outside the proactive budget.
- Offer an interruption only for blockers in a category and time window the manager selected. A missing daily update, a background retry or low model confidence stays in the inbox. Every card explains why it appeared and how to mute it.
- Make approvals concrete. **Review recap for Taylor** shows the destination, the proposed text and what will happen next. An edit invalidates the previous approval.

## Dashboard using Pythe’s design

Reuse Pythe’s neutral HQ palette, surfaces, sidebar and mobile sheets, chat formatting, approval cards, custom glyphs and icon treatment where reuse rights are confirmed. Carry over the component and design-token patterns, with separate checks for artwork rights. Keep one inbox, one thread structure and one card per action. [Pythe palette](../Pythe-v2/frontend/src/styles/hq-sky.css) · [Approval card](../Pythe-v2/frontend/src/components/team/ApprovalCard.tsx) · [Shortcut glyphs](../Pythe-v2/frontend/src/components/dashboard/ShortcutGlyphs.tsx)

| View | What it helps a manager do |
|---|---|
| **Today** | See the next conversation, drafts waiting for a decision and active follow-ups. Each row has one primary action. |
| **People** | Review a report’s agreed goals, commitments and sources. Correct, expire or remove a memory and see where it came from. |
| **Program** | See the current training practice, exercises and coaching sessions. Continue the practice in Slack. |
| **Routines** | Choose Coach or Agent by routine, preview triggers and destinations, and adjust timing or pause work. |

Give admins a separate screen for Slack installation, manager enrolment, programme assignments, privacy settings and aggregate participation. Coaches see practice progress and specific items managers share. Private notes are visible to the manager by default. A coach share shows exactly which fields it covers, who receives it and when the grant expires. Explain these audiences in the UI and distinguish them from formal access and data rights requests.

For the first live cohort, managers enter their recurring 1:1 schedule and current goals directly. This lets a manager enable “Prepare my Tuesday 1:1 an hour before it starts” without granting calendar access. If teams want daily check-ins as a next step, test a form with three prompts about progress, blockers and support. Tell the employee who sees the submission and what gets saved. Keep the recap and agreed commitments reviewable by both parties when shared through the programme.

## Slack integration and distribution

1. **Install and enrol.** Use Slack OAuth v2 with an authorised workspace admin, one-time state tied to the admin and tenant, a fixed callback and allowlisted return paths. Start with `commands` for the shortcut, `chat:write` for bot messages and `im:history` for messages sent to the bot through `message.im`. Add `im:write` only if the bot needs to open a DM. Publish private Home views when managers open the app. Enrol users and link Slack IDs to Supabase identities using a verified interaction. Include the installation and workspace in the identity mapping. Pilot with workspace-level installs. Pythe’s existing Slack connector provides a reference for the OAuth lifecycle. Use a new enrolment flow that keeps session JWTs out of URLs. [Slack OAuth](https://docs.slack.dev/authentication/installing-with-oauth/) · [App Home](https://docs.slack.dev/surfaces/app-home/) · [DM history scope](https://docs.slack.dev/reference/scopes/im.history/) · [Open DM scope](https://docs.slack.dev/reference/scopes/im.write/)
2. **Capture deliberately.** Use the source already present in a message shortcut payload. Confirm its excerpt in the modal and check that its origin is approved. Start with bot DMs and selected excerpts. Skip Slack Connect content and other users’ private DMs. A later opt-in check-in can accept structured submissions after employee notice and customer approval. For new externally distributed unlisted installs, Slack limits history and replies to Tier 1 and 15 messages per call. The pilot works without history pulls or workspace-wide ingestion. [Shortcuts](https://docs.slack.dev/interactivity/implementing-shortcuts/) · [Slack rate limits](https://docs.slack.dev/apis/web-api/rate-limits/) · [History method](https://docs.slack.dev/reference/methods/conversations.history/)
3. **Acknowledge fast.** Verify Slack’s HMAC against the raw body before decoding, enforce a five-minute timestamp window and check the installation and actor. Handle Slack URL verification after signature validation. Record accepted events durably and acknowledge within three seconds. The shortcut handler opens a small modal while its trigger is valid. Model work begins after submission. Use opaque references for button actions and recheck the actor, subject and permission at execution. [Request signing](https://docs.slack.dev/authentication/verifying-requests-from-slack/) · [Events API](https://docs.slack.dev/apis/events-api/) · [Modals](https://docs.slack.dev/surfaces/modals/)
4. **Start the distribution process now.** Use an internal sandbox for development. Before distributing the app across paying customers, secure authorisation through Slack’s Marketplace agreement or a separate Slack/Salesforce agreement. Get explicit customer authorisation for processing and retention, and publish terms and a privacy policy. Build uninstall and deletion into the integration. Slack’s terms prohibit using Slack API data to train an LLM, bulk export without additional permission, and using one organisation’s data to directly benefit others. [Slack API Terms](https://slack.com/terms-of-service/api) · [Slack distribution](https://docs.slack.dev/app-management/distribution/) · [Uninstall event](https://docs.slack.dev/reference/events/app_uninstalled/)

## Runtime and memory

```mermaid
flowchart LR
    S[Slack bot, Home and shortcuts] --> I[Supabase Edge ingress]
    V[Vercel dashboard] --> A[Supabase Auth and API]
    I --> D[(Postgres, RLS and queue)]
    A --> D
    C[Supabase Cron] --> D
    D --> W[Leased Edge workers]
    W --> M[Model API]
    W --> VM[InstaBox artifact job]
    W --> O[Postgres delivery outbox]
    O --> E[Slack dispatch worker]
    E --> S
```

**Deployment.** Vercel serves the Pythe-derived React/Vite dashboard. Supabase hosts Auth, Postgres, private Storage, Edge Functions, Queues and Cron. Use separate development, staging and production Supabase projects and Slack apps. Keep model credentials, Slack tokens and VM provider keys in the backend. Apply per-tenant budget and concurrency limits, and trace stage timings and delivery outcomes without logging employee content. [Vercel Vite](https://vercel.com/docs/frameworks/frontend/vite) · [Supabase Queues](https://supabase.com/docs/guides/queues) · [Supabase Cron](https://supabase.com/docs/guides/cron) · [OpenTelemetry](https://opentelemetry.io/docs/)

**Durable work.** Record each verified receipt and enqueue an internal ID in one database transaction. Use `event_id` for Events API deduplication and a separate server-derived idempotency key for interaction submissions. Workers lease and checkpoint one bounded model or tool stage at a time. Use a lease token to reject updates from stale workers. Runs progress from queued to gathering, drafting, ready or needs review, then delivered. Include parked, cancelled and retryable states. Cron reclaims expired leases and drives schedules. Each worker rechecks authority and the current routine revision before advancing a job. Long rendering jobs run out of process and resume through persisted state. [Supabase Edge limits](https://supabase.com/docs/guides/functions/limits) · [Pythe leased engine](../Pythe-v2/supabase/functions/_shared/agentEngine.ts)

**Outbound effects.** Create one outbox record per intended destination and occurrence. Dispatch rechecks permissions and notification caps and honours Slack’s `Retry-After`. Hash reviewed payloads including tenant, destination, message and attachments, and consume approvals once. Record the Slack message timestamp after success. If a timeout leaves delivery uncertain, reconcile if possible or ask for review before any resend. Test duplicate Slack callbacks, overlapping workers and cancellation between approval and dispatch. [Slack rate limits](https://docs.slack.dev/apis/web-api/rate-limits/) · [Pythe effect policy](../Pythe-v2/supabase/functions/_shared/effectPolicy.ts)

| Store | What belongs there |
|---|---|
| **People and goals** | Manager–report relationships, agreed goals, applicable policies and manager preferences. Record changes with author and effective date. |
| **Commitments** | Confirmed action, owner, due date, audience and status as typed records. |
| **Observations and sources** | Minimal excerpt or note, subject, origin, timestamp, visibility, expiry and verification status. Suggestions stay in draft until a manager confirms them. |
| **Playbooks** | Versioned methods, exercises and fictional scenarios written or licensed by the coaching team. Keep customer-specific material tenant-scoped. |

Filter retrieval by tenant, actor, subject and authorised source before ranking. Start with relational queries and full-text search. Add open-source pgvector when long playbooks justify semantic retrieval. Cite accessible evidence and explain missing or conflicting context. Link drafts and embeddings to their sources so correction, deletion or revoked access invalidates derived records. Proposed defaults for pilot review are seven days for raw excerpts and up to 30 days for unconfirmed drafts. Retain confirmed commitments only for their agreed purpose and schedule. [Supabase RLS](https://supabase.com/docs/guides/database/postgres/row-level-security) · [Permission-aware RAG](https://supabase.com/docs/guides/ai/rag-with-permissions) · [pgvector](https://github.com/pgvector/pgvector)

Slack shortcut capture is point-in-time. With broad channel subscriptions disabled, the app may never learn when a source message is changed or removed. Label captures with the original timestamp, keep them short-lived, and let managers withdraw or replace the excerpt in the dashboard. On withdrawal, enforce the invalidation in retrieval and delivery immediately, then purge derived copies. Handle uninstall by freezing intake and sends, revoking credentials and starting the agreed retention or deletion workflow.

**Training transfers into work.** Each live module introduces one skill, followed by a fictional role-play or preparation for a real 1:1. The copilot uses the corresponding versioned playbook. After a manager marks a conversation complete, it can ask one reflection question and help capture the agreed action. Coaches rate synthetic examples and explicitly shared drafts on factual grounding, curiosity, fairness, specificity and a clear next step. Evaluate changes against a fixed regression set. Improve the shared methodology with coach-authored, synthetic or rights-cleared materials. Tenant memory personalises that customer’s workflow under its authorised use. [Acas](https://www.acas.org.uk/performance-management) · [Slack API Terms](https://slack.com/terms-of-service/api)

**Agent computer.** Give the agent access to an on-demand InstaBox VM for approved artifact jobs, such as assembling a coaching workbook. Use a leased VM per sensitive job from a trusted template, with short-lived job references, minimum input, restricted egress, no Slack or database credentials, and automatic teardown. Scan outputs before moving them to private Storage. Routine Slack coaching uses typed backend tools. Durable memory lives in Supabase. Borrow Pythe’s provider adapter and lifecycle patterns, with distinct VM boundaries for confidential work. Verify regional availability, isolation, network policy, deletion and provider terms before sending real client data. Keep artefact jobs synthetic or disabled until those checks pass. AI SDK can handle structured model calls, Playwright can test synthetic journeys, and gVisor or Firecracker are options if there is a later case for operating the sandbox service. [Pythe InstaBox notes](../Pythe-v2/docs/INSTABOX.md) · [InstaBox](https://instabox.sh/docs) · [AI SDK](https://ai-sdk.dev/docs/introduction) · [gVisor](https://gvisor.dev/docs/architecture_guide/intro/) · [Firecracker](https://firecracker-microvm.github.io/)

## Security and privacy release gates

- **Separate customers and audiences.** Put `tenant_id` on customer records and enforce scoped relationships with composite keys and RLS. Check current reporting relationships, time-bound coach grants and artifact permissions. Keep credentials, queues and outbox tables in private schemas. Supabase’s service role bypasses RLS, so privileged workers need narrow RPCs and explicit actor and tenant checks. Test cross-tenant reads, manager reassignment, coach revocation and guessed artifact URLs. [Supabase RLS](https://supabase.com/docs/guides/database/postgres/row-level-security)
- **Keep the model outside the trust boundary.** Treat Slack content, documents and model output as untrusted. Put typed tools, scope checks and effect limits in the backend. Encrypt installation tokens and enable rotation where supported. Disable sends and revoke installation access on uninstall. Exercise prompt injection and data-exfiltration fixtures, keep personal data and credentials out of logs, and confirm provider retention and residency settings with customers. [Slack token rotation](https://docs.slack.dev/authentication/using-token-rotation/) · [OWASP prompt injection](https://genai.owasp.org/llmrisk/llm01-prompt-injection/)
- **Agree the rules for worker data.** Document purpose, lawful basis, participant notice, access, correction, retention and deletion with each pilot. Cover raw excerpts, derived memory, artifacts, VM copies and backup restoration. Give audit events actor, action, target and reason. Have the customer’s DPO or counsel assess monitoring and impact-assessment duties. The EU AI Act places certain employment monitoring and evaluation systems in its high-risk categories. Manager review alone does not settle classification. [GDPR](https://eur-lex.europa.eu/eli/reg/2016/679/oj/eng) · [EU AI Act, Annex III](https://eur-lex.europa.eu/eli/reg/2024/1689/oj/eng)
- **Keep employment decisions with people.** Limit the pilot to conversation prep, practice and follow-through. Exclude covert monitoring, employee scores or rankings, sentiment inference and recommendations on hiring, pay, promotions or termination. Direct grievances and formal performance proceedings to the customer’s existing human process.

## Build and pilot sequence

| Stage | Deliverable | Exit evidence |
|---|---|---|
| **1. Prototype** | Pythe-based Today and People screens, one playbook and the 1:1 brief and follow-up loop in a Slack sandbox with fictional data. | Five managers complete it unaided. Coaches can score the results against the same rubric. |
| **2. Coach pilot** | Approved Slack distribution, secure install, private DMs, tenant memory, corrections and reviewed sends. Enrol one cohort at each design partner. | Isolation, replay, uninstall and deletion tests pass. Participant notices and data agreements are in place. |
| **3. Agent routines** | Opt-in pre-1:1 prep and weekly digest. Generate results in the background for a private review queue before enabling proactive delivery. | No duplicate deliveries in replay tests. Caps, pause and access revocation hold during concurrent runs. |
| **4. Extend the programme** | More training modules and a VM-backed artifact job when it removes repeat manual work. | Measurable continued use after live training, coach-rated quality and lower coach time per cohort. |

Measure time to first useful brief, share of briefs accepted with minor edits, weekly reuse, confirmed follow-up completion, notification mutes and coach time per cohort. Compare with the customer’s pre-pilot baseline and interview managers about whether the conversations improved. The first working session with Sam needs one representative training module, two anonymised difficult-conversation examples, the existing 1:1 cadence and what each pilot customer can authorise in Slack.
