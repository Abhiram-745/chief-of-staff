import { test } from "node:test";
import assert from "node:assert/strict";
import { APP } from "../supabase/functions/_shared/pilot.js";
import { TEAM, pilotFixture, edge, user, examples } from "./pilot-fixture.js";

const expected = "Review the hand-off with design";
async function fixture(t) {
  const f = await pilotFixture();
  t.after(() => f.db.close());
  return f;
}
const sync = (app, ticket) =>
  app(
    new Request(edge + "/home-sync", {
      method: "POST",
      body: JSON.stringify({ ticket }),
    }),
  );
const ticket = async (f) =>
  (await f.as(null, "select chief_private.issue_home(now()) as id"))[0]?.id;
const viewTitle = async (response) => (await response.json()).view.title.text;

test("signed private pilot loop from OAuth to approved brief, practice, reviewed outcome, reminder and completion", async (t) => {
  const f = await fixture(t);
  const {
    one,
    as,
    rpc,
    owner,
    manager,
    data,
    target,
    other,
    outsider,
    app,
    event,
    pair,
    slash,
    dm,
    click,
    submit,
    view,
    calls,
    prompts,
    dashboard,
  } = f;
  const inbox = () => rpc(manager, "coach_inbox", { target });
  const latest = async () =>
    (
      await as(
        manager,
        "select revision,dashboard from public.manager_spaces where company_id=$1",
        target,
      )
    )[0];
  const tick = (instant) =>
    one(null, "chief_private.deliver_due($1,$2)", instant, target);
  assert.equal((await dashboard(manager, { action: "start" })).status, 403);
  assert.equal(
    (await dashboard(outsider, { target: other, action: "start" })).status,
    403,
  );
  assert.equal(
    (
      await dashboard(
        owner,
        { action: "start" },
        "/admin",
        "https://untrusted.example",
      )
    ).status,
    403,
  );
  await f.install();
  await slash("prep");
  assert.doesNotMatch(
    JSON.stringify(view()),
    /Connect my account|verified Slack work email/,
  );
  assert.match(JSON.stringify(view()), /Maya|hand-off/);
  await pair();
  await dm("What should I do?", "EvWrongSender", "USTRANGER");
  assert.doesNotMatch(
    JSON.stringify(calls.at(-1)),
    /Connect my account|Maya|hand-off/,
  );
  assert.doesNotMatch(prompts.at(-1).input, /Maya|hand-off/);
  await dm("menu", "EvMenu");
  const reply = calls.at(-1);
  assert.equal(reply.channel, "DM123");
  assert.match(JSON.stringify(reply), /Rehearse feedback/);
  await dm("menu", "EvMenu");
  assert.equal(calls.at(-1), reply);
  await dm("save: I need to check the design hand-off", "EvSave");
  await dm("save: I need to check the design hand-off", "EvSave");
  assert.equal(
    (await as(manager, "select * from public.slack_inbox")).length,
    1,
  );
  assert.equal((await as(owner, "select * from public.slack_inbox")).length, 0);
  await f.setPreferences();
  await event({ type: "app_home_opened", tab: "home", user });
  assert.equal(calls.at(-1).method, "views.publish");
  assert.equal(calls.at(-1).user_id, user);
  assert.match(
    JSON.stringify(view()),
    /Review follow-ups.*Prep a 1:1.*Rehearse feedback/,
  );
  await click("prep");
  assert.equal(calls.at(-2).method, "views.open");
  await click("choose_prep", { source: "next" });
  assert.match(
    JSON.stringify(view()),
    /Publish a clear hand-off guide.*Get the final copy/,
  );
  assert.doesNotMatch(
    JSON.stringify(view()),
    /Private unselected notes|Private opening/,
  );
  assert.equal(
    await viewTitle(await submit({ technique: "blocker", depth: "normal" })),
    "Chief of Staff",
  );
  assert.equal(prompts.at(-1).model, "gpt-5.4-mini");
  assert.match(prompts.at(-1).input, /Publish a clear hand-off/);
  assert.doesNotMatch(prompts.at(-1).input, /Maya Chen|unselected notes/);
  assert.match(
    JSON.stringify(view()),
    /What to raise.*Ask, don’t assume.*Try opening with/,
  );
  assert.deepEqual(await inbox(), []);
  assert.deepEqual((await latest()).dashboard, data);
  const prepared = view();
  await click("brief");
  const approved = {
    commitment: data.tasks[0].text,
    question: examples.prep.question,
    opening: examples.prep.opening,
  };
  assert.equal(await viewTitle(await submit(approved)), "Schedule confirmed");
  assert.equal(await tick("2042-05-04T09:29:59Z"), 0);
  assert.equal(await tick("2042-05-04T09:30:00Z"), 1);
  assert.equal(await tick("2042-05-04T09:30:01Z"), 0);
  assert.equal((await inbox())[0].message, approved.opening);
  const first = await ticket(f);
  assert.ok(first);
  assert.equal((await sync(app, first)).status, 204);
  assert.equal((await sync(app, first)).status, 403);
  assert.equal(calls.at(-1).method, "views.publish");
  assert.match(JSON.stringify(view()), /1 unread/);
  await click("again", {}, prepared);
  assert.match(JSON.stringify(view()), /We agreed to get the final copy/);
  await submit({
    opening: "You always miss the review.",
    technique: "feedback",
    depth: "deep",
  });
  assert.equal(prompts.at(-1).model, "gpt-5.4");
  assert.match(
    JSON.stringify(view()),
    /Possible reply.*Coaching tip.*Try saying/,
  );
  await click("notes_here");
  const raw = "Private draft only. I will send revised copy by 2042-05-05.";
  await submit({ notes: raw, depth: "normal" });
  assert.deepEqual(Object.keys(JSON.parse(prompts.at(-1).input)).sort(), [
    "notes",
    "today",
  ]);
  assert.equal(view().callback_id, "complete");
  assert.match(JSON.stringify(view()), /Send revised copy/);
  assert.deepEqual((await latest()).dashboard, data);
  const modal = view();
  const edit = { text: expected, owner: "Report", date: "2042-05-06" };
  assert.equal(
    (await (await submit({ ...edit, owner: "" }, modal)).json())
      .response_action,
    "errors",
  );
  assert.equal(await viewTitle(await submit(edit, modal)), "Follow-up saved");
  assert.equal(await (await submit(edit, modal)).text(), "");
  const saved = await latest();
  assert.equal(saved.revision, 2);
  assert.equal(saved.dashboard.tasks.length, 2);
  const task = saved.dashboard.tasks[0];
  assert.deepEqual(task, {
    id: task.id,
    meetingId: "next",
    person: 0,
    ...edit,
  });
  assert.equal(saved.dashboard.meetings[0].finished, true);
  assert.equal(saved.dashboard.meetings.at(-1).date, "2042-05-11");
  assert.doesNotMatch(
    JSON.stringify(saved),
    /Private draft only|Send revised copy/,
  );
  assert.equal((await inbox()).length, 1);
  await slash("review");
  assert.ok(JSON.stringify(view()).includes(expected));
  await click("remind", { source: task.id });
  assert.equal((await inbox()).length, 1);
  assert.equal(
    await viewTitle(await submit({ time: "15:30" })),
    "Schedule confirmed",
  );
  await slash("inbox");
  const key = { source: task.id, kind: "reminder" };
  await click("pause", key);
  assert.equal(await tick("2042-05-06T15:30:00Z"), 0);
  await click("resume", key);
  await click("snooze", key);
  assert.equal(await tick("2042-05-06T15:31:00Z"), 0);
  assert.equal(await tick("2042-05-06T15:45:00Z"), 1);
  assert.equal(await tick("2042-05-06T15:46:00Z"), 0);
  const second = await ticket(f);
  assert.equal((await sync(app, second)).status, 204);
  assert.equal(await ticket(f), undefined);
  assert.match(JSON.stringify(view()), /2 unread/);
  await click("inbox");
  assert.ok(JSON.stringify(view()).includes(expected));
  await click("read", key);
  assert.ok((await inbox()).find((item) => item.source === task.id).opened);
  await click("review");
  await click("done", key);
  assert.equal((await latest()).dashboard.tasks[0].done, true);
  assert.match(JSON.stringify(view()), /Done/);
  await dm("How do I help Maya with the hand-off?", "EvCoach");
  const coached = calls.findLast((c) => c.method === "chat.appendStream");
  assert.equal(coached.channel, "DM123");
  assert.match(coached.markdown_text, /> “What changed/);
  // Every Slack write or read targets only the actor's own DM, or a view.
  // The DM coaching path adds thread-scoped status, stream and reply calls.
  const dmMethods = new Set([
    "chat.postMessage", "chat.startStream", "chat.appendStream", "chat.stopStream",
    "agents.sessions.setStatus", "assistant.threads.setSuggestedPrompts",
    "conversations.replies",
  ]);
  const offDm = calls.filter((c) =>
    c.method.startsWith("views.")
      ? false
      : !dmMethods.has(c.method) || (c.channel ?? c.channel_id) !== "DM123",
  );
  assert.deepEqual(offDm, []);
  assert.ok(
    calls
      .filter((c) => c.method === "chat.postMessage")
      .every((c) => !JSON.stringify(c).includes(expected)),
  );
  assert.deepEqual(
    (await as(owner, "select dashboard from public.manager_spaces"))[0]
      .dashboard.tasks,
    [],
  );
  assert.equal(
    (await dashboard(manager, { action: "disconnect" })).status,
    403,
  );
  assert.deepEqual(
    await (await dashboard(owner, { action: "disconnect" })).json(),
    { disconnected: true },
  );
  assert.equal(await rpc(manager, "install_status", { target }), null);
  assert.equal((await slash("review")).status, 403);
  await f.flush();
});

test("membership revocation, re-pair and stale dashboard edits cannot reuse an old Slack review", async (t) => {
  const f = await fixture(t);
  const {
    as,
    rpc,
    owner,
    manager,
    outsider,
    target,
    other,
    install,
    pair,
    event,
    slash,
    click,
    view,
    submit,
    dm,
    calls,
    dashboard,
  } = f;
  await install();
  await pair();
  await assert.rejects(
    rpc(owner, "pilot_route", { workspace: TEAM, sender: user }),
    /permission denied/,
  );
  await assert.rejects(
    as(manager, "select binding from public.slack_links"),
    /permission denied/,
  );
  assert.equal(await rpc(outsider, "pilot_access", { target }), false);
  assert.equal(await rpc(outsider, "pilot_access", { target: other }), false);
  assert.equal(
    (
      await dashboard(
        outsider,
        { kind: "prep", source: "next", revision: 1 },
        "/coach",
      )
    ).status,
    403,
  );
  assert.equal(
    (
      await f.signed({
        type: "event_callback",
        event_id: "EvOther",
        api_app_id: APP,
        team_id: "TOTHER",
        event: { user, type: "app_home_opened", tab: "home" },
      })
    ).status,
    403,
  );
  await slash("notes");
  await click("choose_notes", { source: "next" });
  await submit({
    notes: "I will send revised copy by 2042-05-05.",
    depth: "normal",
  });
  const old = view();
  const details = { text: "Never save", owner: "Me", date: "2042-05-05" };
  const change = (paused) =>
    rpc(owner, "change_access", { target, member: manager, paused });
  assert.equal(await change(true), true);
  assert.equal(await viewTitle(await submit(details, old)), "Chief of Staff");
  await dm("save: private test");
  await event({ type: "app_home_opened", tab: "home", user });
  assert.doesNotMatch(
    JSON.stringify(calls.slice(-2)),
    /Maya|hand-off|private test/,
  );
  assert.equal(
    (
      await dashboard(
        manager,
        { kind: "prep", source: "next", revision: 1 },
        "/coach",
      )
    ).status,
    403,
  );
  assert.equal(await change(false), true);
  await pair();
  assert.equal(
    await viewTitle(await submit(details, old)),
    "Check your workspace",
  );
  assert.equal(
    (await as(manager, "select * from public.slack_inbox")).length,
    0,
  );
  await slash("review");
  const stale = view();
  await rpc(manager, "save_dashboard", {
    target,
    expected: 1,
    payload: { ...f.data, note: "newer work" },
  });
  await assert.rejects(
    click("done", { source: "task", kind: "reminder" }, stale),
    /Refresh and review/,
  );
  assert.match(JSON.stringify(view()), /Check your workspace/);
  const [latest] = await as(
    manager,
    "select dashboard from public.manager_spaces",
  );
  assert.equal(latest.dashboard.note, "newer work");
  assert.equal(latest.dashboard.tasks.length, 1);
  assert.equal(latest.dashboard.tasks[0].done, undefined);
});
