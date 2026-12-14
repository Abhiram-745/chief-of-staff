// No direct OAuth or Web API fallback in this fixture. An unexpected origin,
// proxy path, credential, account, or unscoped query fails the test.
import assert from "node:assert/strict";
import { APP, SCOPES } from "../supabase/functions/_shared/pilot.js";
export const slackConsent =
  "https://connect.composio.dev/link/ln_slack_fixture";
export function slackbotFixture(config, team, edge, provider, calls) {
  const auth = {
    id: "ac_privatebot",
    type: "custom",
    auth_scheme: "OAUTH2",
    toolkit: { slug: "slackbot" },
    is_composio_managed: false,
    status: "ENABLED",
    credentials: {
      client_id: config.SLACK_CLIENT_ID,
      scopes: SCOPES.join(","),
      user_scopes: "emoji:read",
      oauth_redirect_uri: "https://backend.composio.dev/api/v1/auth-apps/add",
    },
  };
  const account = {
    id: "ca_privatebot",
    auth_config: { id: auth.id, is_disabled: false, auth_scheme: "OAUTH2" },
    toolkit: { slug: "slackbot" },
    status: "ACTIVE",
    is_disabled: false,
    experimental: { account_type: "PRIVATE" },
    requested_scopes: SCOPES.slice(),
    requested_user_scopes: ["emoji:read"],
  };
  const bot = {
    auth,
    account,
    configs: [auth],
    callback: null,
    links: 0,
    revocations: 0,
    proxyCalls: [],
    identityOverride: {},
    messages: new Map(),
    identity: {
      ok: true,
      app_id: APP,
      team_id: team,
      bot_id: "BBOT",
      user_id: "UBOT",
    },
    scopes: SCOPES.join(","),
  };
  bot.callbackURL = (status = "success", id = account.id) => {
    const url = new URL(bot.callback);
    url.searchParams.set("status", status);
    url.searchParams.set("connected_account_id", id);
    return url.href;
  };
  bot.handle = async (url, opts) => {
    const u = new URL(url);
    const path = u.pathname.slice("/api/v3.1/".length);
    assert.equal(u.origin, "https://backend.composio.dev");
    assert.ok(opts.headers["x-api-key"] === config.COMPOSIO_API_KEY);
    assert.equal(opts.redirect, "error");
    const body = opts.body && JSON.parse(opts.body);
    if (["toolkits/slackbot", "toolkits/todoist"].includes(path)) {
      assert.equal(opts.method, "GET");
      const slug = path.split("/")[1];
      return Response.json({
        slug,
        type: "native",
        enabled: true,
        auth_config_details: [
          {
            mode: "OAUTH2",
            required_scopes: bot.required?.[slug] || [],
            is_connection_revoke_supported: true,
            fields: {
              auth_config_creation: { optional: [{ name: "user_scopes" }] },
            },
          },
        ],
      });
    }
    if (
      path === "auth_configs" &&
      u.searchParams.get("toolkit_slug") === "slackbot"
    ) {
      assert.equal(opts.method, "GET");
      return Response.json({ items: bot.configs, next_cursor: null });
    }
    if (path === "auth_configs/" + auth.id) return Response.json(auth);
    if (path === "connected_accounts/link" && body.auth_config_id === auth.id) {
      assert.equal(opts.method, "POST");
      assert.match(body.user_id, /^chief_[0-9a-f]{64}$/);
      assert.deepEqual(body.experimental, { account_type: "PRIVATE" });
      bot.callback = new URL(body.callback_url);
      assert.equal(
        bot.callback.origin + bot.callback.pathname,
        edge + "/callback",
      );
      assert.equal(bot.callback.searchParams.size, 1);
      bot.links++;
      account.user_id = body.user_id;
      account.status = "ACTIVE";
      account.id = "ca_privatebot" + bot.links;
      return Response.json({
        redirect_url: slackConsent,
        connected_account_id: account.id,
        expires_at: new Date(Date.now() + 60000).toISOString(),
      });
    }
    if (
      path === "connected_accounts" &&
      u.searchParams.get("toolkit_slugs") === "slackbot"
    ) {
      assert.equal(opts.method, "GET");
      assert.equal(u.searchParams.get("connected_account_ids"), account.id);
      assert.equal(u.searchParams.get("user_ids"), account.user_id);
      assert.equal(
        u.searchParams.get("auth_config_ids"),
        account.auth_config.id,
      );
      assert.equal(u.searchParams.get("account_type"), "PRIVATE");
      const { requested_scopes, requested_user_scopes, ...summary } = account;
      return Response.json({ items: [summary], next_cursor: null });
    }
    if (path === "connected_accounts/" + account.id) {
      if (opts.method === "DELETE") {
        bot.revocations++;
        return new Response(null, { status: 204 });
      }
      assert.equal(opts.method, "GET");
      return Response.json(account);
    }
    if (path === "connected_accounts/" + account.id + "/revoke") {
      assert.equal(opts.method, "POST");
      if (bot.revokeFailure) return new Response(null, { status: 503 });
      bot.revocations++;
      account.status = "REVOKED";
      return Response.json({ connected_account: account });
    }
    if (path === "tools/execute/proxy") {
      assert.equal(opts.method, "POST");
      assert.equal(account.status, "ACTIVE");
      assert.equal(body.user_id, account.user_id);
      assert.equal(body.connected_account_id, account.id);

      const base = "https://slack.com/api/";
      const method = body.endpoint.slice(base.length);
      // users.* only read query parameters on Slack's side, never a JSON body.
      assert.equal(body.method, method === "conversations.replies" ? "GET" : "POST");
      const query = ["conversations.replies", "users.info", "users.list"].includes(method);
      assert.deepEqual(
        Object.keys(body).sort(),
        query
          ? ["connected_account_id", "endpoint", "method", "parameters", "user_id"]
          : ["body", "connected_account_id", "endpoint", "method", "user_id"],
      );
      if (query) {
        assert.ok(
          body.parameters.every(
            (p) => p.type === "query" && typeof p.value === "string",
          ),
        );
        body.body = Object.fromEntries(
          body.parameters.map((p) => [p.name, p.value]),
        );
      }
      assert.equal(body.endpoint, base + method);
      assert.ok(
        [
          "conversations.replies",
          "auth.test",
          "users.info",
          "users.list",
          "assistant.threads.setSuggestedPrompts",
          "agents.sessions.setStatus",
          "chat.startStream",
          "chat.appendStream",
          "chat.stopStream",
          "chat.postMessage",
          "chat.update",
          "views.open",
          "views.update",
          "views.publish",
        ].includes(method),
      );
      bot.proxyCalls.push(method);
      if (method === "auth.test")
        return Response.json({
          status: 200,
          data: bot.identity,
          headers: { "X-OAuth-Scopes": bot.scopes },
        });
      if (method === "users.info")
        return Response.json({
          status: 200,
          data: {
            ok: true,
            user: {
              id: body.body.user,
              team_id: team,
              is_email_confirmed: true,
              profile: {
                email:
                  body.body.user === "UMANAGER"
                    ? "2@example.org"
                    : body.body.user === "UPAIRED"
                      ? "1@example.org"
                      : "3@example.org",
              },
              ...bot.identityOverride,
            },
          },
        });
      calls.push({ method, ...body.body });
      const reply = await provider.slack?.(calls.at(-1));
      if (reply) {
        return Response.json({
          status: reply.status,
          headers: Object.fromEntries(reply.headers),
          data: reply.ok ? await reply.json() : null,
        });
      }
      return Response.json({
        status: 200,
        data: {
          ok: true,
          ...(method === "conversations.replies" && { messages: [bot.messages.get(body.body.ts)].filter(Boolean) }),
          ...(method === "chat.postMessage" &&
            body.body.text === "Performance OS · Private update" && {
              channel: "DM123",
              ts: "1700000001.000014",
            }),
          ...(method === "chat.startStream" && { ts: "1700000001.000013" }),
          view: { id: "V123", hash: "hash" },
        },
      });
    }
    if (
      path === "auth_configs" &&
      u.searchParams.get("toolkit_slug") === "todoist" &&
      !provider.composio
    )
      return Response.json({ items: [], next_cursor: null });
    assert.ok(provider.composio);
    return provider.composio(url, opts);
  };
  return bot;
}
