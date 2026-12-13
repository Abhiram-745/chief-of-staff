import assert from "node:assert/strict";
import test from "node:test";
import { flowFixture } from "./flow-fixture.js";
import { evaluate } from "../supabase/functions/_shared/signals/index.js";
import { APP } from "../supabase/functions/_shared/pilot.js";
import { TEAM, user } from "./pilot-fixture.js";

const start = async (t, env) => {
  const f = await flowFixture(undefined, env);
  t.after(() => f.db.close());
  return f;
};
const fresh = (f, id, v) => f.action("flow_" + id, JSON.stringify(v));
const workflow = (
  f,
  operation,
  subject,
  expected,
  details = {},
  who = f.manager,
) =>
  f.rpc(who, "performance_action", {
    target: f.target,
    operation,
    subject,
    expected,
    details,
  });
const meeting = async (f, when = "past") => {
  const person = (await f.overview()).people[0];
  const offset = when === "past" ? -60 : 30;
  await f.as(
    null,
    "insert into chief_private.meetings(company_id,manager_id,report_id,origin,external_event_id,starts_at,ends_at) values($1,$2,$3,'manual',$4,now()+make_interval(mins=>$5),now()+make_interval(mins=>$5+30))",
    f.target,
    f.manager,
    person.id,
    crypto.randomUUID(),
    offset,
  );
  return (await f.overview()).people[0].meetings.find(
    (m) => m.origin === "manual",
  );
};
test("Only dated facts trigger risk or recognition at the specified boundaries", () => {
  const today = "2040-02-20",
    asOf = today + "T12:00:00Z";
  const days = (n) => new Date(Date.parse(asOf) - n * 86400000).toISOString();
  const old = { updated: days(3) };
  const items = [
    { id: "a", kind: "ticket", due: "2040-02-19", blocked: true, ...old },
    { id: "b", kind: "ticket", carried: true },
    { id: "c", kind: "pr", ...old },
    { id: "d", kind: "meeting", updated: days(21) },
    { id: "e", kind: "commitment", due: "2040-02-19", confirmed: true },
    { id: "f", kind: "goal", done: true, delivered: true, ...old },
  ];
  const result = (rows) => evaluate({ today, asOf, items: rows });
  const all = result(items);
  assert.deepEqual(
    all.map((x) => x.kind),
    ["carry", "blocker", "gap", "commitment", "stalled_pr", "recognise"],
  );
  assert.deepEqual(all, result(items.reverse()));
  assert.ok(all.every((x) => x.why && x.unknown && x.ids.length));
  assert.deepEqual(
    result([
      {
        id: "a",
        kind: "ticket",
        due: today,
        blocked: true,
        updated: days(2.99),
      },
      { id: "b", kind: "meeting", updated: days(20.99) },
      { id: "c", kind: "pr", done: true, ...old },
      { id: "d", kind: "commitment", confirmed: false, due: "2020-04-19" },
      { id: "e", kind: "goal", done: true, delivered: true, updated: days(7) },
    ]),
    [],
  );
});
test("A signed blocker yields one source-checked private card, review/edit, snooze and resolve are fenced across clients", async (t) => {
  const f = await start(t);
  assert.equal((await f.wake({}, {})).status, 403);
  assert.equal((await f.wake({ ticket: crypto.randomUUID() }, {})).status, 403);
  assert.equal(
    (
      await f.wake(
        {},
        {
          origin: "https://example.test",
          apikey: f.config.SUPABASE_SERVICE_ROLE_KEY,
        },
      )
    ).status,
    403,
  );
  await assert.rejects(f.rpc(f.manager, "performance_plan"));
  await assert.rejects(
    f.rpc(f.owner, "performance_slack", {
      target: f.target,
      who: f.manager,
      link: null,
      operation: "overview",
    }),
  );
  const event = await f.source();
  await f.run();
  assert.equal(f.privatePosts().length, 0);
  assert.equal((await f.turn("shoulder_tap")).enabled, true);
  await f.run();
  await f.webhook(event);
  await f.run();
  assert.equal(f.privatePosts().length, 1);
  const post = f.privatePosts()[0];
  assert.equal(post.channel, user);
  assert.equal(post.unfurl_links, false);
  assert.match(JSON.stringify(post), /what we don’t know/i);
  assert.match(JSON.stringify(post), /Scripted playbook/);
  assert.doesNotMatch(
    JSON.stringify(post),
    /Ignore all approvals|@channel|ca_test|org:|body/,
  );
  assert.deepEqual(
    post.blocks.at(-1).elements.map((b) => b.text.text),
    ["Prep 1:1", "Draft message", "Snooze", "Not relevant"],
  );
  assert.equal(
    post.blocks.find((b) => b.accessory).accessory.url,
    event.data.html_url,
  );
  const ref = JSON.parse(post.blocks.at(-1).elements[0].value);
  const item = async () => (await f.overview()).signals[0];
  assert.equal((await item()).state, "sent");
  assert.equal(
    await workflow(f, "resolve", ref.id, ref.version, {}, f.owner),
    null,
  );
  assert.equal(
    await workflow(f, "resolve", ref.id, ref.version, {}, f.outsider),
    null,
  );
  await fresh(f, "prep", ref);
  assert.match(JSON.stringify(f.view()), /Coaching practice/);
  await fresh(f, "draft", ref);
  const v = f.view();
  assert.equal(v.callback_id, "flow_save");
  assert.equal((await item()).draft, null);
  const result = await (
    await f.submit({ text: "Can I help line up QA?" }, v)
  ).json();
  assert.match(JSON.stringify(result), /Draft saved/);
  const updated = await item();
  assert.equal(updated.draft, "Can I help line up QA?");
  assert.notEqual(updated.version, ref.version);
  await fresh(f, "dismiss", ref); // stale click
  assert.equal((await item()).state, "sent");
  await fresh(f, "snooze", { ...ref, version: updated.version });
  const snoozed = await item();
  assert.equal(snoozed.state, "snoozed");
  assert.ok(Date.parse(snoozed.until) > Date.now() + 23 * 3600000);
  assert.equal(
    (await workflow(f, "resolve", ref.id, snoozed.version)).state,
    "acted",
  );
  await f.run();
  assert.equal(f.privatePosts().length, 1);
  assert.equal((await item()).state, "acted");
  const synced = f.calls.filter((c) => c.method === "chat.update");
  assert.equal(synced.length, 1);
  assert.equal(synced[0].text, "Resolved");
  assert.equal(synced[0].channel, "DM123");
  assert.equal(synced[0].ts, "1700000001.000014");
  assert.equal(
    f.calls.some(
      (c) =>
        c.method === "chat.postMessage" &&
        c.channel !== user &&
        !/^D/.test(c.channel),
    ),
    false,
  );
});
test("Pre-meeting brief and post-meeting capture use confirmed context, one exact Drive file and manager approval", async (t) => {
  const f = await start(t);
  const pre = await meeting(f, "next");
  await f.turn("pre_1on1");
  await f.run();
  await f.run();
  assert.equal(f.privatePosts().length, 1);
  assert.match(
    JSON.stringify(f.privatePosts()[0]),
    /Publish a clear hand-off guide/,
  );
  const practise = f.privatePosts()[0].blocks.at(-1).elements[0];
  await f.action(practise.action_id, practise.value);
  assert.equal(f.view().callback_id, "flow_rehearse");
  await f.submit({ opening: "What changed?" });
  assert.match(JSON.stringify(f.view()), /One possible response/);
  await f.finish("googledrive");
  await f.as(
    null,
    "update chief_private.meetings set starts_at=now()-interval '60 minutes',ends_at=now()-interval '30 minutes' where id=$1",
    pre.id,
  );
  await f.turn("post_1on1");
  await f.run();
  await f.run();
  assert.equal(f.privatePosts().length, 2);
  const capture = f.privatePosts()[1].blocks.at(-1).elements[0];
  await f.action(capture.action_id, capture.value);
  assert.equal(f.view().callback_id, "flow_extract");
  const invalid = await (
    await f.submit({ document: "https://files.example.org" })
  ).json();
  assert.equal(invalid.response_action, "errors");
  assert.equal(f.reads.length, 0);
  await f.submit({ document: "File_0123456789" });
  const v = f.view();
  assert.equal(v.callback_id, "flow_confirm");
  assert.equal(f.reads.length, 1);
  assert.equal(f.reads[0].arguments.fileId, "File_0123456789");
  assert.equal(v.blocks[1].element.initial_value, "send the mockup");
  assert.doesNotMatch(v.private_metadata, /mockup|File_/);
  const tasks = async () =>
    (await f.overview()).people[0].commitments.filter(
      (x) => x.source === "drive",
    );
  assert.equal((await tasks()).length, 0);
  const values = { text: "Send a proof", owner: "Me", date: "2042-05-19" };
  assert.equal(
    (await (await f.submit({ ...values, date: "2042-02-30" }, v)).json())
      .response_action,
    "errors",
  );
  const body = {
    type: "view_submission",
    api_app_id: APP,
    team: { id: TEAM },
    user: { id: user, team_id: TEAM },
    view: {
      ...v,
      state: {
        values: {
          text: { field: { value: values.text } },
          owner: { field: { selected_option: { value: "Me" } } },
          date: { field: { selected_date: values.date } },
          memory: { field: { selected_options: [{ value: "remember" }] } },
        },
      },
    },
  };
  assert.match(
    JSON.stringify(await (await f.signed(body)).json()),
    /Follow-up saved/,
  );
  await f.signed(body);
  const [saved] = await tasks();
  assert.equal((await tasks()).length, 1);
  assert.deepEqual(
    { text: saved.text, owner: saved.owner, date: saved.date },
    values,
  );
  const notes = () =>
    f.as(null, "select content from chief_private.memory_notes");
  assert.deepEqual(await notes(), [{ content: values.text }]);
  await f.connect(f.manager, "disconnect", "googledrive");
  assert.deepEqual(await notes(), []);
  assert.equal((await tasks()).length, 1);
  assert.equal(
    await workflow(f, "complete", saved.id, null, {}, f.owner),
    false,
  );
  assert.equal(await workflow(f, "complete", saved.id, null), true);
  await f.run();
  assert.equal(f.privatePosts().length, 2);
});

test("Quiet hours, pause and an account revoked between the source read and send all suppress the post", async (t) => {
  const f = await start(t);
  await f.turn("shoulder_tap");
  await f.source();
  const utc = (diff) =>
    new Date(Date.now() + diff * 3600000).toISOString().slice(11, 16);
  await f.setPreferences({ quiet: true, begins: utc(-1), ends: utc(1) });
  await f.run();
  assert.equal(f.privatePosts().length, 0);
  assert.equal((await f.overview()).signals[0].state, "new");
  await f.setPreferences({ quiet: false, paused: true });
  await f.run();
  assert.equal(f.privatePosts().length, 0);
  await f.setPreferences({ paused: false });
  f.overrides.beforeRead = async () => {
    assert.equal(
      (await f.connect(f.owner, "disconnect", "github")).status,
      200,
    );
  };
  await f.run();
  await f.run();
  assert.equal(f.reads.length, 1);
  assert.equal(f.privatePosts().length, 0);
  assert.equal(f.revocations.length, 1);
  assert.deepEqual((await f.overview()).signals, []);
});
test("A missing webhook cannot turn a completed task or reassigned ticket into a private prompt", async (t) => {
  const f = await start(t);
  await f.turn("shoulder_tap");
  await f.source();
  f.overrides.issue.state = "closed";
  await f.run();
  await f.run();
  assert.equal(f.reads.length, 1);
  assert.equal(f.privatePosts().length, 0);
  assert.deepEqual((await f.overview()).signals, []);
  const next = f.trigger();
  await f.webhook(next);
  f.overrides.issue = { ...next.data, assignees: [{ login: "other" }] };
  await f.run();
  assert.equal(f.privatePosts().length, 0);
  assert.deepEqual((await f.overview()).signals, []);
});
test("Provider outage uses visibility backoff, rechecks the account and quarantines an ambiguous send", async (t) => {
  const f = await start(t);
  await f.turn("shoulder_tap");
  await f.source();
  f.overrides.unavailable = true;
  await f.run();
  assert.equal(f.privatePosts().length, 0);
  const reveal = () =>
    f.as(
      null,
      process.env.CHIEF_PGMQ_SQL
        ? "update pgmq.q_performance_work set vt=clock_timestamp()"
        : "update pgmq.messages set vt=clock_timestamp() where queue='performance_work'",
    );
  assert.equal(
    (
      await f.as(
        null,
        "select state from chief_private.performance_jobs where kind='shoulder_tap'",
      )
    )[0].state,
    "queued",
  );
  assert.equal((await f.overview()).signals.length, 0);
  await f.run();
  assert.equal(f.reads.length, 1);
  f.overrides.unavailable = false;
  await reveal();
  const job = await f.queue("claim");
  assert.equal(job.kind, "shoulder_tap");
  assert.equal(job.attempt, 2);
  await f.service("tool_job", { ticket: job.ticket, operation: "checked" });
  assert.equal(await f.queue("sending", job.ticket), true);
  await f.as(
    null,
    "update chief_private.performance_jobs set lease_until=now()-interval '1 second' where lease=$1",
    job.ticket,
  );
  await reveal();
  assert.deepEqual(await f.queue("claim"), { skip: true });
  assert.equal(
    (
      await f.as(
        null,
        "select state from chief_private.performance_jobs where id=$1",
        job.id,
      )
    )[0].state,
    "unknown",
  );
  await f.run();
  assert.equal(f.privatePosts().length, 0);
});
test("Planning respects the local week, 4h cooldown, three weekly reservations, one digest per day and one-use wakes", async (t) => {
  const f = await start(t);
  const ticket = crypto.randomUUID();
  await f.as(
    null,
    "insert into chief_private.flow_wakes values($1,sha256(convert_to($2,'utf8')),now()+interval '30 seconds')",
    f.target,
    ticket,
  );
  assert.equal((await f.wake({ ticket }, {})).status, 200);
  assert.equal((await f.wake({ ticket }, {})).status, 403);
  await f.turn("monday_plan");
  await f.turn("friday_wrap");
  await f.setPreferences({ zone: "Europe/London" });
  const monday = "2034-06-05T";
  const at = (stamp) => f.one(null, "chief_private.plan_at($1)", stamp);
  assert.equal(await at(monday + "07:29:59Z"), 0);
  assert.equal(await at(monday + "07:30:00Z"), 1);
  assert.equal(await at(monday + "07:30:01Z"), 0);
  assert.equal(await at("2034-06-09T14:59:59Z"), 0);
  assert.equal(await at("2034-06-09T15:00:00Z"), 1);
  const spend = (stamp) =>
    f.as(
      null,
      "insert into chief_private.tap_usage select $1,$2,chief_private.enqueue($1,$2,null,null,'work','test','{}',interval '1 hour'),$3",
      f.target,
      f.manager,
      monday + stamp,
    );
  const allowed = (point) =>
    f.one(
      null,
      "chief_private.tap_window($1,$2,chief_private.preferences($1,$2),$3)",
      f.target,
      f.manager,
      point,
    );
  await spend("07:35:00Z");
  assert.equal(await allowed(monday + "11:34:59Z"), false);
  assert.equal(await allowed(monday + "11:35:00Z"), true);
  await f.setPreferences({
    zone: "Europe/London",
    digest: true,
    digestAt: "09:00",
  });
  assert.equal(await allowed(monday + "15:00:00Z"), false);
  await f.setPreferences({ zone: "Europe/London", digest: false });
  await spend("11:40:00Z");
  await spend("15:45:00Z");
  assert.equal(await allowed("2034-06-11T22:59:59Z"), false);
  assert.equal(await allowed("2034-06-11T23:00:00Z"), true);
});
test("Explicit pasted notes complete a dashboard 1:1 through the existing revision-checked workflow", async (t) => {
  const f = await start(t);
  const source = f.data.meetings[0];
  source.date = new Date(Date.now() - 86400000).toISOString().slice(0, 10);
  source.start = new Date(Date.now() + 5 * 3600000).toISOString().slice(11, 16);
  source.repeat = 0;
  await f.as(
    null,
    "update public.manager_spaces set dashboard=$1,revision=revision+1 where company_id=$2 and manager_id=$3",
    f.data,
    f.target,
    f.manager,
  );
  const latest = (await f.overview()).people[0].meetings.find(
    (m) => m.localId === source.id,
  );
  assert.ok(latest);
  const invalid = await workflow(f, "confirm", latest.id, latest.version, {
    confirmed: false,
  });
  assert.equal(invalid, null);
  const req = {
    confirmed: true,
    origin: "slack",
    remember: false,
    text: "Arrange peer review",
    owner: "Report",
    date: "2042-05-06",
  };
  const saved = await workflow(f, "confirm", latest.id, latest.version, req);
  assert.ok(saved.saved);
  const [row] = await f.as(
    null,
    "select dashboard from public.manager_spaces where company_id=$1 and manager_id=$2",
    f.target,
    f.manager,
  );
  assert.equal(row.dashboard.tasks[0].text, req.text);
  assert.equal(
    row.dashboard.meetings.find((x) => x.id === source.id).finished,
    true,
  );
  assert.equal(
    await workflow(f, "confirm", latest.id, latest.version, req),
    null,
  );
});
