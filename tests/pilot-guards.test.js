import { readFileSync } from "node:fs";
import test from "node:test";
import assert from "node:assert/strict";
import { pilotFixture, edge, TEAM } from "./pilot-fixture.js";

test("pilot binding requires a separate admin grant and cannot reassign a company or team", async (t) => {
  const f = await pilotFixture();
  t.after(() => f.db.close());
  const { target, owner, other, outsider, rpc, as } = f;
  const bind = (
    by = "service",
    workspace = "TNEW",
    actor = outsider,
    company = other,
  ) => rpc(by, "bind_empty_pilot", { target: company, workspace, actor });
  const authorize = (id, company, team, seconds = 300) =>
    as(
      null,
      "update auth.users set raw_app_meta_data=jsonb_build_object('chief_pilot',jsonb_build_object('company',$2::text,'team',$3::text,'expires',now()+make_interval(secs=>$4))) where id=$1",
      id,
      company,
      team,
      seconds,
    );
  await assert.rejects(bind(outsider));
  assert.equal(await bind(), false);
  await authorize(outsider, other, "TNEW", -30);
  assert.equal(await bind(), false);
  await authorize(outsider, other, TEAM);
  assert.equal(await bind("service", TEAM), false);
  await authorize(outsider, other, "TNEW");
  assert.equal(await bind("service", "TNEW", owner), false);
  assert.equal(await bind("service", "TDIFFERENT"), false);
  assert.equal(await bind(), true);
  assert.equal(await bind(), false);
  assert.equal(await rpc(outsider, "pilot_access", { target: other }), true);
  assert.equal(await rpc(owner, "pilot_access", { target: other }), false);
  await authorize(owner, target, "TOTHER");
  assert.equal(await bind("service", "TOTHER", owner, target), false);
  for (let i = 0; i < 5; i++) {
    assert.equal((await f.dashboard(owner, { action: "start" })).status, 200);
    // An unfinished Composio link must be revoked before a new one is made.
    assert.equal((await f.dashboard(owner, { action: "start" })).status, 403);
    assert.equal((await f.dashboard(owner, { action: "cancel" })).status, 200);
  }
  assert.equal(f.bot.revocations, 5);
  assert.equal((await f.dashboard(owner, { action: "start" })).status, 403);
  assert.equal(
    (await f.dashboard(outsider, { action: "start", target: other })).status,
    200,
  );
});

test("rolling budget spans managers, fails shut without a cap, and cannot be supplied by a client", async (t) => {
  const f = await pilotFixture();
  t.after(() => f.db.close());
  const { owner, manager, target, config, prompts, rpc, as } = f;
  const request = async (deeper = false) =>
    (
      await f.dashboard(
        manager,
        {
          kind: "prep",
          source: "next",
          revision: 1,
          budget_cents: 9999,
          deeper,
        },
        "/coach",
      )
    ).json();
  for (const cap of ["", "NaN", "-1", "4.25", "10001", "1"]) {
    config.OPENAI_DAILY_BUDGET_CENTS = cap;
    assert.equal((await request()).source, "demo");
  }
  assert.equal(prompts.length, 0);
  config.OPENAI_DAILY_BUDGET_CENTS = "25";
  assert.equal((await request(true)).source, "openai");
  const admin = {
    target,
    who: owner,
    link: null,
    deeper: false,
    budget_cents: 25,
  };
  await assert.rejects(rpc(owner, "pilot_reserve", admin));
  assert.equal(await rpc("service", "pilot_reserve", admin), true);
  assert.match((await request()).label, /usage limit/);
  assert.equal(prompts.length, 1);
  await as(
    null,
    "update chief_private.coach_usage set requested=now()-interval '25 hours'",
  );
  assert.equal((await request()).source, "openai");
  assert.equal(prompts.length, 2);
  const status = await f.app(new Request(edge + "/health"));
  assert.equal(status.status, 200);
  assert.deepEqual(await status.json(), {
    status: "ok",
    slack: true,
    linear: false,
  });
});

test("operator preflight fails shut, cannot provision transport and never starts any job", async (t) => {
  const f = await pilotFixture();
  t.after(() => f.db.close());
  const { owner, manager, db, as, one, rpc } = f;
  const preflight = readFileSync(
    "supabase/schedules/transport_preflight.sql",
    "utf8",
  );
  const schedule = readFileSync("supabase/schedules/private_coach.sql", "utf8");
  assert.doesNotMatch(
    preflight,
    /create extension|net\.http_get|perform net|cron\.schedule/i,
  );
  assert.doesNotMatch(
    schedule,
    /chief-project-check|work_tick|cron\.unschedule/i,
  );
  await db.exec(preflight);
  assert.equal(await one(null, "chief_private.net_locked()"), false);
  await assert.rejects(as(owner, "select chief_private.net_locked()"));
  await assert.rejects(as("service", "select chief_private.net_locked()"));
  await assert.rejects(rpc(manager, "pilot_health"));
  await f.install();
  await assert.rejects(db.exec(schedule), /Check approved installations/);
  assert.equal((await rpc("service", "pilot_health")).net, false);
  assert.deepEqual((await rpc("service", "pilot_health")).schedules, {});
});
