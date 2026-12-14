// Deterministic manager assistant. It runs on the device in the demo and in
// signed-in builds without server coaching, and it is the Edge fallback when
// no model is configured. It reads only the manager's own snapshot passed in,
// never stores anything and never sends anything. No function here scores,
// rates or ranks a person: signals describe commitments and conversations.
import { playbook } from "./pilot.js";

const DAY = 86400000;
const WEEKDAYS = [
  "sunday",
  "monday",
  "tuesday",
  "wednesday",
  "thursday",
  "friday",
  "saturday",
];
export const iso = (date) => date.toISOString().slice(0, 10);
export function addDays(day, n) {
  return iso(new Date(Date.parse(day + "T00:00:00Z") + n * DAY));
}
const weekday = (day) => new Date(day + "T00:00:00Z").getUTCDay();
const between = (a, b) =>
  Math.round((Date.parse(b + "T00:00:00Z") - Date.parse(a + "T00:00:00Z")) / DAY);
const first = (name = "") => name.split(/\s+/)[0] || name;
const trim = (s, n) =>
  typeof s !== "string" ? "" : s.length > n ? s.slice(0, n - 1).trimEnd() + "…" : s;
const plural = (n, one, many = one + "s") => n + " " + (n === 1 ? one : many);
function when(day, today) {
  const d = between(today, day);
  if (d === 0) return "today";
  if (d === 1) return "tomorrow";
  if (d === -1) return "yesterday";
  if (d < 0) return Math.abs(d) + " days ago";
  if (d < 7)
    return (
      "on " +
      WEEKDAYS[weekday(day)][0].toUpperCase() +
      WEEKDAYS[weekday(day)].slice(1)
    );
  return "in " + d + " days";
}

const BLOCKER =
  /\b(waiting|blocked|blocker|stuck|delayed|slipp\w*|behind|could use|need(?:s|ed)? (?:a|help|support)|unclear|not sure|worried)\b/i;
const WIN = /\b(finished|done|shipped|wrapped|launched|completed|live|on track)\b/i;

function shape(snapshot = {}) {
  return {
    people: Array.isArray(snapshot.people) ? snapshot.people : [],
    tasks: Array.isArray(snapshot.tasks) ? snapshot.tasks : [],
    meetings: Array.isArray(snapshot.meetings) ? snapshot.meetings : [],
  };
}
function nextMeeting(meetings, person, today) {
  return meetings
    .filter((m) => m.person === person && !m.finished && m.date >= today)
    .sort((a, b) => (a.date + a.start).localeCompare(b.date + b.start))[0];
}
function lastRecap(meetings, person) {
  return meetings
    .filter((m) => m.person === person && m.finished)
    .sort((a, b) => (b.date + b.start).localeCompare(a.date + a.start))[0];
}

// ——— What's slipping ———————————————————————————————————————————————
export function slipping(snapshot, today) {
  const { people, tasks, meetings } = shape(snapshot);
  const items = [];
  const open = tasks.filter((t) => !t.done);
  for (const t of open.filter((t) => t.date < today).sort((a, b) => a.date.localeCompare(b.date))) {
    const p = people[t.person];
    const late = between(t.date, today);
    items.push({
      kind: "overdue",
      tone: late > 3 ? "high" : "medium",
      title: t.text,
      detail:
        (t.owner === "Report" ? (p ? first(p.name) + " owns this" : "Report owns this") : "You own this") +
        " · " +
        plural(late, "day") +
        " overdue",
      person: t.person,
      task: t.id,
    });
  }
  for (const t of open.filter(
    (t) => t.date >= today && t.date <= addDays(today, 2) && t.owner === "Me",
  ))
    items.push({
      kind: "due",
      tone: "low",
      title: t.text,
      detail: "Your commitment · due " + when(t.date, today),
      person: t.person,
      task: t.id,
    });
  const now = today;
  for (const m of meetings.filter((m) => !m.finished && m.date < now))
    items.push({
      kind: "outcome",
      tone: "medium",
      title: "Record the outcome of " + (people[m.person] ? first(people[m.person].name) + "’s" : "a") + " 1:1",
      detail: "Held " + when(m.date, today) + " · no agreed next step yet",
      person: m.person,
      meeting: m.id,
    });
  people.forEach((p, id) => {
    const upcoming = meetings.some(
      (m) => m.person === id && !m.finished && m.date >= today,
    );
    const recap = lastRecap(meetings, id);
    if (!upcoming)
      items.push({
        kind: "cadence",
        tone: recap && between(recap.date, today) > 14 ? "medium" : "low",
        title: "No 1:1 booked with " + first(p.name),
        detail: recap
          ? "Last spoke " + when(recap.date, today)
          : "No conversations recorded yet",
        person: id,
      });
    if (p.update && BLOCKER.test(p.update))
      items.push({
        kind: "blocker",
        tone: "medium",
        title: first(p.name) + " mentioned a blocker",
        detail: "“" + trim(p.update, 110) + "”",
        person: id,
      });
    if (!p.goal)
      items.push({
        kind: "goal",
        tone: "low",
        title: "Agree a goal with " + first(p.name),
        detail: "1:1 prep works best with a shared goal",
        person: id,
      });
  });
  const order = { high: 0, medium: 1, low: 2 };
  items.sort((a, b) => order[a.tone] - order[b.tone]);
  const overdue = items.filter((i) => i.kind === "overdue").length;
  const outcomes = items.filter((i) => i.kind === "outcome").length;
  const blockers = items.filter((i) => i.kind === "blocker").length;
  const parts = [];
  if (overdue) parts.push(plural(overdue, "overdue follow-up"));
  if (outcomes) parts.push(plural(outcomes, "1:1 without an outcome", "1:1s without an outcome"));
  if (blockers) parts.push(plural(blockers, "open blocker"));
  const headline = !items.length
    ? "Nothing is slipping."
    : parts.length
      ? parts.join(", ").replace(/, ([^,]*)$/, " and $1") + "."
      : "A few small things to keep an eye on.";
  const top = items[0];
  return {
    headline,
    summary: !items.length
      ? "Commitments are on time and every report has a 1:1 booked."
      : top.kind === "overdue"
        ? "Start with “" + trim(top.title, 70) + "”. A quick check-in now is cheaper than a missed handoff later."
        : top.kind === "outcome"
          ? "Close the loop on the last conversation before the next one starts."
          : top.kind === "blocker"
            ? "Ask what support would help before offering a fix."
            : "Book the missing 1:1s so nobody goes a fortnight without a conversation.",
    items,
    counts: { overdue, outcomes, blockers, total: items.length },
  };
}

// ——— One-click 1:1 prep brief ——————————————————————————————————————
export function prepBrief(snapshot, person, today) {
  const { people, tasks, meetings } = shape(snapshot);
  const p = people[person];
  if (!p) return null;
  const name = first(p.name);
  const meeting = nextMeeting(meetings, person, today);
  const recap = lastRecap(meetings, person);
  const open = tasks
    .filter((t) => t.person === person && !t.done)
    .sort((a, b) => a.date.localeCompare(b.date));
  const doneRecently = tasks.filter(
    (t) => t.person === person && t.done && t.completed && between(t.completed, today) <= 14,
  );
  const blocked = p.update && BLOCKER.test(p.update);
  const win = p.update && WIN.test(p.update);
  const commitments = open.map((t) => ({
    id: t.id,
    text: t.text,
    owner: t.owner === "Report" ? name : "You",
    status: t.date < today ? "Overdue" : t.date === today ? "Due today" : "Due " + when(t.date, today),
    late: t.date < today,
  }));
  const since = [];
  if (recap) {
    since.push(
      "Last 1:1 " +
        when(recap.date, today) +
        (recap.agreement ? ": you agreed “" + trim(recap.agreement, 140) + "”." : ": no agreement was recorded."),
    );
    // Private notes stay on this device. Only a short excerpt is shown back to you.
    if (recap.notes) since.push("Your notes: “" + trim(recap.notes, 160) + "”");
  }
  if (p.update) since.push("Latest update: “" + trim(p.update, 180) + "”");
  for (const t of doneRecently.slice(0, 2)) since.push("Completed: " + t.text + ".");
  const topics = [];
  if (blocked) topics.push("Unblock: what is holding up “" + trim(p.goal || "the current goal", 80) + "”?");
  if (commitments.some((c) => c.late))
    topics.push("Revisit the overdue commitment and agree a realistic new date.");
  if (win) topics.push("Recognise the progress in specific terms before moving on.");
  if (p.goal) topics.push("Check confidence in the goal: “" + trim(p.goal, 90) + "”.");
  topics.push("Ask what " + name + " wants from you this week.");
  const opening = blocked
    ? "Thanks for the update, " + name + ". It sounds like something is in the way. What’s holding things up, and what could I take off your plate?"
    : win
      ? "Nice work on the latest progress, " + name + ". What helped most, and what would you like to tackle next?"
      : "How are things going with " + (p.goal ? "“" + trim(p.goal, 80) + "”" : "your main focus") + ", " + name + "? What would make this week easier?";
  const questions = [
    blocked ? "Which part needs a decision or support from me?" : "What’s going better than you expected?",
    commitments.length ? "Is “" + trim(commitments[0].text, 60) + "” still realistic, or should we change it?" : "What should we agree before we finish?",
    "Is there anything I should hear that hasn’t come up in Slack?",
  ];
  return {
    person,
    name: p.name,
    role: p.role,
    meeting: meeting?.id || null,
    when: meeting ? when(meeting.date, today) + " at " + meeting.start : null,
    headline: blocked
      ? name + " is working through a blocker"
      : commitments.some((c) => c.late)
        ? "A commitment with " + name + " has slipped"
        : win
          ? name + " has momentum to build on"
          : "A steady check-in with " + name,
    since,
    commitments,
    topics: topics.slice(0, 4),
    opening,
    questions,
    close: playbook[blocked ? "blocker" : "delegation"].next,
    technique: blocked ? "blocker" : commitments.some((c) => c.late) ? "feedback" : "delegation",
  };
}

// ——— Notes → follow-ups ——————————————————————————————————————————————
const COMMIT =
  /\b(?:will|['’]ll|is going to|are going to|am going to|to follow up|needs? to|action:|todo:|next step:)/i;
export function parseDue(text, today) {
  const s = text.toLowerCase();
  const isoMatch = s.match(/\b(\d{4}-\d{2}-\d{2})\b/);
  // Reject impossible days such as 2026-02-30, which Date.parse rolls over.
  if (isoMatch && !Number.isNaN(Date.parse(isoMatch[1])) && addDays(isoMatch[1], 0) === isoMatch[1])
    return isoMatch[1];
  if (/\btoday|tonight|end of (?:the )?day|eod\b/.test(s)) return today;
  if (/\btomorrow\b/.test(s)) return addDays(today, 1);
  const inDays = s.match(/\bin (\d{1,2}) days?\b/);
  if (inDays) return addDays(today, Number(inDays[1]));
  if (/\bnext week\b/.test(s)) return addDays(today, ((8 - weekday(today)) % 7 || 7));
  if (/\b(?:end of (?:the )?week|eow|this week)\b/.test(s))
    return addDays(today, (5 - weekday(today) + 7) % 7);
  const wd = s.match(/\b(?:by|on|before|next|this)?\s*(monday|tuesday|wednesday|thursday|friday|saturday|sunday)\b/);
  if (wd) {
    const target = WEEKDAYS.indexOf(wd[1]);
    return addDays(today, ((target - weekday(today) + 7) % 7) || 7);
  }
  return null;
}
export function notesToFollowups(notes, snapshot, today, person = null) {
  const { people } = shape(snapshot);
  if (typeof notes !== "string" || !notes.trim()) return [];
  const sentences = notes
    .replace(/\r/g, "")
    .split(/(?<=[.!?])\s+|\n+|;\s*/)
    .map((s) => s.replace(/^[-*•\d.)\s]+/, "").trim())
    .filter((s) => s.length > 6 && s.length < 400);
  const out = [];
  for (const sentence of sentences) {
    if (!COMMIT.test(sentence)) continue;
    // Read the owner after an "Action:" style prefix, not from the prefix.
    const body = sentence.replace(/^(?:action|todo|next step):\s*/i, "");
    const subject = body.match(/^([\p{L}'’-]+(?:\s[\p{L}'’-]+)?)\s+(?:will|['’]ll|is going|are going|am going|needs? to)/iu)?.[1] || "";
    const lower = subject.toLowerCase().replace(/['’]ll$/, "");
    let owner = "Me";
    let who = person;
    if (/^(i|we|me|manager)$/.test(lower) || /^i['’]ll/i.test(body)) owner = "Me";
    else {
      const match = people.findIndex(
        (p) => lower && p.name.toLowerCase().split(/\s+/).some((part) => lower.split(/\s+/).includes(part)),
      );
      if (match >= 0) {
        owner = "Report";
        who = match;
      } else if (/^(they|he|she|report)$/.test(lower)) owner = "Report";
    }
    if (who === null || who === undefined) {
      const mention = people.findIndex((p) =>
        new RegExp("\\b" + first(p.name).replace(/[^\p{L}]/gu, "") + "\\b", "iu").test(sentence),
      );
      who = mention >= 0 ? mention : null;
    }
    const due = parseDue(sentence, today);
    let text = sentence
      .replace(/^(?:action|todo|next step):\s*/i, "")
      .replace(/^(?:i|we)\s*(?:will|['’]ll|am going to|are going to)\s+/i, "")
      .replace(/^([\p{L}'’-]+(?:\s[\p{L}'’-]+)?)\s+(?:will|['’]ll|is going to|needs? to)\s+/iu, "")
      .replace(/\s+(?:by|on|before)\s+(?:the\s+)?(?:end of (?:the )?(?:day|week)|today|tomorrow|next week|this week|eod|eow|monday|tuesday|wednesday|thursday|friday|saturday|sunday|\d{4}-\d{2}-\d{2})(?:\s+at\s+[\d:]+\s*(?:am|pm)?)?/gi, "")
      .replace(/\s+(?:today|tomorrow|next week)\b/gi, "")
      .replace(/[.!]+$/, "")
      .trim();
    if (!text) continue;
    text = text[0].toUpperCase() + text.slice(1);
    out.push({
      key: out.length + ":" + text.slice(0, 24),
      text: trim(text, 300),
      owner,
      person: who,
      date: due || addDays(today, 3),
      guessed: !due,
      source: trim(sentence, 200),
    });
    if (out.length >= 8) break;
  }
  return out;
}

// ——— Tone check for feedback drafts ————————————————————————————————————
const CHECKS = [
  ["absolute", /\b(always|never|every single time|constantly|all the time)\b/gi, "Absolute language", "Words like “always” invite a debate about exceptions. Name the specific times instead."],
  ["label", /\b(lazy|careless|sloppy|unprofessional|incompetent|useless|bad attitude|attitude problem|difficult|negative|disappointing|selfish|rude)\b/gi, "Labels a person", "Describe what you saw rather than a trait. People can change behaviour more easily than identity."],
  ["intent", /\b(you don['’]t care|you just|clearly you|obviously you|you didn['’]t bother|you chose to ignore|on purpose)\b/gi, "Assumes intent", "You can’t see intent. Ask about it instead."],
  ["hedge", /\b(just a small thing|no big deal|sorry to bring this up|maybe it['’]s nothing|kind of|sort of)\b/gi, "Softens the message away", "Too much cushioning can hide the point. Be kind and clear."],
  ["comparison", /\b(unlike|compared to|why can['’]t you be (?:more )?like|everyone else)\b/gi, "Compares to others", "Comparisons sting and distract. Keep it about this situation."],
  ["sandwich", /\bbut\b/gi, "Watch the “but”", "“But” can erase what came before. Try “and” or split it into two sentences."],
];
export function toneCheck(text) {
  const draft = typeof text === "string" ? text.trim() : "";
  if (!draft) return null;
  const flags = [];
  for (const [kind, re, label, detail] of CHECKS) {
    const hits = [...new Set((draft.match(re) || []).map((m) => m.toLowerCase()))];
    if (!hits.length) continue;
    if (kind === "sandwich" && !/^.{0,140}\bbut\b/i.test(draft)) continue;
    flags.push({ kind, label, detail, words: hits.slice(0, 3) });
  }
  const specific =
    /\b(on|last|this) (monday|tuesday|wednesday|thursday|friday|week|sprint|meeting|review|call)\b|\b(yesterday|today|\d{1,2}(?:st|nd|rd|th)?|i noticed|i saw|i heard|in the)\b/i.test(draft);
  const impact = /\b(impact|meant that|so the|which meant|as a result|affected|the team|customers?|blocked|delayed)\b/i.test(draft);
  const question = /\?/.test(draft);
  const strengths = [];
  const missing = [];
  (specific ? strengths : missing).push(specific ? "Grounded in a specific moment" : "Add a specific moment (when, where, what you saw)");
  (impact ? strengths : missing).push(impact ? "Explains the impact" : "Say what it affected, so it isn’t just your opinion");
  (question ? strengths : missing).push(question ? "Invites their view" : "End with an open question to hear their side");
  const serious = flags.filter((f) => ["label", "intent", "comparison"].includes(f.kind)).length;
  const level = serious ? "rework" : flags.length || missing.length > 1 ? "review" : "clear";
  if (serious || flags.some((f) => f.kind === "absolute")) {
    // Rebuild rather than patch: a judgement can't be fixed word by word.
    const phrase = draft.match(/\b(?:always|never|constantly)\s+([^.,!?;]+?)(?:\s+and\b|[.,!?;]|$)/i)?.[1] || "";
    // Prefer the object after an article ("never sends the report on time");
    // a lone word after "always" is usually an adjective ("always late").
    const words = phrase.split(/\s+/).filter(Boolean);
    const noun =
      phrase.match(/\b(?:the|your|our|this|these|those)\s+([\p{L}-]{3,})/iu)?.[1] ||
      (words.length > 1 ? words.filter((w) => w.length > 3).at(-1) : undefined);
    const topic = noun ? "the " + noun.replace(/[^\p{L}-]/gu, "").toLowerCase() : "something I noticed recently";
    return {
      level,
      label: { clear: "Clear and fair", review: "Worth a second look", rework: "Likely to land badly" }[level],
      summary:
        level === "rework"
          ? "This reads as a judgement about the person. Describe the behaviour and its impact instead."
          : "Absolute words make it easy to argue with. Anchor it in specific moments.",
      flags,
      strengths,
      missing,
      rewrite:
        "I’d like to talk about " + topic + ". On [a specific day or meeting], I noticed [exactly what happened]. That meant [the impact on the team or the work]. What happened from your side, and what would help?",
      template: true,
    };
  }
  let rewrite = draft
    .replace(/\balways\b/gi, "a few times recently")
    .replace(/\bnever\b/gi, "not yet")
    .replace(/\b(constantly|all the time|every single time)\b/gi, "more than once")
    .replace(/\byou (?:are|were|seem|seemed) (lazy|careless|sloppy|unprofessional|negative|difficult|rude|selfish)\b/gi, "I noticed some moments that didn’t land well")
    .replace(/\b(lazy|careless|sloppy|unprofessional|incompetent|useless|disappointing|selfish|rude)\b/gi, "not what we agreed")
    .replace(/\b(you don['’]t care|you didn['’]t bother|you chose to ignore|clearly you|obviously you)\b/gi, "I wasn’t sure what happened")
    .replace(/\b(just a small thing|no big deal|sorry to bring this up|maybe it['’]s nothing),?\s*/gi, "")
    .replace(/\s{2,}/g, " ")
    .trim();
  if (rewrite) rewrite = rewrite[0].toUpperCase() + rewrite.slice(1);
  if (!specific) rewrite = "I want to talk about something specific I noticed. " + rewrite;
  if (!question) rewrite = rewrite.replace(/[.!]*$/, ".") + " What’s your view on what happened, and what would help?";
  return {
    level,
    label: { clear: "Clear and fair", review: "Worth a second look", rework: "Likely to land badly" }[level],
    summary:
      level === "clear"
        ? "Specific, focused on impact, and it leaves room for their side."
        : level === "rework"
          ? "This reads as a judgement about the person. Describe the behaviour and its impact instead."
          : "Mostly fair. A couple of tweaks would make it easier to hear.",
    flags,
    strengths: strengths,
    missing,
    rewrite: rewrite === draft ? null : rewrite,
  };
}

// ——— Feedback role-play ——————————————————————————————————————————————
export const scenarios = [
  {
    id: "deadline",
    title: "A deadline slipped twice",
    persona: "Daniel",
    role: "Engineering Lead",
    technique: "feedback",
    setup: "The API rollout plan was due last Friday and moved again this week. The release team is waiting.",
    goal: "Name the pattern without blame, find out what’s really going on and agree a date you both trust.",
    lines: {
      defensive: [
        "That’s not really fair. There were a lot of moving parts and I flagged the risk in standup.",
        "I’ve been covering two roles since the reorg. It’s not like I’m sitting on it.",
      ],
      context: [
        "Honestly, the plan depends on Security signing off the token changes, and I haven’t been able to get time with them.",
        "The second slip was me. I underestimated the migration testing and didn’t want to ship something half-checked.",
      ],
      solution: [
        "If you could get me thirty minutes with the Security lead this week, I think I can have the plan ready by Wednesday.",
        "I could split the plan: rollout steps by Wednesday, the rollback section by Friday. Would that work for the release team?",
      ],
      agree: [
        "Okay. Wednesday for the rollout steps, and I’ll message you if Security slips. Thanks for asking rather than assuming.",
      ],
      vague: ["Sorry, what do you mean exactly? Which part are you worried about?"],
    },
  },
  {
    id: "meetings",
    title: "Tone in team meetings",
    persona: "Sofia",
    role: "Product Manager",
    technique: "feedback",
    setup: "In the last two planning meetings Sofia cut off newer teammates mid-sentence. Two people mentioned it to you.",
    goal: "Share a specific observation and its impact, hear her side and agree one change.",
    lines: {
      defensive: [
        "I was trying to keep us on time. Those meetings always overrun.",
        "Who said that? I’d rather they told me directly.",
      ],
      context: [
        "I didn’t realise it came across that way. I get anxious when we’re running out of time before the decisions.",
        "Fair. I think I jump in when I can see where the point is going. I can see how that would shut people down.",
      ],
      solution: [
        "Maybe I could take the timekeeper role explicitly, so I’m not cutting people off to manage the clock.",
        "I could ask the newer folks for their view first on each item. That would force me to wait.",
      ],
      agree: ["Let’s try it in Thursday’s planning. Can we check in afterwards on how it went?"],
      vague: ["Is something wrong? You seem like you’re building up to something."],
    },
  },
  {
    id: "recognition",
    title: "Recognition that sticks",
    persona: "Maya",
    role: "Product Designer",
    technique: "delegation",
    setup: "Maya rescued the onboarding handoff by rewriting the final step herself when copy didn’t arrive.",
    goal: "Make the praise specific, name the impact and ask what she wants to do more of.",
    lines: {
      defensive: ["Oh, it was nothing really. Anyone would have done it."],
      context: [
        "Thanks. It was stressful, to be honest. I wasn’t sure if I was overstepping by writing copy.",
        "That means a lot. I wasn’t sure anyone noticed the last-minute scramble.",
      ],
      solution: [
        "I’d love to own the onboarding copy properly next quarter, with a writer to review it.",
        "Could I present the new flow at the design review? I’d like the team to see the thinking.",
      ],
      agree: ["Great. I’ll draft a proposal for owning the copy and bring it to our next 1:1."],
      vague: ["Thanks? Is that about the onboarding work?"],
    },
  },
  {
    id: "priorities",
    title: "Pushback on priorities",
    persona: "James",
    role: "Growth Lead",
    technique: "delegation",
    setup: "You need James to pause his favourite experiment to support the pilot launch. He has pushed back twice in Slack.",
    goal: "Explain the why, hear the cost to him and agree decision rights for the next two weeks.",
    lines: {
      defensive: [
        "We’re always deprioritising growth for whatever’s urgent. The experiment is finally getting results.",
        "So my work just doesn’t matter this month?",
      ],
      context: [
        "My worry is losing the momentum. If I stop now we’ll have to restart the test from scratch.",
        "I get the pilot matters. I just wasn’t part of the decision, so it felt like it came out of nowhere.",
      ],
      solution: [
        "What if I keep the experiment running on autopilot and give the pilot four days a week?",
        "I could hand the analysis to Amara for two weeks if I can decide when we restart.",
      ],
      agree: ["Okay, I can live with that if I own the restart date. Let’s check in next Friday."],
      vague: ["Is this about the pilot again?"],
    },
  },
];
export function scenarioById(id) {
  return scenarios.find((s) => s.id === id) || scenarios[0];
}
export function readMessage(text) {
  const t = typeof text === "string" ? text : "";
  return {
    question: /\?|\b(what|how|help me understand|tell me|walk me through)\b/i.test(t),
    specific:
      /\b(last|this|on) (monday|tuesday|wednesday|thursday|friday|week|sprint|meeting|planning|review)\b|\b(yesterday|twice|two|i noticed|i saw|i heard|in the)\b/i.test(t),
    impact: /\b(impact|meant|so the|affected|team|release|waiting|customers?|blocked|felt|newer)\b/i.test(t),
    judgement: /\b(always|never|lazy|careless|unprofessional|attitude|rude|you don['’]t care|disappoint\w*|useless|selfish)\b/i.test(t),
    empathy: /\b(understand|makes sense|thank|appreciate|fair|i hear|that sounds|must have been|sorry)\b/i.test(t),
    support: /\b(help|support|take off|unblock|from me|i can|i could|i'll|i will)\b/i.test(t),
    agree: /\b(agree|by (monday|tuesday|wednesday|thursday|friday)|next step|check in|let['’]s|deal|works for me|plan)\b/i.test(t),
    words: t.trim().split(/\s+/).filter(Boolean).length,
  };
}
// Returns the persona's next line and one live coaching hint. Stage moves
// forward only when the manager earns it, so the practice feels real.
export function roleplayTurn(scenarioId, history = [], message = "") {
  const s = scenarioById(scenarioId);
  const signals = readMessage(message);
  const stage = history.filter((h) => h.role === "them").reduce((n, h) => Math.max(n, h.stage || 0), 0);
  const turn = history.filter((h) => h.role === "you").length;
  const pick = (bank) => bank[turn % bank.length];
  let next = stage;
  let bank = "vague";
  let tone = "neutral";
  let tip;
  if (signals.judgement) {
    bank = "defensive";
    tone = "warn";
    tip = "That landed as a judgement. Describe what you saw and ask for their view.";
    next = Math.min(stage, 1);
  } else if (stage >= 2 && signals.agree) {
    bank = "agree";
    next = 3;
    tone = "good";
    tip = "You closed with a clear next step. Confirm the owner and date out loud.";
  } else if (stage >= 1 && (signals.support || signals.agree)) {
    bank = "solution";
    next = 2;
    tone = "good";
    tip = signals.question ? "Nice: you offered support and kept asking." : "Good offer. Check it’s the support they actually want.";
  } else if ((signals.specific || signals.empathy) && signals.question) {
    bank = "context";
    next = Math.max(stage, 1);
    tone = "good";
    tip = signals.impact ? "Specific, with impact and a question. That’s why they opened up." : "Good open question. Naming the impact would make it even clearer.";
  } else if (signals.question) {
    bank = stage >= 1 ? "solution" : "context";
    next = Math.max(stage, stage >= 1 ? 2 : 1);
    tone = "neutral";
    tip = signals.specific ? "Good question." : "Anchor your question in a specific moment so it doesn’t feel like an ambush.";
  } else if (signals.words < 6) {
    bank = "vague";
    tip = "Say a little more. Start with what you observed.";
  } else {
    bank = stage >= 1 ? "solution" : "defensive";
    tone = stage >= 1 ? "neutral" : "warn";
    tip = stage >= 1 ? "Ask what would help before proposing your own fix." : "You made a statement. Follow it with an open question to hear their side.";
  }
  return {
    reply: pick(s.lines[bank]),
    stage: next,
    done: next >= 3,
    hint: { tone, tip },
  };
}
export function debrief(scenarioId, history = []) {
  const s = scenarioById(scenarioId);
  const mine = history.filter((h) => h.role === "you").map((h) => readMessage(h.text));
  const reached = history.filter((h) => h.role === "them").reduce((n, h) => Math.max(n, h.stage || 0), 0);
  const any = (k) => mine.some((m) => m[k]);
  const count = (k) => mine.filter((m) => m[k]).length;
  const worked = [];
  const adjust = [];
  if (any("specific")) worked.push("You grounded the conversation in a specific moment.");
  if (any("impact")) worked.push("You named the impact, so it wasn’t just your opinion.");
  if (count("question") >= 2) worked.push("You kept asking open questions and let " + s.persona + " explain.");
  else if (any("question")) worked.push("You asked for " + s.persona + "’s perspective.");
  if (any("empathy")) worked.push("You acknowledged their side before moving on.");
  if (any("support")) worked.push("You offered concrete support.");
  if (reached >= 3) worked.push("You finished with an agreed next step.");
  if (any("judgement")) adjust.push("Swap judgement words (“always”, “never”, labels) for what you actually observed.");
  if (!any("specific")) adjust.push("Open with a specific, recent example so it can’t be brushed off.");
  if (!any("question")) adjust.push("Ask before you tell. One open question changes the whole conversation.");
  if (reached < 3) adjust.push("Close the loop: agree who does what by when, and when you’ll check in.");
  if (!any("empathy") && mine.length > 1) adjust.push("Reflect back what you heard before proposing a fix.");
  const outcome =
    reached >= 3
      ? "You reached an agreement"
      : reached === 2
        ? "You got to solutions, not yet an agreement"
        : reached === 1
          ? s.persona + " opened up, but you didn’t reach a plan"
          : "The conversation didn’t get past the opening";
  return {
    headline: outcome,
    stage: reached,
    turns: mine.length,
    worked: worked.length ? worked : ["You started the conversation. That’s the hardest part."],
    adjust: adjust.slice(0, 3),
    retry:
      s.technique === "feedback"
        ? "“" + s.persona + ", I want to talk about " + (s.id === "meetings" ? "the last two planning meetings" : "the rollout plan moving twice") + ". " + playbook.feedback.question + "”"
        : "“" + s.persona + ", " + (s.id === "recognition" ? "the way you rescued the onboarding handoff made a real difference to the launch. What would you like to do more of?" : "I need your help with the pilot for two weeks. What would it cost you, and which decisions do you want to own?") + "”",
    method: playbook[s.technique].method,
  };
}

// ——— Ask Performance OS anything ——————————————————————————————————————
function findPerson(people, question) {
  const q = question.toLowerCase();
  let best = -1;
  people.forEach((p, i) => {
    const parts = p.name.toLowerCase().split(/\s+/);
    if (parts.some((part) => part.length > 1 && new RegExp("\\b" + part.replace(/[^\p{L}]/gu, "") + "\\b", "u").test(q)))
      if (best < 0) best = i;
  });
  return best;
}
export function answer(question, snapshot, today) {
  const q = typeof question === "string" ? question.trim() : "";
  const { people, tasks, meetings } = shape(snapshot);
  if (!q)
    return { intent: "empty", title: "Ask me anything about your team", text: "Try “What’s slipping?” or “Prep my 1:1 with Maya”.", items: [] };
  const lower = q.toLowerCase();
  const who = findPerson(people, q);
  const open = tasks.filter((t) => !t.done).sort((a, b) => a.date.localeCompare(b.date));
  const taskItem = (t) => ({
    type: "task",
    id: t.id,
    person: t.person,
    label: t.text,
    meta: (people[t.person] ? first(people[t.person].name) + " · " : "") + (t.owner === "Report" ? "they own it" : "you own it") + " · " + (t.date < today ? "overdue" : "due " + when(t.date, today)),
    tone: t.date < today ? "high" : t.date === today ? "medium" : "low",
  });
  if (/\b(prep|prepare|brief|ready for|1:1 with|one[- ]on[- ]one)\b/.test(lower) && who >= 0) {
    const b = prepBrief(snapshot, who, today);
    return {
      intent: "prep",
      title: "Your brief for " + first(b.name),
      text:
        b.headline +
        ". " +
        (b.when ? "You meet " + b.when + ". " : "No 1:1 is booked yet. ") +
        "Open with: “" + b.opening + "”",
      items: b.commitments.slice(0, 3).map((c) => ({ type: "task", id: c.id, person: who, label: c.text, meta: c.owner + " · " + c.status, tone: c.late ? "high" : "low" })),
      action: { type: "prep", person: who, label: "Open full brief" },
    };
  }
  if (/\b(slip|slipping|overdue|late|behind|at risk|risk|missed|falling)\b/.test(lower)) {
    const d = slipping(snapshot, today);
    return {
      intent: "slipping",
      title: "What’s slipping",
      text: d.headline + " " + d.summary,
      items: d.items.slice(0, 4).map((i) => ({ type: i.task ? "task" : i.meeting ? "meeting" : "person", id: i.task || i.meeting || i.person, person: i.person, label: i.title, meta: i.detail, tone: i.tone })),
      action: { type: "digest", label: "Open weekly digest" },
    };
  }
  if (/\b(i owe|i promised|my commitments|did i (?:say|promise|agree)|on me|my follow-?ups|i need to do)\b/.test(lower)) {
    const mine = open.filter((t) => t.owner === "Me");
    return {
      intent: "mine",
      title: "What you’ve committed to",
      text: mine.length
        ? "You have " + plural(mine.length, "open commitment") + ". " + (mine[0].date < today ? "The oldest is overdue. Clear that first." : "The next is due " + when(mine[0].date, today) + ".")
        : "You’re not holding any open commitments. Nice.",
      items: mine.slice(0, 4).map(taskItem),
      action: { type: "followups", label: "Open follow-ups" },
    };
  }
  if (/\b(who needs|attention|check in|worried|struggl\w*|support|neglect|haven['’]t (?:talked|spoken))\b/.test(lower)) {
    const ranked = people
      .map((p, i) => {
        const reasons = [];
        const late = open.filter((t) => t.person === i && t.date < today).length;
        if (late) reasons.push(plural(late, "overdue item"));
        if (p.update && BLOCKER.test(p.update)) reasons.push("mentioned a blocker");
        if (!nextMeeting(meetings, i, today)) reasons.push("no 1:1 booked");
        return { i, p, reasons };
      })
      .filter((r) => r.reasons.length)
      .sort((a, b) => b.reasons.length - a.reasons.length);
    return {
      intent: "attention",
      title: "Who could use you this week",
      text: ranked.length
        ? first(ranked[0].p.name) + " is the first conversation to have: " + ranked[0].reasons.join(", ") + "."
        : "Everyone has a 1:1 booked and nothing is overdue.",
      items: ranked.slice(0, 4).map((r) => ({ type: "person", id: r.i, person: r.i, label: r.p.name, meta: r.reasons.join(" · "), tone: r.reasons.length > 1 ? "medium" : "low" })),
      action: ranked.length ? { type: "prep", person: ranked[0].i, label: "Prep " + first(ranked[0].p.name) + "’s 1:1" } : null,
    };
  }
  if (/\b(feedback|tell (?:him|her|them)|difficult|hard conversation|confront|rehears\w*|practi[cs]e)\b/.test(lower)) {
    const s = /praise|recogni|thank|well done|great job/.test(lower) ? scenarioById("recognition") : /priorit|push ?back|delegat/.test(lower) ? scenarioById("priorities") : scenarioById("deadline");
    return {
      intent: "feedback",
      title: "Plan the conversation, then rehearse it",
      text:
        playbook.feedback.method +
        (who >= 0 ? " With " + first(people[who].name) + ", open with one recent example and ask “" + playbook.feedback.question + "”" : " Open with one recent example and ask “" + playbook.feedback.question + "”"),
      items: [],
      action: { type: "studio", scenario: s.id, label: "Rehearse in Feedback studio" },
    };
  }
  if (/\b(delegat\w*|hand off|handoff|take off my plate)\b/.test(lower)) {
    const mine = open.filter((t) => t.owner === "Me");
    return {
      intent: "delegate",
      title: "What you could hand off",
      text: playbook.delegation.method + " " + (mine.length ? "Start with “" + trim(mine[0].text, 70) + "”." : ""),
      items: mine.slice(0, 3).map(taskItem),
      action: { type: "studio", scenario: "priorities", label: "Rehearse the handoff" },
    };
  }
  if (/\b(today|this week|agenda|schedule|calendar|meetings?|1:1s|next)\b/.test(lower)) {
    const soon = meetings
      .filter((m) => !m.finished && m.date >= today && m.date <= addDays(today, 6))
      .sort((a, b) => (a.date + a.start).localeCompare(b.date + b.start));
    const due = open.filter((t) => t.date <= today);
    return {
      intent: "agenda",
      title: "Your week at a glance",
      text:
        (soon.length ? (soon.length === 1 ? "One 1:1" : soon.length + " 1:1s") + " in the next seven days" : "No 1:1s in the next seven days") +
        (due.length ? " and " + plural(due.length, "follow-up") + " due by today." : ". No follow-ups due today."),
      items: [
        ...soon.slice(0, 3).map((m) => ({ type: "meeting", id: m.id, person: m.person, label: (people[m.person]?.name || "1:1") + " · " + when(m.date, today) + " at " + m.start, meta: m.brief ? "Brief drafted" : "No brief yet", tone: m.brief ? "low" : "medium" })),
        ...due.slice(0, 2).map(taskItem),
      ],
      action: soon[0] ? { type: "prep", person: soon[0].person, label: "Prep the next 1:1" } : null,
    };
  }
  if (who >= 0) {
    const p = people[who];
    const theirs = open.filter((t) => t.person === who);
    const m = nextMeeting(meetings, who, today);
    return {
      intent: "person",
      title: p.name + " · " + p.role,
      text:
        (p.update ? "Latest: “" + trim(p.update, 140) + "” " : "No recent update. ") +
        (p.goal ? "Goal: " + p.goal + " " : "") +
        (m ? "Next 1:1 " + when(m.date, today) + "." : "No 1:1 booked."),
      items: [
        { type: "person", id: who, person: who, label: "Open " + first(p.name) + "’s profile", meta: p.role + " · " + plural(theirs.length, "open follow-up"), tone: "low" },
        ...theirs.slice(0, 3).map(taskItem),
      ],
      action: { type: "prep", person: who, label: "Prep " + first(p.name) + "’s 1:1" },
    };
  }
  const words = lower.split(/[^\p{L}\d]+/u).filter((w) => w.length > 3);
  const hits = open.filter((t) => words.some((w) => t.text.toLowerCase().includes(w)));
  if (hits.length)
    return { intent: "search", title: "Related follow-ups", text: "I found " + plural(hits.length, "follow-up") + (hits.length === 1 ? " that matches." : " that match."), items: hits.slice(0, 4).map(taskItem) };
  return {
    intent: "help",
    title: "Here’s what I can help with",
    text: "Ask about a person (“How is Daniel doing?”), what’s slipping, who needs a check-in, your commitments, or how to give a piece of feedback. I only use what’s in your private workspace.",
    items: [],
  };
}
