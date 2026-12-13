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
    /Direct reports.*View privately.*Next 1:1.*Flows.*Connect Google Calendar/,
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
