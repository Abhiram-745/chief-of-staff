// Only intercepted browser requests. No Supabase project or Slack account needed.
import { fixtureDatabase } from "../tests/fixture.js";
import { chromium } from "playwright-core";
import { build } from "vite";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { slackHandler } from "../supabase/functions/slack/handler.js";
import { readFileSync } from "node:fs";
const api = "https://yqbpriwuamhopfjpanst.supabase.co";
const origin = "http://127.0.0.1:5199";
const headers = Object.fromEntries(
  JSON.parse(readFileSync("vercel.json")).headers[0].headers.map((h) => [
    h.key,
    h.value,
  ]),
);
const bundle = await build({
  configFile: false,
  envFile: false,
  envPrefix: "CHIEF_SMOKE_PUBLIC_",
  define: {
    "import.meta.env.VITE_SUPABASE_URL": JSON.stringify(api),
    "import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY": JSON.stringify(
      "sb_publishable_fixture",
    ),
  },
  build: { write: false },
  logLevel: "error",
});
const assets = new Map(
  bundle.output.map((f) => ["/" + f.fileName, f.code ?? f.source]),
);
for (const name of [
  "grain.svg",
  "0.jpg",
  "1.jpg",
  "2.jpg",
  "3.jpg",
  "4.jpg",
  "5.jpg",
  ...[
    "chat",
    "clock",
    "company",
    "document",
    "flag",
    "home",
    "kanban",
    "library",
    "settings",
  ].map((name) => name + "-v1.webp"),
]) {
  assets.set("/" + name, readFileSync("public/" + name));
}
const inbox = [],
  seen = new Set();
const secret = crypto.randomUUID();
const signed = slackHandler(
  { app: "A1", secret },
  {
    route: async () => ({
      command: async (id, actor, op, excerpt) => {
        if (seen.has(id)) return null;
        assert.equal(op, "save");
        seen.add(id);
        inbox.push({ id, excerpt });
        return true;
      },
      claim: async () => true,
      call: async () => {},
      background() {},
    }),
  },
);
for (const [id, text] of [
  ["E1", "Private DM"],
  ["E2", "save: Waiting on design"],
  ["E2", "save: Waiting on design"],
]) {
  const body = JSON.stringify({
    event_id: id,
    type: "event_callback",
    team_id: "T1",
    api_app_id: "A1",
    event: {
      type: "message",
      user: "U1",
      channel_type: "im",
      channel: "D1",
      text,
    },
  });
  const ts = String(Math.floor(Date.now() / 1000));
  const signature = createHmac("sha256", secret)
    .update("v0:" + ts + ":" + body)
    .digest("hex");
  const res = await signed(
    new Request(origin, {
      method: "POST",
      body,
      headers: {
        "content-type": "application/json",
        "x-slack-signature": "v0=" + signature,
        "x-slack-request-timestamp": ts,
      },
    }),
  );
  assert.equal(res.status, 200);
}
assert.deepEqual(inbox, [{ id: "E2", excerpt: "Waiting on design" }]);
const db = await fixtureDatabase();
const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH || "/usr/bin/chromium",
});
try {
  for (const width of [1280, 360]) {
    const context = await browser.newContext({
      viewport: { width, height: 850 },
      serviceWorkers: "block",
    });
    const page = await context.newPage();
    page.setDefaultTimeout(10000);
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.name));
    const user = { id: crypto.randomUUID(), email: "manager@example.org" };
    // Route actual browser snapshots through the migrated PostgreSQL RPC.
    await db.exec(
      "reset role; select set_config('request.jwt.claim.sub',(select id::text from auth.users order by email limit 1),false); set role authenticated",
    );
    const company = (
      await db.query("select join_company('Morgan','Smoke') as id")
    ).rows[0].id;
    const owner = width === 1280;
    const space = {
      company_id: company,
      manager_id: user.id,
      display_name: "Morgan",
      companies: {
        name: "Fixture",
        owner_id: owner ? user.id : crypto.randomUUID(),
      },
      dashboard: {
        people: [
          { id: 0, name: "Chris", role: "Designer", goal: "Ship", update: "" },
        ],
        tasks: [],
        meetings: [],
      },
      revision: 0,
    };
    let installed = true;
    let pending = [
      { recipient: "invitee@example.org", expires: "2026-12-20T00:00:00Z" },
    ];
    let verified = false,
      assured = false;
    const factor = {
      factor_type: "totp",
      id: crypto.randomUUID(),
      status: "verified",
    };
    const session = () => ({
      access_token: "fixture",
      refresh_token: "fixture",
      expires_in: 3600,
      token_type: "bearer",
      user,
    });
    let workspaceReads = 0,
      revoked = false;
    const colleague = {
      member: crypto.randomUUID(),
      display_name: "Lee",
      paused: false,
    };
    await page.route("**/*", async (route) => {
      const request = route.request();
      const url = new URL(request.url());
      const path = url.pathname;
      if (url.origin === origin) {
        const body = assets.get(path === "/" ? "/index.html" : path);
        if (!body) return route.fulfill({ status: 404 });
        return route.fulfill({
          headers,
          body: typeof body === "string" ? body : Buffer.from(body),
          contentType:
            path === "/"
              ? "text/html"
              : path.endsWith(".css")
                ? "text/css"
                : path.endsWith(".js")
                  ? "application/javascript"
                  : path.endsWith(".svg")
                    ? "image/svg+xml"
                    : path.endsWith(".webp")
                      ? "image/webp"
                      : path.endsWith(".jpg")
                        ? "image/jpeg"
                        : "font/woff2",
        });
      }
      const reply = (json) =>
        route.fulfill({
          json,
          headers: { "Access-Control-Allow-Origin": origin },
        });
      if (url.origin === api) {
        switch (path) {
          case "/auth/v1/token":
            return reply(session());
          case "/auth/v1/user":
            return reply({ ...user, factors: verified ? [factor] : [] });
          case "/auth/v1/factors":
            return reply({
              id: factor.id,
              type: "totp",
              totp: { qr_code: '<svg xmlns="http://www.w3.org/2000/svg"/>' },
            });
          case "/auth/v1/factors/" + factor.id + "/challenge":
            return reply({ id: crypto.randomUUID() });
          case "/auth/v1/factors/" + factor.id + "/verify":
            if (request.postDataJSON().code !== "111111")
              return route.fulfill({
                status: 400,
                json: { message: "invalid fixture" },
                headers: { "Access-Control-Allow-Origin": origin },
              });
            verified = assured = true;
            return reply(session());
          case "/rest/v1/rpc/session_ready":
            return reply(!verified || assured);
          case "/rest/v1/rpc/company_access":
            if (owner) return reply([colleague]);
            break;
          case "/rest/v1/rpc/change_access":
            if (owner && request.postDataJSON().member === colleague.member) {
              colleague.paused = request.postDataJSON().paused;
              return reply(true);
            }
            break;
          case "/rest/v1/rpc/pending_invites":
            if (owner) return reply(pending);
            break;
          case "/rest/v1/rpc/cancel_invite":
            if (
              owner &&
              request.postDataJSON().recipient === pending[0]?.recipient
            ) {
              pending = [];
              return reply(true);
            }
            break;
          case "/rest/v1/manager_spaces":
            workspaceReads++;
            return reply(revoked ? [] : [space]);
          case "/rest/v1/slack_links":
            return reply(installed ? [{ actor: "U1" }] : []);
          case "/rest/v1/slack_inbox":
            return reply(inbox);
          case "/rest/v1/rpc/install_status":
            return reply(installed ? { team: "T1", revoking: false } : null);
          case "/rest/v1/rpc/admin_activity":
            if (owner)
              return reply([
                { kind: "connected", occurred_at: new Date().toISOString() },
              ]);
            break;
          case "/functions/v1/slack/admin":
            if (owner && request.postDataJSON().action === "disconnect") {
              installed = false;
              return reply({ disconnected: true });
            }
            break;
          case "/rest/v1/rpc/save_dashboard": {
            const { target, expected, payload } = request.postDataJSON();
            if (target !== company || expected !== space.revision) break;
            try {
              await db.query("select save_dashboard($1,$2,$3)", [
                target,
                expected,
                payload,
              ]);
              const {
                rows: [stored],
              } = await db.query(
                "select dashboard,revision from manager_spaces where company_id=$1",
                [target],
              );
              space.dashboard = stored.dashboard;
              space.revision = Number(stored.revision);
              return reply(space.revision);
            } catch (e) {
              errors.push("Dashboard save failed");
              return route.fulfill({
                status: 400,
                json: { message: "Save failed" },
              });
            }
          }
        }
      }
      errors.push("Unexpected request");
      return route.abort();
    });
    await page.addInitScript(() =>
      Object.defineProperty(navigator, "clipboard", {
        value: {
          writeText: async (value) => {
            window.copied = value;
          },
        },
      }),
    );
    const button = (name) => page.getByRole("button", { name, exact: true });
    const click = (name) => button(name).click();
    const ready = () => page.waitForSelector(".app:not([inert])");
    await page.goto(origin);
    await page.locator("[name=email]").fill(user.email);
    await page.locator("[name=password]").fill("fictional");
    await click("Sign in");
    const composer = page.getByLabel(
      "Search your workspace or write an update",
    );
    await composer.fill("Chris");
    await composer.press("Enter");
    const result = page.locator(".answers .row");
    await result.click();
    await page.getByText("No update saved.").waitFor();
    await click("Close");
    await composer.fill("Draft until confirmed");
    await click("Log update");
    await result.click();
    assert.equal(
      await page.locator("[name=update]").inputValue(),
      "Draft until confirmed",
    );
    await click("Close");
    assert.equal(space.revision, 0);
    assert.equal(space.dashboard.people[0].update, "");
    await click("Slack inbox");
    await page.getByText("Waiting on design", { exact: true }).waitFor();
    assert.equal(await button("Disconnect workspace").count(), owner ? 1 : 0);
    await page.locator("dialog select").selectOption("0");
    await click("Review update");
    assert.equal(
      await page.locator("[name=update]").inputValue(),
      "Waiting on design",
    );
    await click("Save & prepare brief");
    await page.locator("[name=brief]").fill("Opening draft");
    await click("Record outcome");
    await page.locator("[name=notes]").fill("Manager only");
    await page.locator("[name=text]").fill("Ask for review");
    await page.locator("[name=owner]").selectOption("Report");
    await page.locator("[name=date]").fill("2020-01-01");
    await click("Complete 1:1");
    await ready();
    await page.getByText(/1 overdue/).waitFor();
    await click("What’s overdue?");
    assert.match(await result.innerText(), /Ask for review/);
    await click("Dismiss results");
    await click("Share…");
    assert.ok(await button("Copy selected fields").isDisabled());
    await page.getByLabel("Agreed action").check();
    await page.getByLabel("Owner", { exact: true }).check();
    await click("Copy selected fields");
    assert.equal(
      await page.evaluate(() => window.copied),
      "Action: Ask for review\nOwner: Chris",
    );
    await click("Close");
    await click("Carry forward");
    await click("Move follow-up");
    await ready();
    await page.reload();
    await page.getByText("Tomorrow", { exact: true }).first().waitFor();
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
    await page
      .getByRole("checkbox", { name: "Complete Ask for review" })
      .click();
    await ready();
    assert.equal(space.dashboard.tasks[0].done, true);
    assert.equal(space.dashboard.meetings[0].notes, "Manager only");
    assert.equal(space.dashboard.meetings[0].dateAgreed, "2020-01-01");
    if (owner) {
      await click("Slack inbox");
      page.once("dialog", (dialog) => dialog.accept());
      await click("Disconnect workspace");
      await page.getByText("No workspace connected").waitFor();
      assert.equal(installed, false);
      const revision = space.revision;
      await page.getByText("Try a manual save").click();
      await page.getByLabel("Manual command").fill("ordinary message");
      await click("Preview save");
      await page.getByText(/Start with save:/).waitFor();
      await page.getByLabel("Manual command").fill("save: Private preview");
      await click("Preview save");
      const card = page
        .locator("form.lesson")
        .filter({ hasText: "Private preview" });
      await card.locator("select").selectOption("0");
      await card.getByRole("button", { name: "Review update" }).click();
      assert.equal(
        await page.locator("[name=update]").inputValue(),
        "Private preview",
      );
      await click("Close");
      assert.equal(space.revision, revision);
    }
    const nav = async (name) => {
      if (width < 920 && !(await page.locator("aside").isVisible()))
        await click("Toggle navigation");
      await page
        .locator("aside")
        .getByRole("button", { name, exact: true })
        .click();
    };
    await nav("Security");
    await button("Set up authenticator").waitFor();
    if (owner) {
      page.once("dialog", (d) => d.accept());
      await click("Suspend");
      await button("Restore").waitFor();
      assert.equal(colleague.paused, true);
      page.once("dialog", (d) => d.accept());
      await click("Restore");
      await button("Suspend").waitFor();
      assert.equal(colleague.paused, false);
      page.once("dialog", (d) => d.accept());
      await click("Cancel invite");
      await page.getByText("No outstanding manager invitations.").waitFor();
      assert.equal(pending.length, 0);
    } else assert.equal(await button("Cancel invite").count(), 0);
    await click("Set up authenticator");
    await page.getByLabel("Authenticator code").fill("111111");
    await click("Verify code");
    await page.getByText(/Authenticator enabled/).waitFor();
    const before = workspaceReads;
    assured = false;
    await page.reload();
    await page.getByLabel("Authenticator code").fill("222222");
    await click("Verify code");
    await page.getByText(/Couldn’t verify. Try/).waitFor();
    assert.equal(workspaceReads, before);
    await page.getByLabel("Authenticator code").fill("111111");
    await click("Verify code");
    await ready();
    await click("New 1:1");
    const tomorrow = new Date(Date.now() + 3600000);
    const local = await page.evaluate((ms) => {
      const d = new Date(ms);
      return [
        d.getFullYear() +
          "-" +
          String(d.getMonth() + 1).padStart(2, "0") +
          "-" +
          String(d.getDate()).padStart(2, "0"),
        d.toTimeString().slice(0, 5),
      ];
    }, tomorrow.getTime());
    await page.locator("[name=date]").fill(local[0]);
    await page.locator("[name=start]").fill(local[1]);
    await page.locator("[name=repeat]").selectOption("7");
    await click("Create & prepare");
    await ready();
    await click("Close");
    await nav("Routines");
    const card = page.locator(".routineCard").first();
    await card.locator("summary").click();
    await click("Enable Agent");
    await ready();
    await click("Snooze until tomorrow");
    await ready();
    await page.getByText("Snoozed", { exact: true }).waitFor();
    await click("Resume");
    await ready();
    await click("Pause");
    await ready();
    assert.equal(space.dashboard.routines.prep, "paused");
    await click("Resume");
    await ready();
    await nav("Today");
    await page.getByText("Review 1:1 prep").click();
    await click("Review opening");
    await click("Save draft");
    await ready();
    assert.equal(await page.getByText("Review 1:1 prep").count(), 0);
    await click("Edit draft");
    await click("Record outcome");
    await page.locator("[name=text]").fill("Recurring meeting action");
    await click("Complete 1:1");
    await ready();
    const fresh = space.dashboard.meetings.at(-1);
    assert.equal(fresh.repeat, "7");
    assert.ok(!fresh.notes && !fresh.brief && !fresh.finished);
    await nav("Playbook");
    await click("Give difficult feedback");
    await click("Use example");
    await click("Mark practised");
    await ready();
    await page.locator(".practiceGrid select").selectOption(fresh.id);
    await click("Review in brief");
    await page.getByText(/Check in on open commitments/).waitFor();
    assert.match(
      await page.locator("[name=brief]").inputValue(),
      /moved twice/,
    );
    await click("Save draft");
    await ready();
    assert.deepEqual(space.dashboard.lessons, ["feedback"]);
    await nav("Routines");
    await button("Run now").last().click();
    await page.getByText("Recurring meeting action").waitFor();
    await click("Close");
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
    await card.locator("summary").click();
    await click("Stop & return to Coach");
    await ready();
    assert.equal(space.dashboard.routines.prep, "off");
    await nav("Today");
    assert.ok(
      await page.evaluate(
        () => document.documentElement.scrollWidth <= innerWidth,
      ),
    );
    await composer.fill("Design signed off");
    await composer.press("Control+Enter");
    await result.click();
    await click("Save & prepare brief");
    await ready();
    assert.equal(space.dashboard.people[0].update, "Design signed off");
    assert.equal(space.dashboard.people[0].source, "manual");
    assert.equal(space.dashboard.meetings.at(-1).id, fresh.id);
    await click("Close");
    await page.reload();
    await page
      .locator(".focusCard")
      .getByText(/Design signed off/)
      .waitFor();
    await page
      .locator(".recentWork")
      .getByText("Updated Chris’s context")
      .waitFor();
    revoked = true;
    await page.evaluate(() =>
      document.dispatchEvent(new Event("visibilitychange")),
    );
    await page.getByText("Set up your workspace").waitFor();
    assert.equal(await page.locator(".app").count(), 0);
    assert.deepEqual(errors, []);
    await context.close();
    console.log(width, "workflow passed");
  }
} finally {
  await browser.close();
  await db.close();
}
