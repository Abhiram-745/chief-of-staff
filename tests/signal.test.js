import test from "node:test";
import assert from "node:assert/strict";
import { sampleProject, reviewSample } from "../coach/sampleTasks.js";
import { signalFixture } from "./signal-fixture.js";
import { cardBlocks } from "../supabase/functions/slack/card.js";
import { attention } from "../supabase/functions/_shared/attention.js";

test("the isolated sample has no live URLs, credentials, outbound operation or reusable approvals", () => {
  const at = new Date("2042-02-11T12:00:00Z");
  const project = sampleProject("release", at);
  const [risk, upcoming, done] = project.items;
  assert.equal(risk.kind, "blocked");
  assert.equal(upcoming.kind, "upcoming");
  assert.equal(done.kind, "done");
  assert.equal(sampleProject("launch", at).items[0].kind, "overdue");
  assert.throws(() => sampleProject("__proto__", at));
  const card = cardBlocks({ item: risk, project: project.project });
  assert.match(JSON.stringify(card), /Fictional task/);
  assert.doesNotMatch(
    JSON.stringify(card),
    /https?:|Linear|work_send|recipient/i,
  );
  assert.match(attention(risk).impact, /Friday release/);
  assert.match(attention(risk, "feedback").draft, /perspective/);
  assert.throws(
    () =>
      cardBlocks({
        item: { ...risk, facts: { ...risk.facts, fictional: false } },
        project: project.project,
      }),
    /Invalid issue URL/,
  );
  for (const op of ["send", "approve", "connect", "update", null])
    assert.equal(reviewSample(project, risk, op, "hello"), null);
  for (const text of ["  ", "a".repeat(901), null])
    assert.equal(reviewSample(project, risk, "edit", text), null);
  assert.equal(reviewSample(project, done, "snooze"), null);
  const edited = reviewSample(project, risk, "edit", " A private draft ");
  assert.equal(edited.items[0].draft, "A private draft");
  assert.equal(reviewSample(edited, risk, "resolve"), null);
  const snooze = reviewSample(
    edited,
    edited.items[0],
    "snooze",
    null,
    at.getTime(),
  );
  assert.equal(snooze.items[0].snoozed, "2042-02-12T12:00:00.000Z");
  const resolved = reviewSample(
    snooze,
    snooze.items[0],
    "resolve",
    null,
    at.getTime(),
  );
  assert.equal(resolved.items[0].resolved, at.toISOString());
  assert.equal(resolved.items[0].snoozed, null);
  assert.equal(reviewSample(resolved, resolved.items[0], "edit", "more"), null);
  assert.deepEqual(sampleProject("release", at), project);
});

async function setup(t, scenario) {
  const f = await signalFixture(undefined, scenario);
  t.after(() => f.db.close());
  await f.install();
  await f.pair();
  await f.setPreferences();
  await f.selectSample();
  return f;
}

test("a fictional missed date is private, opt-in and rechecks membership and freshness before delivery", async (t) => {
  const f = await setup(t, "launch");
  const { rpc, manager, owner, target, outsider, provider, as } = f;
  assert.equal(await f.sync(), 204);
  const item = (await f.today()).items.find((i) => i.kind === "overdue");
  assert.equal(item.facts.fictional, true);
  assert.equal(provider.posts.length, 0);
  await assert.rejects(f.today(outsider));
  assert.deepEqual((await f.today(owner)).items, []);
  const review = (id, operation = "edit") =>
    rpc(id, "work_review", {
      target,
      operation,
      item_id: item.id,
      expected: item.version,
      body: "Should we check back tomorrow?",
    });
  assert.equal(await review(owner), false);
  assert.equal(await review(manager, "send"), false);
  await f.control("alerts", { alerts: true });
  const first = await f.trigger();
  await f.setPreferences({ paused: true });
  assert.equal(await f.dispatch(first), 403);
  assert.equal(await f.trigger(), null);
  assert.equal(provider.posts.length, 0);
  await f.setPreferences({ paused: false });
  await as(
    null,
    "update chief_private.work_sources set checked_at=now()-interval '11 minutes'",
  );
  assert.equal((await f.today()).status, "stale");
  assert.deepEqual((await f.today()).items, []);
  assert.equal(await review(manager), false);
  const expired = await f.trigger();
  await as(
    null,
    "update chief_private.work_sources set lease_until=now()-interval '1 second'",
  );
  assert.equal(await f.dispatch(expired), 403);
  const active = await f.trigger();
  assert.notEqual(active, expired);
  await rpc(owner, "change_access", { target, member: manager, paused: true });
  assert.equal(await f.dispatch(active), 403);
  await assert.rejects(f.today());
  await rpc(owner, "change_access", { target, member: manager, paused: false });
  assert.equal((await f.today()).status, "disconnected");
  assert.equal(provider.posts.length, 0);
  assert.equal(f.prompts.length, 0);
});

test("lost task wake-ups exhaust five leases, require an explicit retry and never replay an ambiguous card", async (t) => {
  const f = await setup(t);
  const { as, one, provider } = f;
  await f.control("alerts", { alerts: true });
  const expired = [];
  for (let i = 0; i < 5; i++) {
    const ticket = await f.trigger();
    assert.ok(ticket);
    expired.push(ticket);
    assert.equal(await f.trigger(), null);
    await as(
      null,
      "update chief_private.work_sources set lease_until=now()-interval '1 second'",
    );
  }
  assert.equal(new Set(expired).size, 5);
  assert.equal(await f.trigger(), null);
  assert.equal((await f.today()).status, "stopped");
  for (const t of expired) assert.equal(await f.dispatch(t), 403);
  assert.equal(provider.posts.length, 0);
  assert.equal(await f.control("retry"), null);
  await as(
    null,
    "update chief_private.work_sources set attempted_at=now()-interval '2 minutes'",
  );
  assert.equal(await f.control("retry"), true);
  const dispatch = provider.slack;
  provider.slack = async (call) => {
    await dispatch(call);
    throw Error("Synthetic lost receipt");
  };
  assert.equal(await f.sync(), 204);
  assert.equal(provider.posts.length, 1);
  assert.equal(
    (await f.today()).items.find((i) => i.kind === "blocked").delivery,
    "unknown",
  );
  assert.equal((await one(null, "chief_private.work_health()")).uncertain, 1);
  await as(
    null,
    "update chief_private.work_sources set last_card=now()-interval '25 hours'",
  );
  provider.slack = dispatch;
  await f.sync();
  assert.equal(provider.posts.length, 1);
});

test("scripted coaching uses this meeting only and proposes a single agreement without saving", async () => {
  const { scripted } = await import("../coach/scripted.js");
  const meeting = { id: "first", person: 0, date: "2042-05-05" };
  const snapshot = {
    people: [
      {
        name: "Maya Example",
        goal: "Release the guide",
        update: "A decision is pending",
      },
      { name: "Other", goal: "Unrelated private goal" },
    ],
    meetings: [
      meeting,
      { id: "prior", person: 0, finished: true, notes: "Private recap" },
    ],
    tasks: [
      {
        id: "1",
        person: 1,
        text: "Other manager",
        owner: "Me",
        date: "2042-05-01",
      },
      {
        id: "2",
        person: 0,
        text: "Agree on the checklist",
        owner: "Me",
        date: "2042-05-02",
      },
    ],
  };
  const before = structuredClone(snapshot);
  const run = (kind, input = "", source = meeting.id) =>
    scripted(
      { source, kind, input, technique: "blocker" },
      snapshot,
      "2042-05-05",
    );
  const prep = run("prep");
  assert.equal(prep.source, "demo");
  assert.match(prep.label, /Scripted/);
  assert.match(prep.suggestion.opening, /Agree on the checklist/);
  assert.doesNotMatch(
    JSON.stringify(prep),
    /Private recap|Other manager|Unrelated/,
  );
  assert.throws(() => run("prep", "", "unknown"));
  assert.throws(() => run("prep", "", "prior"));
  assert.throws(() => run("compare"));
  assert.ok(run("rehearse", "You always miss the deadline").suggestion.tip);
  const draft = run("draft", "Maya will finish the checklist by tomorrow.");
  assert.equal(draft.suggestion.action, "finish the checklist");
  assert.equal(draft.suggestion.date, "2042-05-06");
  assert.equal(draft.suggestion.owner, "Report");
  assert.doesNotMatch(
    JSON.stringify(draft),
    /A decision is pending|Private recap|Other manager|Unrelated/,
  );
  assert.equal(
    run("draft", "I will review it. They will publish it.").suggestion.action,
    "",
  );
  assert.deepEqual(snapshot, before);
});
