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
test("Slack manifest limits scopes and callbacks to the London function", () => {
  const manifest = JSON.parse(readFileSync("slack-manifest.json", "utf8"));
  const edge = london + "/functions/v1/slack";
  assert.deepEqual(manifest.oauth_config, {
    scopes: { bot: ["commands", "chat:write", "im:history"] },
    redirect_urls: [edge + "/callback"],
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
  ]);
});
