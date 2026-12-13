import test from "node:test";
import assert from "node:assert/strict";
import { workFixture, issue, projectUrl } from "./work-fixture.js";
import {
  projectSelector,
  projectFacts,
} from "../supabase/functions/slack/linear.js";
import { user, TEAM } from "./pilot-fixture.js";

const setup = async (t) => {
  const f = await workFixture();
  t.after(() => f.db.close());
  return f;
};
test("scoped OAuth, one manager card, review, edit, approve, snooze and resolution share one record", async (t) => {
  const f = await setup(t);
  const { provider, rpc, owner, target, manager, outsider, one } = f;
  assert.equal((await f.connect("start")).status, 403);
  const finish = await f.link();
  assert.equal((await f.connect("finish", finish)).status, 403);
  assert.equal(provider.grants, 1);
  assert.equal(provider.checks, 0);
  assert.equal((await f.today()).status, "select");
  await f.choose();
  const { items, status } = await f.today();
  assert.equal(status, "live");
  assert.equal(items.length, 1);
  const item = items[0];
  assert.equal(item.kind, "overdue");
  assert.equal(item.delivery, "sent");
  assert.equal(provider.posts.length, 1);
  assert.equal(provider.posts[0].channel, user);
  assert.match(JSON.stringify(provider.posts[0]), /QA sign-off/);
  assert.match(JSON.stringify(provider.posts[0]), /another open issue/);
  assert.ok(!JSON.stringify(provider.posts).includes("Unselected"));
  assert.deepEqual((await f.today(owner)).items, []);
  await assert.rejects(f.today(outsider));
  await assert.rejects(rpc(manager, "work_request", { target, who: manager }));
  await assert.rejects(f.as(owner, "select * from chief_private.work_sources"));
  const ciphertext = await one(
    null,
    "(select sealed from chief_private.work_sources)",
  );
  assert.ok(
    ciphertext &&
      !ciphertext.includes(provider.access) &&
      !ciphertext.includes(provider.refresh),
  );
  const ticket = await f.trigger();
  assert.equal((await f.dispatch(ticket)).status, 204);
  assert.equal((await f.dispatch(ticket)).status, 403);
  assert.equal(provider.posts.length, 1);
  await f.action("review", item);
  const edit = f.view();
  assert.equal(edit.callback_id, "work_edit");
  const phrase = "What do you need from me before the release?";
  const edited = await f.modal(edit, { wording: { text: { value: phrase } } });
  const review = (await edited.json()).view;
  assert.equal(review.callback_id, "work_approve");
  assert.equal(review.blocks[1].text.text, phrase);
  assert.equal((await f.today()).items[0].draft, phrase);
  const approved = (await (await f.modal(review)).json()).view;
  assert.match(approved.title.text, /approved/i);
  assert.equal((await f.modal(review)).status, 200);
  const saved = (await f.today()).items[0];
  assert.ok(saved.approved);
  await f.action("snooze", saved, "duplicate");
  await f.action("snooze", saved, "duplicate");
  const snoozed = (await f.today()).items[0];
  assert.ok(snoozed.snoozed);
  await f.sync();
  await f.action("resolve", snoozed);
  assert.ok((await f.today()).items[0].resolved);
  await f.sync();
  assert.equal(
    provider.posts.filter((p) => p.method === "chat.postMessage").length,
    1,
  );
  assert.ok(
    provider.posts
      .slice(1)
      .every((p) => p.channel === "DPRIVATE" && p.ts === "111.00001"),
  );
  assert.equal(
    await one(
      null,
      "(select count(*)::int from chief_private.work_events where kind='snooze')",
    ),
    1,
  );
  assert.equal(
    await one(
      null,
      "(select count(*)::int from chief_private.work_events where kind='approve' and approval_hash is not null)",
    ),
    1,
  );
  assert.ok(
    !JSON.stringify(
      await f.as(null, "select * from chief_private.work_events"),
    ).includes(phrase),
  );
});

test("only the selected project; no silent escalation, cross-company pairing or incomplete snapshots", async (t) => {
  const f = await setup(t);
  const {
    provider,
    main,
    manager,
    owner,
    outsider,
    other,
    target,
    one,
    as,
    rpc,
  } = f;
  await f.install();
  await f.pair();
  await f.setPreferences();
  const finish = await f.start();
  assert.equal((await f.connect("finish", finish, owner)).status, 403);
  assert.equal((await f.connect("finish", finish, outsider)).status, 403);
  provider.scope = "read write";
  assert.equal((await f.connect("finish", finish)).status, 502);
  assert.equal(provider.revokes, 2);
  assert.equal((await f.today()).status, "disconnected");
  provider.scope = ["read"];
  const expired = await f.start();
  await as(
    null,
    "update chief_private.work_sources set expires=now()-interval '1 second'",
  );
  assert.equal((await f.connect("finish", expired)).status, 403);
  const replaced = await f.start();
  const valid = await f.start();
  assert.equal((await f.connect("finish", replaced)).status, 403);
  assert.equal((await f.connect("finish", valid)).status, 200);
  for (const url of [
    "https://linear.app.attacker.invalid/a/project/fiction-b5e4d3c2a199",
    "https://evil.invalid",
    "https://linear.app/demo/issue/D-1",
  ]) {
    assert.equal(projectSelector(url), null);
    assert.equal(
      (await f.connect("select", { project: url, alerts: true })).status,
      400,
    );
  }
  const sel = projectSelector(projectUrl);
  assert.throws(() => projectFacts(provider.project, { slugId: "other" }));
  assert.throws(() =>
    projectFacts(
      {
        ...provider.project,
        issues: { pageInfo: { hasNextPage: true }, nodes: [] },
      },
      sel,
    ),
  );
  assert.throws(() =>
    projectFacts(
      {
        ...provider.project,
        issues: {
          pageInfo: { hasNextPage: false },
          nodes: [{ ...main, url: "https://invalid.com/" }],
        },
      },
      sel,
    ),
  );
  assert.equal(provider.checks, 0);
  await f.choose(false);
  assert.equal(provider.posts.length, 0);
  assert.equal((await f.today()).items.length, 1);
  await as(
    null,
    "insert into chief_private.pilot(company,allowed_team) values($1,'TSECOND')",
    other,
  );
  const status = await f.dashboard(outsider, {
    action: "status",
    target: other,
  });
  assert.equal((await status.json()).team, "TSECOND");
  const start = await f.dashboard(outsider, { action: "start", target: other });
  const { url, state } = await start.json();
  assert.equal(new URL(url).origin, "https://connect.composio.dev");
  // The same external Slack team cannot be claimed from a second tenant,
  // even when the second owner completes the real callback and state checks.
  const callback = await f.app(new Request(f.bot.callbackURL()));
  const fields = new URLSearchParams(
    new URL(callback.headers.get("location")).hash.slice(1),
  );
  const rejected = await f.dashboard(outsider, {
    action: "finish",
    target: other,
    state,
    challenge: fields.get("slack_state"),
    code: fields.get("slack_code"),
  });
  assert.equal(rejected.status, 403);
  assert.equal(f.bot.revocations, 1);
  assert.equal(
    await one(null, "(select count(*)::int from chief_private.installs)"),
    1,
  );
  const team2 = await one(
    null,
    "(select allowed_team from chief_private.pilot where company=$1)",
    other,
  );
  assert.equal(team2, "TSECOND");
  assert.equal(
    await rpc("service", "pilot_route", { workspace: team2, sender: user }),
    null,
  );
  assert.deepEqual(
    (await rpc(outsider, "work_today", { target: other })).items,
    [],
  );
  assert.equal(
    await rpc("service", "work_connect", {
      target: other,
      who: manager,
      operation: "disconnect",
    }),
    null,
  );
  assert.equal((await f.today()).items.length, 1);
});

test("quiet hours, opt-out, grouped delivery, cooldown, stale isolation, changed evidence and revocation", async (t) => {
  const f = await setup(t);
  const { provider, main, rpc, as, one, manager, owner, target } = f;
  main.dueDate = null;
  provider.project.blocked.nodes.push({ id: main.id });
  provider.project.issues.nodes.push(
    issue(43, { title: "Review packaging" }),
    issue(44, { dueDate: null, title: "No deadline" }),
  );
  await f.link();
  const now = new Date();
  const offset = (hours) =>
    new Date(now.getTime() + hours * 3600000).toISOString().slice(11, 16);
  await f.setPreferences({ quiet: true, begins: offset(-1), ends: offset(1) });
  await f.choose();
  const item = (await f.today()).items.find((i) => i.kind === "blocked");
  assert.ok(item);
  assert.equal(item.facts.due, null);
  assert.equal(
    (await f.today()).items.find((i) => i.facts.key === "REL-44").kind,
    "upcoming",
  );
  assert.equal(provider.posts.length, 0);
  const window = (time) =>
    one(
      null,
      "chief_private.work_window($1,$2,null,null)",
      {
        zone: "UTC",
        begins: "19:00",
        ends: "08:00",
        quiet: true,
        paused: false,
        digest: false,
      },
      time,
    );
  assert.equal(await window("2042-04-05T19:00Z"), false);
  assert.equal(await window("2042-04-06T07:59Z"), false);
  assert.equal(await window("2042-04-06T08:00Z"), true);
  await f.setPreferences({ quiet: false, paused: true });
  assert.equal(await f.trigger(), null);
  await f.setPreferences({ paused: false });
  await f.connect("alerts", { alerts: false });
  await f.sync();
  assert.equal(provider.posts.length, 0);
  await f.connect("alerts", { alerts: true });
  await f.sync();
  await f.sync();
  assert.equal(provider.posts.length, 1);
  await f.setPreferences({ digest: true, digestAt: "00:00" });
  await as(
    null,
    "update chief_private.work_sources set last_card=now()-interval '6 hours'",
  );
  await f.sync();
  assert.equal(provider.posts.length, 1);
  await f.setPreferences({ digest: false });
  await f.sync();
  assert.equal(provider.posts.length, 2);
  provider.failure = 503;
  await f.sync();
  assert.equal((await f.today()).status, "stale");
  assert.deepEqual((await f.today()).items, []);
  const resolve = () =>
    rpc(manager, "work_review", {
      target,
      operation: "resolve",
      item_id: item.id,
      expected: item.version,
    });
  assert.equal(await resolve(), false);
  provider.failure = null;
  main.title = "Changed commitment";
  await f.sync();
  assert.equal(await resolve(), false);
  assert.equal((await f.today()).status, "live");
  assert.equal(
    (await f.today()).items.find((i) => i.id === item.id).facts.title,
    "Changed commitment",
  );
  const ticket = await f.trigger();
  await rpc(owner, "change_access", { target, member: manager, paused: true });
  assert.equal((await f.dispatch(ticket)).status, 403);
  await assert.rejects(f.today());
  await rpc(owner, "change_access", { target, member: manager, paused: false });
  assert.deepEqual((await f.today()).items, []);
  await f.sync();
  assert.equal(provider.revokes, 2);
  assert.equal((await f.today()).status, "disconnected");
});

test("rate limit retries, ambiguous sends, outage stop, reconnect and Slack disconnect", async (t) => {
  const f = await setup(t);
  const { provider, as, one } = f;
  provider.ttl = 90;
  await f.link();
  provider.limit = true;
  await f.choose();
  assert.equal(provider.grants, 2);
  assert.equal((await f.today()).items[0].delivery, "ready");
  await f.sync();
  assert.equal(provider.posts.length, 1);
  provider.limit = false;
  provider.uncertain = true;
  await as(
    null,
    "update chief_private.work_items set retry_at=now()-interval '1 second'",
  );
  await f.sync();
  assert.equal(provider.posts.length, 1);
  await as(
    null,
    "update chief_private.work_sources set slack_retry_at=now()-interval '1 second'",
  );
  await f.sync();
  assert.equal((await f.today()).items[0].delivery, "unknown");
  assert.equal((await one(null, "chief_private.work_health()")).uncertain, 1);
  await as(null, "update chief_private.work_sources set last_card=null");
  await f.sync();
  assert.equal(provider.posts.length, 2);
  provider.failure = 503;
  for (let i = 0; i < 5; i++) await f.sync();
  assert.equal((await f.today()).status, "stopped");
  assert.equal(await f.trigger(), null);
  assert.equal((await f.connect("retry")).status, 429);
  provider.failure = 401;
  await as(
    null,
    "update chief_private.work_sources set attempted_at=now()-interval '2 minutes'",
  );
  assert.equal((await f.connect("retry")).status, 200);
  await f.flush();
  assert.equal((await f.today()).status, "reconnect");
  assert.equal(
    await one(null, "(select sealed is null from chief_private.work_sources)"),
    true,
  );
  provider.failure = null;
  const consent = await f.start();
  assert.equal((await f.connect("finish", consent)).status, 200);
  await f.choose(false);
  assert.equal((await f.today()).status, "live");
  assert.equal(
    (await f.dashboard(f.owner, { action: "disconnect" })).status,
    200,
  );
  assert.equal((await f.today()).paired, false);
  assert.equal((await f.today()).status, "revoking");
  await f.sync();
  assert.equal(provider.revokes, 2);
  assert.equal((await f.today()).status, "disconnected");
  await f.install();
  await f.pair();
  assert.equal((await f.today()).paired, true);
  assert.equal((await f.today()).status, "disconnected");
});

test("no send through web, stale approval, unpaired recipient or inconclusive staff receipt", async (t) => {
  const f = await setup(t);
  await f.link();
  await f.choose();
  const { rpc, target, manager, owner, provider } = f;
  const item = (await f.today()).items[0];
  assert.equal(
    await rpc(manager, "work_review", {
      target,
      item_id: item.id,
      expected: item.version,
      operation: "send",
      body: "hello",
    }),
    false,
  );
  const code = await rpc(owner, "start_slack_link", { target });
  await f.dm("link " + code, undefined, "UPAIRED");
  // Test-only environment. The HTTP transport is intercepted and cannot reach Slack.
  const link = await f.one(
    null,
    "(select binding from public.slack_links where manager_id=$1)",
    manager,
  );
  const act = (ref, operation, details) =>
    rpc("service", "work_action", {
      target,
      who: manager,
      link,
      receipt: crypto.randomUUID(),
      operation,
      item_id: item.id,
      expected: ref.version,
      details,
    });
  assert.ok(
    (await act(item, "edit", { text: "Hello", recipient: "UOUTSIDE" }))
      .recipientDenied,
  );
  const old = await act(item, "edit", {
    text: "Old message",
    recipient: "UPAIRED",
  });
  const updated = await act(old.item, "edit", {
    text: "Exact text",
    recipient: "UPAIRED",
  });
  assert.ok((await act(old.item, "send", { confirmed: true })).changed);
  assert.equal(await act(updated.item, "send", {}), null);
  const approved = await act(updated.item, "send", { confirmed: true });
  assert.equal(approved.item.draft, "Exact text");
  assert.equal(approved.recipient, "UPAIRED");
  assert.ok((await act(updated.item, "send", { confirmed: true })).changed);
  const finish = (outcome) =>
    rpc("service", "work_sent", {
      item_id: item.id,
      approval: approved.approval,
      outcome,
    });
  assert.equal(await finish("unknown"), true);
  assert.equal(await finish("sent"), false);
  assert.equal((await f.today()).items[0].sent, "unknown");
  assert.equal(provider.posts.length, 1);
});

test("Slack Home opens the current priority, stale review only reloads, web edits patch the original private card", async (t) => {
  const f = await setup(t);
  const { manager, target, rpc, provider, main } = f;
  await f.link();
  await f.choose();
  const initial = (await f.today()).items[0];
  const home = async () => {
    await f.event({ type: "app_home_opened", user, tab: "home" });
    return f.view();
  };
  const view = await home();
  assert.match(JSON.stringify(view), /Review next task/);
  assert.doesNotMatch(
    JSON.stringify(view),
    /QA sign-off|Maya Chen|Private unselected/,
  );
  const button = view.blocks
    .flatMap((b) => b.elements || [])
    .find((b) => b.action_id === "work_review");
  await f.click("work_review", JSON.parse(button.value), view);
  assert.equal(f.view().callback_id, "work_edit");
  const text = "We need to agree a new date, what would help?";
  const save = (operation, ref) =>
    rpc(manager, "work_review", {
      target,
      operation,
      item_id: ref.id,
      expected: ref.version,
      body: text,
    });
  assert.equal(await save("edit", initial), true);
  await f.action("review", initial);
  assert.ok(JSON.stringify(f.view()).includes(text));
  assert.equal(await save("resolve", initial), false);
  await f.sync();
  await f.sync();
  assert.deepEqual(
    provider.posts.map((p) => p.method),
    ["chat.postMessage", "chat.update"],
  );
  assert.equal(provider.posts.at(-1).channel, "DPRIVATE");
  assert.equal(provider.posts.at(-1).ts, "111.00001");
  assert.ok(!JSON.stringify(provider.posts).includes(text));
  main.title = "QA and accessibility sign-off";
  await f.sync();
  assert.match(JSON.stringify(provider.posts.at(-1)), /QA and accessibility/);
  const changed = (await f.today()).items[0];
  assert.equal(changed.draft, null);
  assert.equal(await save("resolve", changed), true);
  await f.sync();
  assert.match(JSON.stringify(provider.posts.at(-1)), /Resolved for you/);
  assert.equal(
    provider.posts.filter((p) => p.method === "chat.postMessage").length,
    1,
  );
  assert.doesNotMatch(JSON.stringify(await home()), /Review next task/);
});

test("signed staff-send fixture pins the recipient and exact wording through edit and explicit approval", async (t) => {
  const f = await setup(t);
  const { owner, rpc, target, provider } = f;
  await f.link();
  await f.choose();
  const link = async () =>
    f.dm(
      "link " + (await rpc(owner, "start_slack_link", { target })),
      undefined,
      "UPAIRED",
    );
  await link();
  const current = async () => (await f.today()).items[0];
  await f.action("review", await current());
  assert.ok(!f.view().blocks.find((b) => b.block_id === "recipient"));
  f.config.SLACK_REVIEWED_SEND_ENABLED = "true";
  await f.action("review", await current());
  const view = f.view();
  assert.equal(
    view.blocks.find((b) => b.block_id === "recipient").element.type,
    "users_select",
  );
  const fields = (value, recipient = "UPAIRED") => ({
    wording: { text: { value } },
    recipient: { choose: { selected_user: recipient } },
  });
  const denied = await (
    await f.modal(view, fields("A private proposal", "UOTHER"))
  ).json();
  assert.ok(denied.errors.recipient);
  const original = (await (await f.modal(view, fields("Let's review."))).json())
    .view;
  assert.equal(original.callback_id, "work_send");
  assert.match(original.blocks[0].text.text, /<@UPAIRED>/);
  assert.equal(original.blocks[1].text.text, "Let's review.");
  await f.click("work_revise", JSON.parse(original.private_metadata), original);
  const revised =
    "What decision would help with QA? Can we agree a time to check back?";
  const latest = (await (await f.modal(f.view(), fields(revised))).json()).view;
  assert.equal(latest.submit.text, "Approve & send");
  assert.equal(latest.blocks[1].text.text, revised);
  await f.modal(original);
  assert.ok(!provider.posts.find((p) => p.channel === "UPAIRED"));
  await f.modal(latest);
  await f.modal(latest);
  const deliveries = provider.posts.filter((p) => p.channel === "UPAIRED");
  assert.equal(deliveries.length, 1);
  const sent = deliveries[0];
  assert.equal(sent.text, revised);
  assert.equal(sent.blocks[0].text.text, revised);
  assert.equal(sent.blocks[0].text.type, "plain_text");
  assert.equal(sent.mrkdwn, false);
  assert.equal(sent.unfurl_links, false);
  assert.ok(!JSON.stringify(sent).includes("QA sign-off"));
  assert.equal((await current()).sent, "sent");
});

test("pause or unpair during a source read invalidates the lease before delivery", async (t) => {
  const f = await setup(t);
  await f.link();
  const read = f.provider.linear;
  let interruption = () => f.setPreferences({ paused: true });
  f.provider.linear = async (...args) => {
    const result = await read(...args);
    if (args[0].endsWith("/graphql")) await interruption();
    return result;
  };
  await f.choose();
  assert.equal(f.provider.posts.length, 0);
  assert.equal(await f.trigger(), null);
  assert.equal(
    await f.one(null, "(select failures from chief_private.work_sources)"),
    0,
  );
  await f.setPreferences({ paused: false });
  interruption = () =>
    f.as(
      f.manager,
      "delete from public.slack_links where company_id=$1",
      f.target,
    );
  await f.sync();
  assert.equal(f.provider.posts.length, 0);
  assert.equal((await f.today()).paired, false);
  assert.equal((await f.today()).items.length, 0);
  assert.equal((await f.today()).status, "revoking");
});
