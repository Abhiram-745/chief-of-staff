import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { api, origin, browserFixture } from "./browser-fixture.mjs";
import {
  fixtureInbox,
  briefAt,
  reminderAt,
  prep,
} from "../tests/inbox-fixture.js";
const serve = await browserFixture();

// Test through Supabase JS and the built UI. Only the HTTP transport and
// Auth tokens are simulated. Every inbox operation runs the migrated SQL.
export async function closedBrowserSmoke(db, race) {
  const { company, users, login, save, rows, command, tick } =
    await fixtureInbox(db);
  const user = { id: users[0].id, email: "1@example.org" };
  const errors = [];
  let browsers = 0;
  async function visit(width, at, entry, exercise) {
    const browser = await chromium.launch({
      executablePath: process.env.CHROME_PATH || "/usr/bin/chromium",
    });
    browsers++;
    try {
      const page = await browser.newPage({
        viewport: { width, height: 850 },
        timezoneId: "UTC",
        serviceWorkers: "block",
      });
      page.setDefaultTimeout(9000);
      await page.clock.setFixedTime(new Date(at));
      page.on("pageerror", (err) => errors.push(err.name));
      await page.route("**/*", async (route) => {
        const req = route.request();
        const url = new URL(req.url());
        if (url.origin === origin) return serve(route, url.pathname);
        const reply = (json) =>
          route.fulfill({
            json,
            headers: { "Access-Control-Allow-Origin": origin },
          });
        if (url.origin === api) {
          try {
            if (url.pathname === "/auth/v1/token")
              return reply({
                access_token: "fixture",
                refresh_token: "fixture",
                user,
                expires_in: 3600,
                token_type: "bearer",
              });
            if (url.pathname === "/auth/v1/user")
              return reply({ ...user, factors: [] });
            if (url.pathname === "/rest/v1/manager_spaces") {
              const result = await db.query(
                "select s.*,jsonb_build_object('name',c.name,'owner_id',c.owner_id) companies from manager_spaces s join companies c on c.id=s.company_id where s.company_id=$1",
                [company],
              );
              return reply(
                result.rows.map((r) => ({
                  ...r,
                  revision: Number(r.revision),
                })),
              );
            }
            const args = req.postDataJSON();
            assert.equal(args.target, company);
            switch (url.pathname) {
              case "/rest/v1/rpc/pilot_access":
                return reply(false);
              case "/rest/v1/rpc/coach_inbox":
                return reply(await rows(args.target));
              case "/rest/v1/rpc/coach_command":
                await command(
                  args.target,
                  args.job_kind,
                  args.source,
                  args.operation,
                  args.details,
                );
                return route.fulfill({
                  status: 204,
                  headers: { "Access-Control-Allow-Origin": origin },
                });
              case "/rest/v1/rpc/save_dashboard":
                return reply(
                  Number(await save(args.target, args.payload, args.expected)),
                );
            }
          } catch (e) {
            errors.push(e.code || e.name);
            return route.abort();
          }
        }
        errors.push("Unexpected request");
        return route.abort();
      });
      const click = (name) =>
        page.getByRole("button", { name, exact: true }).click();
      const menu = async () => {
        if (width < 920) await click("Toggle navigation");
        await click("Notifications");
        await page.getByRole("button", { name: "Refresh" }).waitFor();
      };
      await page.goto(origin);
      await page.getByText("Workspace owner sign in", { exact: true }).click();
      await page.locator("[name=email]").fill(user.email);
      await page.locator("[name=password]").fill("fictional");
      await click("Sign in");
      if (entry) {
        const banner = page.locator(".coachEntry");
        await banner.getByText(entry, { exact: true }).waitFor();
        assert.doesNotMatch(
          await banner.innerText(),
          /Maya|design review|final copy/,
        );
        await banner.getByRole("button").click();
      } else await menu();
      await exercise(page, click);
      assert.ok(
        await page.evaluate(() =>
          [
            document.documentElement,
            ...document.querySelectorAll("dialog"),
          ].every((el) => el.scrollWidth <= el.clientWidth + 1),
        ),
      );
      assert.deepEqual(errors, []);
    } finally {
      await browser.close();
      assert.equal(browser.isConnected(), false);
      browsers--;
    }
  }
  async function advance(when) {
    assert.equal(browsers, 0);
    await login(0);
    assert.equal(await tick(new Date(Date.parse(when) - 1).toISOString()), 0);
    if (race) await race(when);
    else assert.equal(await tick(when), 1);
    assert.equal(await tick(when), 0);
    assert.equal(
      (await rows(company)).filter((r) => r.delivered && !r.opened).length,
      1,
    );
    console.log(
      "No Chromium process open · one unread notification after tick and retry at",
      when,
    );
  }
  await visit(1280, "2042-05-04T09:00Z", null, async (page, click) => {
    await page.getByText("Schedule a private brief", { exact: true }).click();
    assert.equal(
      await page.getByLabel("Confirmed prior commitment").inputValue(),
      prep.commitment,
    );
    await page.getByLabel("Open question").fill("Missing a question mark");
    assert.deepEqual(await rows(company), []);
    await page.getByRole("checkbox", { name: /I confirm/ }).check();
    await click("Enable private brief");
    assert.equal(await page.locator("textarea:invalid").count(), 1);
    assert.deepEqual(await rows(company), []);
    await page.getByLabel("Open question").fill(prep.question);
    await click("Enable private brief");
    await page.getByText("Private brief scheduled.").waitFor();
    await page.getByText(/pending ·/).waitFor();
  });
  await advance(briefAt);
  await visit(
    360,
    "2042-05-04T09:31Z",
    "Your 1:1 brief is ready",
    async (page, click) => {
      const message = page.locator('[data-notification="brief"]');
      await message.getByText(prep.question).waitFor();
      assert.equal(await page.locator("[data-notification]").count(), 1);
      assert.doesNotMatch(await message.innerText(), /Private unselected/);
      await click("Mark read");
      await page
        .getByRole("button", { name: "Mark read" })
        .waitFor({ state: "detached" });
      await click("Open 1:1");
      assert.match(
        await page.locator("[name=brief]").inputValue(),
        /final copy/,
      );
      await page.clock.setFixedTime(new Date("2042-05-04T10:31Z"));
      await click("Record outcome");
      await page.locator("[name=notes]").fill("Unselected private recap");
      await page.locator("[name=text]").fill("Confirm the design review");
      await page.locator("[name=owner]").selectOption("Report");
      await page.locator("[name=date]").fill("2042-05-05");
      await click("Complete 1:1");
      await page.waitForSelector(".app:not([inert])");
      assert.equal(await page.locator(".coachEntry").count(), 0);
      await click("Set reminder for Confirm the design review");
      assert.match(
        await page.locator(".inboxSetup[open] form").innerText(),
        /Confirm the design review/,
      );
      await page.getByLabel(/Remind me at/).fill("14:00");
      assert.equal((await rows(company)).length, 1);
      await click("Confirm reminder");
      await page.getByText("Private reminder scheduled.").waitFor();
      await page.getByText(/pending ·/).waitFor();
      await click("Pause");
      await page.getByText(/paused ·/).waitFor();
      await click("Resume");
      await page.getByText(/pending ·/).waitFor();
      // Cancel the other fictional follow-up while leaving the agreed one live.
      await page.getByText("Schedule a reminder", { exact: true }).click();
      await page.getByLabel(/Remind me at/).fill("13:00");
      await click("Confirm reminder");
      const other = page
        .locator(".inboxSchedule")
        .filter({ hasText: prep.commitment });
      page.once("dialog", (d) => d.accept());
      await other.getByText("Cancel schedule").click();
      await other.getByText(/cancelled ·/).waitFor();
    },
  );
  await advance(reminderAt);
  await visit(
    1280,
    "2042-05-05T14:01Z",
    "You have a private reminder",
    async (page, click) => {
      const reminder = page.locator('[data-notification="reminder"]');
      await reminder
        .getByText("Confirm the design review", { exact: true })
        .waitFor();
      assert.equal(await reminder.count(), 1);
      assert.match(await reminder.innerText(), /Owner · Maya Chen/);
      assert.doesNotMatch(await reminder.innerText(), /private recap/);
      await click("Refresh");
      await click("Mark read");
      await page
        .getByRole("button", { name: "Mark read" })
        .waitFor({ state: "detached" });
      assert.equal(
        (await rows(company)).filter((r) => r.delivered && !r.opened).length,
        0,
      );
    },
  );
  console.log(
    "Closed-browser brief, confirmed reminder, cancellation and fresh login passed",
  );
}
