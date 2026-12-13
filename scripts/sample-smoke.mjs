// Test the actual release bundle and its route fallbacks in offline Chromium.
// No provider client, Auth account, HTTP service or saved draft is needed.
import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { readFileSync, existsSync, readdirSync } from "node:fs";
import { join } from "node:path";
const conf = JSON.parse(readFileSync("vercel.json", "utf8"));
const headers = Object.fromEntries(
  conf.headers[0].headers.map((h) => [h.key, h.value]),
);
assert.ok(
  conf.rewrites.some(
    (row) => row.source === "/(.*)" && row.destination === "/index.html",
  ),
);
for (const file of readdirSync("dist/assets").filter((f) =>
  f.endsWith(".js"),
)) {
  const bundle = readFileSync(join("dist/assets", file), "utf8");
  // Never echo the bundle or matching text, even on a failed assertion.
  const leaked =
    /api\.openai\.com|backend\.composio\.dev|COMPOSIO_API_KEY|COMPOSIO_TODOIST_AUTH_CONFIG_ID|api\.linear\.app|SLACK_SIGNING_SECRET|SLACK_CLIENT_SECRET|OPENAI_API_KEY|SUPABASE_SERVICE_ROLE_KEY|_TOKEN_ENCRYPTION_KEY|SLACK_REVIEWED_SEND_ENABLED|sb_secret_[A-Za-z0-9_-]{12}/.test(
      bundle,
    );
  assert.equal(
    leaked,
    false,
    "Unexpected server-only markers in browser build",
  );
}
const origin = "https://sample.example.test";
const browser = await chromium.launch({
  executablePath: process.env.CHROME_PATH || "/usr/bin/chromium",
});
try {
  for (const width of [1280, 360, 320, 768]) {
    const page = await browser.newPage({
      viewport: { width, height: 860 },
      offline: true,
      serviceWorkers: "block",
      timezoneId: "Europe/London",
    });
    page.setDefaultTimeout(5500);
    const errors = [];
    page.on("pageerror", (e) => errors.push(e.name));
    await page.route("**/*", async (route) => {
      const r = route.request(),
        u = new URL(r.url());
      const path = u.pathname;
      if (
        u.origin !== origin ||
        r.method() !== "GET" ||
        !/^\/(?:sample\/?|icons\/hover\/[\w.-]+|assets\/[\w.-]+|[\w.-]+\.(?:svg|webp))$/.test(
          path,
        )
      ) {
        errors.push(
          "unexpected connection " + (u.origin === origin ? path : "external"),
        );
        return route.abort();
      }
      const file = path.startsWith("/sample")
        ? "dist/index.html"
        : "dist" + path;
      if (!existsSync(file)) {
        errors.push("missing asset");
        return route.abort();
      }
      return route.fulfill({ path: file, headers });
    });
    const button = (name) => page.getByRole("button", { name, exact: true });
    const click = (name) => button(name).click();
    const region = (name) => page.getByRole("region", { name });
    const capture = async (state) => {
      await page.evaluate(() => document.fonts.ready);
      assert.deepEqual(errors, []);
      const overflow = await page.evaluate(() =>
        [
          document.documentElement,
          ...document.querySelectorAll("dialog,.attentionCard,.agendaRow"),
        ].some((el) => el.scrollWidth - el.clientWidth > 1),
      );
      assert.equal(
        overflow,
        false,
        "horizontal overflow at " + width + " · " + state,
      );
      if (process.env.CHIEF_TEST_SHOTS)
        await page.screenshot({
          path: join(
            process.env.CHIEF_TEST_SHOTS,
            "sample-" + state + "-" + width + ".png",
          ),
          fullPage: true,
        });
    };
    const initial = await page.goto(origin + "/sample");
    assert.ok(
      initial
        .headers()
        ["content-security-policy"].includes("frame-ancestors 'none'"),
    );
    assert.equal(initial.headers()["referrer-policy"], "no-referrer");
    assert.equal(initial.headers()["x-frame-options"], "DENY");
    await button("Review draft").waitFor();
    await page
      .getByText("Fictional project", { exact: true })
      .first()
      .waitFor();
    const body = await page.locator("body").innerText();
    assert.doesNotMatch(
      body,
      /Linear|sign in|connect slack|live AI|send message/i,
    );
    assert.deepEqual(
      await page
        .getByRole("region")
        .evaluateAll((nodes) => nodes.map((n) => n.getAttribute("aria-label"))),
      ["Needs attention", "Upcoming", "Done"],
    );
    await region("Needs attention")
      .getByRole("heading", { name: "QA sign-off", exact: true })
      .waitFor();
    await capture("today");
    await click("View sample evidence for REL-42");
    await page
      .getByRole("dialog")
      .getByText(/release checklist/)
      .waitFor();
    await capture("evidence");
    await page.keyboard.press("Escape");
    await page.waitForFunction(
      () =>
        document.activeElement?.getAttribute("aria-label") ===
        "View sample evidence for REL-42",
    );
    await button("Review draft").focus();
    await page.keyboard.press("Enter");
    const draft = page.getByRole("textbox", {
      name: "Private draft",
      exact: true,
    });
    await draft.waitFor();
    assert.ok(
      await page.evaluate(() => !!document.activeElement.closest("dialog")),
    );
    const suggested = await draft.inputValue();
    assert.match(suggested, /decision or support/);
    await capture("review");
    await draft.fill("   ");
    assert.ok(await button("Save draft").isDisabled());
    const text = "Would a second reviewer help? Can we check back tomorrow?";
    await draft.fill(text);
    await click("Save draft");
    await page.waitForFunction(() => !document.querySelector("dialog"));
    await click("Review draft");
    assert.equal(await draft.inputValue(), text);
    await click("Snooze 24h");
    await region("Upcoming")
      .getByText(/Snoozed until/)
      .waitFor();
    assert.equal(await button("Review draft").count(), 0);
    await page.waitForFunction(() => document.activeElement?.tagName === "H1");
    await capture("snoozed");
    await page.getByLabel("Fictional project").selectOption("launch");
    await region("Needs attention")
      .getByText("Overdue", { exact: true })
      .waitFor();
    await click("Review draft");
    assert.notEqual(await draft.inputValue(), text);
    await click("Mark resolved");
    await region("Done").getByText("Approve the welcome copy").waitFor();
    await capture("resolved");
    await click("Reset");
    await region("Needs attention")
      .getByText("Overdue", { exact: true })
      .waitFor();
    await page.reload();
    await click("Review draft");
    assert.equal(await draft.inputValue(), suggested);
    assert.deepEqual(
      await page.evaluate(() => [localStorage.length, sessionStorage.length]),
      [0, 0],
    );
    assert.deepEqual(errors, []);
    await page.close();
    console.log(
      width,
      "· fictional task evidence, review, edit, snooze, resolution, focus, reload, no provider or storage",
    );
  }
} finally {
  await browser.close();
}
