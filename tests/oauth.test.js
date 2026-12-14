import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { unseal } from "../supabase/functions/slack/oauth.js";
import { composio } from "../supabase/functions/slack/composio.js";
import { edge, pilotFixture, TEAM } from "./pilot-fixture.js";
import { SCOPES } from "../supabase/functions/_shared/pilot.js";

async function setup(t, config = {}) {
  const f = await pilotFixture(null, { config });
  t.after(() => f.db.close());
  return f;
}

test("The deployed router uses Composio OAuth and fixed proxy endpoints only", async () => {
  const files = ["app", "oauth", "composio", "todoist"]
    .map((n) => readFileSync("supabase/functions/slack/" + n + ".js", "utf8"))
    .join("\n");
  assert.doesNotMatch(
    files,
    /SLACK_CLIENT_SECRET|oauth\.v2\.access|\/oauth\/v2\/authorize|api\.linear\.app|from "\.\/linear\.js"/,
  );
  const bot = composio(
    () => "",
    () => assert.fail("no network"),
    "slackbot",
  );
  for (const method of [
    "channels.history",
    "conversations.history",
    "conversations.replies",
    "auth.revoke",
    "users.lookupByEmail",
    "https://example.org",
    "files.list",
  ]) {
    await assert.rejects(bot.proxy({ toolkit: "slackbot" }, method, {}), {
      reason: "permission",
    });
  }
  const scope = { channel: "D123", thread: "1700000000.000001", message: "1700000000.000002" };
  const query = { channel: scope.channel, ts: scope.thread, latest: scope.message, inclusive: true, limit: 15 };
  for (const patch of [{ channel: "C123" }, { channel: "DOTHER" }, { ts: scope.message },
    { latest: scope.thread }, { limit: 100 }, { include_all_metadata: true }]) {
    await assert.rejects(bot.proxy({ toolkit: "slackbot" }, "conversations.replies",
      { ...query, ...patch }, scope), { reason: "permission" });
  }
  assert.equal(bot.observe, undefined);
  assert.equal(
    composio(
      () => "",
      () => {},
    ).proxy,
    undefined,
  );
});

test("Composio Slackbot consent is owner-only, single-use, bound to the original browser and approved tenant", async (t) => {
  const f = await setup(t);
  const { owner, manager, other, target, bot, dashboard, config } = f;
  const start = { action: "start" };
  assert.equal((await dashboard("invalid", start)).status, 401);
  assert.equal(
    (await dashboard(owner, start, "/admin", "https://untrusted.example"))
      .status,
    403,
  );
  assert.equal((await dashboard(manager, start)).status, 403);
  assert.equal(bot.links, 0);
  await assert.rejects(
    f.rpc(owner, "slack_broker", {
      target,
      actor: owner,
      operation: "start",
      nonce: "x".repeat(44),
    }),
  );
  const finish = await f.beginInstall();
  assert.equal((await dashboard(owner, start)).status, 403);
  assert.equal(
    (await (await dashboard(owner, { action: "status" })).json()).reason,
    "pending",
  );
  assert.equal((await dashboard(manager, { action: "cancel" })).status, 403);
  assert.equal((await dashboard(manager, finish)).status, 403);
  assert.equal(
    (await dashboard(owner, { ...finish, target: other })).status,
    403,
  );
  for (const key of ["challenge", "state"])
    assert.equal(
      (await dashboard(owner, { ...finish, [key]: crypto.randomUUID() }))
        .status,
      403,
    );
  for (const suffix of [
    "&status=success",
    "&challenge=" + crypto.randomUUID(),
    "&connected_account_id=ca_mismatch",
  ])
    assert.equal(
      (await f.app(new Request(bot.callbackURL() + suffix))).status,
      400,
    );
  assert.equal(
    (
      await f.app(
        new Request(edge + "/callback?code=raw&state=" + finish.state),
      )
    ).status,
    400,
  );
  const done = await Promise.all([
    dashboard(owner, finish),
    dashboard(owner, finish),
  ]);
  assert.deepEqual(done.map((r) => r.status).sort(), [200, 403]);
  assert.deepEqual(bot.proxyCalls, ["auth.test"]);
  const [stored] = await f.as(
    null,
    "select company,team,sealed from chief_private.installs",
  );
  assert.equal(stored.team, TEAM);
  assert.ok(!stored.sealed.includes(bot.account.id));
  const reference = JSON.parse(
    await unseal(config.SLACK_TOKEN_ENCRYPTION_KEY, stored),
  );
  assert.deepEqual(Object.keys(reference).sort(), [
    "account",
    "config",
    "toolkit",
    "user",
  ]);
  assert.equal(reference.account, bot.account.id);
  await assert.rejects(
    unseal(config.SLACK_TOKEN_ENCRYPTION_KEY, { ...stored, company: other }),
  );
  await assert.rejects(
    unseal(config.SLACK_TOKEN_ENCRYPTION_KEY, { ...stored, team: "TOTHER" }),
  );
  await f.pair();
  bot.revokeFailure = true;
  assert.equal((await dashboard(owner, { action: "disconnect" })).status, 502);
  assert.equal(
    (await f.rpc(owner, "install_status", { target })).revoking,
    true,
  );
  assert.equal((await f.slash("tasks")).status, 403);
  bot.revokeFailure = false;
  assert.equal((await dashboard(owner, { action: "disconnect" })).status, 200);
  assert.equal(await f.rpc(owner, "install_status", { target }), null);
  assert.equal(bot.revocations, 1);
  await f.install();
  assert.equal(bot.links, 2);
  assert.equal((await f.rpc(owner, "install_status", { target })).team, TEAM);
  await f.flush();
});
test("Managed Slack apps, missing user-scope policy and broader grants are rejected before consent", async (t) => {
  const f = await setup(t);
  const { bot, owner, dashboard } = f;
  const auth = bot.auth;
  const credentials = auth.credentials;
  const status = async () =>
    (await dashboard(owner, { action: "status" })).json();
  for (const attr of [
    { is_composio_managed: true },
    { auth_scheme: "API_KEY" },
    { toolkit: { slug: "slack" } },
    { status: "DISABLED" },
    { proxy_config: {} },
    {
      credentials: { ...credentials, scopes: SCOPES.join(",") + ",users:read" },
    },
    { credentials: { ...credentials, user_scopes: "search:read" } },
    { credentials: { ...credentials, user_scopes: undefined } },
    { credentials: { ...credentials, client_id: "different" } },
    {
      credentials: {
        ...credentials,
        oauth_redirect_uri: "https://example.test/",
      },
    },
  ]) {
    bot.configs = [{ ...auth, ...attr }];
    const result = await status();
    assert.equal(result.reason, "bot_config_required");
    assert.equal(result.enabled, false);
  }
  bot.configs = [auth, { ...auth, id: "ac_second" }];
  assert.equal((await status()).enabled, false);
  assert.equal((await dashboard(owner, { action: "start" })).status, 502);
  assert.equal(bot.links, 0);
  assert.equal(bot.proxyCalls.length, 0);
  await f.flush();
});
test("No Composio key or Slack switch cannot silently fall back to a direct Slack authorization", async (t) => {
  const f = await setup(t, { COMPOSIO_API_KEY: "" });
  for (const action of ["start", "status"])
    assert.equal((await f.dashboard(f.owner, { action })).status, 503);
  assert.equal(f.bot.links, 0);
  assert.equal((await f.app(new Request(edge + "/callback"))).status, 503);
  assert.equal(
    (await f.app(new Request(edge + "/health")).then((r) => r.json())).slack,
    false,
  );
});
test("A denied, wrong-identity, mismatched or expired broker callback never installs or delivers", async (t) => {
  const f = await setup(t);
  const { bot, owner, dashboard, target } = f;
  const declined = await f.beginInstall("failed");
  assert.deepEqual(await (await dashboard(owner, declined)).json(), {
    cancelled: true,
  });
  assert.equal(
    (await dashboard(owner, await f.beginInstall("success", "ca_different")))
      .status,
    403,
  );
  const expired = await f.beginInstall();
  await f.as(
    null,
    "update chief_private.oauth set expires=now()-interval '1 second'",
  );
  assert.equal((await dashboard(owner, expired)).status, 403);
  assert.equal((await dashboard(owner, { action: "cancel" })).status, 200);
  bot.identity.bot_id = null;
  assert.equal((await dashboard(owner, await f.beginInstall())).status, 403);
  bot.identity.bot_id = "BBOT";
  bot.identity.team_id = "TOFFSCOPE";
  assert.equal((await dashboard(owner, await f.beginInstall())).status, 403);
  assert.equal(bot.revocations, 5);
  assert.equal((await dashboard(owner, { action: "start" })).status, 403);
  assert.equal(await f.rpc(owner, "install_status", { target }), null);
  assert.equal(f.calls.length, 0);
  await f.flush();
});
test("Only the single harmless emoji:read user scope is accepted, anything else is refused", async (t) => {
  const f = await setup(t);
  const { bot, owner, dashboard } = f;
  const auth = bot.auth;
  const status = async () =>
    (await dashboard(owner, { action: "status" })).json();
  for (const user_scopes of [["emoji:read"], "emoji:read"]) {
    bot.configs = [
      { ...auth, credentials: { ...auth.credentials, user_scopes } },
    ];
    const result = await status();
    assert.equal(result.enabled, true, JSON.stringify(user_scopes));
  }
  for (const user_scopes of [
    ["none"],
    "none",
    [],
    "",
    undefined,
    ["emoji:read", "channels:history"],
    ["channels:history"],
    "emoji:read,users:read",
    ["Emoji:read"],
  ]) {
    bot.configs = [
      { ...auth, credentials: { ...auth.credentials, user_scopes } },
    ];
    const result = await status();
    assert.equal(result.enabled, false, JSON.stringify(user_scopes));
  }
  await f.flush();
});
test("A granted user scope, absent scope snapshot, wider bot scope or different app is refused at activation", async (t) => {
  const f = await setup(t);
  const { bot, owner, dashboard, target } = f;
  const base = structuredClone(bot.account);
  for (const extra of [
    { requested_scopes: undefined },
    { requested_user_scopes: ["users:read"] },
    { requested_scopes: [...SCOPES, "channels:history"] },
  ]) {
    Object.assign(bot.account, base, extra);
    assert.equal((await dashboard(owner, await f.beginInstall())).status, 403);
  }
  assert.equal(bot.proxyCalls.length, 0);
  Object.assign(bot.account, base);
  bot.scopes = "commands,chat:write,im:history,files:read";
  assert.equal((await dashboard(owner, await f.beginInstall())).status, 403);
  bot.scopes = SCOPES.join(",");
  bot.identity.app_id = "AOTHER";
  assert.equal((await dashboard(owner, await f.beginInstall())).status, 403);
  assert.equal(await f.rpc(owner, "install_status", { target }), null);
  assert.equal(bot.revocations, 5);
  await f.flush();
});
test("Mandatory toolkit scope drift blocks consent even with a previously eligible config", async (t) => {
  const f = await setup(t);
  f.bot.required = { slackbot: ["channels:read"] };
  const status = await f.dashboard(f.owner, { action: "status" });
  assert.equal((await status.json()).reason, "permissions_required");
  assert.equal((await f.dashboard(f.owner, { action: "start" })).status, 502);
  assert.equal(f.bot.links, 0);
});
