import test from "node:test";
import assert from "node:assert/strict";
import { pilotFixture, edge, user } from "./pilot-fixture.js";
import { prep } from "./inbox-fixture.js";
import { TEAM } from "../supabase/functions/_shared/pilot.js";

async function setup(t) {
  const f = await pilotFixture();
  t.after(() => f.db.close());
  const { rpc, target, manager, one } = f;
  return Object.assign(f, {
    schedule: (source, details, job_kind = "reminder") =>
      rpc(manager, "coach_command", {
        target,
        job_kind,
        source,
        operation: "schedule",
        details: { confirmed: true, revision: 1, zone: "UTC", ...details },
      }),
    rows: () => rpc(manager, "coach_inbox", { target }),
    tick: (at) => one(null, "chief_private.deliver_due($1,$2)", at, target),
    store: (snapshot, expected = 1) =>
      rpc(manager, "save_dashboard", { target, expected, payload: snapshot }),
  });
}

test("preference version and zone, DST gap, cross-midnight quiet hours, global pause, grouped digest and expiring brief", async (t) => {
  const f = await setup(t);
  const {
    rpc,
    one,
    target,
    manager,
    data,
    setPreferences,
    store,
    schedule,
    rows,
    tick,
  } = f;
  const pref = (settings) =>
    rpc(manager, "coach_preferences", { target, settings });
  const zero = await pref(null);
  assert.equal(zero.zone, null);
  assert.equal(zero.paused, false);
  for (const bad of [
    { zone: "Made/Up" },
    { quiet: true, begins: "10:00", ends: "10:00" },
    { digestAt: "24:00" },
    { paused: "yes" },
    { technique: "other" },
    { extra: true },
  ]) {
    await assert.rejects(pref({ ...zero, zone: "UTC", ...bad }), /preferences/);
  }
  const p = await setPreferences({
    zone: "Europe/London",
    digest: true,
    digestAt: "19:00",
    quiet: true,
    paused: true,
  });
  assert.equal(p.version, 1);
  await assert.rejects(pref({ ...p, version: 0 }), /preferences/);
  await assert.rejects(schedule("task", { time: "14:00" }), /Review/);
  await assert.rejects(
    schedule("task", { zone: p.zone, time: "14:00", version: 0 }),
    /Review/,
  );
  data.tasks.push({
    ...data.tasks[0],
    id: "second",
    text: "Try an alternative",
  });
  data.tasks.push({ ...data.tasks[0], id: "spring", date: "2042-03-30" });
  data.tasks.push({ ...data.tasks[0], id: "after", text: "After the digest" });
  await store(data);
  const details = { revision: 2, version: 1, zone: p.zone };
  await assert.rejects(
    schedule("spring", { ...details, time: "01:30" }),
    /Invalid local time/,
  );
  await schedule("task", { ...details, time: "16:00" });
  await schedule("second", { ...details, time: "18:45" });
  await schedule("after", { ...details, time: "20:00" });
  await schedule("next", { ...prep, ...details }, "brief");
  assert.equal(await tick("2042-05-04T08:30Z"), 0);
  assert.equal(await tick("2042-05-04T09:00Z"), 0);
  assert.equal(
    (await rows()).find((j) => j.kind === "brief").status,
    "expired",
  );
  assert.equal(await tick("2042-05-05T17:59Z"), 0);
  await pref({ ...p, paused: false });
  assert.equal(await tick("2042-05-05T18:00Z"), 0);
  assert.equal(await tick("2042-05-06T06:59Z"), 0);
  assert.equal(await tick("2042-05-06T07:00Z"), 2);
  const home = () =>
    one("service", "pilot_read($1,$2,null,'home')", target, manager);
  assert.equal((await home()).unread, 1);
  assert.ok(
    (await rows())
      .filter((j) => j.delivered)
      .every((j) => j.digestDay === "2042-05-06"),
  );
  assert.equal(await tick("2042-05-06T17:59Z"), 0);
  assert.equal(await tick("2042-05-07T07:00Z"), 1);
  assert.equal((await home()).unread, 2);
  assert.equal(await tick("2042-05-07T07:00Z"), 0);
});

test("only the approved company can dispatch, changed evidence cancels a scheduled opening, reminder jobs never bleed across accounts", async (t) => {
  const {
    schedule,
    store,
    rows,
    tick,
    data,
    as,
    one,
    target,
    other,
    outsider,
    rpc,
  } = await setup(t);
  await schedule(
    "next",
    {
      ...prep,
      opening: "How is the guide coming along?",
      technique: "feedback",
      origin: "openai",
    },
    "brief",
  );
  await schedule("task", { time: "12:00" });
  await rpc(outsider, "save_dashboard", {
    target: other,
    expected: 0,
    payload: data,
  });
  await rpc(outsider, "coach_command", {
    target: other,
    job_kind: "reminder",
    source: "task",
    operation: "schedule",
    details: { time: "12:00", confirmed: true, zone: "UTC", revision: 1 },
  });
  data.people[0].goal = "Updated goal";
  await store(data);
  assert.equal(
    (await rows()).find((r) => r.kind === "brief").status,
    "cancelled",
  );
  assert.equal(await tick("2042-05-04T09:30Z"), 0);
  assert.equal(await tick("2042-05-05T12:00Z"), 1);
  assert.equal(
    (await rpc(outsider, "coach_inbox", { target: other }))[0].status,
    "pending",
  );
  await assert.rejects(
    as(null, "insert into chief_private.pilot(company) values($1)", other),
    /unique/,
  );
  await as(null, "delete from chief_private.pilot where company=$1", target);
  assert.equal(await one(null, "chief_private.pilot_tick()"), 0);
  assert.equal(
    await one("service", "pilot_read($1,$2,null,'home')", other, outsider),
    null,
  );
  assert.equal(
    await rpc("service", "pilot_route", { workspace: TEAM, sender: user }),
    null,
  );
});

test("opaque App Home outbox coalesces changes, retries a failed dispatch, rejects expired tickets and stops after unlink", async (t) => {
  const f = await setup(t);
  const {
    db,
    as,
    app,
    rpc,
    one,
    target,
    manager,
    data,
    install,
    pair,
    store,
    calls,
    schedule,
  } = f;
  await install();
  await pair();
  const tick = () => one(null, "chief_private.pilot_tick()");
  const sync = (ticket) =>
    app(
      new Request(edge + "/home-sync", {
        method: "POST",
        body: JSON.stringify({ ticket }),
      }),
    );
  await assert.rejects(
    one(manager, "chief_private.pilot_tick()"),
    /permission denied/,
  );
  await assert.rejects(
    rpc(manager, "pilot_home_ticket", { nonce: crypto.randomUUID() }),
    /permission denied/,
  );
  await schedule("task", { time: "12:00" });
  // Move a synthetic due time into the past, leaving database time unchanged.
  await as(
    null,
    "update chief_private.coach_deliveries set due_at=now()-interval '1 minute'",
  );
  assert.equal(await tick(), 1);
  assert.equal(await tick(), 0);
  assert.equal((await f.rows())[0].status, "delivered");
  assert.equal(
    (await as(null, "select attempts from chief_private.home_refresh"))[0]
      .attempts,
    0,
  );
  // Only the transport extension is stubbed. Exercise the production tick,
  // including URL, payload projection, timeout and retry bookkeeping.
  await db.exec(
    "create schema net; create table net.calls(dest text,payload jsonb,timeout int);" +
      "create function net.http_post(url text,body jsonb,timeout_milliseconds int) returns bigint language sql as $$ " +
      "insert into net.calls values(url,body,timeout_milliseconds) returning 1::bigint $$;",
  );
  await store({ ...data, note: "Never appears in an HTTP dispatch" });
  await store({ ...data, note: "Updated twice" }, 2);
  assert.equal(await tick(), 0);
  assert.equal(await tick(), 0);
  const sent = () => as(null, "select * from net.calls");
  assert.equal((await sent()).length, 1);
  const [job] = await sent();
  assert.equal(job.dest, edge + "/home-sync");
  assert.deepEqual(Object.keys(job.payload), ["ticket"]);
  assert.equal(job.timeout, 12000);
  await as(
    null,
    "update chief_private.home_refresh set expires=now()-interval '1 second',available=now()",
  );
  assert.equal((await sync(job.payload.ticket)).status, 403);
  await tick();
  const second = (await sent())[1].payload.ticket;
  assert.notEqual(second, job.payload.ticket);
  assert.equal((await sync(second)).status, 204);
  assert.equal((await sync(second)).status, 403);
  assert.equal(calls.filter((c) => c.method === "views.publish").length, 1);
  assert.doesNotMatch(JSON.stringify(calls.at(-1)), /Maya|Updated twice|copy/);
  assert.equal(
    (await as(null, "select * from chief_private.home_refresh")).length,
    0,
  );
  await store(data, 3);
  await tick();
  const third = (await sent())[2].payload.ticket;
  await as(
    manager,
    "delete from public.slack_links where company_id=$1",
    target,
  );
  assert.equal((await sync(third)).status, 403);
  assert.equal(calls.filter((c) => c.method === "views.publish").length, 1);
  await f.flush();
});
