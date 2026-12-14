import { test } from "node:test";
import assert from "node:assert/strict";
import {
  answer,
  debrief,
  notesToFollowups,
  parseDue,
  prepBrief,
  readMessage,
  roleplayTurn,
  scenarioById,
  scenarios,
  slipping,
  toneCheck,
} from "../supabase/functions/_shared/assist.js";

// Monday. Fictional records only.
const today = "2026-12-14";
const snapshot = () => ({
  people: [
    {
      name: "Maya Chen",
      role: "Designer",
      goal: "Ship onboarding v2",
      update: "Finished the onboarding flow",
    },
    {
      name: "Daniel Park",
      role: "Engineering Lead",
      goal: "API rollout",
      update: "Blocked waiting on Security review",
    },
    { name: "Sofia Ruiz", role: "Product Manager" },
  ],
  tasks: [
    { id: "t1", person: 1, owner: "Report", text: "Send rollout plan", date: "2026-12-08" },
    { id: "t2", person: 0, owner: "Me", text: "Get final copy to Maya", date: "2026-12-12" },
    { id: "t3", person: 0, owner: "Me", text: "Book design review", date: "2026-12-15" },
    {
      id: "t4",
      person: 0,
      owner: "Report",
      text: "Publish handoff guide",
      date: "2026-12-10",
      done: true,
      completed: "2026-12-10",
    },
  ],
  meetings: [
    { id: "m1", person: 0, date: "2026-12-16", start: "10:00" },
    {
      id: "m2",
      person: 0,
      date: "2026-12-09",
      start: "10:00",
      finished: true,
      agreement: "Maya drafts the onboarding copy",
      notes: "Private note",
    },
    { id: "m3", person: 1, date: "2026-12-11", start: "15:00" },
  ],
});

test("slipping orders by severity and summarises overdue, outcomes and blockers", () => {
  const d = slipping(snapshot(), today);
  assert.equal(
    d.headline,
    "2 overdue follow-ups, 1 1:1 without an outcome and 1 open blocker.",
  );
  assert.deepEqual(
    d.items.map((i) => [i.kind, i.tone]),
    [
      ["overdue", "high"],
      ["overdue", "medium"],
      ["outcome", "medium"],
      ["blocker", "medium"],
      ["due", "low"],
      ["cadence", "low"],
      ["cadence", "low"],
      ["goal", "low"],
    ],
  );
  assert.equal(d.items[0].detail, "Daniel owns this · 6 days overdue");
  assert.match(d.summary, /Start with “Send rollout plan”/);
  assert.deepEqual(d.counts, { overdue: 2, outcomes: 1, blockers: 1, total: 8 });
  const calm = slipping(
    {
      people: [{ name: "Maya Chen", goal: "Ship" }],
      tasks: [],
      meetings: [{ id: "m", person: 0, date: "2026-12-16", start: "10:00" }],
    },
    today,
  );
  assert.equal(calm.headline, "Nothing is slipping.");
  assert.equal(calm.items.length, 0);
  assert.equal(slipping({}, today).headline, "Nothing is slipping.");
  const small = slipping(
    { people: [{ name: "Ana Lima", goal: "Ship" }], tasks: [], meetings: [] },
    today,
  );
  assert.equal(small.headline, "A few small things to keep an eye on.");
});

test("prep brief uses the last recap agreement, open commitments and the next meeting", () => {
  const b = prepBrief(snapshot(), 0, today);
  assert.equal(b.meeting, "m1");
  assert.equal(b.when, "on Wednesday at 10:00");
  assert.equal(
    b.since[0],
    "Last 1:1 5 days ago: you agreed “Maya drafts the onboarding copy”.",
  );
  assert.match(b.since.join(" "), /Completed: Publish handoff guide/);
  assert.deepEqual(
    b.commitments.map((c) => [c.id, c.status, c.late]),
    [
      ["t2", "Overdue", true],
      ["t3", "Due tomorrow", false],
    ],
  );
  assert.equal(b.headline, "A commitment with Maya has slipped");
  assert.equal(b.technique, "feedback");
  assert.match(b.opening, /Nice work/);
  const blocked = prepBrief(snapshot(), 1, today);
  assert.equal(blocked.headline, "Daniel is working through a blocker");
  assert.equal(blocked.technique, "blocker");
  assert.equal(blocked.when, null);
  const data = snapshot();
  delete data.meetings[1].agreement;
  assert.equal(
    prepBrief(data, 0, today).since[0],
    "Last 1:1 5 days ago: no agreement was recorded.",
  );
  assert.equal(prepBrief(snapshot(), 9, today), null);
});

test("notes become follow-ups with owners, people and parsed dates", () => {
  const notes = [
    "We discussed the roadmap.",
    "Maya will send the deck by Friday.",
    "I'll book the design review tomorrow.",
    "Daniel needs to update the plan by 2026-12-20.",
    "Action: Sofia will share notes next week",
    "- They will check the budget",
  ].join("\n");
  const out = notesToFollowups(notes, snapshot(), today);
  assert.deepEqual(
    out.map((f) => [f.text, f.owner, f.person, f.date, f.guessed]),
    [
      ["Send the deck", "Report", 0, "2026-12-18", false],
      ["Book the design review", "Me", null, "2026-12-15", false],
      ["Update the plan", "Report", 1, "2026-12-20", false],
      ["Share notes", "Report", 2, "2026-12-21", false],
      ["Check the budget", "Report", null, "2026-12-17", true],
    ],
  );
  assert.equal(
    notesToFollowups("I will call Maya on Wednesday.", snapshot(), today)[0]
      .person,
    0,
  );
  assert.deepEqual(notesToFollowups("", snapshot(), today), []);
  assert.deepEqual(notesToFollowups(null, snapshot(), today), []);
});

test("due dates parse weekdays, relative days and only real ISO dates", () => {
  for (const [text, due] of [
    ["by tomorrow", "2026-12-15"],
    ["by end of day", today],
    ["in 3 days", "2026-12-17"],
    ["by end of week", "2026-12-18"],
    ["next week", "2026-12-21"],
    ["on Wednesday", "2026-12-16"],
    ["on Monday", "2026-12-21"],
    ["by Sunday", "2026-12-20"],
    ["on 2027-01-04", "2027-01-04"],
    ["on 2028-02-29", "2028-02-29"],
    ["on 2026-02-30", null],
    ["sometime", null],
  ])
    assert.equal(parseDue(text, today), due, text);
});

test("tone check levels, flags and template rewrite", () => {
  const clear = toneCheck(
    "On Monday I noticed the release slipped, which meant the team waited. What happened from your side?",
  );
  assert.equal(clear.level, "clear");
  assert.equal(clear.rewrite, null);
  assert.deepEqual(clear.missing, []);

  const review = toneCheck("The handoff was kind of late. It needs fixing.");
  assert.equal(review.level, "review");
  assert.ok(review.flags.some((f) => f.kind === "hedge"));
  assert.match(review.rewrite, /What’s your view on what happened/);

  const rework = toneCheck("You are always careless with the report.");
  assert.equal(rework.level, "rework");
  assert.equal(rework.template, true);
  assert.deepEqual(
    rework.flags.map((f) => f.kind),
    ["absolute", "label"],
  );
  assert.match(rework.rewrite, /^I’d like to talk about the report\. On \[a specific day/);
  assert.doesNotMatch(rework.rewrite, /careless|always/);
  // A lone adjective after "always" is not used as the topic.
  assert.match(
    toneCheck("You are always late.").rewrite,
    /^I’d like to talk about something I noticed recently\./,
  );
  assert.equal(
    toneCheck("You never send the report on time.").level,
    "review",
  );
  assert.equal(toneCheck("   "), null);
  assert.equal(toneCheck(7), null);
});

test("role-play stages move forward only when the manager earns it", () => {
  const s = "deadline";
  const history = [];
  const say = (text) => {
    const turn = roleplayTurn(s, history, text);
    history.push({ role: "you", text });
    history.push({ role: "them", text: turn.reply, stage: turn.stage });
    return turn;
  };
  const vague = roleplayTurn(s, [], "Hi.");
  assert.equal(vague.stage, 0);
  assert.equal(vague.reply, scenarioById(s).lines.vague[0]);

  const opened = say(
    "Daniel, the rollout plan moved twice and the release team is waiting. What happened?",
  );
  assert.equal(opened.stage, 1);
  assert.equal(opened.hint.tone, "good");
  assert.ok(scenarioById(s).lines.context.includes(opened.reply));

  const offer = say("That makes sense. How can I help unblock Security?");
  assert.equal(offer.stage, 2);
  assert.ok(scenarioById(s).lines.solution.includes(offer.reply));

  const judged = roleplayTurn(s, history, "You always miss deadlines.");
  assert.equal(judged.stage, 1);
  assert.equal(judged.hint.tone, "warn");
  assert.ok(scenarioById(s).lines.defensive.includes(judged.reply));

  const agreed = say("Let's agree Wednesday for the rollout steps and check in Friday.");
  assert.equal(agreed.stage, 3);
  assert.equal(agreed.done, true);

  const d = debrief(s, history);
  assert.equal(d.headline, "You reached an agreement");
  assert.equal(d.stage, 3);
  assert.equal(d.turns, 3);
  assert.ok(d.worked.includes("You finished with an agreed next step."));
  assert.ok(d.worked.includes("You named the impact, so it wasn’t just your opinion."));
  assert.match(d.retry, /^“Daniel, I want to talk about the rollout plan moving twice/);

  const empty = debrief("recognition", []);
  assert.equal(empty.headline, "The conversation didn’t get past the opening");
  assert.deepEqual(empty.worked, ["You started the conversation. That’s the hardest part."]);
  assert.ok(empty.adjust.length <= 3);
  assert.match(empty.retry, /Maya, the way you rescued the onboarding handoff/);
  assert.equal(scenarioById("unknown").id, scenarios[0].id);
  assert.equal(readMessage("You never listen").judgement, true);
});

test("answer routes questions to the right intent from the manager's own snapshot", () => {
  const ask = (q) => answer(q, snapshot(), today);
  assert.equal(ask("").intent, "empty");
  const slip = ask("What's slipping?");
  assert.equal(slip.intent, "slipping");
  assert.match(slip.text, /^2 overdue follow-ups/);
  assert.equal(slip.items.length, 4);
  const prep = ask("Prep my 1:1 with Maya");
  assert.equal(prep.intent, "prep");
  assert.match(prep.text, /You meet on Wednesday at 10:00/);
  assert.deepEqual(prep.action, { type: "prep", person: 0, label: "Open full brief" });
  const mine = ask("What did I promise?");
  assert.equal(mine.intent, "mine");
  assert.match(mine.text, /2 open commitments\. The oldest is overdue/);
  const attention = ask("Is anyone struggling?");
  assert.equal(attention.intent, "attention");
  assert.match(attention.text, /^Daniel is the first conversation/);
  const feedback = ask("Help me rehearse feedback for Daniel");
  assert.equal(feedback.intent, "feedback");
  assert.equal(feedback.action.scenario, "deadline");
  assert.equal(ask("How do I praise Maya?").intent, "person");
  const delegate = ask("What can I delegate?");
  assert.equal(delegate.intent, "delegate");
  assert.match(delegate.text, /Start with “Get final copy to Maya”/);
  const agenda = ask("What's on this week?");
  assert.equal(agenda.intent, "agenda");
  assert.match(agenda.text, /^One 1:1 in the next seven days and 2 follow-ups due by today/);
  const person = ask("How is Sofia?");
  assert.equal(person.intent, "person");
  assert.equal(person.items[0].type, "person");
  assert.match(person.text, /No recent update\. No 1:1 booked\./);
  const search = ask("rollout");
  assert.equal(search.intent, "search");
  assert.equal(search.items[0].id, "t1");
  assert.equal(ask("banana bread").intent, "help");
});
