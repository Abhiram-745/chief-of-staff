import assert from "node:assert/strict";
import test from "node:test";
import { promisify } from "node:util";
import { execFile } from "node:child_process";
import {
  diagnosticHandler,
  runDiagnostic,
} from "../supabase/functions/instabox/provider.js";

const free = {
  org: { tier: "free" },
  machines: 0,
  snapshots: 0,
  limits: { maxMachines: 1 },
};
const machineId = "m_fixture";
const create = { type: "create", id: "op_new", machineId, state: "queued" };
const deleted = { type: "delete", id: "op_end", machineId, state: "succeeded" };
const output = {
  exitCode: 0,
  stdout: "1\n",
  timedOut: false,
  truncated: false,
};
const providerKey = crypto.randomUUID();
async function simulate(...fixtures) {
  const calls = [];
  const result = await runDiagnostic(providerKey, async (url, options) => {
    calls.push({ url, ...options });
    const response = fixtures.shift();
    if (response instanceof Error) throw response;
    return Response.json(response);
  });
  return { calls, result };
}
test("InstaBox restricts guest access, runs fixed synthetic review and awaits cleanup", async () => {
  const { calls, result } = await simulate(
    free,
    create,
    { ...create, state: "succeeded" },
    output,
    { ...deleted, state: "running" },
    deleted,
  );
  assert.equal(result, "passed");
  assert.deepEqual(
    calls.map(
      (c) => c.method + " " + c.url.replace("https://api.instabox.sh/v1", ""),
    ),
    [
      "GET /usage",
      "POST /machines",
      "GET /operations/op_new?wait=6s",
      "POST /machines/m_fixture/exec",
      "DELETE /machines/m_fixture",
      "GET /operations/op_end?wait=6s",
    ],
  );
  assert.ok(
    calls.every(
      (c) =>
        c.redirect === "error" &&
        c.headers["X-API-Key"] === providerKey &&
        !String(c.body).includes(providerKey),
    ),
  );
  const spec = JSON.parse(calls[1].body);
  assert.equal(spec.vault, false);
  assert.deepEqual(spec.secrets, []);
  assert.deepEqual(spec.envSecrets, []);
  assert.deepEqual(spec.networkPolicy, {
    outbound: "restricted",
    allowDomains: [],
    allowCidrs: [],
  });
  assert.equal(spec.deleteAfterSeconds, 120);
  const { argv, timeoutSeconds } = JSON.parse(calls[3].body);
  assert.equal(timeoutSeconds, 5);
  assert.equal(argv[0], "python3");
  assert.equal(
    (await promisify(execFile)(argv[0], argv.slice(1), {
      encoding: "utf8",
      env: {},
      timeout: 5000,
    })).stdout.trim(),
    "1",
  );
  assert.equal(calls[4].headers["X-Confirm-Delete"], machineId);
  assert.notEqual(
    calls[1].headers["Idempotency-Key"],
    calls[4].headers["Idempotency-Key"],
  );
});
test("no provisioning with ambiguous, occupied, paid or enlarged accounts", async () => {
  for (const usage of [
    {},
    { ...free, org: { tier: "pro" } },
    { ...free, machines: 1 },
    { ...free, snapshots: 1 },
    { ...free, limits: { maxMachines: 2 } },
  ]) {
    const { calls, result } = await simulate(usage);
    assert.equal(result, "blocked");
    assert.equal(calls.length, 1);
  }
});
test("failed starts or exec still clean up only the new VM, refusing ambiguous IDs", async () => {
  const ready = { ...create, state: "succeeded" };
  for (const op of [
    { ...create, state: "failed" },
    { ...ready, machineId: "m_other" },
  ]) {
    const { calls, result } = await simulate(free, create, op, deleted);
    assert.equal(result, "start_unconfirmed");
    assert.equal(calls.length, 4);
    assert.ok(calls.at(-1).url.endsWith("/machines/m_fixture"));
  }
  assert.equal(
    (await simulate(free, { ...create, machineId: "../other" })).calls.length,
    2,
  );
  assert.equal(
    (await simulate(free, ready, new Error("sensitive"), deleted)).result,
    "execute_unconfirmed",
  );
  assert.equal(
    (await simulate(free, ready, { ...output, timedOut: true }, deleted))
      .result,
    "job_failed",
  );
  assert.equal(
    (await simulate(free, ready, output, new Error("sensitive"))).result,
    "cleanup_unconfirmed",
  );
});
test("service role, explicit job, no user input and opt-in are all required", async () => {
  const secret = crypto.randomUUID();
  const headers = {
    authorization: "Bearer " + secret,
    "x-chief-job": "synthetic-review",
  };
  let enabled = "true",
    calls = 0;
  const env = (name) =>
    ({
      SUPABASE_SERVICE_ROLE_KEY: secret,
      INSTABOX_SMOKE_ENABLED: enabled,
      INSTABOX_API_KEY: providerKey,
    })[name];
  const call = (opts = {}) =>
    diagnosticHandler(
      new Request("https://local.invalid/instabox", {
        method: "POST",
        headers,
        ...opts,
      }),
      env,
      async () => {
        calls++;
        return Response.json({});
      },
    );
  assert.equal(
    (await call({ headers: { ...headers, authorization: "Bearer user" } }))
      .status,
    403,
  );
  assert.equal(
    (await call({ headers: { ...headers, origin: "https://local.invalid" } }))
      .status,
    403,
  );
  assert.equal(
    (await call({ headers: { ...headers, "x-chief-job": "other" } })).status,
    400,
  );
  assert.equal((await call({ body: "private data" })).status, 400);
  enabled = "false";
  assert.equal((await call()).status, 409);
  assert.equal(calls, 0);
  enabled = "true";
  assert.equal((await call({ body: "" })).status, 409);
  assert.equal(calls, 1);
});
test("gateway exchanges require a service-only RPC under the original caller", async () => {
  const url = "https://fixture.invalid";
  const env = (name) =>
    ({
      SUPABASE_URL: url,
      SUPABASE_ANON_KEY: "public",
      SUPABASE_SERVICE_ROLE_KEY: "internal",
    })[name];
  const req = new Request(url + "/instabox", {
    method: "POST",
    headers: {
      authorization: "Bearer forwarded",
      "x-chief-job": "synthetic-review",
    },
  });
  for (const [status, value, expected] of [
    [403, true, 403],
    [200, false, 403],
    [200, "true", 403],
    [200, true, 409],
  ]) {
    const r = await diagnosticHandler(req, env, async (path, params) => {
      assert.equal(path, url + "/rest/v1/rpc/instabox_operator");
      assert.equal(params.headers.authorization, "Bearer forwarded");
      assert.equal(params.headers.apikey, "public");
      return Response.json(value, { status });
    });
    assert.equal(r.status, expected);
  }
});
