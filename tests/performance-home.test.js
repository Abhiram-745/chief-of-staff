import { test } from "node:test";
import assert from "node:assert/strict";
import { flowFixture } from "./flow-fixture.js";
import { user } from "./pilot-fixture.js";

test("Private Slack Home and /chief flows share versioned switches, 1:1 prep and role-filtered data", async (t) => {
  const f = await flowFixture();
  t.after(() => f.db.close());
  const home = async (actor = user) => {
    await f.event({ type: "app_home_opened", tab: "home", user: actor });
    assert.equal(f.calls.at(-1).method, "views.publish");
    assert.equal(f.calls.at(-1).user_id, actor);
    return f.view();
  };
  const manager = await home();
  const body = JSON.stringify(manager);
  assert.match(
    body,
    /Next 1:1.*Direct reports.*View privately.*Flows.*Connect Google Calendar/,
  );
  assert.doesNotMatch(body, /Maya Chen|hand-off guide|Get the final copy/);
  const reports = manager.blocks.find(
    (b) => b.accessory?.action_id === "flow_reports",
  ).accessory;
  await f.click("flow_reports", JSON.parse(reports.value), manager);
  assert.equal(f.view().type, "modal");
  assert.match(
    JSON.stringify(f.view()),
    /Direct reports.*Maya Chen.*Upcoming 1:1s.*Open commitments/,
  );
  assert.doesNotMatch(
    JSON.stringify(f.view()),
    /Private unselected|Weekly company health/,
  );
  await f.click("flow_reports", { link: crypto.randomUUID() }, manager);
  assert.doesNotMatch(JSON.stringify(f.view()), /Maya Chen|hand-off guide/);
  assert.doesNotMatch(
    body,
    /Weekly company health|exec_digest|Private unselected|ca_test_|access_token/,
  );
  assert.ok(manager.blocks.length < 100);
  const switches = (v) =>
    v.blocks
      .filter((x) => x.accessory?.action_id === "flow_toggle")
      .map((x) => x.accessory);
  assert.equal(switches(manager).length, 5);
  const change = JSON.parse(switches(manager)[0].value);
  await f.click("flow_toggle", change, manager);
  const enabled = async () =>
    (await f.overview()).flows.find((x) => x.kind === change.kind).enabled;
  assert.equal(await enabled(), true);
  await f.click("flow_toggle", change, manager);
  assert.equal(await enabled(), true);
  await f.slash("flows");
  assert.equal(f.view().title.text, "Private flows");
  await f.click("flow_toggle", JSON.parse(switches(f.view())[0].value));
  assert.equal(await enabled(), false);
  const prep = manager.blocks.find(
    (b) => b.accessory?.action_id === "flow_prep",
  ).accessory;
  await f.click("flow_prep", JSON.parse(prep.value), manager);
  assert.match(JSON.stringify(f.view()), /Coaching practice/);
  const owner = await home("UPAIRED");
  assert.match(JSON.stringify(owner), /Weekly company health.*five managers/);
  assert.doesNotMatch(JSON.stringify(owner), /Maya Chen|hand-off guide/);
  assert.equal(switches(owner).length, 6);
  assert.equal((await f.overview()).scheduled, false);
  assert.equal(
    await f.rpc(f.manager, "performance_overview", {
      target: f.target,
      section: "exec",
    }),
    null,
  );
});
test("Connection catalogue excludes company tools for managers and returns only provider names", async (t) => {
  const f = await flowFixture();
  t.after(() => f.db.close());
  const get = (actor) => f.connect(actor, "catalogue", "googlecalendar");
  assert.deepEqual((await (await get(f.manager)).json()).enabled, [
    "googlecalendar",
    "gmail",
    "googledrive",
  ]);
  const owner = await (await get(f.owner)).json();
  assert.ok(owner.enabled.includes("github"));
  assert.equal(owner.enabled.includes("notion"), false);
  assert.deepEqual(Object.keys(owner), ["enabled"]);
  assert.equal((await get(f.outsider)).status, 403);
});
test("Slack Home follows the web Home layout with one primary action, numbered times and no names", async (t) => {
  const { homeView, menu } =
    await import("../supabase/functions/slack/views.js");
  t.mock.timers.enable({
    apis: ["Date"],
    now: Date.parse("2042-05-04T12:00:00Z"),
  });
  const id = () => crypto.randomUUID();
  const today = "2042-05-04";
  const meeting = (start, end) => ({
    id: id(),
    version: id(),
    start: today + "T" + start + ":00Z",
    end: today + "T" + end + ":00Z",
  });
  const people = [
    {
      id: id(),
      name: "Maya Chen",
      meetings: [meeting("09:00", "09:30"), meeting("15:00", "15:30")],
      commitments: [
        {
          id: id(),
          text: "Ship the hand-off guide",
          owner: "Me",
          date: "2000-01-01",
        },
      ],
    },
  ];
  const records = {
    manager: true,
    exec: false,
    scheduled: true,
    people,
    signals: [],
    connections: [],
    flows: [],
  };
  const data = {
    today,
    revision: 1,
    preferences: { zone: "UTC", version: id() },
    overdue: 1,
    open: 1,
    upcoming: 2,
    unread: 0,
  };
  const s = {
    link: id(),
    origin: "https://dashboard.example.test",
    performance: async () => records,
    calendarLink: async () => null,
    dashboardLink: async () => "https://dashboard.example.test/#x",
    read: async () => ({ revision: 1 }),
  };
  const view = await homeView(s, data);
  const body = JSON.stringify(view);
  assert.equal(view.type, "home");
  assert.equal(view.blocks[0].type, "header");
  assert.equal(view.blocks[0].text.text, "Good afternoon.");
  assert.match(
    body,
    /1 follow-up needs you today.*Sunday 4 May.*Do this next.*Today’s 1:1s.*`01`   09:00–09:30   🟠 Needs an outcome.*`02`   15:00–15:30   🔵 Scheduled.*What’s slipping.*1 overdue follow-up.*1 1:1 without an outcome.*View privately.*Prep a 1:1.*Rehearse feedback.*Notes → follow-ups.*Only you can see this/,
  );
  assert.doesNotMatch(body, /Maya Chen|hand-off guide/);
  for (const v of [view, menu(s, data, true), menu(s, data)]) {
    const elements = v.blocks.flatMap((b) => [
      ...(b.elements || []),
      ...(b.accessory ? [b.accessory] : []),
    ]);
    assert.equal(elements.filter((e) => e.style === "primary").length, 1);
    assert.ok(v.blocks.length <= (v.type === "home" ? 100 : 50));
    for (const b of v.blocks) {
      if (b.type === "header") assert.ok(b.text.text.length <= 150);
      if (b.type === "actions") assert.ok(b.elements.length <= 25);
    }
    for (const e of elements)
      if (e.type === "button") assert.ok(e.text.text.length <= 75);
  }
  const rows = view.blocks.filter((b) => b.text?.type === "mrkdwn");
  assert.deepEqual(
    rows.map((b) => b.accessory.action_id),
    ["flow_capture", "flow_prep"],
  );
});
