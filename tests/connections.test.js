import test from "node:test";
import assert from "node:assert/strict";
import { connectionFixture, meeting } from "./connections-fixture.js";
import {
  calendarCandidates,
  normalise,
} from "../supabase/functions/composio/events.js";
import { APP } from "../supabase/functions/_shared/pilot.js";
import { TEAM, user } from "./pilot-fixture.js";

const setup = async (t) => {
  const f = await connectionFixture();
  t.after(() => f.db.close());
  await f.ready();
  return f;
};
test("Private and org capabilities use separate identities, strict consent and same-browser manager callbacks", async (t) => {
  const f = await setup(t);
  const { owner, manager, outsider, other, target, connect, links, start } = f;
  assert.equal(
    (
      await connect(manager, "start", "jira", {
        resource: "example.atlassian.net/QA",
      })
    ).status,
    403,
  );
  assert.equal(
    (await connect(outsider, "start", "googlecalendar")).status,
    403,
  );
  assert.equal(
    (
      await connect(owner, "start", "github", {
        resource: "https://example.org",
      })
    ).status,
    400,
  );
  assert.equal(links.length, 0);
  const grant = await start("googlecalendar");
  assert.equal(links.at(-1).user_id, "mgr:" + target + ":" + manager);
  for (const [actor, changes] of [
    [owner, {}],
    [manager, { target: other }],
    [manager, { state: crypto.randomUUID() }],
    [manager, { challenge: crypto.randomUUID() }],
  ]) {
    assert.equal(
      (
        await connect(actor, "finish", "googlecalendar", {
          ...grant,
          ...changes,
        })
      ).status,
      403,
    );
  }
  assert.equal(
    (await connect(manager, "finish", "googlecalendar", grant)).status,
    200,
  );
  assert.equal(
    (await connect(manager, "finish", "googlecalendar", grant)).status,
    403,
  );
  assert.equal(
    (await f.finish("github", owner, "fixture/project")).user_id,
    "org:" + target,
  );
  f.overrides.scopes = ["data:read_write"];
  assert.equal((await connect(manager, "start", "gmail")).status, 503);
  assert.equal(links.length, 2);
  assert.doesNotMatch(
    JSON.stringify(await f.overview()),
    /ca_test|ac_google|mgr:|org:|challenge|token/,
  );
  await assert.rejects(
    f.rpc(owner, "tool_connection", {
      target,
      who: manager,
      tool: "googlecalendar",
      operation: "status",
    }),
    /permission denied/,
  );
});
test("Calendar proposes only recurring 2-person meetings for explicit, private confirmation. Replays and unrelated users cannot add reports", async (t) => {
  const f = await setup(t);
  const events = [
    meeting("event1"),
    meeting("event2", 8),
    meeting("event1"),
    { ...meeting("single"), recurringEventId: null },
    { ...meeting("noShow"), status: "cancelled" },
    {
      ...meeting("group"),
      attendees: [...meeting("slot").attendees, { email: "other@example.org" }],
    },
    { ...meeting("hidden"), attendeesOmitted: true },
    meeting("past", -1),
  ];
  f.events.push(...events);
  const candidates = calendarCandidates(events);
  assert.equal(candidates.length, 1);
  assert.equal(candidates[0].meetings.length, 2);
  assert.doesNotMatch(
    JSON.stringify(candidates),
    /summary|description|Private|other@/,
  );
  await f.finish("googlecalendar");
  await f.tick();
  assert.equal(f.reads.length, 1);
  assert.equal((await f.overview()).people.length, 1);
  assert.equal(f.posts.length, 1);
  const button = f.posts[0].at(-1).elements[0];
  assert.equal(button.action_id, "calendar_review");
  await f.action(button.action_id, button.value);
  const modal = f.view();
  assert.match(JSON.stringify(modal), /Are these your direct reports/);
  const choice = modal.blocks[1].element.options[0];
  assert.equal((await f.overview()).people.length, 1);
  assert.equal(
    await f.service("calendar_review", {
      target: f.target,
      who: f.owner,
      link: JSON.parse(modal.private_metadata).link,
      batch: button.value,
      selection: [choice.value],
    }),
    null,
  );
  const payload = {
    type: "view_submission",
    team: { id: TEAM },
    api_app_id: APP,
    user: { id: user, team_id: TEAM },
    view: {
      ...modal,
      state: {
        values: { candidates: { reports: { selected_options: [choice] } } },
      },
    },
  };
  assert.equal(
    (await (await f.signed(payload)).json()).view.title.text,
    "1:1s added",
  );
  await f.signed(payload);
  const rows = (await f.overview()).people;
  assert.equal(rows.length, 2);
  assert.equal(rows.find((p) => p.origin === "calendar").meetings.length, 2);
  assert.equal(
    (await f.connect(f.manager, "disconnect", "googlecalendar")).status,
    200,
  );
  await f.tick();
  assert.equal(f.revocations.length, 1);
  assert.equal(
    (await f.overview()).people.find((p) => p.origin === "calendar").meetings
      .length,
    0,
  );
  assert.equal((await f.overview()).connections.length, 0);
});
test("Signed V3 work events bind account, actor and exact resource and withdraw evidence on suspension", async (t) => {
  const f = await setup(t);
  const { manager, target, owner, webhook, trigger, as, rpc } = f;
  await f.finish("github", owner, "fixture/project");
  const rows = () => as(null, "select * from chief_private.signal_events");
  const first = trigger();
  assert.equal((await webhook(first, 301)).status, 403);
  assert.equal((await webhook(first, 0, true)).status, 403);
  assert.equal((await webhook(first)).status, 204);
  assert.equal((await rows()).length, 0);
  assert.equal(
    await rpc(manager, "tool_grant", {
      target,
      tool: "github",
      external_actor: "casey",
      member: manager,
    }),
    false,
  );
  await f.grant();
  const ownerView = await rpc(owner, "tool_assignments", { target });
  assert.equal(ownerView[0].report, null);
  assert.ok((await rpc(manager, "tool_assignments", { target }))[0].report);
  const tool = trigger({ title: "QA <@U123> https://bad.test @channel" });
  assert.equal(normalise(tool).fact.kind, "ticket");
  await webhook(
    trigger({ html_url: "https://github.com/fixture/another/issues/45" }),
  );
  await webhook(trigger({}, { user_id: "org:" + f.other }));
  await webhook(trigger({}, { connected_account_id: "ca_elsewhere" }));
  assert.equal((await rows()).length, 0);
  const responses = await Promise.all([webhook(tool), webhook(tool)]);
  assert.deepEqual(
    responses.map((r) => r.status),
    [204, 204],
  );
  assert.equal((await rows()).length, 1);
  assert.doesNotMatch(
    JSON.stringify(await rows()),
    /bad.test|Ignore all|U123|channel|casey/,
  );
  assert.equal(
    (
      await as(
        null,
        "select * from chief_private.performance_jobs where kind='rules'",
      )
    ).length,
    1,
  );
  await rpc(owner, "change_access", { target, member: manager, paused: true });
  assert.equal((await rows()).length, 0);
  await webhook(trigger());
  assert.equal((await rows()).length, 0);
});
test("Uninstall and connection expiry block delivery before broker revocation", async (t) => {
  const f = await setup(t);
  await f.finish("github", f.owner, "fixture/project");
  await f.grant();
  await f.webhook(f.trigger());
  const calendar = await f.finish("googlecalendar");
  assert.equal(
    (
      await f.webhook({
        type: "composio.connected_account.expired",
        id: "msg_" + crypto.randomUUID(),
        timestamp: new Date().toISOString(),
        data: f.accounts.get(calendar.id),
      })
    ).status,
    204,
  );
  assert.equal((await f.overview()).connections[0].status, "reconnect");
  await f.signed({
    type: "event_callback",
    api_app_id: APP,
    team_id: TEAM,
    event_id: "EvWithdraw",
    event_time: Math.floor(Date.now() / 1000) + 1,
    event: { type: "app_uninstalled" },
  });
  assert.equal(
    (await f.as(null, "select * from chief_private.signal_events")).length,
    0,
  );
  assert.equal((await f.overview()).connections[0].status, "revoking");
  await f.tick();
  assert.equal(f.revocations.length, 2);
  assert.equal(f.reads.length, 0);
  assert.equal((await f.overview()).connections.length, 0);
});
