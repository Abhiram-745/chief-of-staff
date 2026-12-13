import { linearIntegration } from "./linear.js";
import { deliverCard } from "./card.js";
import { PROJECT, APP, teamId, uuid } from "../_shared/pilot.js";
import { cases } from "../_shared/comparison.js";
import { coach } from "../_shared/responses.js";
import { slackHandler } from "./handler.js";
import { publishHome } from "./interactions.js";
import { admin, callback, dashboardRequest, unseal } from "./oauth.js";

const result = (data, status = 200) =>
  Response.json(data, { status, headers: { "Cache-Control": "no-store" } });
const unavailable = (status = 503) => result({ error: "Unavailable" }, status);

// Keep every external destination fixed. Never derive the project, actor,
// credentials, OAuth redirect or Slack method from a submitted dashboard URL.
export function createApp(env, waitUntil, request = fetch) {
  const url = env("SUPABASE_URL");
  const origin = env("APP_ORIGIN");
  const config = {
    origin: /^https:\/\/[a-z0-9.-]+$/.test(origin) ? origin : "",
    callback: PROJECT + "/functions/v1/slack/callback",
    enabled: env("SLACK_OAUTH_ENABLED") === "true",
    clientId: env("SLACK_CLIENT_ID"),
    clientSecret: env("SLACK_CLIENT_SECRET"),
    secret: env("SLACK_SIGNING_SECRET"),
    app: env("SLACK_APP_ID"),
    key: env("SLACK_TOKEN_ENCRYPTION_KEY"),
  };
  const service = env("SUPABASE_SERVICE_ROLE_KEY");
  const anonymous = env("SUPABASE_ANON_KEY");
  const post = (path, headers, body, timeout = 1800) =>
    request(PROJECT + path, {
      method: "POST",
      redirect: "error",
      headers: { ...headers, "Content-Type": "application/json" },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(timeout),
    });
  async function rpc(name, args) {
    const response = await post(
      "/rest/v1/rpc/" + name,
      { apikey: service, Authorization: "Bearer " + service },
      args,
    );
    if (!response.ok) throw Error("Database unavailable");
    return response.status === 204 ? null : response.json();
  }
  async function user(Authorization) {
    const headers = { Authorization, apikey: anonymous };
    const response = await request(PROJECT + "/auth/v1/user", {
      headers,
      redirect: "error",
      signal: AbortSignal.timeout(4000),
    });
    if (!response.ok) return null;
    const record = await response.json();
    if (!record.email_confirmed_at || !uuid.test(record.id)) return null;
    const session = await post("/rest/v1/rpc/session_ready", headers, {}, 4000);
    return session.ok && (await session.json()) === true ? record.id : null;
  }
  async function slack(method, body, token) {
    if (
      ![
        "oauth.v2.access",
        "auth.test",
        "auth.revoke",
        "views.publish",
        "views.open",
        "views.update",
        "chat.postMessage",
        "chat.update",
      ].includes(method)
    )
      throw Error("Invalid method");
    const form = method === "oauth.v2.access" || method === "auth.revoke";
    const response = await request("https://slack.com/api/" + method, {
      method: "POST",
      redirect: "error",
      headers: {
        ...(token && { Authorization: "Bearer " + token }),
        ...(!form && { "Content-Type": "application/json; charset=utf-8" }),
      },
      body: form ? new URLSearchParams(body) : JSON.stringify(body),
      signal: AbortSignal.timeout(method === "views.open" ? 2100 : 8000),
    });
    if (response.status === 429)
      throw Object.assign(Error("Slack rate limited"), {
        retryAfter: Math.min(
          86400,
          Math.max(60, parseInt(response.headers.get("Retry-After"), 10) || 60),
        ),
      });
    if (!response.ok) throw Error("Slack unavailable");
    return response.json();
  }
  const retire = ({ team, sealed }) =>
    rpc("retire_install", {
      workspace: team,
      receipt: crypto.randomUUID(),
      event_time: null,
      bot_ids: null,
      expected: sealed,
    });
  const services = { user, rpc, slack, retire };
  function manager(target, who, link) {
    const budget = Number(env("OPENAI_DAILY_BUDGET_CENTS"));
    const capped = Number.isInteger(budget) && budget >= 1 && budget <= 10000;
    const identity = { target, who, link };
    return {
      read: async (section, source = null) => {
        const read = rpc("pilot_read", { ...identity, section, source });
        if (section !== "home" || !link) return read;
        const [data, work] = await Promise.all([
          read,
          rpc("work_home", identity),
        ]);
        return data && work ? { ...data, work } : data;
      },
      write: (receipt, meta, operation, source, details) =>
        rpc("pilot_write", {
          ...identity,
          receipt,
          expected: meta.revision,
          operation,
          source,
          details: { ...details, version: meta.version, confirmed: true },
        }),
      generate: (params) =>
        coach(params, {
          key: env("OPENAI_API_KEY"),
          request,
          reserve: (deeper) =>
            capped &&
            rpc("pilot_reserve", { ...identity, deeper, budget_cents: budget }),
        }),
    };
  }
  function session(install, actor) {
    if (!install || install.duplicate) return install;
    if (
      !teamId.test(install.team) ||
      !uuid.test(install.company) ||
      !install.sealed
    )
      return null;
    const linked = uuid.test(install.manager) && uuid.test(install.binding);
    const link = linked ? install.binding : null;
    return {
      origin: config.origin,
      actor,
      link,
      ...(linked && manager(install.company, install.manager, link)),
      staffSend: env("SLACK_REVIEWED_SEND_ENABLED") === "true",
      work: (receipt, ref, operation, details = {}) =>
        rpc("work_action", {
          target: install.company,
          who: install.manager,
          link,
          receipt,
          operation,
          item_id: ref.id,
          expected: ref.version,
          details,
        }),
      sent: (item_id, approval, outcome) =>
        rpc("work_sent", { item_id, approval, outcome }),
      patched: ({ id, version }) =>
        rpc("work_patched", { item_id: id, expected: version }),
      command: (receipt, operation, content) =>
        rpc("pilot_dm", {
          receipt,
          workspace: install.team,
          sender: actor,
          link,
          operation,
          content,
        }),
      async call(method, body) {
        const reply = await slack(
          method,
          body,
          await unseal(config.key, install),
        );
        if (
          ["token_revoked", "account_inactive", "invalid_auth"].includes(
            reply.error,
          )
        )
          await retire(install);
        if (!reply.ok)
          throw Object.assign(Error("Slack request failed"), {
            rejected: true,
            ...(reply.error === "ratelimited" && { retryAfter: 60 }),
          });
        return reply;
      },
      background: (task) =>
        waitUntil(
          task.catch(() => console.error("Private Slack update unavailable")),
        ),
    };
  }
  const linear = linearIntegration(
    env,
    services,
    request,
    waitUntil,
    (card) => {
      if (config.enabled && config.app === APP && config.secret && config.key)
        return deliverCard(session(card.route, card.actor), card, rpc);
      if (!card.patch)
        return rpc("work_receipt", {
          attempt_id: card.attempt,
          outcome: "retry",
        });
    },
  );
  const handler = slackHandler(config, {
    revoke: (args) => rpc("retire_install", { ...args, expected: null }),
    route: async (workspace, sender, receipt) =>
      session(await rpc("pilot_route", { workspace, sender, receipt }), sender),
  });
  async function assist(
    who,
    {
      target,
      kind,
      source,
      revision,
      input,
      technique,
      deeper = false,
      example,
    },
  ) {
    const m = manager(target, who, null);
    if (kind === "compare") {
      if (deeper !== true || !Object.hasOwn(cases, example))
        return unavailable(400);
      if (!(await m.read("guard"))?.owner) return unavailable(403);
      const { prompt, check, request } = cases[example];
      const outputs = await Promise.all(
        [false, true].map((deeper) => m.generate({ ...request, deeper })),
      );
      if (!(await m.read("guard"))?.owner) return unavailable(403);
      return result({ prompt, check, outputs });
    }
    if (
      !["prep", "draft", "rehearse"].includes(kind) ||
      typeof source !== "string" ||
      !source ||
      source.length > 64 ||
      !Number.isSafeInteger(revision) ||
      typeof deeper !== "boolean"
    )
      return unavailable(400);
    const context = await m.read("context", source);
    if (!context) return unavailable(403);
    if (context.revision !== revision) return unavailable(409);
    const response = await m.generate({
      kind,
      context,
      input,
      deeper,
      technique: technique || context.preferences.technique,
    });
    if ((await m.read("guard"))?.revision !== revision) return unavailable(409);
    return result(
      kind === "prep"
        ? {
            ...response,
            commitments: context.commitments,
            goal: context.goal,
            update: context.update,
          }
        : response,
    );
  }
  async function refresh(req) {
    if (req.method !== "POST") return unavailable(405);
    const body = await req.json();
    if (!uuid.test(body?.ticket) || Object.keys(body).length !== 1)
      return unavailable(400);
    const nonce = body.ticket;
    const install = await rpc("pilot_home_ticket", { nonce });
    const s = session(install, install?.actor);
    if (!s?.link) return unavailable(403);
    await publishHome(s);
    await rpc("pilot_home_ticket", { nonce, acknowledge: true });
    return new Response(null, { status: 204 });
  }
  return async (req) => {
    try {
      if (url !== PROJECT || !service) return unavailable();
      const path = new URL(req.url).pathname.replace(/^\/functions\/v1\//, "/");
      if (path === "/slack/health" && req.method === "GET")
        return result({
          status: "ok",
          slack: Boolean(
            config.origin &&
            config.enabled &&
            config.secret &&
            config.key &&
            config.app === APP &&
            config.clientId &&
            config.clientSecret,
          ),
          linear: Boolean(config.origin && config.enabled && linear.enabled),
        });
      if (!config.origin) return unavailable();
      if (path === "/slack/linear/callback" && req.method === "GET")
        return callback(
          req,
          { ...config, enabled: config.enabled && linear.enabled },
          "linear",
        );
      if (path === "/slack/linear") return await linear.dashboard(req, config);
      if (path === "/slack/work-sync") {
        if (req.method !== "POST" || req.headers.has("origin"))
          return unavailable(403);
        const body = await req.json();
        if (!uuid.test(body?.ticket) || Object.keys(body).length !== 1)
          return unavailable(400);
        return (await linear.sync(body.ticket))
          ? new Response(null, { status: 204 })
          : unavailable(403);
      }
      if (path === "/slack/coach")
        return await dashboardRequest(req, config, services, assist);
      if (config.app !== APP) return unavailable();
      if (path === "/slack/callback" && req.method === "GET")
        return callback(req, config);
      if (path === "/slack/admin") return await admin(req, config, services);
      if (!config.enabled || !config.key || !config.secret)
        return unavailable();
      if (path === "/slack/home-sync") return await refresh(req);
      if (path !== "/slack" && path !== "/slack/") return unavailable(404);
      return await handler(req);
    } catch {
      return unavailable();
    }
  };
}
