// Chromium runs fully offline. Real client, Edge handlers, HMAC verification,
// SQL/RLS and worker logic with fictional provider, Auth and Slack responses.
import assert from "node:assert/strict";
import { pilotBrowser } from "./pilot-browser.mjs";
import { postgres } from "./postgres-fixture.mjs";
import { closedTick } from "./work-clock.mjs";
import { todoistFixture, projectUrl } from "../tests/todoist-fixture.js";
import { user } from "../tests/pilot-fixture.js";

const native = process.argv[2] ? await postgres(process.argv[2], true) : null;
const f = await todoistFixture(native, { OPENAI_DAILY_BUDGET_CENTS: "" }).catch(
  async (e) => {
    await native?.close();
    throw e;
  },
);
const { manager, owner, provider, main, as } = f;
const browser = pilotBrowser(f);
const { visit } = browser;
const update = (page) =>
  page.evaluate(() => window.dispatchEvent(new Event("focus")));
const current = async () => (await f.today()).items[0];
const days = (n) =>
  new Date(Date.now() + 86400000 * n).toISOString().slice(0, 10);
try {
  const data = structuredClone(f.data);
  data.meetings[0].date = days(1);
  data.meetings[1].date = days(-4);
  data.meetings[1].dateAgreed = data.tasks[0].date = days(3);
  await f.rpc(manager, "save_dashboard", {
    target: f.target,
    expected: 1,
    payload: data,
  });
  main.labels = [];
  main.due.date = days(4);
  await visit(owner, 1280, null, async ({ page, click, button, capture }) => {
    await click("Get started");
    await button("Add to Slack").waitFor();
    await capture("task-install");
    await click("Add to Slack");
    await page.getByText(/Workspace connected\. Link/).waitFor();
    await button("Disconnect workspace").waitFor();
    assert.equal(await button("Connect Todoist").count(), 0);
    assert.equal(new URL(page.url()).hash, "");
  });
  await visit(manager, 360, null, async ({ page, click, button, capture }) => {
    await click("Continue setup");
    await button("Generate link code").waitFor();
    await capture("task-pair");
    await click("Generate link code");
    await f.dm(await page.getByLabel(/DM this command/).inputValue());
    await update(page);
    await button("Connect Todoist").waitFor();
    assert.equal(await button("Disconnect workspace").count(), 0);
    assert.equal(
      await page
        .getByText(/Linear|Try the demo|Explore a fictional project/)
        .count(),
      0,
    );
    await capture("task-consent");
    await click("Connect Todoist");
    await page.getByText(/Todoist connected\. Choose/).waitFor();
    assert.equal(
      await page.evaluate(() => sessionStorage.getItem("todoistInstall")),
      null,
    );
    assert.equal(new URL(page.url()).hash, "");
    const input = page.getByLabel("Todoist project link or ID");
    await input.fill("https://example.test/project/not-todoist");
    await click("Check this project");
    await page
      .getByRole("alert")
      .getByText(/Paste a project link/)
      .or(page.getByText(/Paste a project link/))
      .waitFor();
    assert.equal(provider.reads.length, 0);
    await input.fill(projectUrl);
    const cards = page.getByLabel(/Send me a private Slack card/);
    assert.equal(await cards.isChecked(), false);
    await cards.check();
    await page.getByLabel("Deadline time zone").selectOption("UTC");
    await capture("task-project");
    await click("Check this project");
    await button("View Today").waitFor();
    await capture("task-connected");
    await click("View Today");
    const row = page
      .getByRole("region", { name: "Upcoming" })
      .getByText(main.content);
    await row.waitFor();
    assert.equal((await current()).kind, "upcoming");
    assert.equal(provider.posts.length, 0);
    await capture("task-upcoming");
  });
  console.log(
    "Offline mobile · simulated owner install, signed manager pairing, read-only consent, project validation and explicit opt-in",
  );
  assert.equal(browser.open, 0);
  main.labels = ["blocked"];
  const job = await closedTick(f, browser, native);
  assert.equal((await f.dispatch(job.ticket)).status, 403);
  assert.equal(provider.posts.length, 1);
  assert.equal(f.prompts.length, 0);
  const card = provider.posts[0];
  const cardString = JSON.stringify(card);
  for (const snippet of [
    main.content,
    main.due.date,
    "Owner · You",
    "Blocked",
    "Open Todoist",
    "Review / edit draft",
    "Snooze 24h",
    "Mark resolved",
    "Which decision",
  ])
    assert.ok(cardString.includes(snippet), snippet);
  assert.doesNotMatch(cardString, /AI-selected|Private notes/);
  await f.event({ type: "app_home_opened", user, tab: "home" });
  assert.match(JSON.stringify(f.view()), /Review next task/);
  await f.slash("");
  assert.match(JSON.stringify(f.view()), /Review next task/);
  await f.slash("tasks");
  assert.equal(f.view().callback_id, "work_edit");
  console.log(
    "All browsers closed · one simulated private Slack recommendation, two worker attempts, replay denied, Home and /chief agree",
  );
  await visit(manager, 1280, null, async ({ page, button, click, capture }) => {
    const review = button("Review draft");
    await review.waitFor();
    const links = page.getByRole("link", { name: "Open Todoist" });
    assert.equal(
      await links.getAttribute("href"),
      "https://app.todoist.com/app/task/" + main.id,
    );
    assert.deepEqual(
      await page
        .locator(".todaySection")
        .evaluateAll((els) => els.map((e) => e.getAttribute("aria-label"))),
      ["Needs attention", "Upcoming", "Done"],
    );
    await capture("task-attention-desktop");
    await review.focus();
    await page.keyboard.press("Enter");
    await page.getByLabel("Private draft").waitFor();
    assert.ok(
      await page.evaluate(() => !!document.activeElement.closest("dialog")),
    );
    await page.keyboard.press("Escape");
    await page.waitForFunction(() =>
      document.activeElement?.innerText?.includes("Review draft"),
    );
    await f.action("review", await current());
    const draft = "Which decision can I help with before Friday?";
    const response = await f.modal(f.view(), {
      wording: { text: { value: draft } },
    });
    const approve = (await response.json()).view;
    assert.equal(approve.callback_id, "work_approve");
    await f.modal(approve);
    await update(page);
    await page.getByText("Private draft approved").waitFor();
    await click("Review draft");
    assert.equal(await page.getByLabel("Private draft").inputValue(), draft);
    await capture("task-review-desktop");
  });
  await visit(manager, 360, null, async ({ page, button, click, capture }) => {
    await button("Review draft").waitFor();
    await capture("task-attention-mobile");
    await click("Review draft");
    await page
      .getByLabel("Private draft")
      .fill("What would help us unblock QA?");
    await capture("task-review-mobile");
    await click("Save draft");
    await page.getByText("Private draft saved").waitFor();
    await f.action("review", await current());
    assert.ok(
      JSON.stringify(f.view()).includes("What would help us unblock QA?"),
    );
    const item = await current();
    await f.action("snooze", item, "one-receipt");
    await f.action("snooze", item, "one-receipt");
    await update(page);
    await page.getByText(/Snoozed until/).waitFor();
    await capture("task-snoozed");
    await click("Review");
    await click("Mark resolved");
    await page
      .getByRole("region", { name: "Done" })
      .getByText("QA sign-off")
      .waitFor();
    await capture("task-resolved");
    await f.sync();
    await f.sync();
    assert.match(JSON.stringify(provider.posts.at(-1)), /Resolved for you/);
    assert.equal(
      provider.posts.filter((p) => p.method === "chat.postMessage").length,
      1,
    );
    assert.equal(
      f.calls.filter(
        (c) =>
          c.method === "chat.postMessage" &&
          ![user, "DM123"].includes(c.channel),
      ).length,
      0,
    );
    assert.equal((await f.today(owner)).items.length, 0);
    await assert.rejects(f.today(f.outsider));
    provider.project.is_shared = true;
    await f.sync();
    await update(page);
    await page.getByText("Project unavailable", { exact: true }).waitFor();
    assert.equal(await page.getByText(main.content).count(), 0);
    await capture("task-permission");
    await click("Check status");
    page.on("dialog", (d) => d.accept());
    await click("Disconnect Todoist");
    await button("Connect Todoist").waitFor();
    assert.equal(provider.revocations, 1);
    assert.equal((await f.today()).status, "disconnected");
    await capture("task-disconnected");
  });
  console.log(
    "1280 and 360 · keyboard, private Slack draft on web, web edit in Slack, snooze, resolve, isolation, shared-project rejection and disconnect passed",
  );
} finally {
  await f.db.close();
}
