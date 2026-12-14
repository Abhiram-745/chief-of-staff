import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";

const london = "https://yqbpriwuamhopfjpanst.supabase.co";
test("release rejects a missing, private or wrong-project configuration", () => {
  const build = (url, key, settings = {}) =>
    spawnSync(process.execPath, ["scripts/vercel-env.mjs"], {
      env: {
        VITE_SUPABASE_URL: url,
        VITE_SUPABASE_PUBLISHABLE_KEY: key,
        ...settings,
      },
    }).status;
  assert.equal(build(london, "sb_publishable_fixture"), 0);
  assert.notEqual(build(london, ""), 0);
  assert.notEqual(build(london, "sb_secret_fixture"), 0);
  assert.notEqual(build("https://other.example", "sb_publishable_fixture"), 0);
  const preview = {
    VERCEL_ENV: "preview",
    VITE_SLACK_OAUTH_ENABLED: "true",
    VITE_SLACK_APP_ID: "A0CRZ0Z6BC6",
  };
  assert.equal(build(london, "sb_publishable_fixture", preview), 0);
  assert.equal(
    build(london, "sb_publishable_fixture", {
      ...preview,
      VERCEL_PROJECT_ID: "prj_5KDrjmGiFdcB3RXsvjU6Ew7mfldy",
      VERCEL_ORG_ID: "team_unbeVj1zXB579yOyfraepzjz",
      VITE_VERCEL_GIT_COMMIT_SHA: "fictional",
      VITE_SERVER_COACH_ENABLED: "false",
    }),
    0,
  );
  assert.notEqual(build(london, "sb_publishable_fixture", { VERCEL: "1" }), 0);
  assert.notEqual(
    build(london, "sb_publishable_fixture", {
      VITE_SERVER_COACH_ENABLED: "true",
    }),
    0,
  );
  assert.notEqual(build(london, "sb_publishable_fixture\nwrong", preview), 0);
  for (const wrong of [
    { VERCEL_TARGET_ENV: "production" },
    { VITE_SERVER_COACH_ENABLED: "yes" },
    { VITE_SLACK_REVIEWED_SEND_ENABLED: "true" },
    { VITE_UNREVIEWED_CLIENT_CONFIG: "bad" },
    { VITE_VERCEL_TOKEN: "bad" },
    { VERCEL_ENV: "production" },
    { VERCEL_ENV: "production", VITE_SLACK_OAUTH_ENABLED: "false" },
    { VERCEL_ORG_ID: "unrelated" },
    { VERCEL_PROJECT_ID: "unrelated" },
    { VITE_LINEAR_CLIENT_ID: "private" },
    { VITE_SLACK_APP_ID: "AOTHER" },
    { VITE_OPENAI_KEY: "bad" },
    { VITE_SLACK_CLIENT_SECRET: "bad" },
  ]) {
    assert.notEqual(
      build(london, "sb_publishable_fixture", { ...preview, ...wrong }),
      0,
    );
  }
});
test("Slack manifest limits consent to Composio and signed callbacks to London", () => {
  const manifest = JSON.parse(readFileSync("slack-manifest.json", "utf8"));
  const edge = london + "/functions/v1/slack";
  assert.deepEqual(manifest.oauth_config, {
    scopes: {
      bot: [
        "commands",
        "chat:write",
        "im:history",
        "assistant:write",
        "im:write",
        "users:read",
        "users:read.email",
      ],
      user: ["emoji:read"],
    },
    redirect_urls: ["https://backend.composio.dev/api/v1/auth-apps/add"],
  });
  assert.equal(manifest.settings.event_subscriptions.request_url, edge);
  assert.equal(manifest.settings.interactivity.request_url, edge);
  assert.equal(manifest.features.slash_commands[0].url, edge);
  assert.equal(manifest.features.slash_commands[0].command, "/chief");
  assert.equal(manifest.features.app_home.home_tab_enabled, true);
  assert.equal(manifest.features.shortcuts, undefined);
  assert.equal(manifest.settings.org_deploy_enabled, false);
  assert.deepEqual(manifest.settings.event_subscriptions.bot_events, [
    "app_home_opened",
    "message.im",
    "app_uninstalled",
    "tokens_revoked",
    "app_context_changed",
    "agent_session_stopped",
    "agent_session_title_changed",
  ]);
});

test("the protected build strips verified Vercel ID mirrors and names stale settings without disclosing their values", async () => {
  const { clientDefines, removeFrameworkIds, project, team } =
    await import("../scripts/dashboard-env.mjs");
  const env = {
    VERCEL: "1",
    VERCEL_ENV: "preview",
    VERCEL_TARGET_ENV: "preview",
    VERCEL_PROJECT_ID: project,
    VERCEL_ORG_ID: team,
    VERCEL_DEPLOYMENT_ID: "dpl_SimulatedPreviewId",
    VITE_VERCEL_PROJECT_ID: project,
    VITE_VERCEL_DEPLOYMENT_ID: "dpl_SimulatedPreviewId",
    VITE_SUPABASE_URL: london,
    VITE_SUPABASE_PUBLISHABLE_KEY: "sb_publishable_fixture",
  };
  const check = (extra = {}) =>
    spawnSync(process.execPath, ["scripts/vercel-env.mjs"], {
      env: { ...env, ...extra },
      encoding: "utf8",
    });
  assert.equal(check().status, 0);
  assert.equal(
    check({
      VITE_VERCEL_OBSERVABILITY_CLIENT_CONFIG: '{"dsn":"fixture"}',
    }).status,
    0,
  );
  for (const name of [
    "VITE_VERCEL_PROJECT_ID",
    "VITE_VERCEL_DEPLOYMENT_ID",
    "VITE_VERCEL_ACCESS_TOKEN",
    "VITE_SUPABASE_ANON_KEY",
    "VITE_COMPOSIO_API_KEY",
    "VITE_LINEAR_ENABLED",
  ]) {
    const failure = check({ [name]: "fixture_not_to_be_printed" });
    assert.notEqual(failure.status, 0);
    assert.ok(failure.stderr.includes(name));
    assert.ok(!failure.stderr.includes("fixture_not_to_be_printed"));
  }
  const exposed = Object.keys(clientDefines({ ...env, VITE_FAKE: "no" }));
  assert.ok(!exposed.some((n) => /VERCEL|FAKE/.test(n)));
  removeFrameworkIds(env);
  assert.ok(!("VITE_VERCEL_DEPLOYMENT_ID" in env));
  assert.ok(!("VITE_VERCEL_PROJECT_ID" in env));
  assert.equal(env.VERCEL_PROJECT_ID, project);
});

test("Vercel cleanup is pinned, read-only by default, redacted and refuses mixed or ambiguous settings", async () => {
  const { inspectSettings } = await import("../scripts/preview-settings.mjs");
  const { project, team } = await import("../scripts/dashboard-env.mjs");
  const calls = [];
  const stale = {
    id: "env_test",
    key: "VITE_LINEAR_OAUTH_ENABLED",
    type: "encrypted",
    target: ["preview"],
    updatedAt: 42,
    value: "do-not-return",
  };
  const good = { ...stale, id: "env_good", key: "VITE_SUPABASE_URL" };
  let rows = [good, stale];
  const request = (url, opt) => {
    assert.equal(opt.redirect, "error");
    const u = new URL(url);
    assert.equal(u.origin, "https://api.vercel.com");
    assert.equal(u.searchParams.get("teamId"), team);
    calls.push(opt.method);
    if (opt.method === "GET") {
      assert.equal(u.pathname, "/v10/projects/" + project + "/env");
      assert.equal(u.searchParams.get("decrypt"), "false");
      return Response.json({ envs: rows });
    }
    assert.equal(opt.method, "DELETE");
    assert.equal(u.pathname, "/v9/projects/" + project + "/env/" + stale.id);
    rows = rows.filter((e) => e.id !== stale.id);
    return new Response(null, { status: 204 });
  };
  assert.deepEqual(await inspectSettings("fixture", undefined, request), [
    { key: stale.key, previewOnly: true },
  ]);
  assert.deepEqual(calls, ["GET"]);
  for (const change of [
    { target: ["production", "preview"] },
    { target: ["production"] },
    { gitBranch: "other" },
    { system: true },
    { type: "system" },
    { customEnvironmentIds: ["x"] },
    { sharedEnvironmentVariableId: "x" },
    { configurationId: "x" },
    { id: "../other" },
    { key: "VITE_VERCEL_PROJECT_ID" },
    { key: good.key },
  ]) {
    rows = [{ ...stale, ...change }];
    await assert.rejects(inspectSettings("fixture", rows[0].key, request));
  }
  rows = [stale, { ...stale, id: "env_duplicate" }];
  await assert.rejects(inspectSettings("fixture", stale.key, request));
  assert.equal(calls.includes("DELETE"), false);
  rows = [good, stale];
  await assert.rejects(
    inspectSettings("fixture", stale.key, (url, opts) => {
      const r = request(url, opts);
      rows = [good, { ...stale, updatedAt: 43 }];
      return r;
    }),
  );
  assert.equal(calls.includes("DELETE"), false);
  assert.deepEqual(await inspectSettings("fixture", stale.key, request), []);
  assert.deepEqual(calls.slice(-4), ["GET", "GET", "DELETE", "GET"]);
  assert.deepEqual(rows, [good]);
});

test("preview operator pins protected project, repository and preview target", async () => {
  const { previewPlan } = await import("../scripts/protected-preview.mjs");
  const { project, team } = await import("../scripts/dashboard-env.mjs");
  const info = {
    id: project,
    accountId: team,
    link: { type: "github", repoId: 1493137132 },
    ssoProtection: { deploymentType: "standard_protection" },
  };
  const sha = "a".repeat(40);
  assert.deepEqual(previewPlan(info, sha), [
    "deploy",
    "--target=preview",
    "--yes",
    "--meta",
    "pilotCommit=" + sha,
  ]);
  for (const change of [
    { id: "other" },
    { accountId: "other" },
    { link: null },
    { ssoProtection: null },
    { ssoProtection: { deploymentType: "production" } },
  ])
    assert.throws(() => previewPlan({ ...info, ...change }, sha));
  assert.throws(() => previewPlan(info, "main"));
});

test("the dashboard directs managers to Slack and offers existing owners password sign-in", () => {
  const account = readFileSync("Account.jsx", "utf8");
  assert.doesNotMatch(
    account,
    /signUp|create (?:an |your )?account|emailRedirectTo/i,
  );
  assert.doesNotMatch(
    account,
    /confirmation status|confirm your account|verify your email|email confirmation/i,
  );
  const landing = account.slice(
    account.indexOf("function SignIn("),
    account.indexOf("export function Invite("),
  );
  assert.match(landing, /Performance OS bot in Slack/);
  assert.match(landing, /DM[\s\S]*Messages/);
  assert.match(landing, /member of the connected workspace/);
  assert.match(landing, /<summary>Workspace owner sign in<\/summary>/);
  assert.match(landing, /client\.auth\.signInWithPassword\(/);
  assert.match(landing, /Sign-in failed\. Check your email and password\./);
});
