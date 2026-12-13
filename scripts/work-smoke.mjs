// Browser, signed Slack actions, Edge handlers and local PostgreSQL in one
// process. The network boundary is replaced. Never use real installations.
import { once } from "node:events";
import assert from "node:assert/strict";
import { pilotBrowser } from "./pilot-browser.mjs";
import { signalFixture } from "../tests/signal-fixture.js";
import { user, edge, preview } from "../tests/pilot-fixture.js";
import { postgres } from "./postgres-fixture.mjs";

const native = process.argv[2] ? await postgres(process.argv[2], true) : null;
const f = await signalFixture(native).catch(async (e) => {
  await native?.close();
  throw e;
});
const browser = pilotBrowser(f);
const { visit } = browser;
const { owner, manager, sample, provider, as, one, rpc, target } = f;
const update = (page) =>
  page.evaluate(() => window.dispatchEvent(new Event("focus")));
const today = (delta) =>
  new Date(Date.now() + delta * 86400000).toISOString().slice(0, 10);
const oneItem = async () =>
  (await f.today()).items.find(
    (i) => i.facts.key === sample.items[0].facts.key,
  );
async function closedBrowser() {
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
  assert.deepEqual(results.sort(), [204, 403]);
  await f.flush();
  assert.equal(browser.open, 0);
  assert.equal(provider.posts.length, 1);
  assert.equal(provider.posts[0].channel, user);
  assert.equal(provider.posts[0].method, "chat.postMessage");
  const text = JSON.stringify(provider.posts[0].blocks);
  for (const expected of [
    "QA sign-off",
    sample.items[0].facts.due,
    "Maya Chen",
    "Blocked",
    "Fictional task",
    "Snooze",
    "Mark resolved",
  ])
    assert.ok(text.includes(expected));
  assert.ok(!text.includes("Private unselected"));
  assert.equal((await oneItem()).delivery, "sent");
  assert.equal(await f.dispatch(job.ticket), 403);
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

  // The protected release ships paused. Exercise it with a matching old
  // callback before the separate, enabled Slack fixture gets its own browser.
  const paused = pilotBrowser(f, false);
  await paused.visit(
    owner,
    360,
    null,
    async ({ page, click, button, capture }) => {
      const waiting = page.getByText("Slack setup is pending");
      await waiting.waitFor();
      assert.equal(await button("Get started").count(), 0);
      const state = crypto.randomUUID();
      await page.evaluate(
        ({ state, target, owner }) => {
          sessionStorage.setItem(
            "slackInstall",
            JSON.stringify({
              target,
              owner,
              state,
              expires: Date.now() + 300000,
            }),
          );
        },
        { state, target, owner },
      );
      await page.goto(
        preview + "/today#slack_state=" + state + "&slack_code=fixture",
      );
      await waiting.waitFor();
      assert.equal(new URL(page.url()).hash, "");
      assert.equal(
        await page.evaluate(() => sessionStorage.getItem("slackInstall")),
        null,
      );
      assert.equal(await page.getByRole("dialog").count(), 0);
      await click("Check status");
      await page.getByText(/Installation is paused/).waitFor();
      for (const name of [
        "Generate link code",
        "Add to Slack",
        "Disconnect workspace",
      ])
        assert.equal(await button(name).count(), 0);
      await page.getByRole("link", { name: "Open sample" }).waitFor();
      await page.keyboard.press("Escape");
      const failure = Promise.withResolvers();
      await page.route(
        "**/rest/v1/rpc/work_today",
        async (route) => {
          await failure.promise;
          await route.fulfill({
            status: 403,
            json: { message: "Fictional read unavailable" },
            headers: { "Access-Control-Allow-Origin": preview },
          });
        },
        { times: 1 },
      );
      try {
        const request = page.waitForRequest("**/rest/v1/rpc/work_today");
        await page.reload();
        await request;
        await page.getByText("Checking for updates…").waitFor();
        await capture("loading");
      } finally {
        failure.resolve();
      }
      await page.getByText("Couldn’t check for updates.").waitFor();
      assert.equal(await button("Get started").count(), 0);
      await capture("unavailable");
      await click("Try again");
      await waiting.waitFor();
      assert.equal(await page.getByRole("alert").count(), 0);
    },
  );
  console.log(
    "Paused preview · stale callback discarded, loading, error and recovery without provider traffic",
  );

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
    await button("Unlink my account").waitFor();
    await page.getByText(/Try a blocker/).waitFor();
    assert.equal(await page.getByText(/Linear/).count(), 0);
    assert.equal(
      await page
        .getByRole("link", { name: "Open sample" })
        .getAttribute("href"),
      "/sample",
    );
    await capture("paired");
    await page.getByRole("link", { name: "Open sample" }).click();
    await page
      .getByRole("button", { name: "Review draft", exact: true })
      .waitFor();
    assert.equal(new URL(page.url()).pathname, "/sample");
    assert.equal(await page.getByText("Copy needs approval").count(), 0);
    await page.getByRole("link", { name: "Exit sample" }).click();
    await page.getByRole("button", { name: "Prepare brief" }).waitFor();
    assert.equal(await page.getByText("QA sign-off").count(), 0);
    await f.setPreferences();
    await f.selectSample();
    assert.equal((await f.today()).alerts, false);
    assert.equal(await f.control("alerts", { alerts: true }), true);
    await update(page);
    await page.getByText("No tasks in this project").waitFor();
    await capture("empty");
  });
  assert.equal((await f.today()).alerts, true);
  await closedBrowser();
  await visit(manager, 1280, null, async ({ page, button, capture }) => {
    const review = button("Review draft");
    await review.waitFor();
    await page.getByText("Fictional tasks · Local test only").waitFor();
    assert.equal(await page.getByText(/Linear/).count(), 0);
    await button("View sample evidence for REL-42").click();
    await page
      .getByRole("dialog")
      .getByText(/release checklist/)
      .waitFor();
    await page.keyboard.press("Escape");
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
    assert.equal(await f.control("alerts", { alerts: false }), true);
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
      await page.getByText("Fictional project · local test").waitFor();
      await capture(name + "-details");
    });
  };
  await unavailable("stale", "delayed", "Updates delayed");
  await unavailable("permission", "permission", "Project unavailable");
  await as(
    null,
    "update chief_private.work_sources set attempted_at=now()-interval '2 minutes'",
  );
  provider.failure = "reconnect";
  assert.equal(await f.control("retry"), true);
  await f.sync();
  await visit(manager, 360, null, async ({ page, click, button, capture }) => {
    await page.getByText("Reconnect needed").waitFor();
    assert.equal(await page.getByText("QA sign-off").count(), 0);
    await click("Check status");
    await button("Unlink my account").waitFor();
    await capture("reconnect");
    page.once("dialog", (d) => d.accept());
    await click("Unlink my account");
    await button("Generate link code").waitFor();
  });
  assert.equal((await f.today()).status, "disconnected");
  assert.equal(
    await one(null, "(select count(*)::int from chief_private.work_items)"),
    0,
  );
  assert.equal(
    await one(null, "(select count(*)::int from chief_private.work_sources)"),
    0,
  );
  assert.deepEqual((await f.today(owner)).items, []);
  console.log(
    "1280 and 360 · simulated Slack install, pairing, fictional project, empty, blocked, keyboard review, draft sync, snooze and resolve, opt-out, delay, permission, reconnect and disconnect passed",
  );
} finally {
  await f.db.close();
  if (browser.errors.length) console.error("Fixture errors", browser.errors);
}
