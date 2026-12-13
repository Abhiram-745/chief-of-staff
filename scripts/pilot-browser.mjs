// This fixture never opens an external connection. All browser traffic is
// intercepted while offline and goes to real local SQL through the Edge router.
import { chromium } from "playwright-core";
import assert from "node:assert/strict";
import { join } from "node:path";
import { api, browserFixture } from "./browser-fixture.mjs";
import { TEAM, edge, preview } from "../tests/pilot-fixture.js";
import { SCOPES } from "../supabase/functions/_shared/pilot.js";

export function pilotBrowser(f, integrations = true) {
  const { as, rpc, owner, manager, target, app } = f;
  const errors = [];
  let open = 0;
  async function visit(id, width, at, exercise) {
    const serve = await browserFixture(integrations, integrations);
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
        await page.evaluate(() => document.fonts.ready);
        const sizes = await page.evaluate(() =>
          [
            document.documentElement,
            ...document.querySelectorAll("dialog"),
          ].map((el) => el.scrollWidth - el.clientWidth),
        );
        assert.ok(
          sizes.every((x) => x <= 1),
          "Overflow at " + name,
        );
        if (
          process.env.CHIEF_TEST_SHOTS &&
          !(await page.getByLabel(/DM this command/).count())
        )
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
            body:
              "<script>location.replace(" + JSON.stringify(to) + ")</script>",
          });
        try {
          if (!integrations)
            assert.ok(url.origin === api && !path.startsWith("/functions/"));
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
          // No work-provider OAuth, even in the browser harness. A request to
          // any work provider or its Edge connector is a failed smoke test.
          assert.ok(!path.startsWith("/functions/v1/slack/linear"));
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
          if (path === "/rest/v1/slack_links" && req.method() === "DELETE") {
            assert.equal(url.searchParams.get("company_id"), "eq." + target);
            await as(
              id,
              "delete from public.slack_links where company_id=$1",
              target,
            );
            return route.fulfill({
              status: 204,
              headers: { "Access-Control-Allow-Origin": preview },
            });
          }
          if (path === "/rest/v1/slack_links" && req.method() === "GET")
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
            // The local-only SQL adapter owns the source label even when all
            // task details are suppressed because the source went stale.
            if (
              name === "work_today" &&
              f.localTasks &&
              id === manager &&
              value.status !== "disconnected"
            )
              value.fictional = true;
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
      assert.equal(await button("Try the demo").count(), 0);
      await page.locator("[name=email]").fill(account.email);
      await page.locator("[name=password]").fill("fictional");
      await click("Sign in");
      await ready();
      try {
        await exercise({ page, click, button, capture, ready });
      } catch (e) {
        if (
          process.env.CHIEF_TEST_SHOTS &&
          !(await page.getByLabel(/DM this command/).count())
        )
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

  return {
    visit,
    errors,
    get open() {
      return open;
    },
  };
}
