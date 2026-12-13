// Disposable PostgreSQL and local queue only. No project URL or credentials
// accepted. pg_net is replaced with a zero-network SQL capture function.
import { readFileSync } from "node:fs";
import { once } from "node:events";
import assert from "node:assert/strict";
import { postgres } from "./postgres-fixture.mjs";
import { flowFixture } from "../tests/flow-fixture.js";
import { user } from "../tests/pilot-fixture.js";

const db = await postgres(process.argv[2], true);
try {
  const f = await flowFixture(db);
  const script = (name) =>
    readFileSync("supabase/schedules/" + name + ".sql", "utf8");
  await db.exec(script("transport_preflight"));
  assert.equal(await f.one(null, "chief_private.flow_tick()"), false);
  await assert.rejects(
    db.exec(script("private_flows")),
    /restricted transport/,
  );
  await f.turn("shoulder_tap");
  await db.exec(`create schema net;
 create table net.captured(ticket uuid not null primary key);
 create function net.http_post(url text,body jsonb,timeout_milliseconds integer)
 returns bigint language plpgsql as $$
 begin
   if url<>'https://yqbpriwuamhopfjpanst.supabase.co/functions/v1/worker' or body-'ticket'<>'{}'::jsonb then raise exception 'Wrong route'; end if;
   insert into net.captured values((body->>'ticket')::uuid);
   perform pg_notify('local_flows','ready');
   return 1;
 end $$;
 -- The scoped capture above is the only transport in this private database.
 create or replace function chief_private.net_locked() returns boolean language sql as 'select true';
 listen local_flows;`);
  const event = await f.source();
  const tick = once(db, "notification", { signal: AbortSignal.timeout(78000) });
  await db.exec(script("private_flows"));
  await db.exec(script("private_flows"));
  assert.equal(
    (
      await db.query(
        "select count(*) from cron.job where jobname='performance-private-flows' and active",
      )
    ).rows[0].count,
    1,
  );
  console.log(
    "Fictional blocker queued. No browser. Waiting for local pg_cron.",
  );
  await tick;
  await db.exec("select cron.unschedule('performance-private-flows')");
  const [row, ...others] = (await db.query("select ticket from net.captured"))
    .rows;
  assert.equal(others.length, 0);
  const status = (
    await Promise.all([f.wake(row, {}), f.wake(row, {}), f.wake()])
  )
    .map((r) => r.status)
    .sort();
  assert.deepEqual(status, [200, 200, 403]);
  await f.webhook(event);
  await f.run();
  assert.equal(f.privatePosts().length, 1);
  assert.equal(f.privatePosts()[0].channel, user);
  const [signal] = (await f.overview()).signals;
  assert.equal(signal.state, "sent");
  assert.equal(
    await f.one(null, "(select count(*) from chief_private.tap_usage)"),
    1,
  );
  console.log(
    "PostgreSQL · concurrent workers, single-use wake, webhook replay and retry produced one intercepted private card",
  );
  const action = f
    .privatePosts()[0]
    .blocks.at(-1)
    .elements.find((b) => b.action_id === "flow_snooze");
  await f.action(action.action_id, action.value);
  assert.equal((await f.overview()).signals[0].state, "snoozed");
  await f.run();
  assert.equal(f.calls.at(-1).method, "chat.update");
  const grant = await f.one(
    null,
    "(select grant_id from chief_private.installs)",
  );
  const binding = JSON.parse(action.value).link;
  await f.one(
    null,
    "chief_private.enqueue($1,$2,$3,$4,'work','rules','{}',interval '1 hour')",
    f.target,
    f.manager,
    binding,
    grant,
  );
  const a = await db.connectFixture(),
    b = await db.connectFixture();
  await a.query("begin");
  const claim = async (client) =>
    (await client.query("select public.performance_queue('work','claim') job"))
      .rows[0].job;
  const job = await claim(a);
  assert.ok(job.ticket);
  assert.equal(await claim(b), null);
  await a.query("commit");
  await f.one(f.owner, "change_access($1,$2,true)", f.target, f.manager);
  assert.ok(!(await f.queue("active", job.ticket)));
  assert.equal(
    await f.service("job_destination", { ticket: job.ticket }),
    null,
  );
  console.log(
    "Independent transactions · one worker owns each lease. Suspension invalidated the in-flight destination.",
  );
} finally {
  await db.close();
}
