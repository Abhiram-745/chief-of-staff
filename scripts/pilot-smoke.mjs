// Browser + Edge + migrated SQL in a single fixture. All HTTP requests are
// intercepted. No Slack, Supabase Auth or OpenAI credentials are read here.
import { chromium } from "playwright-core";
import assert from "node:assert/strict";
import { join } from "node:path";
import { api, serve } from "./browser-fixture.mjs";
import { edge, pilotFixture, preview, user } from "../tests/pilot-fixture.js";
import { APP, TEAM, SCOPES } from "../supabase/functions/_shared/pilot.js";
import { postgres } from "./postgres-fixture.mjs";
import { once } from "node:events";

const native = process.argv[2] ? await postgres(process.argv[2], true) : null;
const f = await pilotFixture(native).catch(async (e) => {
  await native?.close();
  throw e;
});
const { as, rpc, owner, manager, target, app, view, submit, calls, slash } = f;
const errors = [];
let open = 0;
async function visit(id, width, at, exercise) {
  const browser = await chromium.launch({
    executablePath: process.env.CHROME_PATH || "/usr/bin/chromium",
  });
  open++;
  try {
    const page = await browser.newPage({
      viewport: { width, height: 860 },
      timezoneId: "UTC",
      serviceWorkers: "block",
      offline: true,
    });
    page.setDefaultTimeout(8500);
    if (at) await page.clock.setFixedTime(new Date(at));
    const account = {
      id,
      email: (id === manager ? "2" : "1") + "@example.org",
      factors: [],
    };
    page.on("pageerror", (e) => errors.push(e.name));
    const button = (name) => page.getByRole("button", { name, exact: true });
    const click = (name) => button(name).click();
    const ready = () => page.locator(".app:not([inert])").waitFor();
    const capture = async (name) => {
      const sizes = await page.evaluate(() =>
        [document.documentElement, ...document.querySelectorAll("dialog")].map(
          (el) => el.scrollWidth - el.clientWidth,
        ),
      );
      assert.ok(
        sizes.every((x) => x <= 1),
        "Overflow at " + name,
      );
      if (process.env.CHIEF_TEST_SHOTS)
        await page.screenshot({
          path: join(process.env.CHIEF_TEST_SHOTS, name + ".png"),
        });
    };
    await page.route("**/*", async (route) => {
      const req = route.request();
      const url = new URL(req.url());
      const path = url.pathname;
      if (url.origin === preview) return serve(route, path);
      const reply = (json) =>
        route.fulfill({
          json,
          headers: { "Access-Control-Allow-Origin": preview },
        });
      // Simulate a Slack consent page in the same tab. Scripted navigation
      // keeps every redirect inside Playwright's offline interception.
      const move = (to) =>
        route.fulfill({
          contentType: "text/html",
          body: "<script>location.replace(" + JSON.stringify(to) + ")</script>",
        });
      try {
        if (
          url.origin === "https://slack.com" &&
          path === "/oauth/v2/authorize"
        ) {
          assert.equal(id, owner);
          assert.equal(url.searchParams.get("team"), TEAM);
          assert.equal(url.searchParams.get("scope"), SCOPES.join(","));
          assert.equal(
            url.searchParams.get("redirect_uri"),
            edge + "/callback",
          );
          return move(
            edge +
              "/callback?code=example&state=" +
              url.searchParams.get("state"),
          );
        }
        assert.equal(url.origin, api);
        if (path === "/auth/v1/token")
          return reply({
            user: account,
            access_token: id,
            refresh_token: "fixture",
            expires_in: 3600,
            token_type: "bearer",
          });
        if (path === "/auth/v1/user") return reply(account);
        if (url.href.startsWith(edge + "/")) {
          const res = await app(
            new Request(req.url(), {
              method: req.method(),
              headers: req.headers(),
              body: req.postData(),
            }),
          );
          await f.flush();
          if (path.endsWith("/callback")) {
            assert.equal(res.status, 303);
            return move(res.headers.get("location"));
          }
          return route.fulfill({
            status: res.status,
            headers: Object.fromEntries(res.headers),
            body: await res.text(),
          });
        }
        if (path === "/rest/v1/manager_spaces") {
          return reply(
            await as(
              id,
              "select s.*,jsonb_build_object('name',c.name,'owner_id',c.owner_id) companies from manager_spaces s join companies c on c.id=s.company_id where s.company_id=$1",
              target,
            ),
          );
        }
        if (path === "/rest/v1/slack_links")
          return reply(
            await as(
              id,
              "select actor from public.slack_links where company_id=$1",
              target,
            ),
          );
        if (path === "/rest/v1/slack_inbox")
          return reply(
            await as(
              id,
              "select id,excerpt from public.slack_inbox where company_id=$1",
              target,
            ),
          );
        if (path === "/rest/v1/rpc/admin_activity")
          return reply(
            await as(id, "select * from admin_activity($1)", target),
          );
        if (path.startsWith("/rest/v1/rpc/")) {
          const body = req.postDataJSON();
          assert.equal(body.target, target);
          const name = path.split("/").at(-1);
          const value = await rpc(id, name, body);
          return name === "coach_command"
            ? route.fulfill({
                status: 204,
                headers: { "Access-Control-Allow-Origin": preview },
              })
            : reply(value);
        }
        throw Error("Unexpected request");
      } catch (err) {
        errors.push(path + " " + (err.code || err.name));
        return route.abort();
      }
    });
    await page.goto(preview);
    await page.locator("[name=email]").fill(account.email);
    await page.locator("[name=password]").fill("fictional");
    await click("Sign in");
    await ready();
    try {
      await exercise({ page, click, button, capture, ready });
    } catch (e) {
      if (process.env.CHIEF_TEST_SHOTS)
        await page.screenshot({
          path: join(process.env.CHIEF_TEST_SHOTS, "failed.png"),
        });
      throw e;
    }
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    assert.equal(browser.isConnected(), false);
    open--;
  }
}
const latest = async () =>
  (
    await as(manager, "select dashboard,revision from public.manager_spaces")
  )[0];
const inbox = () => rpc(manager, "coach_inbox", { target });
const edited = "Review the checklist with design";
async function realClock() {
  // Only pg_net is replaced. The disposable server has no TCP listener and
  // sends an in-process notification instead of contacting the London project.
  await native.exec(`
    create schema net;
    create function net.http_post(url text,body jsonb,timeout_milliseconds int)
      returns bigint language plpgsql as $$
    begin
      if url<>'https://yqbpriwuamhopfjpanst.supabase.co/functions/v1/slack/home-sync'
        or body-'ticket'<>'{}'::jsonb then raise exception 'Invalid dispatch'; end if;
      perform pg_notify('local_home',body::text);
      return 1;
    end $$;
    listen local_home;
  `);
  await f.setPreferences({ quiet: false, digest: false });
  const { dashboard, revision } = await latest();
  const item = dashboard.tasks.find((t) => t.id === "task");
  const due = new Date(Math.ceil((Date.now() + 27000) / 60000) * 60000);
  item.date = due.toISOString().slice(0, 10);
  await rpc(manager, "save_dashboard", {
    target,
    expected: revision,
    payload: dashboard,
  });
  const refresh = (payload) =>
    app(
      new Request(edge + "/home-sync", {
        method: "POST",
        body: JSON.stringify(payload),
      }),
    );
  const [queued] = await as(
    null,
    "select chief_private.issue_home(now()) ticket",
  );
  if (queued) assert.equal((await refresh(queued)).status, 204);
  await visit(manager, 1280, null, async ({ page, click }) => {
    await click("Set reminder for " + item.text);
    await page.getByLabel(/Remind me at/).fill(due.toISOString().slice(11, 16));
    await click("Confirm reminder");
    await page.getByText("Private reminder scheduled.").waitFor();
  });
  assert.equal(open, 0);
  assert.ok(
    Date.now() < due.getTime(),
    "Browser must close before the due time",
  );
  const pending = (await inbox()).find((j) => j.source === item.id);
  assert.equal(pending.status, "pending");
  const count = calls.length;
  console.log("Chromium closed. Local pg_cron is due at", due.toISOString());
  const event = once(native, "notification", {
    signal: AbortSignal.timeout(110000),
  });
  await native.query(
    "select cron.schedule('private-coach-inbox','* * * * *','select chief_private.pilot_tick()')",
  );
  const [notice] = await event;
  assert.equal(open, 0);
  assert.equal(notice.channel, "local_home");
  const payload = JSON.parse(notice.payload);
  assert.equal((await refresh(payload)).status, 204);
  assert.equal((await refresh(payload)).status, 403);
  assert.equal(await f.one(null, "chief_private.pilot_tick()"), 0);
  assert.deepEqual(
    calls.slice(count).map((c) => c.method),
    ["views.publish"],
  );
  assert.equal(calls.at(-1).user_id, user);
  assert.match(JSON.stringify(view()), /1 unread/);
  const delivered = (await inbox()).filter(
    (j) => j.source === item.id && j.delivered,
  );
  assert.equal(delivered.length, 1);
  assert.ok(new Date(delivered[0].delivered) >= due);
  await native.query("select cron.unschedule('private-coach-inbox')");
  console.log(
    "Real pg_cron tick delivered once with no browser at",
    delivered[0].delivered,
  );
  await visit(manager, 360, null, async ({ page }) => {
    await page
      .getByText("You have a private reminder", { exact: true })
      .click();
    await page
      .locator('[data-notification="reminder"][data-unread=true]')
      .getByText(item.text, { exact: true })
      .waitFor();
  });
  console.log("Fresh mobile session saw the one unread reminder");
}
try {
  await visit(
    owner,
    1280,
    "2042-05-04T08:45:00Z",
    async ({ page, click, button, capture }) => {
      await click("Slack inbox");
      await button("Add to Slack").waitFor();
      await capture("owner");
      await click("Add to Slack");
      await page.getByText(/Workspace connected\. Link/).waitFor();
      await button("Disconnect workspace").waitFor();
      assert.equal(new URL(page.url()).hash, "");
      assert.equal(
        await page.evaluate(() => sessionStorage.getItem("slackInstall")),
        null,
      );
      await click("Close");
      await click("Playbook");
      await page.getByText("Check coaching quality", { exact: true }).click();
      for (const kind of ["prep", "rehearse", "draft"]) {
        await page.getByLabel("Fictional case").selectOption(kind);
        await click("Compare both models");
        await page.getByText(/Review both answers/).waitFor();
        assert.deepEqual(await page.locator(".pilotLabel").allTextContents(), [
          "gpt-5.4-mini",
          "gpt-5.4",
        ]);
      }
      assert.equal(f.prompts.length, 6);
      console.log(
        "Desktop owner · simulated OAuth callback, approved team and three fixed model comparisons passed",
      );
    },
  );

  await visit(
    manager,
    360,
    "2042-05-04T09:00:00Z",
    async ({ page, click, button, capture }) => {
      await click("Slack inbox");
      await button("Generate link code").waitFor();
      assert.equal(await button("Disconnect workspace").count(), 0);
      assert.equal(await page.locator(".pilotCompare").count(), 0);
      const launch = new URL(
        await page
          .getByRole("link", { name: "Open in Slack" })
          .getAttribute("href"),
      );
      assert.equal(
        launch.origin + launch.pathname,
        "https://slack.com/app_redirect",
      );
      assert.equal(launch.searchParams.get("app"), APP);
      assert.equal(launch.searchParams.get("team"), TEAM);
      await click("Generate link code");
      await f.dm(await page.getByLabel(/DM this command/).inputValue());
      await page.evaluate(() => window.dispatchEvent(new Event("focus")));
      await button("Unlink my account").waitFor();
      await capture("paired");
      await click("Close");
      await click("Toggle navigation");
      await click("Coach inbox");
      await page.getByText("Delivery preferences", { exact: true }).click();
      await page
        .getByRole("combobox", { name: "Time zone", exact: true })
        .selectOption("UTC");
      await page
        .getByRole("combobox", { name: "Playbook technique", exact: true })
        .first()
        .selectOption("feedback");
      await page.getByLabel("Use quiet hours").check();
      await page.getByLabel("Group reminders in a daily digest").check();
      await page.getByLabel("Digest time").fill("15:00");
      await capture("preferences");
      await click("Save preferences");
      await page.getByText("Preferences saved.").waitFor();
      await click("Close");
      await click("Prepare brief");
      const panel = page.locator("dialog");
      await panel.getByRole("button", { name: "Prepare my 1:1" }).click();
      await page.getByText("gpt-5.4-mini", { exact: true }).waitFor();
      await capture("brief");
      await click("Use this opening");
      assert.match(
        await page.locator("[name=brief]").inputValue(),
        /final copy/,
      );
      await page.getByLabel("Deeper coaching with GPT-5.4").check();
      await click("Rehearse feedback");
      await page
        .getByText("Possible reply for practice", { exact: true })
        .waitFor();
      await page.getByText("gpt-5.4", { exact: true }).waitFor();
      await click("Use this opening");
      await click("Record outcome");
      await page
        .locator("[name=notes]")
        .fill("Private note. I will send revised copy by 2042-05-05.");
      await click("Draft follow-up");
      await click("Use in editor");
      assert.equal(
        await page.locator("[name=text]").inputValue(),
        "Send revised copy",
      );
      await page.locator("[name=text]").fill(edited);
      await page.locator("[name=owner]").selectOption("Report");
      await capture("approval");
      assert.equal((await latest()).revision, 1);
      await click("Close");
      assert.equal((await latest()).revision, 1);

      // The actual write comes from a signed Slack modal, while the manager
      // leaves Today open. The dashboard must catch up without reauthentication.
      await slash("notes");
      await f.click("choose_notes", { source: "next" });
      await submit({
        notes: "I will send revised copy by 2042-05-05.",
        depth: "normal",
      });
      assert.equal(view().callback_id, "complete");
      const confirmed = await submit({
        text: edited,
        owner: "Report",
        date: "2042-05-05",
      });
      assert.equal((await confirmed.json()).view.title.text, "Follow-up saved");
      await page.evaluate(() => window.dispatchEvent(new Event("focus")));
      await button("Set reminder for " + edited).waitFor();
      await capture("synced");
      await click("Set reminder for " + edited);
      await page.getByLabel(/Remind me at/).fill("14:00");
      assert.deepEqual(await inbox(), []);
      await click("Confirm reminder");
      await page.getByText("Private reminder scheduled.").waitFor();
      await click("Snooze 15 min");
      await page.getByText(/Snoozed ·/).waitFor();
      await capture("scheduled");
      await slash("inbox");
      assert.match(JSON.stringify(view()), /Snoozed/);
      console.log(
        "Mobile manager · pairing, prep, deeper practice, draft cancellation, Slack save, browser sync and opt-in passed",
      );
    },
  );
  assert.equal(open, 0);
  const due = (instant) =>
    f.one(null, "chief_private.deliver_due($1,$2)", instant, target);
  assert.equal(await due("2042-05-05T14:15:00Z"), 0);
  assert.equal(await due("2042-05-05T15:00:00Z"), 1);
  assert.equal(await due("2042-05-05T15:00:01Z"), 0);
  const [{ ticket }] = await as(
    null,
    "select chief_private.issue_home(now()) ticket",
  );
  const deliver = () =>
    app(
      new Request(edge + "/home-sync", {
        method: "POST",
        body: JSON.stringify({ ticket }),
      }),
    );
  assert.equal((await deliver()).status, 204);
  assert.equal((await deliver()).status, 403);
  assert.equal(calls.at(-1).method, "views.publish");
  assert.equal(calls.at(-1).user_id, user);
  assert.match(JSON.stringify(view()), /1 unread/);
  assert.equal((await inbox()).length, 1);
  console.log(
    "All Chromium processes closed · digest due once, one private App Home publish, replay refused",
  );
  await visit(
    manager,
    1280,
    "2042-05-05T15:01:00Z",
    async ({ page, click, capture, ready }) => {
      await page.getByText("Your daily digest is ready").click();
      await page
        .locator("[data-notification=reminder]")
        .getByText(edited, { exact: true })
        .waitFor();
      await capture("digest");
      await click("Mark read");
      await page
        .getByRole("button", { name: "Mark read" })
        .waitFor({ state: "detached" });
      await click("Close");
      await page.getByRole("checkbox", { name: "Complete " + edited }).click();
      await ready();
      await slash("review");
      const blocks = view().blocks;
      const pos = blocks.findIndex((b) => b.text?.text === edited);
      assert.ok(pos > 0);
      assert.match(blocks[pos + 1].elements[0].text, /Done/);
      assert.equal((await latest()).dashboard.tasks[0].done, true);
      console.log(
        "Fresh desktop session · one reminder, mark read, complete, Slack sees Done",
      );
    },
  );
  if (native) await realClock();
  await f.flush();
} finally {
  await f.db.close();
  if (errors.length) console.error("Fixture errors", errors);
}
