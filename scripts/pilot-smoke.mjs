// Browser + Edge + migrated SQL in a single fixture. All HTTP requests are
// intercepted. No Slack, Supabase Auth or OpenAI credentials are read here.
import { pilotBrowser } from "./pilot-browser.mjs";
import assert from "node:assert/strict";
import {
  TEAM,
  edge,
  pilotFixture,
  preview,
  user,
} from "../tests/pilot-fixture.js";
import { APP } from "../supabase/functions/_shared/pilot.js";
import { postgres } from "./postgres-fixture.mjs";
import { once } from "node:events";
import { readFileSync } from "node:fs";

const native = process.argv[2] ? await postgres(process.argv[2], true) : null;
const f = await pilotFixture(native).catch(async (e) => {
  await native?.close();
  throw e;
});
const { as, rpc, owner, manager, target, app, view, submit, calls, slash } = f;
const session = pilotBrowser(f);
const { visit, errors } = session;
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
  assert.equal(session.open, 0);
  assert.ok(
    Date.now() < due.getTime(),
    "Browser must close before the due time",
  );
  const pending = (await inbox()).find((j) => j.source === item.id);
  assert.equal(pending.status, "pending");
  const count = calls.length;
  console.log("Chromium closed. Local pg_cron is due at", due.toISOString());
  // Match the existing London scheduler first. The in-app notification must
  // arrive even when there is no App Home job, browser or HTTP transport.
  assert.deepEqual((await rpc("service", "pilot_health")).schedules, {
    "private-coach-inbox": true,
  });
  await new Promise((resolve) =>
    setTimeout(resolve, Math.max(0, due.getTime() - Date.now())),
  );
  const readDelivered = async () =>
    (await inbox()).filter((j) => j.source === item.id && j.delivered);
  let first = await readDelivered();
  while (!first.length && Date.now() < due.getTime() + 20000) {
    await new Promise((resolve) => setTimeout(resolve, 350));
    first = await readDelivered();
  }
  assert.equal(session.open, 0);
  assert.equal(first.length, 1);
  assert.ok(new Date(first[0].delivered) >= due);
  assert.equal(calls.length, count);
  assert.equal(await f.one(null, "chief_private.deliver_coach()"), 0);
  console.log("In-app reminder delivered by private-coach-inbox alone");

  // Only this socket-only cluster can satisfy the fake transport check. The
  // actual preflight must reject the missing extension before we substitute it.
  const schedule = readFileSync("supabase/schedules/private_coach.sql", "utf8");
  await native.exec(
    readFileSync("supabase/schedules/transport_preflight.sql", "utf8"),
  );
  await assert.rejects(native.exec(schedule), /scheduler availability/);
  await native.exec(`create or replace function chief_private.net_locked() returns boolean
    language sql set search_path='' as $$ select to_regprocedure('net.http_post(text,jsonb,integer)') is not null
      and current_setting('listen_addresses')='' $$`);
  // Exercise a name collision without running or changing somebody else's
  // schedule. This inert job lives only in the disposable local cluster.
  const other = await native.query(
    "select cron.schedule('chief-private-home','0 0 1 1 *','select 1') as id",
  );
  await assert.rejects(native.exec(schedule), /Review existing schedule/);
  assert.equal(
    (
      await native.query("select command from cron.job where jobid=$1", [
        other.rows[0].id,
      ])
    ).rows[0].command,
    "select 1",
  );
  await native.query("select cron.unschedule($1::bigint)", [other.rows[0].id]);
  const event = once(native, "notification", {
    signal: AbortSignal.timeout(85000),
  });
  await native.exec(schedule);
  await native.exec(schedule);
  const jobs = (
    await native.query(
      "select jobname, command from cron.job where active order by jobname",
    )
  ).rows;
  assert.deepEqual(jobs, [
    {
      jobname: "chief-private-home",
      command: "select chief_private.pilot_tick()",
    },
    {
      jobname: "private-coach-inbox",
      command: "select chief_private.deliver_coach()",
    },
  ]);
  const [notice] = await event;
  assert.equal(session.open, 0);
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
  const delivered = await readDelivered();
  assert.deepEqual(delivered, first, "App Home must not redeliver a reminder");
  await native.query("select cron.unschedule('chief-private-home')");
  assert.deepEqual((await rpc("service", "pilot_health")).schedules, {
    "private-coach-inbox": true,
  });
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
      await click("Connections");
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
      assert.equal(await page.locator(".pilotCompare").count(), 0);
      await page.goto(preview + "/tools/coaching");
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
      await click("Toggle navigation");
      await click("Connections");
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
      await click("Notifications");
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
  assert.equal(session.open, 0);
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
