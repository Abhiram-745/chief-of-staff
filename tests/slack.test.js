import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { slackHandler as router } from "../supabase/functions/slack/handler.js";

const config = {
  secret: "test-only",
  team: "T1",
  app: "A1",
  managers: ["U1"],
};
function signed(payload, { age = 0, form = false, tamper = false } = {}) {
  const timestamp = String(Math.floor(Date.now() / 1000) - age);
  const body = form
    ? new URLSearchParams(
        form === "command" ? payload : { payload: JSON.stringify(payload) },
      ).toString()
    : JSON.stringify(payload);
  const mac = createHmac("sha256", config.secret)
    .update("v0:" + timestamp + ":" + body)
    .digest("hex");
  return new Request("https://test.invalid", {
    method: "POST",
    body: body + (tamper ? " " : ""),
    headers: {
      "content-type": form
        ? "application/x-www-form-urlencoded"
        : "application/json",
      "x-slack-signature": "v0=" + mac,
      "x-slack-request-timestamp": timestamp,
    },
  });
}
function fixture() {
  const calls = [],
    seen = new Set();
  const handle = slackHandler(config, {
    async call(method, body) {
      calls.push({ method, body });
    },
    async claim(id) {
      if (seen.has(id)) return false;
      seen.add(id);
      return true;
    },
    background() {},
  });
  return { calls, handle };
}
const base = { api_app_id: "A1", team_id: "T1" };
const command = {
  ...base,
  user_id: "U1",
  command: "/chief",
  text: "Review + design & launch",
  trigger_id: "click",
};
const dm = {
  ...base,
  type: "event_callback",
  event_id: "Ev1",
  event: {
    type: "message",
    channel_type: "im",
    channel: "D1",
    user: "U1",
    text: "Blocked on copy",
  },
};
test("verifies the raw request and refuses stale, modified or unauthorised requests", async () => {
  const { calls, handle } = fixture();
  for (const options of [{ age: 310 }, { age: -310 }, { tamper: true }]) {
    assert.equal((await handle(signed(command, options))).status, 403);
  }
  for (const patch of [
    { team_id: "other" },
    { api_app_id: "other" },
    { user_id: "other" },
  ]) {
    assert.equal(
      (await handle(signed({ ...command, ...patch }, { form: "command" })))
        .status,
      403,
    );
  }
  assert.equal(calls.length, 0);
  assert.deepEqual(
    await (
      await handle(signed({ type: "url_verification", challenge: "abc" }))
    ).json(),
    { challenge: "abc" },
  );
});

test("slash command opens a private setup modal without transmitting arbitrary channel text", async () => {
  const { calls, handle } = fixture();
  assert.equal(
    (await handle(signed(command, { form: "command" }))).status,
    200,
  );
  assert.equal(calls[0].method, "views.open");
  assert.equal(calls[0].body.view.type, "modal");
  assert.match(JSON.stringify(calls), /Message me in Slack/);
  assert.doesNotMatch(JSON.stringify(calls), /Connect my account/);
  assert.doesNotMatch(
    JSON.stringify(calls),
    /Review \+ design|Waiting on design|Maya/,
  );
});
test("channel shortcuts, direct message shortcuts and external workspace actions are disabled", async () => {
  const { calls, handle } = fixture();
  for (const id of ["C1", "D1", "C2"]) {
    const action = {
      ...base,
      user: { id: "U1" },
      channel: { id },
      type: "message_action",
      callback_id: "chief_message",
      trigger_id: "trigger",
      message: { text: "private" },
    };
    assert.equal((await handle(signed(action, { form: true }))).status, 403);
  }
  for (const patch of [
    { team_id: "T2" },
    { context_team_id: "T2" },
    { team: { id: "T2" } },
    { authorizations: [{ team_id: "T2" }] },
    { is_ext_shared_channel: true },
    { user: { team_id: "T2" } },
    { view: { app_id: "A2" } },
  ]) {
    assert.equal((await handle(signed({ ...command, ...patch }))).status, 403);
  }
  assert.equal(calls.length, 0);
});
test("DM replies stay in the originating conversation and ignore duplicates, bots and non-managers", async () => {
  const { calls, handle } = fixture();
  for (const patch of [
    { bot_id: "B1" },
    { user: "U2" },
    { channel: "C1" },
    { subtype: "message_changed" },
  ]) {
    await handle(signed({ ...dm, event: { ...dm.event, ...patch } }));
  }
  assert.equal(calls.length, 0);
  await Promise.all([handle(signed(dm)), handle(signed(dm))]);
  assert.equal(calls.length, 1);
  assert.equal(calls[0].body.channel, "D1");
  assert.equal(calls[0].method, "chat.postMessage");
});

test("only explicit DM commands transfer text and link codes never echo", async () => {
  const commands = [],
    messages = [],
    pending = [];
  const handle = slackHandler(config, {
    async claim() {
      return true;
    },
    async command(...args) {
      commands.push(args);
      return true;
    },
    async call(method, body) {
      messages.push(body);
    },
    background(job) {
      pending.push(job);
    },
  });
  for (const text of [
    "ordinary update",
    "link 00000000-0000-4000-8000-000000000001",
    "save: one note",
  ]) {
    await handle(signed({ ...dm, event: { ...dm.event, text } }));
  }
  await Promise.all(pending);
  assert.deepEqual(commands, [
    ["Ev1", "link", "00000000-0000-4000-8000-000000000001"],
    ["Ev1", "save", "one note"],
  ]);
  assert.equal(messages.length, 3);
  assert.doesNotMatch(
    JSON.stringify(messages),
    /00000000-0000-4000-8000-000000000001/,
  );
});

test("ordinary DMs and invalid saves never send message content to storage", async () => {
  const receipts = [];
  const handle = slackHandler(config, {
    async claim(...args) {
      receipts.push(args);
      return true;
    },
    async call() {},
    background() {},
  });
  for (const text of [
    "Please save: stay private",
    "save:",
    "save: " + "x".repeat(1201),
    "ordinary note",
  ]) {
    const result = await handle(
      signed({ ...dm, event: { ...dm.event, text } }),
    );
    assert.equal(result.status, 200);
  }
  assert.deepEqual(receipts, Array(4).fill(["Ev1"]));
});

test("retry a failed save and suppress a duplicate acknowledgement", async () => {
  const replies = [];
  let attempts = 0;
  const handle = slackHandler(config, {
    async command() {
      attempts++;
      if (attempts === 1) throw Error("unavailable");
      return attempts === 2 ? true : null;
    },
    async call(_, body) {
      replies.push(body);
    },
    background() {},
  });
  for (const status of [503, 200, 200]) {
    const result = await handle(
      signed({ ...dm, event: { ...dm.event, text: "save: one note" } }),
    );
    assert.equal(result.status, status);
  }
  assert.equal(replies.length, 1);
});

function slackHandler(config, services) {
  return router(config, {
    async route(team, user, receipt) {
      if (team !== config.team || !config.managers.includes(user)) return null;
      if (receipt && services.claim && !(await services.claim(receipt)))
        return { duplicate: true };
      return { ...services, actor: user, origin: "https://example.test" };
    },
  });
}
test("signed revocation stops routing and repeated triggers open one modal", async () => {
  const { calls, handle } = fixture();
  for (let i = 0; i < 2; i++)
    await handle(signed(command, { form: "command" }));
  assert.equal(calls.length, 1);
  const teams = new Set(["T1", "T2"]);
  const delivered = [];
  const dispatch = router(config, {
    route: async (team) =>
      teams.has(team)
        ? {
            claim: async () => true,
            call: async () => delivered.push(team),
            background() {},
          }
        : null,
    revoke: async ({ workspace, bot_ids }) => {
      assert.deepEqual(bot_ids, ["Ubot"]);
      teams.delete(workspace);
    },
  });
  await dispatch(
    signed({
      ...dm,
      event_time: 123,
      event: { type: "tokens_revoked", tokens: { bot: ["Ubot"] } },
    }),
  );
  for (const team_id of ["T1", "T2", "T3"])
    await dispatch(signed({ ...dm, team_id }));
  assert.deepEqual(delivered, []);
  assert.deepEqual([...teams], ["T2"]);
});
