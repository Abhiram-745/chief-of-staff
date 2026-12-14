import { dm, timestamp, readTurn } from "./thread.js";
import { dmPlaybook } from "../_shared/dmCoaching.js";
import { seal, unseal } from "./oauth.js";
import { menu } from "./views.js";
import { publishHome } from "./interactions.js";
import { drain } from "../_shared/queue.js";
export const prompts = [
  "Prep my next 1:1",
  "Rehearse tough feedback",
  "What's slipping on my team?",
  "Capture notes from a 1:1",
].map((title) => ({ title, message: title }));
const actorId = (v) => typeof v === "string" && /^U[A-Z0-9]{1,31}$/.test(v);
const text = (value) => ({ type: "plain_text", text: value, emoji: false });
const section = (value) => ({ type: "section", text: text(value) });
export const slackText = (value) => String(value || "")
  .normalize("NFKC")
  .replace(/<[^>]*>|(?:[a-z]+:\/\/|www\.)\S+|(?:[\w-]+\.)+[a-z]{2,}\b\S*/gi, "[redacted]")
  .replace(/[@<>*_~`|\[\]\x00-\x1f\x7f\u200b-\u200f\u202a-\u202e\u2066-\u2069]/gi, " ")
  .replace(/&/g, "&amp;").replace(/\s+/g, " ").trim();

// Inputs up to this size are sealed into the job, so a top-level message
// never needs a thread read. The job details stay under the queue's limit.
const sealable = (value) =>
  value.length <= 3000 && new TextEncoder().encode(value).byteLength <= 6000;
const prefix = /^(prep|brief|rehearse|feedback|notes|draft|digest|explain):\s*/i;

// Never persist an ordinary message, file, channel context, session title,
// reaction or other Slack history. Deliberate inputs expire with the job.
// Replies inside a thread (role-play turns, notes, follow-up questions) are
// never sealed: the job carries only their ts and the text is read back from
// Slack when the job runs.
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
  if (
    !timestamp(event.ts) ||
    !timestamp(thread) ||
    /^(?:menu|help)$|^link(?:$|\s)|^save:/i.test(value)
  )
    return { kind: "menu", channel: event.channel };
  const top = thread === event.ts;
  const format = value.match(
    /^(prep|brief|rehearse|feedback|notes|draft|digest|explain):\s*([\s\S]{0,3000})$/i,
  );
  const i = prompts.findIndex((p) => p.message === value);
  const base = { kind: "agent", channel: event.channel, thread };
  if (i >= 0)
    return { ...base, mode: ["brief", "rehearse", "signal_explain", "capture_extract"][i], input: "" };
  const content = format ? format[2].trim() : value;
  const carry = top && sealable(content) ? { input: content } : { message: event.ts };
  if (format) {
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
    return { ...base, mode: kinds[format[1].toLowerCase()], ...carry };
  }
  return { ...base, mode: "conversation", ...carry };
}

const modes = {
  prep: "meeting_prep", brief: "meeting_prep", feedback_draft: "feedback_opening",
  signal_explain: "followups", digest: "weekly_digest", rehearse: "roleplay",
  draft: "capture_extract", capture_extract: "capture_extract", conversation: "conversation",
};

// Replies are built once and serialised twice: Slack mrkdwn for
// chat.postMessage and standard Markdown for the streaming API. Model text
// always passes through slackText, so only these markers create formatting.
const styles = {
  mrkdwn: { bold: (x) => "*" + x + "*", bullet: "• " },
  markdown: { bold: (x) => "**" + x + "**", bullet: "- " },
};
const quote = (value) =>
  "“" + slackText(value).replace(/^["“”']+|["“”']+$/g, "").trim() + "”";
const words = (list) => list.map(slackText).filter(Boolean);
export function render(kind, p, flavor = "mrkdwn") {
  const { bold, bullet } = styles[flavor];
  if (kind === "roleplay") return [bold("Practice partner"), quote(p.reply)];
  if (kind === "practice_debrief")
    return [
      bold("Practice debrief"),
      bold("What landed") + "\n" + slackText(p.landed),
      bold("One risk") + "\n" + slackText(p.risk),
      bold("Try this line") + "\n> " + quote(p.wording),
    ];
  if (kind === "capture_extract")
    return [
      bold("Proposed agreement · nothing saved"),
      bold("Action") + "\n" + (slackText(p.action) || "Choose one action to confirm."),
      bold("Owner and date") + "\n" + slackText(p.owner) + " · " + (slackText(p.date) || "date unconfirmed"),
      bold("Check together") + "\n" + slackText(p.check),
      "Use /chief notes to review and confirm it. Nothing from this thread was saved.",
    ];
  return [
    bold(slackText(p.headline)),
    words(p.points).map((x) => bullet + x).join("\n"),
    bold("Try saying") + "\n> " + quote(p.wording),
    bold("Next steps") + "\n" + words(p.next_steps).map((x, i) => i + 1 + ". " + x).join("\n"),
  ];
}
const note = () =>
  "_Scripted playbook · AI unavailable. This is general guidance, not tailored to your message._";
const reply = (build) => (flavor) => build(styles[flavor].bold, flavor);
const fixed = (title, ...lines) => reply((bold) => [bold(title), ...lines]);
const unreadable = fixed(
  "I couldn’t load this thread just now",
  "So I haven’t answered that message yet. Send it again in a moment, or start a new message outside this thread.",
);
const greeting = reply((bold, flavor) => [
  bold("Hi, I’m your private coaching assistant"),
  "Ask me anything about leading your team, for example:\n" +
    styles[flavor].bullet + "How do I tell Sam his code reviews are too slow without demotivating him?\n" +
    styles[flavor].bullet + "Priya seems disengaged and our 1:1 is tomorrow. What should I ask?",
  "Or start a message with prep:, rehearse:, notes:, digest: or explain:. Nothing here is saved unless you type save: before it.",
]);
const playbookReply = (kind, history) =>
  reply((_, flavor) => [...render(kind, dmPlaybook(kind, history), flavor), note()]);

async function coachingContext(s, kind, input) {
  const home = await s.read("home");
  const context = { today: home?.today || new Date().toISOString().slice(0, 10), commitments: [] };
  if (!home || kind === "capture_extract" || kind === "practice_debrief")
    return { context, revision: home?.revision };
  const records = await s.performance("overview");
  const people = records?.people || [];
  if (["weekly_digest", "followups"].includes(kind)) {
    const signals = (records?.signals || []).filter(x => ["new", "sent"].includes(x.state) && x.kind !== "recognise");
    context.summary = JSON.stringify({ overdueFollowups: home.overdue ?? 0, upcomingMeetings: home.upcoming ?? 0,
      activeSignals: signals.length, workItems: home.work?.count ?? 0, staleWorkData: Boolean(home.work?.stale),
      peopleOnDashboard: people.length,
      ...(kind === "followups" && { signals: signals.slice(0, 3).map(x => [x.why, x.unknown]) }) });
    if (kind === "followups") context.commitments = people.flatMap(p => p.commitments || []).sort((a,b) =>
      (a.date || "9999").localeCompare(b.date || "9999")).slice(0,3);
  } else {
    const words = value => (value || "").toLowerCase().replace(/[’']s\b/g, "").match(/[\p{L}\p{N}-]+/gu) || [];
    const tokens = words(input);
    const matches = people.filter(p => tokens.includes(words(p.name)[0]));
    let person = matches.length === 1 ? matches[0] : null;
    if (!input && kind === "meeting_prep") {
      person = people.flatMap(p => (p.meetings || []).map(m => ({person:p, start:Date.parse(m.start)})))
        .filter(m => m.start >= Date.now()).sort((a,b) => a.start - b.start)[0]?.person;
    }
    if (kind === "conversation" && people.length) context.summary = JSON.stringify({
      overdueFollowups: home.overdue, upcomingMeetings: home.upcoming,
    });
    if (person) {
      const details = await s.performance("context", person.id);
      if (details) Object.assign(context, { goal: details.goal,
        ...(kind !== "roleplay" && { memory: details.memory }),
        commitments: details.commitments || [], update: details.evidence?.map(x => x.title).join(" · ") });
    }
  }
  return { context, revision: home.revision, technique: home.preferences?.technique };
}

async function answer(s, job, config) {
  let input = "";
  let kind = modes[job.data.mode] || "conversation", history, earlier;
  if (job.data.encrypted) input = await unseal(config.key, {
    company: job.data.team, team: job.data.actor + ":" + job.data.receipt, sealed: job.data.encrypted,
  });
  else if (job.data.message) {
    let turn;
    try {
      turn = await readTurn(s, job);
    } catch {
      return unreadable;
    }
    input = turn.input;
    if (job.data.mode !== "conversation") {
      input = input.replace(prefix, "").trim();
    } else if (turn.active) {
      kind = /^(?:debrief|stop|end)\W*$/i.test(input) ? "practice_debrief" : "roleplay";
      history = turn.history;
    } else if (turn.capture) kind = "capture_extract";
    else if (turn.recent.length) earlier = turn.recent;
  }
  if (kind === "conversation" && !earlier &&
    /^(?:hi|hey|hello|hiya|yo|thanks|thank you|thx|ty|cheers)\b[\s!.?]*(?:there)?[\s!.?]*$/i.test(input))
    return greeting;
  if (kind === "capture_extract" && !input)
    return fixed("What did you agree in the 1:1?",
      "Reply in this thread with your notes. I’ll pull out one proposed action, owner, date and check for you to review. Nothing is saved.");
  if (kind === "roleplay" && !input)
    return fixed("Let’s rehearse the conversation",
      "Reply in this thread with the situation and what you’d say first. I’ll play your report. Type debrief when you want feedback.");
  const focus = [history?.[0]?.text, earlier?.[0]?.text, input].filter(Boolean).join(" ");
  const snapshot = await coachingContext(s, kind, focus);
  const result = await s.generate({ kind, input,
    technique: ["roleplay","practice_debrief","feedback_opening"].includes(kind) ? "feedback" : snapshot.technique || "blocker",
    context: { ...snapshot.context, history: history || earlier } });
  if (JSON.stringify(snapshot) !== JSON.stringify(await coachingContext(s, kind, focus)))
    throw Object.assign(Error("Context changed"), { kind, history });
  return reply((_, flavor) => {
    const lines = render(kind, result.suggestion, flavor);
    if (kind === "roleplay" && !history?.length)
      lines.push("You’re on: reply in this thread with what you’d say. Type debrief when you want feedback.");
    if (kind === "practice_debrief")
      lines.push("Practice ended. Start another any time with rehearse: and the situation.");
    if (result.source !== "openai") lines.push(note());
    return lines;
  });
}

// Every agent job ends in exactly one visible reply: the AI answer, the
// playbook with a note, or a polite error. The complete text goes out in a
// single write, so a failed stream can fall back to one chat.postMessage.
async function stream(s, job, config, { check, begin }) {
  const { thread, channel } = job.data;
  const state = status => s.call("agents.sessions.setStatus", {
    channel_id: channel, thread_ts: thread, status,
  });
  let open;
  try {
    await state("processing").catch(() => {});
    let output;
    try {
      output = await answer(s, job, config);
    } catch (error) {
      const kind = error?.kind;
      output = playbookReply(
        ["roleplay", "practice_debrief", "meeting_prep", "followups", "weekly_digest", "feedback_opening"]
          .includes(kind) ? kind : "conversation",
        error?.history,
      );
    }
    if (!(await check())) return false;
    await begin();
    const text = output("mrkdwn").join("\n\n").slice(0, 2950);
    const markdown = output("markdown").join("\n\n").slice(0, 2950);
    const post = () => s.call("chat.postMessage", {
      channel, thread_ts: thread, text,
      mrkdwn: true, parse: "none", unfurl_links: false, unfurl_media: false,
    });
    try {
      const started = await s.call("chat.startStream", { channel, thread_ts: thread });
      if (!timestamp(started?.ts)) throw Error("No stream");
      open = started.ts;
    } catch {
      // Nothing reached the thread, so one ordinary message carries the reply.
      if (!(await check())) return false;
      await post();
      return;
    }
    if (!(await check())) return false;
    try {
      await s.call("chat.appendStream", { channel, ts: open, markdown_text: markdown });
    } catch (error) {
      // Slack explicitly rejected the only content write. An ambiguous write
      // propagates to the queue and is never replayed.
      if (!error?.rejected) throw error;
      await s.call("chat.stopStream", { channel, ts: open }).catch(() => {});
      open = null;
      if (!(await check())) return false;
      await post();
      return;
    }
  } finally {
    // The reply is already visible; closing the stream is best effort.
    if (open) await s.call("chat.stopStream", { channel, ts: open }).catch(() => {});
    await state("active").catch(() => {});
  }
}

export function agentQueue(config, rpc, waitUntil, route) {
  async function run(job, guard) {
    const { actor, channel, team, thread, receipt, encrypted } = job.data;
    const s = await route(team, actor, null, job.data);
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
    if (job.kind === "agent" && s.link) return stream(s, job, config, guard);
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
    if (!s.link) {
      return post([
        section(
          "I can only coach full members of this connected workspace. Bots, guests and people outside the workspace stay out.",
        ),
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
      return post([
        section(
          "Welcome. Choose a prompt above or use /chief for prep, rehearsal, what is slipping, and 1:1 notes. Only a “save:” message is copied. Nothing is sent to your team.",
        ),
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
    if (actor && action.kind !== "metadata") await route(team, actor, null);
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
