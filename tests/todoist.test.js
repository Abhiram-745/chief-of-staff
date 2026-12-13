import test from "node:test";
import assert from "node:assert/strict";
import {
  todoistFixture,
  task,
  projectId,
  projectUrl,
  consent,
} from "./todoist-fixture.js";
import { edge, user, responseFixture } from "./pilot-fixture.js";
import {
  todoistProject,
  connectLink,
} from "../supabase/functions/_shared/taskLinks.js";
import {
  taskFacts,
  projectInfo,
} from "../supabase/functions/slack/composio.js";

const setup = async (t, config) => {
  const f = await todoistFixture(null, config);
  t.after(() => f.db.close());
  return f;
};
test("Todoist private grant, one manager-only recommendation, exact Slack edit and synchronized review", async (t) => {
  const f = await setup(t);
  const { manager, owner, outsider, rpc, target, provider: p } = f;
  assert.equal((await f.connect("start")).status, 403);
  const finish = await f.link();
  assert.equal((await f.connect("finish", finish)).status, 403);
  assert.equal((await f.today()).status, "select");
  assert.equal(p.reads.length, 0);
  assert.equal(
    (await f.connect("select", { project: projectUrl, alerts: true }, owner))
      .status,
    403,
  );
  assert.equal(
    (await f.connect("select", { project: projectUrl, alerts: true }, outsider))
      .status,
    403,
  );
  assert.equal(
    (await f.connect("select", { project: projectUrl, alerts: "false" }))
      .status,
    400,
  );
  await f.choose();
  const view = await f.today(),
    [item] = view.items;
  assert.equal(view.status, "live");
  assert.equal(view.provider, "todoist");
  assert.equal(view.automatic, false);
  assert.equal(item.kind, "blocked");
  assert.equal(item.coaching, "decision");
  assert.equal(item.delivery, "sent");
  assert.equal(f.prompts.length, 1);
  assert.equal(f.prompts[0].model, "gpt-5.4-mini");
  assert.deepEqual(JSON.parse(f.prompts[0].input), {
    title: f.main.content,
    signal: "blocked",
    agreedDate: f.main.due.date,
    previousDate: null,
  });
  assert.equal(p.posts.length, 1);
  const [card] = p.posts;
  assert.equal(card.channel, user);
  assert.match(JSON.stringify(card), /Which decision/);
  assert.ok(
    JSON.stringify(card).includes(
      "https://app.todoist.com/app/task/" + f.main.id,
    ),
  );
  const ciphertext = await f.one(
    null,
    "(select sealed from chief_private.work_sources)",
  );
  for (const field of [
    p.account.id,
    p.account.user_id,
    p.auth.id,
    p.config.COMPOSIO_API_KEY,
    f.main.description,
  ])
    assert.ok(
      !JSON.stringify([ciphertext, view, p.posts, f.prompts]).includes(field),
    );
  assert.deepEqual((await f.today(owner)).items, []);
  await assert.rejects(f.today(outsider));
  await assert.rejects(
    rpc(owner, "todoist_link", {
      target,
      who: manager,
      operation: "disconnect",
    }),
  );
  await assert.rejects(
    rpc(manager, "todoist_delivery", {
      item_id: item.id,
      expected: item.version,
      attempt_id: null,
      choice: null,
      observed: view.checked,
    }),
  );
  const ticket = await f.trigger();
  const responses = await Promise.all([f.dispatch(ticket), f.dispatch(ticket)]);
  assert.deepEqual(responses.map((r) => r.status).sort(), [204, 403]);
  assert.equal(p.posts.length, 1);
  assert.equal(f.prompts.length, 1);
  await f.action("review", item);
  assert.equal(f.view().callback_id, "work_edit");
  assert.ok(!JSON.stringify(f.view()).includes("users_select"));
  const wording = "Is there one decision I can help with?";
  const edited = await f.modal(f.view(), {
    wording: { text: { value: wording } },
  });
  const confirm = (await edited.json()).view;
  assert.equal(confirm.callback_id, "work_approve");
  assert.equal((await f.today()).items[0].draft, wording);
  await f.modal(confirm);
  const approved = (await f.today()).items[0];
  assert.ok(approved.approved);
  await f.action("snooze", approved);
  const current = (await f.today()).items[0];
  assert.ok(current.snoozed);
  assert.equal((await f.action("resolve", approved)).status, 200);
  assert.equal((await f.today()).items[0].resolved, null);
  await f.action("resolve", current);
  assert.ok((await f.today()).items[0].resolved);
  await f.sync();
  assert.equal(
    p.posts.filter((c) => c.method === "chat.postMessage").length,
    1,
  );
  assert.ok(
    p.posts
      .slice(1)
      .every((c) => c.channel === "DPRIVATE" && c.method === "chat.update"),
  );
});

test("Only trusted consent links, personal Todoist projects and one complete, minimal, deduplicated page are accepted", async () => {
  assert.equal(connectLink(consent), consent);
  for (const raw of [
    "https://example.org/link/ln_safe",
    "https://a@connect.composio.dev/link/ln_safe",
    consent + "?next=bad",
    consent + "#bad",
    consent + "/extra",
  ])
    assert.equal(connectLink(raw), null);
  for (const raw of [
    projectId,
    projectUrl,
    "https://app.todoist.com/app/project/" + projectId,
  ])
    assert.equal(todoistProject(raw), projectId);
  for (const bad of [
    projectUrl + "?id=b",
    "https://todoist.com/not-a-project",
    "https://app.todoist.com/app/task/" + projectId,
    "../" + projectId,
    123,
    "https://app.todoist.com.fake/app/project/" + projectId,
  ])
    assert.equal(todoistProject(bad), null);
  const info = {
    name: "Example",
    id: projectId,
    shared: false,
    inbox_project: false,
    is_archived: false,
  };
  assert.equal(projectInfo(info, projectId).name, "Example");
  for (const attr of [
    { shared: true },
    { is_shared: false, shared: true },
    { is_archived: true },
    { workspace_id: "abc" },
    { inbox_project: true },
    { shared: null },
    { is_link_sharing_enabled: true },
  ])
    assert.throws(() => projectInfo({ ...info, ...attr }, projectId), {
      reason: "permission",
    });
  for (const page of [
    { results: [] },
    { results: [task(), task()], next_cursor: null },
    { results: [task()], next_cursor: "anotherPage" },
    { results: [task({ assignee_id: "other" })], next_cursor: null },
    { results: [task({ project_id: "ineligible" })], next_cursor: null },
    { results: [task({ due: { date: "2027-02-31" } })], next_cursor: null },
  ])
    await assert.rejects(taskFacts(page, projectId));
  const [item] = await taskFacts(
    {
      results: [
        task({
          content: "<@UHIDDEN> Review <https://example.org|item> @here",
          labels: ["not-blocked"],
          deadline: { date: "2042-05-10" },
        }),
      ],
      next_cursor: null,
    },
    projectId,
  );
  assert.doesNotMatch(item.title, /UHIDDEN|@here|example.org/);
  assert.equal(item.blocked, false);
  assert.equal(item.due, "2042-05-10");
  assert.equal(item.owner, "You");
  assert.ok(!Object.hasOwn(item, "description"));
});

test("Private consent requires the same manager, paired team, two halves of a short-lived challenge and a read-only config", async (t) => {
  const f = await setup(t);
  const { provider: p } = f;
  const probe = (headers = {}) =>
    f.app(new Request(edge + "/source-readiness", { method: "POST", headers }));
  const auth = {
    authorization: "Bearer " + f.config.SUPABASE_SERVICE_ROLE_KEY,
  };
  assert.equal((await probe()).status, 403);
  for (const apikey of [
    f.config.SUPABASE_ANON_KEY,
    f.manager,
    crypto.randomUUID(),
  ]) {
    assert.equal((await probe({ apikey })).status, 403);
    assert.equal(
      (await probe({ authorization: "Bearer " + apikey })).status,
      403,
    );
  }
  assert.equal(
    (await probe({ apikey: f.config.SUPABASE_SERVICE_ROLE_KEY })).status,
    200,
  );
  assert.equal(
    (await probe({ ...auth, origin: "https://example.test" })).status,
    403,
  );
  assert.deepEqual(await (await probe(auth)).json(), {
    slackbot: "ready",
    todoist: "ready",
    policy: {
      slackbot: {
        compatible: true,
        revoke: true,
        userScopeControl: true,
        requiresVerificationToken: false,
      },
      todoist: { compatible: true, revoke: true },
    },
  });
  assert.equal((await f.connect("status")).status, 403);
  await f.ready();
  p.auth.credentials.scopes = "data:read,data:read_write";
  assert.deepEqual(await (await f.connect("status")).json(), {
    enabled: false,
    reason: "read_only_config_required",
  });
  assert.equal((await f.connect("start")).status, 503);
  assert.equal(p.callback, null);
  p.auth.credentials.scopes = ["data:read"];
  p.configs.push({ ...p.auth, id: "ac_second" });
  assert.equal(
    (await (await probe(auth)).json()).todoist,
    "read_only_config_required",
  );
  p.configs.pop();
  const finish = await f.start();
  assert.equal(
    (await f.app(new Request(f.callbackURL() + "&status=success"))).status,
    400,
  );
  assert.equal((await f.connect("start")).status, 403);
  assert.equal((await f.connect("finish", finish, f.owner)).status, 403);
  assert.equal(
    (await f.connect("finish", { ...finish, target: f.other })).status,
    403,
  );
  assert.equal(
    (await f.connect("finish", { ...finish, state: crypto.randomUUID() }))
      .status,
    403,
  );
  assert.equal(
    (await f.connect("finish", { ...finish, challenge: crypto.randomUUID() }))
      .status,
    403,
  );
  assert.equal(
    (
      await f.dashboard(
        f.manager,
        { action: "finish", ...finish },
        "/todoist",
        "https://elsewhere.example.test",
      )
    ).status,
    403,
  );
  await f.as(
    null,
    "update chief_private.work_sources set expires=now()-interval '1 second'",
  );
  assert.equal((await f.connect("finish", finish)).status, 403);
  assert.equal((await f.connect("disconnect")).status, 200);
  await f.flush();
  assert.equal(p.revocations, 1);
  assert.equal((await f.today()).status, "disconnected");
  const canceled = await f.start("failed");
  assert.deepEqual(await (await f.connect("finish", canceled)).json(), {
    cancelled: true,
  });
  await f.flush();
  assert.equal((await f.today()).status, "disconnected");
  assert.equal(p.reads.length, 0);
});
test("Scope drift or a different private Composio account cannot grant access or read tasks", async (t) => {
  const f = await setup(t);
  await f.ready();
  const p = f.provider;
  for (const fields of [
    { requested_scopes: ["data:read", "data:delete"] },
    { requested_scopes: [] },
    { experimental: { account_type: "SHARED" } },
    { user_id: "unrelated" },
  ]) {
    const finish = await f.start();
    p.accounts = [{ ...p.account, status: "ACTIVE", ...fields }];
    assert.equal((await f.connect("finish", finish)).status, 403);
    await f.flush();
    assert.ok(["revoking", "disconnected"].includes((await f.today()).status));
    p.accounts = [p.account];
    if ((await f.today()).status === "revoking") await f.sync();
  }
  assert.deepEqual(p.reads, []);
  assert.equal(p.posts.length, 0);
});
test("A moved date triggers once, survives repeated reads and patches a single DM after web review and resolution", async (t) => {
  const f = await setup(t);
  f.main.labels = [];
  await f.link();
  await f.choose();
  const p = f.provider;
  assert.equal((await f.today()).items[0].kind, "upcoming");
  assert.equal(p.posts.length, 0);
  f.main.due.date = "2042-05-09";
  await f.sync();
  await f.sync();
  const slipped = (await f.today()).items[0];
  assert.equal(slipped.kind, "slipped");
  assert.equal(slipped.facts.slippedFrom, "2042-05-05");
  assert.equal(p.posts.length, 1);
  assert.match(JSON.stringify(p.posts), /moved from 2042-05-05 to 2042-05-09/);
  await f.event({ type: "app_home_opened", user, tab: "home" });
  assert.match(JSON.stringify(f.view()), /Review next task/);
  assert.ok(!JSON.stringify(f.view()).includes(f.main.content));
  const write = (operation, item, body) =>
    f.rpc(f.manager, "work_review", {
      target: f.target,
      operation,
      item_id: item.id,
      expected: item.version,
      body,
    });
  assert.equal(await write("edit", slipped, "Does the new date work?"), true);
  await f.sync();
  const saved = (await f.today()).items[0];
  assert.equal(saved.draft, "Does the new date work?");
  assert.equal(await write("resolve", slipped), false);
  assert.equal(await write("resolve", saved), true);
  await f.sync();
  await f.sync();
  assert.deepEqual(
    p.posts.map((c) => c.method),
    ["chat.postMessage", "chat.update", "chat.update"],
  );
  assert.match(JSON.stringify(p.posts.at(-1)), /Resolved for you/);
  p.tasks = [];
  await f.sync();
  assert.equal((await f.today()).items.length, 0);
  assert.equal(p.posts.length, 3);
});
test("Opt-in, local quiet hours, pause, cooldown, provider backoff, unpair and revocation hold for Todoist", async (t) => {
  const f = await setup(t);
  f.main.labels = [];
  f.main.due.date = "2020-01-01";
  await f.link();
  await f.choose(false);
  const p = f.provider;
  assert.equal((await f.today()).items[0].kind, "overdue");
  assert.equal(p.posts.length, 0);
  const offset = (h) =>
    new Date(Date.now() + h * 3600000).toISOString().slice(11, 16);
  await f.setPreferences({ quiet: true, begins: offset(-1), ends: offset(1) });
  await f.connect("alerts", { alerts: true });
  await f.sync();
  assert.equal(p.posts.length, 0);
  assert.equal(f.prompts.length, 0);
  await f.setPreferences({ quiet: false, paused: true });
  assert.equal(await f.trigger(), null);
  await f.setPreferences({ paused: false });
  await f.sync();
  assert.equal(p.posts.length, 1);
  p.tasks.push(task({ id: "6Z8qpd71M9cc" }));
  await f.sync();
  assert.equal(f.prompts.length, 1);
  assert.equal(
    (await f.today()).items.filter((i) => i.delivery === "ready").length,
    1,
  );
  p.fail = 429;
  await f.sync();
  assert.equal((await f.today()).status, "stale");
  assert.deepEqual((await f.today()).items, []);
  assert.equal(await f.trigger(), null);
  assert.equal((await f.connect("retry")).status, 429);
  await f.as(
    null,
    "update chief_private.work_sources set provider_retry_at=now()-interval '1 second'",
  );
  p.fail = null;
  p.project.is_shared = true;
  const before = p.reads.length;
  await f.sync();
  assert.deepEqual(p.reads.slice(before), ["project"]);
  assert.equal((await f.today()).status, "permission");
  assert.deepEqual((await f.today()).items, []);
  await f.as(
    f.manager,
    "delete from public.slack_links where company_id=$1",
    f.target,
  );
  assert.equal((await f.today()).status, "revoking");
  await f.sync();
  assert.equal(p.revocations, 1);
  assert.equal((await f.today()).status, "disconnected");
});
test("An access revocation or private resolution during coaching cancels the prepared card before Slack", async (t) => {
  const f = await setup(t);
  await f.link();
  const p = f.provider;
  let interrupted = false;
  p.response = async (prompt) => {
    const item = (await f.today()).items[0];
    interrupted = await f.rpc(f.manager, "work_review", {
      target: f.target,
      operation: "resolve",
      item_id: item.id,
      expected: item.version,
    });
    return Response.json(responseFixture(prompt.model, { choice: "timing" }));
  };
  await f.choose();
  assert.equal(interrupted, true);
  assert.equal(p.posts.length, 0);
  assert.ok((await f.today()).items[0].resolved);
  await f.as(null, "update chief_private.work_sources set slack_retry_at=null");
  p.tasks = [task({ id: "secondTask" })];
  p.response = async (prompt) => {
    p.account.status = "REVOKED";
    return Response.json(responseFixture(prompt.model, { choice: "timing" }));
  };
  await f.sync();
  const view = await f.today();
  assert.equal(view.status, "reconnect");
  assert.equal(view.alerts, false);
  assert.equal(f.prompts.length, 2);
  assert.deepEqual(view.items, []);
  assert.equal(await f.trigger(), null);
  assert.equal(p.posts.length, 0);
  await f.connect("disconnect");
  await f.flush();
  assert.equal((await f.today()).status, "disconnected");
});
test("No model budget means no call. Rejected cards respect retry-after and ambiguous Slack receipts are never retried", async (t) => {
  const f = await setup(t, {
    OPENAI_DAILY_BUDGET_CENTS: "",
    SLACK_REVIEWED_SEND_ENABLED: "true",
    LINEAR_OAUTH_ENABLED: "true",
  });
  await f.link();
  const p = f.provider;
  p.slackError = 429;
  await f.choose();
  await f.sync();
  assert.equal(f.prompts.length, 0);
  assert.equal(p.posts.length, 1);
  assert.match(JSON.stringify(p.posts), /Playbook question/);
  assert.doesNotMatch(JSON.stringify(p.posts), /AI-selected/);
  const item = (await f.today()).items[0];
  assert.equal(item.delivery, "ready");
  await f.action("review", item);
  assert.doesNotMatch(JSON.stringify(f.view()), /users_select/);
  const link = await f.one(
    null,
    "(select binding from chief_private.work_sources)",
  );
  for (const operation of ["send", "edit"]) {
    assert.equal(
      await f.rpc("service", "work_action", {
        target: f.target,
        who: f.manager,
        link,
        receipt: crypto.randomUUID(),
        operation,
        item_id: item.id,
        expected: item.version,
        details: {
          recipient: "UOTHER",
          text: "do not deliver",
          confirmed: true,
        },
      }),
      null,
    );
  }
  assert.equal(
    (await f.dashboard(f.manager, { action: "start" }, "/linear")).status,
    503,
  );
  await f.as(null, "update chief_private.work_sources set slack_retry_at=null");
  await f.as(null, "update chief_private.work_items set retry_at=null");
  p.slackError = 503;
  await f.sync();
  assert.equal((await f.today()).items[0].delivery, "unknown");
  p.slackError = null;
  await f.as(null, "update chief_private.work_sources set last_card=null");
  await f.sync();
  assert.equal(p.posts.length, 2);
  assert.equal(f.prompts.length, 0);
});
test("Provider outages stop after five tries, a manual retry recovers, and invalid model output never reaches Slack", async (t) => {
  const f = await setup(t);
  await f.link();
  const p = f.provider;
  p.fail = 503;
  await f.choose();
  for (let i = 0; i < 4; i++) await f.sync();
  assert.equal(await f.trigger(), null);
  assert.equal((await f.today()).status, "stopped");
  assert.equal(f.prompts.length, 0);
  assert.equal(p.posts.length, 0);
  p.fail = null;
  p.response = (prompt) =>
    Response.json(
      responseFixture(prompt.model, {
        choice: "support",
        explanation: "unsupported cause",
      }),
    );
  await f.as(
    null,
    "update chief_private.work_sources set attempted_at=now()-interval '2 minutes'",
  );
  assert.equal((await f.connect("retry")).status, 200);
  await f.flush();
  assert.equal((await f.today()).status, "live");
  assert.equal(f.prompts.length, 1);
  assert.equal((await f.today()).items[0].coaching, null);
  assert.equal(p.posts.length, 1);
  assert.doesNotMatch(JSON.stringify(p.posts), /unsupported cause|AI-selected/);
});
test("/chief tasks opens a private editor quickly, handles modal actions, and hides disabled AI and duplicate submissions", async (t) => {
  const f = await setup(t, { OPENAI_DAILY_BUDGET_CENTS: "" });
  assert.equal((await f.dashboard(f.owner, { action: "status" })).status, 200);
  assert.equal(
    (await f.dashboard(f.manager, { action: "status" })).status,
    403,
  );
  await f.link();
  await f.choose();
  await f.slash("tasks");
  assert.equal(f.calls.at(-2).method, "views.open");
  const view = f.view();
  assert.equal(view.callback_id, "work_edit");
  assert.match(JSON.stringify(view), /Which decision/);
  const actions = view.blocks.flatMap((b) => b.elements || []);
  const snooze = actions.find((a) => a.action_id === "work_snooze");
  assert.ok(snooze);
  assert.ok(
    actions.find((a) => a.action_id === "work_source").url.endsWith(f.main.id),
  );
  await f.click("work_snooze", JSON.parse(snooze.value), view, "modal-snooze");
  assert.match(JSON.stringify(f.calls.at(-2)), /Snoozed for 24 hours/);
  const updated = (await f.today()).items[0];
  assert.ok(updated.snoozed);
  await f.click("work_snooze", JSON.parse(snooze.value), view, "modal-snooze");
  assert.equal(updated.version, (await f.today()).items[0].version);
  await f.slash("prep");
  assert.doesNotMatch(JSON.stringify(f.view()), /GPT-5/);
  assert.equal(f.prompts.length, 0);
});
test("A task removed from the authorized project during coaching produces no private recommendation", async (t) => {
  const f = await setup(t);
  await f.link();
  f.provider.response = (p) => {
    f.provider.tasks = [];
    return Response.json(responseFixture(p.model, { choice: "decision" }));
  };
  await f.choose();
  assert.equal(f.provider.posts.length, 0);
  assert.equal(f.prompts.length, 1);
  assert.equal((await f.today()).status, "stale");
  assert.deepEqual((await f.today()).items, []);
  await f.as(
    null,
    "update chief_private.work_sources set provider_retry_at=null",
  );
  await f.sync();
  assert.equal((await f.today()).status, "live");
  assert.equal(f.provider.posts.length, 0);
});
test("Revoked Slackbot consent or a changed Slack team at delivery disables the installation and stops the private route", async (t) => {
  const f = await setup(t);
  await f.link();
  f.bot.identity.team_id = "TDIFFERENT";
  await f.choose();
  assert.equal(f.provider.posts.length, 0);
  assert.equal((await f.today()).paired, false);
  assert.equal((await f.today()).installed, false);
  assert.equal((await f.today()).status, "revoking");
  await f.sync();
  assert.equal(f.provider.revocations, 1);
  assert.equal((await f.today()).status, "disconnected");
  f.bot.identity.team_id = "TFIXTURE";
  f.provider.account.status = "ACTIVE";
  await f.install();
  await f.pair();
  const finish = await f.start();
  assert.equal((await f.connect("finish", finish)).status, 200);
  f.bot.account.status = "REVOKED";
  await f.choose();
  assert.equal(f.provider.posts.length, 0);
  assert.equal((await f.today()).paired, false);
  assert.equal((await f.today()).installed, false);
});
