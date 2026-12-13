// Shared browser-closed check. PostgreSQL owns scheduling and the single-use
// lease. Only the network boundary is replaced with a local capture table.
import { once } from "node:events";
import { readFileSync } from "node:fs";
import assert from "node:assert/strict";
import { user, edge } from "../tests/pilot-fixture.js";

export async function closedTick(f, browser, native) {
  const { owner, provider, rpc, as, one } = f;
  assert.equal(browser.open, 0);
  const health = await rpc("service", "pilot_health");
  assert.equal(health.cron, Boolean(native));
  assert.equal(health.sources, 1);
  assert.equal(health.installs, 1);
  await assert.rejects(rpc(owner, "pilot_health"));
  assert.equal(provider.posts.length, 0);
  await f.db.exec(`
    create schema net;
    create table net.local_dispatch (ticket uuid unique not null);
    create function net.http_post(url text,body jsonb,timeout_milliseconds int)
      returns bigint language plpgsql as $$
    begin
      if url<>'${edge}/work-sync' or body-'ticket'<>'{}'::jsonb then raise exception 'Unexpected dispatch'; end if;
      insert into net.local_dispatch values((body->>'ticket')::uuid);
      perform pg_notify('local_work','queued');
      return 1;
    end $$;`);
  await as(
    null,
    "update chief_private.work_sources set next_check=now()-interval '1 second'",
  );
  if (native) {
    await native.query("listen local_work");
    const event = once(native, "notification", {
      signal: AbortSignal.timeout(78000),
    });
    console.log("All browsers closed, waiting for a real local pg_cron tick");
    if (f.callbackURL) {
      const script = (name) =>
        readFileSync("supabase/schedules/" + name + ".sql", "utf8");
      await native.exec(script("transport_preflight"));
      assert.equal(await one(null, "chief_private.net_locked()"), false);
      await assert.rejects(
        native.exec(script("private_projects")),
        /restricted transport/,
      );
      // Disposable socket-only cluster, with the strict local destination
      // function above in place of pg_net. Never modify the hosted preflight.
      await native.exec(
        "create or replace function chief_private.net_locked() returns boolean language sql as 'select true'",
      );
      await native.exec(script("private_projects"));
      await native.exec(script("private_projects"));
      assert.equal(
        await one(
          null,
          "(select count(*) from cron.job where jobname='chief-project-check')",
        ),
        1,
      );
      assert.equal((await f.today()).automatic, true);
    } else
      await native.query(
        "select cron.schedule('test-project-check','* * * * *','select chief_private.work_tick()')",
      );
    const [notice] = await event;
    assert.equal(notice.channel, "local_work");
    await native.query("select cron.unschedule($1::text)", [
      f.callbackURL ? "chief-project-check" : "test-project-check",
    ]);
    if (f.callbackURL) assert.equal((await f.today()).automatic, false);
  } else {
    assert.equal(await one(null, "chief_private.work_tick()"), 1);
  }
  const [job, ...extras] = await as(
    null,
    "select ticket from net.local_dispatch",
  );
  assert.deepEqual(extras, []);
  assert.equal(await one(null, "chief_private.work_tick()"), 0);
  const results = await Promise.all([
    f.dispatch(job.ticket),
    f.dispatch(job.ticket),
  ]);
  assert.deepEqual(results.map((r) => r.status ?? r).sort(), [204, 403]);
  await f.flush();
  assert.equal(browser.open, 0);
  assert.equal(provider.posts.length, 1);
  assert.equal(provider.posts[0].channel, user);
  assert.equal(provider.posts[0].method, "chat.postMessage");
  return job;
}
