// Browser, signed Slack actions, Edge handlers and local PostgreSQL in one
// process. The network boundary is replaced. Never use real installations.
import { once } from "node:events";
import assert from "node:assert/strict";
import { pilotBrowser } from "./pilot-browser.mjs";
import { projectUrl, workFixture, issue } from "../tests/work-fixture.js";
import { user, edge } from "../tests/pilot-fixture.js";
import { postgres } from "./postgres-fixture.mjs";

const native = process.argv[2] ? await postgres(process.argv[2], true) : null;
const f = await workFixture(native).catch(async (e) => {
  await native?.close();
  throw e;
});
const browser = pilotBrowser(f);
const { visit } = browser;
const { owner, manager, main, provider, as, one, rpc, target } = f;
const update = (page) =>
  page.evaluate(() => window.dispatchEvent(new Event("focus")));
const today = (delta) =>
  new Date(Date.now() + delta * 86400000).toISOString().slice(0, 10);
const oneItem = async () =>
  (await f.today()).items.find((i) => i.facts.key === main.identifier);
async function closedBrowser() {
  assert.equal(browser.open, 0);
  const health = await rpc("service", "pilot_health");
  assert.equal(health.cron, Boolean(native));
  assert.equal(health.sources, 1);
  assert.equal(health.installs, 1);
  await assert.rejects(rpc(owner, "pilot_health"));
  assert.equal(provider.posts.length, 0);
  const { project } = provider;
  project.issues.nodes.push(
    main,
    issue(45, { title: "Update release notes", dueDate: today(4) }),
    issue(46, {
      title: "Confirm the test environment",
      dueDate: today(-1),
      state: { name: "Done", type: "completed" },
    }),
  );
  project.blocked.nodes = [{ id: main.id }];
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
    await native.query(
      "select cron.schedule('test-project-check','* * * * *','select chief_private.work_tick()')",
    );
    const [notice] = await event;
    assert.equal(notice.channel, "local_work");
    await native.query("select cron.unschedule('test-project-check')");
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
  assert.deepEqual(results.map((r) => r.status).sort(), [204, 403]);
  await f.flush();
  assert.equal(browser.open, 0);
  assert.equal(provider.posts.length, 1);
  assert.equal(provider.posts[0].channel, user);
  assert.equal(provider.posts[0].method, "chat.postMessage");
  const text = JSON.stringify(provider.posts[0].blocks);
  for (const expected of [
    "QA sign-off",
    main.dueDate,
    "Maya Chen",
    "Blocked",
    "View in Linear",
    "Snooze",
    "Mark resolved",
  ])
    assert.ok(text.includes(expected));
  assert.ok(!text.includes("Private unselected"));
  assert.equal((await oneItem()).delivery, "sent");
  assert.equal((await f.dispatch(job.ticket)).status, 403);
  assert.equal(provider.posts.length, 1);
  console.log(
    "Closed browser · two worker attempts, one private card (intercepted Slack), replay refused",
  );
}
try {
  const dashboard = structuredClone(f.data);
  dashboard.meetings[0].date = today(1);
  dashboard.meetings[1].date = today(-6);
  dashboard.meetings[1].dateAgreed = dashboard.tasks[0].date = today(2);
  await rpc(manager, "save_dashboard", {
    target,
    expected: 1,
    payload: dashboard,
  });
  main.dueDate = today(2);
  provider.project.issues.nodes = [];
  await visit(owner, 1280, null, async ({ page, click, button, capture }) => {
    await button("Get started").waitFor();
    await capture("first-run");
    await click("Get started");
    await button("Add to Slack").waitFor();
    await capture("install");
    await click("Add to Slack");
    await page.getByText(/Workspace connected\. Link/).waitFor();
    await button("Generate link code").waitFor();
    assert.equal(new URL(page.url()).hash, "");
    assert.equal(await page.locator(".workTool").count(), 0);
  });
  await visit(manager, 360, null, async ({ page, click, button, capture }) => {
    await click("Toggle navigation");
    await page.waitForFunction(() =>
      Boolean(document.activeElement.closest("aside")),
    );
    await page.keyboard.press("Escape");
    await page.waitForFunction(
      () =>
        document.activeElement.getAttribute("aria-label") ===
        "Toggle navigation",
    );
    await click("Continue setup");
    await button("Generate link code").waitFor();
    assert.equal(await button("Disconnect workspace").count(), 0);
    await capture("pair");
    await click("Generate link code");
    await f.dm(await page.getByLabel(/DM this command/).inputValue());
    await update(page);
    await click("Connect Linear");
    await page.getByText(/Linear connected/).waitFor();
    assert.equal(new URL(page.url()).hash, "");
    assert.equal(
      await page.evaluate(() => sessionStorage.getItem("linearInstall")),
      null,
    );
    const input = page.getByLabel("Linear project link or ID");
    await input.fill(projectUrl);
    const opt = page.getByLabel(/Send me private Slack cards/);
    assert.equal(await opt.isChecked(), false);
    await opt.check();
    await input.focus();
    await capture("project");
    await click("Check this project");
    await button("View Today").waitFor();
    await click("View Today");
    await page.getByText("No issues in this project").waitFor();
    await capture("empty");
  });
  assert.equal(provider.checks, 1);
  await closedBrowser();
  await visit(manager, 1280, null, async ({ page, button, capture }) => {
    const review = button("Review draft");
    await review.waitFor();
    assert.equal(
      await page.getByRole("link", { name: "REL-42" }).getAttribute("href"),
      "https://linear.app/fictional/issue/REL-42",
    );
    await capture("attention-desktop");
    await review.focus();
    await page.keyboard.press("Enter");
    await page.getByLabel("Private draft").waitFor();
    assert.ok(
      await page.evaluate(
        () => document.activeElement.closest("dialog") !== null,
      ),
    );
    await page.keyboard.press("Escape");
    await page.waitForFunction(
      () =>
        document.activeElement?.innerText.includes("Review draft") &&
        document.activeElement.tagName === "BUTTON",
    );
    assert.equal(await page.locator("dialog").count(), 0);
    await f.action("review", await oneItem());
    const edit = f.view();
    assert.equal(edit.callback_id, "work_edit");
    const draft =
      "What is holding up QA sign-off? Can we agree on the next check-in?";
    const reviewView = (
      await (
        await f.modal(edit, { wording: { text: { value: draft } } })
      ).json()
    ).view;
    assert.equal(reviewView.callback_id, "work_approve");
    assert.equal(reviewView.blocks[1].text.text, draft);
    await update(page);
    await page.getByText("Private draft saved").waitFor();
    await f.modal(reviewView);
    await update(page);
    await page.getByText("Private draft approved").waitFor();
    await review.click();
    assert.equal(await page.getByLabel("Private draft").inputValue(), draft);
    await capture("review-desktop");
  });
  await visit(manager, 360, null, async ({ page, click, button, capture }) => {
    await page.getByText("Private draft approved").waitFor();
    await capture("attention-mobile");
    await click("Review draft");
    await capture("review-mobile");
    await page
      .getByLabel("Private draft")
      .fill("Which decision is still open?");
    await click("Save draft");
    await page.getByText("Private draft saved").waitFor();
    await f.action("review", await oneItem());
    assert.ok(
      JSON.stringify(f.view()).includes("Which decision is still open?"),
    );
    const current = await oneItem();
    await f.action("snooze", current, "same-event");
    await f.action("snooze", current, "same-event");
    await update(page);
    await page
      .getByRole("region", { name: "Upcoming" })
      .getByText(/Snoozed until/)
      .waitFor();
    assert.equal(await button("Review draft").count(), 0);
    await capture("snoozed");
    await as(
      null,
      "update chief_private.work_items set snoozed_until=now()-interval '1 minute' where id=$1",
      current.id,
    );
    await as(
      null,
      "update chief_private.work_sources set last_card=now()-interval '25 hours'",
    );
    await f.sync();
    assert.equal(provider.posts.at(-1).method, "chat.update");
    await f.action("resolve", await oneItem());
    await update(page);
    await page
      .getByRole("region", { name: "Done" })
      .getByText("QA sign-off")
      .waitFor();
    await capture("resolved");
    await click("Toggle navigation");
    await click("Notifications");
    await page.getByLabel(/Private Slack cards for/).uncheck();
    await page.waitForFunction(
      () =>
        document.querySelector(".workTool input:enabled")?.checked === false,
    );
    await click("Close");
    assert.equal((await f.today()).alerts, false);
  });
  assert.equal(
    provider.posts.filter((p) => p.method === "chat.postMessage").length,
    1,
  );
  const unavailable = async (status, name, message) => {
    provider.failure = status;
    await f.sync();
    await visit(manager, 360, null, async ({ page, click, capture }) => {
      await page.getByText(message).first().waitFor();
      assert.equal(await page.getByText("QA sign-off").count(), 0);
      await capture(name);
      await click("Check status");
      await page.locator(".workTool").waitFor();
      await capture(name + "-details");
    });
  };
  await unavailable(503, "delayed", "Updates delayed");
  await unavailable(403, "permission", "Project unavailable");
  await as(
    null,
    "update chief_private.work_sources set attempted_at=now()-interval '2 minutes'",
  );
  provider.failure = 401;
  await f.connect("retry");
  await f.flush();
  await visit(manager, 360, null, async ({ page, click, button, capture }) => {
    await click("Check status");
    await button("Reconnect Linear").waitFor();
    await capture("reconnect");
    provider.failure = null;
    await click("Reconnect Linear");
    await page.getByText(/Linear connected/).waitFor();
    page.once("dialog", (d) => d.accept());
    await click("Disconnect Linear");
    await button("Connect Linear").waitFor();
  });
  assert.equal((await f.today()).status, "disconnected");
  assert.equal(provider.revokes, 2);
  assert.deepEqual((await f.today(owner)).items, []);
  console.log(
    "1280 and 360 · guided install, pairing, Linear consent, empty, blocked, keyboard review, draft sync, snooze and resolve, opt-out, delay, permission, reconnect and disconnect passed",
  );
} finally {
  await f.db.close();
  if (browser.errors.length) console.error("Fixture errors", browser.errors);
}
