import { createWorker } from "../supabase/functions/worker/app.js";
import { PROJECT } from "../supabase/functions/_shared/pilot.js";
import assert from "node:assert/strict";
import { connectionFixture } from "./connections-fixture.js";
import { evaluate } from "../supabase/functions/_shared/signals/index.js";

export async function flowFixture(db, env = {}) {
  const f = await connectionFixture(db, env);
  await f.ready();
  const turn = async (kind, enabled = true, who = f.manager) => {
    const target = f.target,
      info = await f.rpc(who, "performance_overview", { target });
    const flow = info.flows.find((item) => item.kind === kind);
    assert.ok(flow);
    return f.rpc(who, "performance_action", {
      target,
      operation: "toggle",
      expected: flow.version,
      details: { kind, enabled },
    });
  };
  const source = async () => {
    await f.finish("github", f.owner, "fixture/project");
    await f.grant();
    const item = f.trigger();
    f.overrides.issue = item.data;
    assert.equal((await f.webhook(item)).status, 204);
    return item;
  };
  const plan = () => f.service("performance_plan", {});
  const queue = (operation, ticket = null) =>
    f.service("performance_queue", { operation, lane_name: "work", ticket });
  const apply = async (ticket) => {
    const snapshot = await f.service("evaluate_job", { ticket });
    if (!snapshot) return false;
    return f.service("evaluate_job", {
      ticket,
      snapshot,
      results: evaluate(snapshot),
    });
  };
  const worker = createWorker(f.env, () => {}, f.request);
  const wake = (
    body = {},
    headers = { apikey: f.config.SUPABASE_SERVICE_ROLE_KEY },
  ) =>
    worker(
      new Request(PROJECT + "/functions/v1/worker", {
        method: "POST",
        body: JSON.stringify(body),
        headers,
      }),
    );
  const run = async () => {
    const res = await wake();
    await f.flush();
    assert.equal(res.status, 200);
    return res.json();
  };
  const privatePosts = () =>
    f.calls.filter(
      (c) =>
        c.method === "chat.postMessage" &&
        c.text === "Performance OS · Private update",
    );
  return { ...f, turn, source, queue, plan, apply, wake, run, privatePosts };
}
