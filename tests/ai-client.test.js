import { test } from "node:test";
import assert from "node:assert/strict";
import { createAI, scenarios } from "../ai.js";

// Fictional records only.
const today = "2026-12-14";
const snapshot = {
  people: [
    { name: "Maya Chen", role: "Designer", goal: "Ship onboarding v2", update: "Blocked on copy for the final step" },
    { name: "Daniel Park", role: "Engineering Lead", goal: "API rollout", update: "On track" },
  ],
  meetings: [{ id: "m1", person: 0, date: "2026-12-15", start: "10:30", minutes: 30 }],
  tasks: [{ id: "t1", text: "Review the rollout plan", person: 1, owner: "Me", date: "2026-12-10", done: false }],
};

function fakeClient(reply) {
  const calls = [];
  return {
    calls,
    functions: {
      invoke: async (name, { body }) => {
        calls.push({ name, body });
        return typeof reply === "function" ? reply(body) : reply;
      },
    },
  };
}

test("demo workspace: every feature answers on this device without a client", async () => {
  const ai = createAI({});
  assert.equal(ai.remote, false);
  const ask = await ai.ask("What’s slipping?", snapshot, today);
  assert.equal(ask.source, "device");
  assert.equal(ask.via, "On this device · private");
  assert.ok(ask.items.length > 0);
  const digest = await ai.slipping(snapshot, today);
  assert.ok(digest.items.some((item) => /rollout plan/i.test(item.title)));
  const brief = ai.prepBrief(snapshot, 0, today);
  assert.equal(brief.name, "Maya Chen");
  assert.equal(brief.source, "device");
  const tone = await ai.tone("You always miss deadlines and it's unprofessional.");
  assert.equal(tone.level, "rework");
  assert.ok(tone.label && tone.label !== tone.via, "tone label is the verdict, not the source");
  const turn = await ai.roleplay(scenarios[0].id, [], "What happened from your side?");
  assert.ok(turn.reply);
  const review = await ai.debrief(scenarios[0].id, [
    { role: "you", text: "What happened from your side?" },
    { role: "them", text: turn.reply },
  ]);
  assert.ok(review.headline);
  const found = ai.notes("Maya will send the revised copy by Friday.", snapshot, today, null);
  assert.equal(found[0].person, 0);
});

test("server coaching only runs for a pilot with server coaching on", async () => {
  const client = fakeClient({ data: { source: "openai", label: "model", suggestion: { answer: "x" } } });
  const off = createAI({ client, space: { company_id: "c" }, inbox: { pilot: true, serverCoach: false } });
  assert.equal(off.remote, false);
  await off.ask("What’s slipping?", snapshot, today);
  assert.equal(client.calls.length, 0);
});

test("model prose is merged over the local result and labelled", async () => {
  const client = fakeClient((body) => ({
    data: {
      source: "openai",
      label: "Coach",
      suggestion: body.kind === "tone" ? { summary: "Lead with the moment.", rewrite: "On Tuesday…" } : { answer: "Start with Daniel." },
    },
  }));
  const ai = createAI({ client, space: { company_id: "c1" }, inbox: { pilot: true, serverCoach: true }, revision: () => 4 });
  const ask = await ai.ask("Who needs a check-in?", snapshot, today);
  assert.match(ask.text, /^Start with Daniel\./);
  assert.equal(ask.source, "model");
  assert.equal(ask.via, "AI · Coach");
  assert.deepEqual(
    { name: client.calls[0].name, target: client.calls[0].body.target, revision: client.calls[0].body.revision, kind: client.calls[0].body.kind },
    { name: "slack/coach", target: "c1", revision: 4, kind: "ask" },
  );
  const tone = await ai.tone("You always miss deadlines.");
  assert.equal(tone.rewrite, "On Tuesday…");
  assert.equal(tone.summary, "Lead with the moment.");
  assert.ok(["review", "rework"].includes(tone.level), "the local verdict is kept");
});

test("a failed server call falls back to the private local answer", async () => {
  const client = fakeClient({ data: null, error: new Error("offline") });
  const ai = createAI({ client, space: { company_id: "c1" }, inbox: { pilot: true, serverCoach: true } });
  const ask = await ai.ask("What’s slipping?", snapshot, today);
  assert.equal(ask.source, "device");
  assert.ok(ask.text);
});

test("the client never sends notes or another manager's data", async () => {
  const client = fakeClient({ data: null });
  const ai = createAI({ client, space: { company_id: "c1" }, inbox: { pilot: true, serverCoach: true } });
  await ai.slipping({ ...snapshot, meetings: [{ ...snapshot.meetings[0], notes: "private" }] }, today);
  ai.notes("Private notes stay here", snapshot, today, null);
  assert.equal(client.calls.length, 1);
  assert.ok(!JSON.stringify(client.calls).includes("private"));
  assert.ok(!JSON.stringify(client.calls).includes("Private notes"));
});
