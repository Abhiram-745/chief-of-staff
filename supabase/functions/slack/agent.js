import { seal, unseal } from "./oauth.js";
import { menu } from "./views.js";
import { publishHome } from "./interactions.js";
import { drain } from "../_shared/queue.js";
import { uuid } from "../_shared/pilot.js";

export const prompts = [
  "Prep my next 1:1",
  "Rehearse tough feedback",
  "What's slipping on my team?",
  "Capture notes from a 1:1",
].map((title) => ({ title, message: title }));
const dm = (v) => typeof v === "string" && /^D[A-Z0-9]{1,31}$/.test(v);
const actorId = (v) => typeof v === "string" && /^U[A-Z0-9]{1,31}$/.test(v);
const timestamp = (v) => typeof v === "string" && /^\d{6,16}\.\d{1,9}$/.test(v);
const text = (value) => ({ type: "plain_text", text: value, emoji: false });
const section = (value) => ({ type: "section", text: text(value) });
const escape = (value) =>
  String(value)
    .replace(/[\x00-\x1f<>@&\[\]_*~\x60]/g, " ")
    .replace(/https?:\/\/\S+|www\.\S+/gi, "[link]")
    .slice(0, 950);

// Never persist an ordinary message, file, channel context, session title,
// reaction or other Slack history. Deliberate inputs expire with the job.
export function classify(event) {
  if (event?.bot_id || event?.subtype || event?.is_ext_shared_channel)
    return null;
  if (
    ["app_context_changed", "agent_session_title_changed"].includes(event?.type)
  )
    return { kind: "metadata" };
  if (!actorId(event?.user)) return null;
  if (event.type === "app_home_opened") {
    if (event.tab === "home") return { kind: "home" };
    if (event.tab === "messages" && dm(event.channel))
      return { kind: "welcome", channel: event.channel };
    return null;
  }
  if (!dm(event.channel)) return null;
  const thread = event.thread_ts || event.ts;
  if (event.type === "agent_session_stopped" && timestamp(event.thread_ts))
    return { kind: "stop", channel: event.channel, thread: event.thread_ts };
  if (
    event.type !== "message" ||
    event.channel_type !== "im" ||
    typeof event.text !== "string" ||
    !event.text.trim()
  )
    return null;
  const value = event.text.trim();
  const save = value.match(/^save:\s*([\s\S]{1,1200})$/i);
  if (save && save[1].trim())
    return { kind: "save", input: save[1].trim(), channel: event.channel };
  const format = value.match(
    /^(prep|brief|rehearse|feedback|notes|draft|digest|explain):\s*([\s\S]{1,1200})$/i,
  );
  const i = prompts.findIndex((p) => p.message === value);
  if (timestamp(thread) && (i >= 0 || format)) {
    const kinds = {
      prep: "prep",
      brief: "brief",
      rehearse: "rehearse",
      feedback: "feedback_draft",
      notes: "capture_extract",
      draft: "draft",
      digest: "digest",
      explain: "signal_explain",
    };
    return {
      kind: "agent",
      channel: event.channel,
      thread,
      mode: format
        ? kinds[format[1].toLowerCase()]
        : ["brief", "rehearse", "signal_explain", "capture_extract"][i],
      input: format?.[2]?.trim() || "",
    };
  }
  return { kind: "menu", channel: event.channel };
}

async function answer(s, mode, input) {
  if (["rehearse", "feedback_draft"].includes(mode) && !input)
    return [
      "Practise privately",
      "Send “rehearse: ” followed by your opening. I’ll play the other side and suggest one adjustment. Use “feedback: ” for a private draft.",
    ];
  if (["draft", "capture_extract"].includes(mode) && !input)
    return [
      "Capture one agreement",
      "Send “notes: ” followed by the action, owner and date. You’ll review the proposal before saving. You can also use /chief notes.",
    ];
  const home = await s.read("home");
  if (!home) return null;
  const records = await s.performance("overview");
  if (!records?.manager)
    return [
      "Manager workspace unavailable",
      "Check your access in Connections.",
    ];
  const next = records.people
    .flatMap((p) => p.meetings)
    .filter((m) => Date.parse(m.start) >= Date.now())
    .sort((a, b) => Date.parse(a.start) - Date.parse(b.start))[0];
  const focus = mode === "prep" || mode === "brief" ? next : null;
  const signals = records.signals.filter(
    (x) => ["new", "sent"].includes(x.state) && x.kind !== "recognise",
  );
  const first = signals[0];
  if ((mode === "prep" || mode === "brief") && !next)
    return [
      "No upcoming 1:1",
      "Choose a meeting in People or schedule a 1:1 from Today.",
    ];
  const count = (home.work?.count || 0) + signals.length;
  if (mode === "signal_explain" && !count && !home.overdue)
    return [
      "No current signal",
      home.work?.stale
        ? "Refresh your work connection before relying on this check."
        : "I can’t see any slipping commitments in your current data. Check Connections to review coverage.",
    ];
  const summary =
    count +
    " project item(s) need review. " +
    home.overdue +
    " overdue follow-up(s). " +
    home.upcoming +
    " upcoming 1:1(s).";
  const context = focus
    ? (await s.performance("meeting", focus.id, focus.version))?.context
    : { today: home.today, commitments: [] };
  if (!context) return null;
  // Do not guess which employee is meant by an unscoped rehearsal.
  // For personal memory the manager opens a specific meeting or card.
  if (mode === "feedback_draft" || mode === "rehearse")
    context.skill = await s.performance("skill", null, null, {
      topic: "feedback",
    });
  if (context.evidence)
    context.update = context.evidence.map((x) => x.title).join(" · ");
  const aggregate = mode === "signal_explain" || mode === "digest";
  const result = await s.generate({
    kind: mode,
    input,
    technique: ["feedback_draft", "rehearse"].includes(mode)
      ? "feedback"
      : home.preferences.technique,
    context: aggregate
      ? {
          today: home.today,
          summary,
          update: first?.why || summary,
          commitments: [],
        }
      : context,
  });
  const guard = await s.read("guard");
  if (!guard || guard.revision !== home.revision) return null;
  if (focus && !(await s.performance("meeting", focus.id, focus.version)))
    return null;
  if (
    aggregate &&
    first &&
    !(await s.performance("signal", first.id, first.version))
  )
    return null;
  const p = result.suggestion;
  const lines = aggregate
    ? [
        summary,
        ...(first ? [first.why, first.unknown] : []),
        p.question,
        p.next,
        "Review the evidence in Home or Today.",
      ]
    : ["draft", "capture_extract"].includes(mode)
      ? [
          "Proposal only · nothing saved",
          p.action || "Choose one specific action.",
          p.owner + " · " + (p.date || "date unconfirmed"),
          p.check,
          "Use /chief notes to confirm the details.",
        ]
      : mode === "rehearse"
        ? ["Possible response for practice", p.reply, p.tip, p.retry]
        : [p.topic || "Private draft", p.opening, p.question];
  return [
    ...lines,
    result.source === "openai"
      ? "AI coaching · " + result.label
      : "Scripted playbook · AI unavailable",
  ];
}

async function stream(s, job, input, { check, begin }) {
  const { thread, channel, mode } = job.data;
  const state = (status) =>
    s.call("agents.sessions.setStatus", {
      channel_id: channel,
      thread_ts: thread,
      status,
    });
  let open;
  try {
    await state("processing");
    const lines = await answer(s, mode, input);
    if (!lines || !(await check())) return false;
    // Only validated fields are streamed, never raw provider deltas.
    await begin();
    const started = await s.call("chat.startStream", {
      channel,
      thread_ts: thread,
      markdown_text: escape(lines[0]),
    });
    if (!timestamp(started?.ts)) throw Error("No stream");
    open = started.ts;
    if (!(await check())) return false;
    await s.call("chat.appendStream", {
      channel,
      ts: open,
      markdown_text:
        "\n\n" + lines.slice(1).map(escape).join("\n\n").slice(0, 2800),
    });
    await s.call("chat.stopStream", { channel, ts: open });
    open = null;
  } finally {
    if (open)
      await s.call("chat.stopStream", { channel, ts: open }).catch(() => {});
    await state("active").catch(() => {});
  }
}

export function agentQueue(config, rpc, waitUntil, route) {
  const pair = (team, actor, operation, challenge, verified_email = null) =>
    rpc("agent_pair", {
      workspace: team,
      sender: actor,
      operation,
      challenge,
      verified_email,
    });
  async function run(job, guard) {
    const { actor, channel, team, thread, receipt, encrypted } = job.data;
    const s = await route(team, actor, null);
    if (!s || (s.link || null) !== job.binding || !(await guard.check()))
      return false;
    if (job.kind === "home") return publishHome(s);
    if (job.kind === "stop") {
      await s.call("agents.sessions.setStatus", {
        channel_id: channel,
        thread_ts: thread,
        status: "active",
      });
      return;
    }
    const input = encrypted
      ? await unseal(config.key, {
          company: team,
          team: actor + ":" + receipt,
          sealed: encrypted,
        })
      : "";
    const post = async (blocks) => {
      await guard.begin();
      await s.call("chat.postMessage", {
        channel,
        text: "Performance OS · Private coaching",
        blocks,
        mrkdwn: false,
        unfurl_links: false,
        unfurl_media: false,
      });
    };
    if (job.kind === "pair") {
      if (s.link || !uuid.test(input)) return false;
      const { user } = await s.call("users.info", { user: actor });
      const verified =
        user?.id === actor &&
        user.team_id === team &&
        !user.deleted &&
        !user.is_bot &&
        !user.is_restricted &&
        !user.is_ultra_restricted &&
        user.is_email_confirmed === true;
      const ok =
        verified &&
        typeof user.profile?.email === "string" &&
        (await pair(team, actor, "redeem", input, user.profile.email));
      return post([
        section(
          ok
            ? "Linked. Use /chief to prepare your next 1:1 or check work."
            : "I couldn’t verify this link. Check that both accounts use the same verified work email and open Messages again.",
        ),
      ]);
    }
    if (!s.link) {
      const challenge = crypto.randomUUID();
      if (!(await pair(team, actor, "issue", challenge))) return false;
      return post([
        section(
          "Welcome to Performance OS. Connect your own account using your verified Slack work email. This button expires in five minutes.",
        ),
        {
          type: "actions",
          elements: [
            {
              type: "button",
              style: "primary",
              action_id: "agent_pair",
              value: challenge,
              text: text("Connect my account"),
            },
          ],
        },
      ]);
    }
    if (job.kind === "save") {
      const saved = await s.command(
        "save:" + team + ":" + receipt,
        "save",
        input,
      );
      if (saved === null) return false;
      return post([
        section(
          saved
            ? "Saved privately under Connections on your dashboard."
            : "Couldn’t save. Check your connection.",
        ),
      ]);
    }
    if (job.kind === "agent") return stream(s, job, input, guard);
    if (job.kind === "welcome") {
      await s.call("assistant.threads.setSuggestedPrompts", {
        channel_id: channel,
        prompts,
      });
      if (
        !(await rpc("first_agent_welcome", {
          workspace: team,
          sender: actor,
          link_id: s.link,
        }))
      )
        return;
      const url = await s.calendarLink();
      return post([
        section(
          "Welcome. Choose a prompt above or use /chief for private coaching. Only a “save:” message is copied to Connections. Nothing is sent to your team.",
        ),
        ...(url
          ? [
              {
                type: "actions",
                elements: [
                  {
                    type: "button",
                    action_id: "dashboard",
                    text: text("Connect Google Calendar"),
                    url,
                  },
                ],
              },
            ]
          : []),
      ]);
    }
    const home = await s.read("home");
    if (!home) return false;
    return post([
      section(
        "I haven’t saved this message. Use a suggested prompt, or type “save: ” before an update to keep it privately.",
      ),
      ...menu(s, home).blocks,
    ]);
  }
  const tick = () => drain(rpc, "slack", run);
  async function enqueue(team, actor, receipt, action) {
    if (!action) return;
    const { kind, input, ...details } = action;
    if (input)
      details.encrypted = await seal(
        config.key,
        team,
        actor + ":" + receipt,
        input,
      );
    const accepted = await rpc("slack_enqueue", {
      workspace: team,
      sender: actor || null,
      receipt,
      kind,
      details,
    });
    if (accepted === null) return false;
    if (accepted) {
      waitUntil(tick().catch(() => console.warn("Slack queue unavailable")));
    }
    return true;
  }
  return { tick, enqueue };
}
