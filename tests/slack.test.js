import { test } from "node:test";
import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { slackHandler } from "../supabase/functions/slack/handler.js";

const config = {
  secret: "test-only",
  team: "T1",
  app: "A1",
  managers: ["U1"],
  channels: ["C1"],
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
test("slash command opens private form and corrections appear in the private brief", async () => {
  const { calls, handle } = fixture();
  await handle(signed(command, { form: "command" }));
  const { method, body } = calls[0];
  assert.equal(method, "views.open");
  assert.equal(body.view.blocks[1].element.initial_value, command.text);
  const view = {
    callback_id: body.view.callback_id,
    state: {
      values: {
        update: { content: { value: "Waiting on design" } },
        goal: { content: { value: "Release Friday" } },
      },
    },
  };
  const response = await handle(
    signed(
      {
        api_app_id: "A1",
        team: { id: "T1" },
        user: { id: "U1" },
        type: "view_submission",
        view,
      },
      { form: true },
    ),
  );
  const result = await response.json();
  assert.equal(result.response_action, "push");
  assert.match(JSON.stringify(result), /Release Friday/);
  assert.match(JSON.stringify(result), /Waiting on design/);
  assert.equal(calls.length, 1);
});
test("only approved internal sources can prefill the modal", async () => {
  for (const [id, external, expected] of [
    ["C1", false, "text"],
    ["D1", false, undefined],
    ["C1", true, undefined],
    ["C2", false, undefined],
  ]) {
    const { calls, handle } = fixture();
    await handle(
      signed(
        {
          ...base,
          user: { id: "U1" },
          channel: { id },
          type: "message_action",
          callback_id: "chief_message",
          trigger_id: "trigger",
          message: { text: "text" },
          is_ext_shared_channel: external,
        },
        { form: true },
      ),
    );
    assert.equal(calls[0].body.view.blocks[1].element.initial_value, expected);
  }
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
