import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { spawnSync } from "node:child_process";

const london = "https://yqbpriwuamhopfjpanst.supabase.co";
test("release rejects a missing, private or wrong-project configuration", () => {
  const build = (url, key) =>
    spawnSync(process.execPath, ["scripts/vercel-env.mjs"], {
      env: { VITE_SUPABASE_URL: url, VITE_SUPABASE_PUBLISHABLE_KEY: key },
    }).status;
  assert.equal(build(london, "sb_publishable_fixture"), 0);
  assert.notEqual(build(london, ""), 0);
  assert.notEqual(build(london, "sb_secret_fixture"), 0);
  assert.notEqual(build("https://other.example", "sb_publishable_fixture"), 0);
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
  assert.deepEqual(manifest.settings.event_subscriptions.bot_events, [
    "message.im",
    "app_uninstalled",
    "tokens_revoked",
  ]);
});
