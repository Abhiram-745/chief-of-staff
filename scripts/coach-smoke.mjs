import assert from "node:assert/strict";

// Exercise the compiled dashboard. The caller intercepts all requests and
// serves only local build assets, including the Vercel CSP.
export async function coachSmoke(browser, width, origin, serve) {
  const context = await browser.newContext({
    viewport: { width, height: 850 },
    timezoneId: "Europe/London",
    serviceWorkers: "block",
  });
  try {
    const page = await context.newPage();
    const failures = [];
    page.on("pageerror", (e) => failures.push(e.name));
    await page.route("**/*", (route) => {
      const url = new URL(route.request().url());
      if (url.origin === origin) return serve(route, url.pathname);
      failures.push("Unexpected external request");
      return route.abort();
    });
    page.setDefaultTimeout(7500);
    await page.clock.install({ time: new Date("2026-12-14T09:00:00Z") });
    const button = (name) => page.getByRole("button", { name, exact: true });
    const click = (name) => button(name).click();
    const modal = page.getByRole("dialog");
    const fits = async () =>
      assert.equal(
        await page.evaluate(() =>
          [
            document.documentElement,
            ...document.querySelectorAll("dialog"),
          ].every((el) => el.scrollWidth <= el.clientWidth + 1),
        ),
        true,
      );
    const stored = () =>
      page.evaluate(() =>
        JSON.parse(
          sessionStorage.getItem(
            Object.keys(sessionStorage).find((key) =>
              key.startsWith("private-coach:"),
            ),
          ),
        ),
      );
    await page.goto(origin + "/demo");
    await click("Try the demo");
    await click("Try private coach");
    assert.equal(await stored(), null);
    await click("Enable for this 1:1");
    await modal.getByText("Confirmed · Last 1:1").waitFor();
    assert.equal(await modal.locator("[data-brief]").count(), 1);
    await modal.getByText(/Is missing copy.*\?/).waitFor();
    await fits();
    await modal
      .getByLabel("Practise your opening")
      .fill("Can I help get a reviewer?");
    await click("Rehearse with Maya");
    await modal.getByText(/actually waiting on Design/).waitFor();
    const first = (await stored()).state.brief.id;
    await click("Close");
    await page.reload();
    await click("Try the demo");
    await click("Your 1:1 brief is ready");
    assert.equal((await stored()).state.brief.id, first);
    assert.ok(
      !(await modal.getByLabel("Practise your opening").inputValue()).includes(
        "Can I help get a reviewer?",
      ),
    );
    await click("Finish sample 1:1");
    await click("Use sample notes");
    await click("Propose follow-up");
    await fits();
    assert.equal(await modal.locator("[name=owner]").inputValue(), "Maya");
    assert.equal(
      await modal.locator("[name=when]").inputValue(),
      "2026-12-15T14:00",
    );
    assert.ok(!(await stored()).state.action);
    await click("Close");
    await click("Capture the outcome");
    assert.equal(await modal.getByLabel("Meeting notes").inputValue(), "");
    await modal
      .getByLabel("Meeting notes")
      .fill("Private aside. I will find a reviewer by today at 10:30.");
    await click("Propose follow-up");
    assert.equal(
      await modal.locator("[name=text]").inputValue(),
      "Find a reviewer",
    );
    await modal.locator("[name=text]").fill("Ask Design for a second reviewer");
    await modal.locator("[name=owner]").selectOption("Maya");
    await modal.locator("[name=when]").fill("2026-12-14T10:15");
    await click("Confirm & schedule");
    await modal.getByText("Follow-up confirmed").waitFor();
    const saved = await stored();
    assert.equal(saved.state.action.owner, "Maya");
    assert.equal(saved.state.action.text, "Ask Design for a second reviewer");
    assert.equal(saved.state.action.dueAt, Date.parse("2026-12-14T10:15:00Z"));
    assert.ok(!JSON.stringify(saved).includes("Private aside"));
    if (width < 600) await click("Pause coach");
    await click("Close");
    await page.clock.fastForward(20 * 60000);
    assert.ok(!(await stored()).state.reminder);
    await page.clock.fastForward(6 * 60000);
    if (width < 600) {
      assert.ok(!(await stored()).state.reminder);
      await click("Coach paused");
      await click("Resume coach");
      await click("Close");
    }
    await button("Private reminder").waitFor();
    const reminder = (await stored()).state.reminder;
    await page.clock.fastForward(60000);
    await page.reload();
    await click("Try the demo");
    await click("Private reminder");
    assert.deepEqual((await stored()).state.reminder, reminder);
    await click("Mark done");
    await click("Close");
    await page.clock.fastForward(60000);
    assert.equal(await button("Private reminder").count(), 0);
    await click("Follow-up complete");
    await click("Clear this practice session");
    assert.equal(await stored(), null);
    assert.deepEqual(failures, []);
    console.log(width, "private demo coaching loop passed");
  } finally {
    await context.close();
  }
}
