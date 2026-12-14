import { test } from "node:test";
import assert from "node:assert/strict";
import { coach, invalid } from "../supabase/functions/_shared/responses.js";
import { pilotFixture, responseFixture, examples } from "./pilot-fixture.js";

const key = crypto.randomUUID();
const mini = "gpt-5.4-mini";
const outputs = {
  ask: {
    answer: "One commitment is overdue: the final copy.",
    next: "Agree a new date for the final copy.",
  },
  slipping: {
    summary: "The final copy is overdue and the next 1:1 is booked.",
    next: "Agree a new date in the next 1:1.",
  },
  tone: {
    summary: "Specific and fair, with an open question.",
    rewrite: "On Monday the release slipped. What happened from your side?",
  },
  practice_turn: {
    reply: "The plan depends on Security, and I can't get time with them.",
    tip: "Good question. Name the impact next.",
  },
  debrief: {
    worked: "You asked an open question.",
    adjust: "Agree a date before you finish.",
    retry: "Daniel, the plan moved twice. What happened from your side?",
  },
};
const context = {
  today: "2042-05-06",
  tasks: [
    {
      id: "a",
      text: "Get the final copy to Maya",
      owner: "Me",
      date: "2042-05-01",
      name: "Maya Chen",
      done: false,
      agreed: true,
      schedule: "pending",
      notes: "Private task notes",
      update: "Private update",
    },
    { id: "b", text: "Finished work", owner: "Report", date: "2042-04-01", name: "Maya Chen", done: true },
  ],
  meetings: [
    {
      id: "next",
      name: "Maya Chen",
      date: "2042-05-08",
      start: "10:00",
      past: false,
      notes: "Private meeting notes",
    },
  ],
  goal: "Private goal",
  update: "Private update",
  memory: "Private memory",
  skill: "Private skill",
};
const params = {
  ask: { kind: "ask", context, input: "What's overdue?", technique: "blocker" },
  slipping: { kind: "slipping", context, technique: "blocker" },
  tone: { kind: "tone", input: "You are always late with the report." },
  practice_turn: {
    kind: "practice_turn",
    scenario: "deadline",
    history: [],
    input: "Daniel, the plan moved twice and the release team is waiting. What happened?",
  },
  debrief: {
    kind: "debrief",
    scenario: "deadline",
    history: [
      { role: "you", text: "The plan moved twice. What happened?" },
      { role: "them", text: "Security is slow.", stage: 1 },
    ],
  },
};
const capture = (sent, data) => async (url, options) => {
  sent.push(JSON.parse(options.body));
  return Response.json(responseFixture(mini, data));
};

test("each new kind falls back to the deterministic engine within field limits", async () => {
  for (const [kind, p] of Object.entries(params)) {
    const result = await coach(p, { key: "", reserve: async () => true });
    assert.equal(result.source, "demo");
    assert.equal(result.label, "Playbook fallback · AI key unavailable");
    assert.deepEqual(
      Object.keys(result.suggestion).sort(),
      Object.keys(outputs[kind]).sort(),
      kind,
    );
    for (const value of Object.values(result.suggestion)) {
      assert.equal(typeof value, "string");
      assert.ok(value.trim());
    }
    assert.ok(result.suggestion[Object.keys(outputs[kind])[0]].length <= 600);
    assert.doesNotMatch(JSON.stringify(result), /Private/);
  }
  const ask = await coach(params.ask, { key: "" });
  assert.match(ask.suggestion.answer, /^1 overdue follow-up\. Start with “Get the final copy to Maya”/);
  const slip = await coach(params.slipping, { key: "" });
  assert.match(slip.suggestion.summary, /^1 overdue follow-up\./);
  assert.match(slip.suggestion.next, /overdue commitment/);
  const tone = await coach(params.tone, { key: "" });
  assert.match(tone.suggestion.summary, /^Worth a second look\./);
  assert.match(tone.suggestion.rewrite, /^I’d like to talk about the report\./);
  const unsafeTone = await coach(
    { kind: "tone", input: "Your rating this quarter is 2/5." },
    { key: "" },
  );
  assert.doesNotMatch(JSON.stringify(unsafeTone.suggestion), /2\/5/);
  const role = await coach(params.practice_turn, { key: "" });
  assert.equal(role.stage, 1);
  assert.equal(role.done, false);
  assert.match(role.suggestion.reply, /Security|underestimated/);
  const brief = await coach(params.debrief, { key: "" });
  assert.match(brief.suggestion.adjust, /Close the loop/);
  assert.match(brief.suggestion.retry, /^“Daniel/);
  assert.equal(brief.stage, undefined);
});

test("the model sees only the projected fields for each kind", async () => {
  for (const [kind, p] of Object.entries(params)) {
    const sent = [];
    const result = await coach(p, {
      key,
      reserve: async () => true,
      request: capture(sent, outputs[kind]),
    });
    assert.deepEqual(result.suggestion, outputs[kind]);
    assert.equal(result.source, "openai");
    assert.equal(result.label, mini);
    const [body] = sent;
    assert.equal(body.store, false);
    assert.deepEqual(body.tools, []);
    assert.equal(body.text.format.strict, true);
    assert.equal(body.text.format.name, "manager_" + kind);
    assert.deepEqual(body.text.format.schema.required, Object.keys(outputs[kind]));
    assert.doesNotMatch(body.input, /Private|"id"|agreed|schedule|past|done/);
    const input = JSON.parse(body.input);
    if (kind === "ask" || kind === "slipping") {
      assert.deepEqual(input, {
        today: "2042-05-06",
        ...(kind === "ask" && { question: "What's overdue?" }),
        tasks: [
          { text: "Get the final copy to Maya", owner: "Me", name: "Maya Chen", date: "2042-05-01" },
        ],
        meetings: [{ name: "Maya Chen", date: "2042-05-08", start: "10:00" }],
      });
    } else {
      assert.doesNotMatch(body.input, /Maya Chen|final copy/);
      if (kind === "tone") assert.deepEqual(input, { draft: params.tone.input });
      else {
        assert.deepEqual(Object.keys(input.scenario), ["persona", "role", "setup", "managerGoal"]);
        assert.equal(input.scenario.persona, "Daniel");
      }
      if (kind === "practice_turn") {
        assert.deepEqual(input.history, []);
        assert.equal(input.message, params.practice_turn.input);
        assert.equal(result.stage, 1);
        assert.match(body.instructions, /playing the persona/);
      }
      if (kind === "debrief")
        assert.deepEqual(input.conversation, [
          { role: "you", text: "The plan moved twice. What happened?" },
          { role: "them", text: "Security is slow." },
        ]);
    }
  }
  // Bounded lists and text.
  const many = {
    ...context,
    tasks: Array.from({ length: 30 }, (_, i) => ({
      text: "x".repeat(300),
      owner: "Report",
      name: "Maya Chen",
      date: "2042-05-" + String((i % 28) + 1).padStart(2, "0"),
    })),
    meetings: Array.from({ length: 15 }, () => context.meetings[0]),
  };
  const sent = [];
  await coach(
    { ...params.slipping, context: many },
    { key, reserve: async () => true, request: capture(sent, outputs.slipping) },
  );
  const input = JSON.parse(sent[0].input);
  assert.equal(input.tasks.length, 20);
  assert.equal(input.tasks[0].text.length, 200);
  assert.equal(input.tasks[0].date, "2042-05-01");
  assert.equal(input.meetings.length, 10);
});

test("unsafe, ranking and malformed model output falls back", async () => {
  const bad = {
    ask: [
      { answer: "Rank Maya first on the team." },
      { answer: "Maya scored lowest this week." },
      { next: "Rate the report 2 out of 5." },
      { answer: "See https://example.org" },
      { answer: "Ask <@U123>." },
      { answer: "a".repeat(601) },
      { next: "" },
      { extra: "field" },
    ],
    slipping: [{ summary: "Her performance rating is low." }, { next: "Fire this employee." }],
    tone: [{ rewrite: "Your score: 3/10." }, { summary: "@channel" }],
    practice_turn: [{ reply: "Who ranked me last?" }, { tip: "x".repeat(241) }],
    debrief: [{ worked: "You were in the top percentile." }, { retry: "Visit www.example.org" }],
  };
  for (const [kind, patches] of Object.entries(bad))
    for (const patch of patches) {
      const result = await coach(params[kind], {
        key,
        reserve: async () => true,
        request: async () =>
          Response.json(responseFixture(mini, { ...outputs[kind], ...patch })),
      });
      assert.equal(result.source, "demo", kind + " " + JSON.stringify(patch));
      assert.equal(result.label, "Playbook fallback · unusable AI response");
    }
  const missing = { ...outputs.debrief };
  delete missing.retry;
  assert.equal(
    (
      await coach(params.debrief, {
        key,
        reserve: async () => true,
        request: async () => Response.json(responseFixture(mini, missing)),
      })
    ).source,
    "demo",
  );
});

test("request bounds for ask, tone and role-play history", async () => {
  const ok = (p) => assert.equal(invalid(p), false, JSON.stringify(p).slice(0, 80));
  const no = (p) => assert.equal(invalid(p), true, JSON.stringify(p).slice(0, 80));
  ok({ ...params.ask, input: "x".repeat(400) });
  no({ ...params.ask, input: "x".repeat(401) });
  no({ ...params.ask, input: "  " });
  no({ ...params.ask, technique: "toString" });
  no({ ...params.ask, context: { today: "soon" } });
  ok({ ...params.slipping, input: "" });
  no({ ...params.slipping, technique: undefined });
  ok({ ...params.tone, input: "x".repeat(1200) });
  no({ ...params.tone, input: "x".repeat(1201) });
  no({ ...params.tone, input: "" });
  const turn = { role: "you", text: "What happened?" };
  ok({ ...params.practice_turn, history: Array(12).fill(turn) });
  no({ ...params.practice_turn, history: Array(13).fill(turn) });
  no({ ...params.practice_turn, history: [{ role: "boss", text: "Hi" }] });
  no({ ...params.practice_turn, history: [{ role: "you", text: "x".repeat(401) }] });
  no({ ...params.practice_turn, history: [{ role: "you", text: " " }] });
  no({ ...params.practice_turn, history: [{ role: "them", text: "Hi", stage: 4 }] });
  no({ ...params.practice_turn, history: [{ ...turn, notes: "extra" }] });
  no({ ...params.practice_turn, history: "not a list" });
  no({ ...params.practice_turn, input: "" });
  no({ ...params.practice_turn, input: "x".repeat(601) });
  no({ ...params.practice_turn, scenario: "custom" });
  no({ ...params.practice_turn, scenario: "toString" });
  ok({ ...params.debrief, input: "" });
  ok({ ...params.debrief, history: [] });
  no({ ...params.debrief, history: Array(13).fill(turn) });
  no({ ...params.debrief, deeper: "true" });
  await assert.rejects(
    coach({ ...params.ask, input: "x".repeat(401) }, { key: "" }),
    /Invalid coaching/,
  );
});

test("the dashboard endpoint serves the five kinds from the signed-in manager's own data", async (t) => {
  const f = await pilotFixture(undefined, {
    response: (p) => {
      const kind = p.text.format.name.slice(8);
      return Response.json(responseFixture(p.model, outputs[kind] || examples[kind]));
    },
  });
  t.after(() => f.db.close());
  const invoke = (id, body) => f.dashboard(id, body, "/coach");
  const reset = () => f.as(null, "delete from chief_private.coach_usage");

  for (const body of [
    { kind: "ask", revision: 1, input: "" },
    { kind: "ask", revision: 1, input: "x".repeat(401) },
    { kind: "ask", input: "What's overdue?" },
    { kind: "ask", revision: 1, input: "Hi", technique: "custom" },
    { kind: "tone", input: "" },
    { kind: "practice_turn", scenario: "custom", input: "Hi" },
    { kind: "practice_turn", scenario: "deadline", input: "Hi", history: Array(13).fill({ role: "you", text: "Hi" }) },
    { kind: "debrief", scenario: "deadline", history: [{ role: "boss", text: "Hi" }] },
  ])
    assert.equal((await invoke(f.manager, body)).status, 400, JSON.stringify(body).slice(0, 60));
  assert.equal((await invoke(f.manager, { kind: "ask", revision: 0, input: "Hi?" })).status, 409);
  assert.equal((await invoke(f.outsider, { kind: "ask", revision: 1, input: "Hi?" })).status, 403);
  assert.equal((await invoke(f.outsider, { kind: "tone", input: "Hello there" })).status, 403);
  assert.equal(f.prompts.length, 0);

  const ask = await (
    await invoke(f.manager, { kind: "ask", revision: 1, input: "What's overdue?", context: { goal: "x" } })
  ).json();
  assert.deepEqual(ask, { source: "openai", label: mini, suggestion: outputs.ask });
  const input = JSON.parse(f.prompts.at(-1).input);
  assert.deepEqual(Object.keys(input), ["today", "question", "tasks", "meetings"]);
  assert.deepEqual(input.tasks, [
    { text: "Get the final copy to Maya", owner: "Me", name: "Maya Chen", date: "2042-05-05" },
  ]);
  assert.deepEqual(input.meetings, [{ name: "Maya Chen", date: "2042-05-04", start: "10:00" }]);
  assert.doesNotMatch(
    f.prompts.at(-1).input,
    /Private|Copy needs approval|hand-off guide|"id"|"goal"|"update"|"notes"/,
  );

  const slip = await (await invoke(f.manager, { kind: "slipping", revision: 1 })).json();
  assert.deepEqual(slip.suggestion, outputs.slipping);
  assert.doesNotMatch(f.prompts.at(-1).input, /question/);

  const tone = await (await invoke(f.manager, { kind: "tone", input: "On Monday the copy slipped. What happened?" })).json();
  assert.deepEqual(tone.suggestion, outputs.tone);
  assert.deepEqual(JSON.parse(f.prompts.at(-1).input), { draft: "On Monday the copy slipped. What happened?" });

  await reset();
  const role = await (
    await invoke(f.manager, {
      kind: "practice_turn",
      scenario: "deadline",
      history: [{ role: "you", text: "Hi Daniel." }, { role: "them", text: "Hi.", stage: 0 }],
      input: "The plan moved twice and the release team is waiting. What happened?",
    })
  ).json();
  assert.deepEqual(role, { source: "openai", label: mini, suggestion: outputs.practice_turn, stage: 1, done: false });
  assert.doesNotMatch(f.prompts.at(-1).input, /Maya|final copy|hand-off/);

  const debrief = await (
    await invoke(f.manager, { kind: "debrief", scenario: "deadline", history: [{ role: "you", text: "What happened?" }] })
  ).json();
  assert.deepEqual(debrief.suggestion, outputs.debrief);
  assert.equal(f.prompts.length, 5);

  // Without a model key the same contract is served by the on-device engine.
  f.config.OPENAI_API_KEY = "";
  const offline = await (await invoke(f.manager, { kind: "slipping", revision: 1 })).json();
  assert.equal(offline.source, "demo");
  assert.match(offline.label, /Playbook fallback · AI key unavailable/);
  assert.equal(typeof offline.suggestion.summary, "string");
  assert.equal(f.prompts.length, 5);
  await f.flush();
});
