// Only intercepted browser requests. No Supabase project or Slack account needed.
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
    page.setDefaultTimeout(5000);
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.name));
    const user = { id: crypto.randomUUID(), email: "manager@example.org" };
    const company = crypto.randomUUID();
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
            return reply({
              access_token: "fixture",
              refresh_token: "fixture",
              expires_in: 3600,
              token_type: "bearer",
              user,
            });
          case "/auth/v1/user":
            return reply(user);
          case "/rest/v1/manager_spaces":
            return reply([space]);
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
            space.dashboard = payload;
            return reply(++space.revision);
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
    assert.deepEqual(errors, []);
    await context.close();
    console.log(width, "workflow passed");
  }
} finally {
  await browser.close();
}
