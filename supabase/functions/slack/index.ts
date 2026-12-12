declare const EdgeRuntime: { waitUntil(task: Promise<unknown>): void };
import { slackHandler } from "./handler.js";
import { admin, callback, unseal } from "./oauth.js";

const env = (name: string) => Deno.env.get(name) || "";
const url = env("SUPABASE_URL");
const origin = env("APP_ORIGIN");
const config = {
  origin: /^https:\/\/[a-z0-9.-]+$/.test(origin) ? origin : "",
  callback: url + "/functions/v1/slack/callback",
  enabled: env("SLACK_OAUTH_ENABLED") === "true",
  clientId: env("SLACK_CLIENT_ID"),
  clientSecret: env("SLACK_CLIENT_SECRET"),
  secret: env("SLACK_SIGNING_SECRET"),
  app: env("SLACK_APP_ID"),
  key: env("SLACK_TOKEN_ENCRYPTION_KEY"),
  channels: env("SLACK_CHANNEL_IDS").split(",").filter(Boolean),
};
async function rpc(name: string, args: Record<string, unknown>) {
  const key = env("SUPABASE_SERVICE_ROLE_KEY");
  const response = await fetch(url + "/rest/v1/rpc/" + name, {
    method: "POST",
    headers: {
      apikey: key,
      Authorization: "Bearer " + key,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(args),
    signal: AbortSignal.timeout(1800),
  });
  if (!response.ok) throw Error("Database unavailable");
  return response.json();
}
async function user(Authorization: string) {
  const response = await fetch(url + "/auth/v1/user", {
    headers: { Authorization, apikey: env("SUPABASE_ANON_KEY") },
    signal: AbortSignal.timeout(4000),
  });
  if (!response.ok) return null;
  const record = await response.json();
  if (!record.email_confirmed_at) return null;
  // The privileged RPC uses a service credential, so first check the user's own
  // session and assurance level with the original authorization header.
  const session = await fetch(url + "/rest/v1/rpc/session_ready", {
    method: "POST",
    headers: {
      Authorization,
      apikey: env("SUPABASE_ANON_KEY"),
      "Content-Type": "application/json",
    },
    body: "{}",
    signal: AbortSignal.timeout(4000),
  });
  return session.ok && (await session.json()) === true ? record.id : null;
}
async function slack(
  method: string,
  payload: Record<string, string>,
  token?: string,
) {
  const form = method === "oauth.v2.access" || method === "auth.revoke";
  const response = await fetch("https://slack.com/api/" + method, {
    method: "POST",
    redirect: "error",
    headers: token
      ? {
          Authorization: "Bearer " + token,
          ...(!form && { "Content-Type": "application/json; charset=utf-8" }),
        }
      : {},
    body: form ? new URLSearchParams(payload) : JSON.stringify(payload),
    signal: AbortSignal.timeout(method === "views.open" ? 2100 : 8000),
  });
  if (!response.ok) throw Error("Slack unavailable");
  return response.json();
}
function retire({ team, sealed }: { team: string; sealed: string }) {
  return rpc("retire_install", {
    workspace: team,
    receipt: crypto.randomUUID(),
    event_time: null,
    bot_ids: null,
    expected: sealed,
  });
}
const handler = slackHandler(config, {
  revoke: (args: Record<string, unknown>) =>
    rpc("retire_install", { ...args, expected: null }),
  async route(workspace: string, sender: string, allow_link: boolean) {
    const install = await rpc("slack_route", { workspace, sender, allow_link });
    if (!install) return null;
    return {
      claim: (receipt: string) => rpc("claim_slack_event", { receipt }),
      command: (
        receipt: string,
        actor: string,
        operation: string,
        content: string,
      ) =>
        rpc("accept_slack_command", {
          receipt,
          workspace,
          sender: actor,
          operation,
          content,
        }),
      async call(method: string, payload: Record<string, string>) {
        const result = await slack(
          method,
          payload,
          await unseal(config.key, install),
        );
        if (
          ["token_revoked", "account_inactive", "invalid_auth"].includes(
            result.error,
          )
        )
          await retire(install);
        if (!result.ok) throw Error("Slack API error");
      },
      background: (task: Promise<void>) => EdgeRuntime.waitUntil(task),
    };
  },
});
Deno.serve(async (request) => {
  try {
    const path = new URL(request.url).pathname;
    if (path.endsWith("/callback") && request.method === "GET")
      return callback(request, config);
    if (path.endsWith("/admin"))
      return await admin(request, config, { user, rpc, slack, retire });
    return await handler(request);
  } catch {
    return new Response("Unavailable", { status: 503 });
  }
});
