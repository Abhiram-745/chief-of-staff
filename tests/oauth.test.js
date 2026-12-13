import { test } from "node:test";
import assert from "node:assert/strict";
import { admin, callback, unseal } from "../supabase/functions/slack/oauth.js";
const origin = "https://dashboard.example";
const config = {
  origin,
  enabled: true,
  clientId: "fixture",
  clientSecret: "test",
  secret: "fixture",
  app: "A1",
  team: "T1",
  key: btoa("k".repeat(32)),
  callback: "https://edge.example/slack/callback",
};
test("OAuth gate, fixed redirect, single-use exchange, tenant-bound encryption and revoke", async () => {
  const target = crypto.randomUUID(),
    actor = crypto.randomUUID();
  let digest,
    install,
    exchanges = 0,
    revoked = false;
  const services = {
    user: async () => actor,
    rpc: async (_, args) => {
      assert.equal(args.actor, actor);
      if (args.target !== target) return null;
      if (args.action === "start") {
        digest = args.nonce;
        return config.team;
      }
      if (args.action === "consume") {
        if (!digest || digest !== args.nonce) return false;
        digest = null;
        return config.team;
      }
      if (args.action === "install") {
        install = {
          company: target,
          team: args.workspace,
          sealed: args.ciphertext,
        };
        return true;
      }
      return install;
    },
    slack: async (method, args, token) => {
      if (method === "auth.test") {
        assert.equal(token, "private-value");
        return { ok: true, team_id: "T1", user_id: "U1" };
      }
      if (method === "auth.revoke") {
        assert.equal(token, "private-value");
        revoked = true;
        return { ok: true, revoked: true };
      }
      exchanges++;
      return {
        ok: true,
        app_id: "A1",
        team: { id: "T1" },
        scope: "commands,chat:write,im:history",
        token_type: "bot",
        access_token: "private-value",
        bot_user_id: "U1",
      };
    },
    retire: async () => {
      assert.ok(revoked);
      install = null;
    },
  };
  const post = (body, opts = {}, source = origin) =>
    admin(
      new Request("https://edge.example/slack/admin", {
        method: "POST",
        headers: { origin: source, authorization: "Bearer test" },
        body: JSON.stringify({ target, ...body }),
      }),
      { ...config, ...opts },
      services,
    );
  assert.equal(
    (await post({ action: "start" }, { enabled: false })).status,
    503,
  );
  assert.equal(
    (await post({ action: "start" }, {}, "https://other.example")).status,
    403,
  );
  const params = new URL((await (await post({ action: "start" })).json()).url)
    .searchParams;
  assert.equal(params.get("scope"), "commands,chat:write,im:history");
  assert.equal(params.get("team"), config.team);
  const state = params.get("state");
  assert.notEqual(digest, state);
  const redirect = callback(
    new Request(config.callback + "?code=example&state=" + state),
    config,
  );
  assert.equal(new URL(redirect.headers.get("location")).origin, origin);
  const finish = { state, code: "example", action: "finish" };
  assert.equal(
    (await post({ ...finish, target: crypto.randomUUID() })).status,
    403,
  );
  assert.deepEqual(await (await post(finish)).json(), { connected: true });
  assert.equal((await post(finish)).status, 403);
  assert.equal(exchanges, 1);
  assert.ok(!install.sealed.includes("private-value"));
  await assert.rejects(unseal(config.key, { ...install, team: "T2" }));
  await assert.rejects(
    unseal(config.key, { ...install, company: crypto.randomUUID() }),
  );
  const slack = services.slack;
  services.slack = async () => ({ ok: true, revoked: false });
  assert.equal((await post({ action: "disconnect" })).status, 502);
  assert.ok(install);
  services.slack = async () => ({ ok: false, error: "ratelimited" });
  assert.equal((await post({ action: "disconnect" })).status, 502);
  assert.ok(install);
  services.slack = slack;
  assert.equal((await post({ action: "disconnect" })).status, 200);
  assert.equal(install, null);
});
test("refuses unverified users and unexpected grants", async () => {
  const target = crypto.randomUUID();
  const request = (body) =>
    new Request(config.callback, {
      method: "POST",
      headers: { origin, authorization: "Bearer example" },
      body: JSON.stringify({ target, ...body }),
    });
  const finish = {
    action: "finish",
    state: crypto.randomUUID(),
    code: "temporary",
  };
  assert.equal(
    (await admin(request(finish), config, { user: async () => null })).status,
    401,
  );
  for (const change of [
    { scope: "commands,im:history,chat:write,channels:history" },
    { is_enterprise_install: true },
    { app_id: "OTHER" },
    { team: { id: "T2" } },
    { authed_user: { scope: "users:read" } },
    { incoming_webhook: {} },
    { authed_user: { access_token: "example" } },
  ]) {
    const calls = [];
    const result = await admin(request(finish), config, {
      user: async () => crypto.randomUUID(),
      rpc: async (_, args) => {
        calls.push(args.action);
        return config.team;
      },
      slack: async () => ({
        ok: true,
        app_id: "A1",
        team: { id: "T1" },
        scope: "commands,chat:write,im:history",
        token_type: "bot",
        access_token: "fixture",
        bot_user_id: "U1",
        ...change,
      }),
    });
    assert.equal(result.status, 403);
    assert.deepEqual(calls, ["consume"]);
  }
});
