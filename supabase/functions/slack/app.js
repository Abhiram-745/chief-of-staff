import { threadReadAllowed } from "./thread.js";
import { configured } from "../composio/providers.js";
import { digest } from "./oauth.js";
import { projectServices } from "../_shared/project.js";
import { agentQueue } from "./agent.js";
import { todoistIntegration } from "./todoist.js";
import { composio } from "./composio.js";
import { deliverCard } from "./card.js";
import { PROJECT, APP, playbook, teamId, uuid } from "../_shared/pilot.js";
import { cases } from "../_shared/comparison.js";
import { coach, chooseCoaching, invalid } from "../_shared/responses.js";
import { slackHandler } from "./handler.js";
import { publishHome } from "./interactions.js";
import { admin, connectedRedirect, dashboardRequest, unseal } from "./oauth.js";

const result = (data, status = 200) =>
  Response.json(data, { status, headers: { "Cache-Control": "no-store" } });
const unavailable = (status = 503) => result({ error: "Unavailable" }, status);

// Keep every external destination fixed. Never derive the project, actor,
// credentials, OAuth redirect or Slack method from a submitted dashboard URL.
export function slackRuntime(env, waitUntil, request = fetch, offlineSource) {
  const bot = composio(env, request, "slackbot");
  const url = env("SUPABASE_URL");
  const origin = env("APP_ORIGIN");
  const config = {
    origin: /^https:\/\/[a-z0-9.-]+$/.test(origin) ? origin : "",
    callback: PROJECT + "/functions/v1/slack/callback",
    enabled: bot.configured && env("SLACK_OAUTH_ENABLED") === "true",
    clientId: env("SLACK_CLIENT_ID"),
    secret: env("SLACK_SIGNING_SECRET"),
    app: env("SLACK_APP_ID"),
    key: env("SLACK_TOKEN_ENCRYPTION_KEY"),
  };
  const { user, rpc, operator, service } = projectServices(env, request);
  const retire = ({ team, sealed }) =>
    rpc("retire_install", {
      workspace: team,
      receipt: crypto.randomUUID(),
      event_time: null,
      bot_ids: null,
      expected: sealed,
    });
  const services = { user, rpc, bot, retire };
  function manager(target, who, link) {
    const budget = Number(env("OPENAI_DAILY_BUDGET_CENTS"));
    const capped = Number.isInteger(budget) && budget >= 1 && budget <= 10000;
    const identity = { target, who, link };
    return {
      performance: (
        operation,
        subject = null,
        expected = null,
        details = {},
        receipt = null,
      ) =>
        rpc("performance_slack", {
          ...identity,
          operation,
          subject,
          expected,
          details,
          receipt,
        }),
      async notes(id) {
        if (!link || !configured(env, "googledrive")) return null;
        const ref = await rpc("performance_slack", {
          ...identity,
          operation: "drive",
        });
        if (!ref || ref.config !== env("COMPOSIO_GOOGLEDRIVE_AUTH_CONFIG_ID"))
          return null;
        const drive = composio(env, request, "googledrive");
        await drive.verify(ref);
        const excerpt = await drive.notes(ref, id);
        const current = await rpc("performance_slack", {
          ...identity,
          operation: "drive",
        });
        return current?.id === ref.id ? excerpt : null;
      },
      modelConfigured: Boolean(capped && env("OPENAI_API_KEY")),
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
  function session(install, actor, scope) {
    if (!install || install.duplicate) return install;
    if (
      !teamId.test(install.team) ||
      !uuid.test(install.company) ||
      !install.sealed
    )
      return null;
    const linked = uuid.test(install.manager) && uuid.test(install.binding);
    const link = linked ? install.binding : null;
    // One verification per signed event or worker claim, never a process-wide
    // credential cache. No provider token is unpacked or sent to Slack here.
    let access;
    const checked = async () => {
      const ref = JSON.parse(await unseal(config.key, install));
      try {
        await bot.verify(ref);
      } catch (e) {
        if (e?.reason === "reconnect") await retire(install);
        if (e?.reason === "stale" || !e?.reason)
          throw Object.assign(Error("Bot verification unavailable"), {
            retryAfter: e?.delay || 60,
          });
        throw Object.assign(Error("Bot unavailable"), { rejected: true });
      }
      return ref;
    };
    return {
      origin: config.origin,
      async dashboardLink(destination) {
        if (!linked || !["connections", "settings"].includes(destination))
          return null;
        return (
          config.origin +
          "/#" +
          new URLSearchParams({
            [destination]: await digest(
              install.company + ":" + install.manager,
            ),
          })
        );
      },
      async calendarLink() {
        if (
          !linked ||
          !configured(env, "googlecalendar") ||
          (await rpc("tool_connection", {
            target: install.company,
            who: install.manager,
            tool: "googlecalendar",
            operation: "status",
          })) !== "disconnected"
        )
          return null;
        return (
          config.origin +
          "/#" +
          new URLSearchParams({
            calendar: await digest(install.company + ":" + install.manager),
          })
        );
      },
      calendar: (batch, selection = null) =>
        rpc("calendar_review", {
          target: install.company,
          who: install.manager,
          link,
          batch,
          selection,
        }),
      async ready() {
        const ref = await (access ??= checked());
        const identity = await bot.proxy(ref, "auth.test", {});
        if (!identity.ok || identity.team_id !== install.team) {
          await retire(install);
          throw Error("Bot identity unavailable");
        }
      },
      actor,
      link,
      ...(linked && manager(install.company, install.manager, link)),
      // Only the injected offline regression harness has a staff transport.
      staffSend: Boolean(
        offlineSource && env("SLACK_REVIEWED_SEND_ENABLED") === "true",
      ),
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
        if (
          (method === "conversations.replies" && (!linked || scope?.actor !== actor || scope.team !== install.team || !threadReadAllowed(scope, body))) ||
          (method === "chat.postMessage" &&
            !offlineSource &&
            body.channel !== actor &&
            !/^D[A-Z0-9]{1,31}$/.test(body.channel)) ||
          (method === "chat.update" &&
            !/^D[A-Z0-9]{1,31}$/.test(body.channel)) ||
          (method === "views.publish" && body.user_id !== actor) ||
          (method === "users.info" &&
            (body.user !== actor || Object.keys(body).length !== 1)) ||
          (method === "users.list" &&
            (body.limit !== 1 || Object.keys(body).length !== 1)) ||
          (method.endsWith("Stream") &&
            !/^D[A-Z0-9]{1,31}$/.test(body.channel)) ||
          ((method.startsWith("agents.") || method.startsWith("assistant.")) &&
            !/^D[A-Z0-9]{1,31}$/.test(body.channel_id))
        )
          throw Error("Private destination required");
        const ref = await (access ??= checked());
        const reply = await bot.proxy(ref, method, body, scope);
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
  const deliver = async (card) => {
    if (config.enabled && config.app === APP && config.secret && config.key)
      return deliverCard(session(card.route, card.actor), card, rpc);
    if (!card.patch)
      return rpc("work_receipt", {
        attempt_id: card.attempt,
        outcome: "retry",
      });
  };
  const todoist = todoistIntegration(
    env,
    services,
    request,
    waitUntil,
    config,
    async (card) => {
      const s = session(card.route, card.actor);
      if (!s?.link) throw Error("Pairing unavailable");
      await s.ready();
      return (item) => deliverCard(s, { ...card, item }, rpc);
    },
    async (card) => {
      const budget = Number(env("OPENAI_DAILY_BUDGET_CENTS"));
      if (!Number.isInteger(budget) || budget < 1 || budget > 10000)
        return null;
      const { company: target, manager: who, binding: link } = card.route;
      return chooseCoaching(card, {
        key: env("OPENAI_API_KEY"),
        request,
        reserve: (deeper) =>
          rpc("pilot_reserve", {
            target,
            who,
            link,
            deeper,
            budget_cents: budget,
          }),
      });
    },
  );
  // No work-provider URLs or adapters can be supplied by a deployed request.
  // The isolated historical regression suite injects its own transport.
  const offline = offlineSource?.(env, services, request, waitUntil, deliver);
  const route = async (workspace, sender, receipt, scope) => {
    const load = async (claim) =>
      session(
        await rpc("pilot_route", {
          workspace,
          sender,
          receipt: claim ? receipt : null,
        }),
        sender,
        scope,
      );
    let s = await load(false);
    // Membership in the installed workspace is the credential. users.info is
    // limited to the signed actor. A confirmed email can link an existing
    // member of this company; it is never required and never used as a login.
    if (s && !s.duplicate && !s.link && /^U[A-Z0-9]{1,31}$/.test(sender || "")) {
      try {
        const info = await s.call("users.info", { user: sender });
        const member = info?.user;
        if (
          member?.id === sender &&
          member.team_id === workspace &&
          member.deleted !== true &&
          member.is_bot !== true &&
          member.is_restricted !== true &&
          member.is_ultra_restricted !== true &&
          member.is_stranger !== true
        ) {
          const raw =
            member.profile?.real_name ||
            member.real_name ||
            member.profile?.display_name ||
            "Manager";
          const display_name =
            String(raw)
              .replace(/[\u0000-\u001f]/g, " ")
              .replace(/\s+/g, " ")
              .trim()
              .slice(0, 100) || "Manager";
          await rpc("agent_provision", {
            workspace,
            sender,
            display_name,
            verified_email:
              member.is_email_confirmed === true &&
              typeof member.profile?.email === "string"
                ? member.profile.email
                : null,
          });
        }
      } catch (e) {
        if (!e?.rejected) throw e;
      }
      s = await load(false);
    }
    if (receipt) s = await load(true);
    return s;
  };
  const agents = agentQueue(config, rpc, waitUntil, route);
  const handler = slackHandler(config, {
    enqueue: agents.enqueue,
    revoke: (args) => rpc("retire_install", { ...args, expected: null }),
    route,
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
      scenario,
      history,
    },
  ) {
    const m = manager(target, who, null);
    // Practice and tone checks use no team data: membership is the only read.
    if (["tone", "practice_turn", "debrief"].includes(kind)) {
      const params = { kind, input, deeper, scenario, history };
      if (invalid(params)) return unavailable(400);
      if (!(await m.read("guard"))) return unavailable(403);
      return result(await m.generate(params));
    }
    // Questions about the manager's own commitments and meetings.
    if (kind === "ask" || kind === "slipping") {
      if (
        !Number.isSafeInteger(revision) ||
        typeof deeper !== "boolean" ||
        (technique && !Object.hasOwn(playbook, technique)) ||
        (kind === "ask" &&
          (typeof input !== "string" ||
            !input.trim() ||
            input.length > 400))
      )
        return unavailable(400);
      const [review, meetings] = await Promise.all([
        m.read("review"),
        m.read("meetings"),
      ]);
      if (!review || !meetings) return unavailable(403);
      if (review.revision !== revision || meetings.revision !== revision)
        return unavailable(409);
      const response = await m.generate({
        kind,
        context: {
          today: review.today,
          tasks: review.tasks,
          meetings: meetings.meetings,
        },
        input: kind === "ask" ? input : "",
        deeper,
        technique: technique || review.preferences.technique,
      });
      if ((await m.read("guard"))?.revision !== revision)
        return unavailable(409);
      return result(response);
    }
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
    await publishHome(s, true);
    await rpc("pilot_home_ticket", { nonce, acknowledge: true });
    return new Response(null, { status: 204 });
  }
  const handle = async (req) => {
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
            config.clientId,
          ),
          linear: false,
        });
      if (path === "/slack/source-readiness" && req.method === "POST") {
        if (!(await operator(req.headers))) return unavailable(403);
        const [botPolicy, sourcePolicy] = await Promise.all([
          bot.capability(),
          todoist.capability(),
        ]);
        const [slackbot, source] = await Promise.all([
          bot.readiness(botPolicy),
          todoist.readiness(sourcePolicy),
        ]);
        return result({
          slackbot,
          todoist: source,
          policy: { slackbot: botPolicy, todoist: sourcePolicy },
        });
      }
      if (!config.origin) return unavailable();
      if (path === "/slack/todoist/callback" && req.method === "GET")
        return await todoist.callback(req);
      if (path === "/slack/todoist") return await todoist.dashboard(req);
      if (path === "/slack/linear")
        return offline ? await offline.dashboard(req, config) : unavailable();
      if (path === "/slack/work-sync") {
        if (req.method !== "POST" || req.headers.has("origin"))
          return unavailable(403);
        const body = await req.json();
        if (!uuid.test(body?.ticket) || Object.keys(body).length !== 1)
          return unavailable(400);
        const job = await rpc("work_lease", {
          nonce: body.ticket,
          operation: "claim",
        });
        if (!job) return unavailable(403);
        const engine = job.provider === "todoist" ? todoist : offline;
        if (!engine) return unavailable();
        return (await engine.sync(body.ticket, job))
          ? new Response(null, { status: 204 })
          : unavailable(403);
      }
      if (path === "/slack/coach")
        return await dashboardRequest(req, config, services, assist);
      if (config.app !== APP) return unavailable();
      if (path === "/slack/callback" && req.method === "GET")
        return config.enabled
          ? await connectedRedirect(req, config.origin, "slack")
          : unavailable();
      if (path === "/slack/admin") return await admin(req, config, services);
      if (!config.enabled || !config.key || !config.secret)
        return unavailable();
      if (path === "/slack/drain" && req.method === "POST") {
        if (!(await operator(req.headers))) return unavailable(403);
        return result({ processed: await agents.tick() });
      }
      if (path === "/slack/home-sync") return await refresh(req);
      if (path !== "/slack" && path !== "/slack/") return unavailable(404);
      return await handler(req);
    } catch {
      return unavailable();
    }
  };

  return {
    handle,
    session,
    drain: agents.tick,
    enabled: Boolean(
      config.enabled &&
      config.secret &&
      config.key &&
      config.app === APP &&
      config.origin &&
      config.clientId &&
      url === PROJECT,
    ),
  };
}
export function createApp(env, waitUntil, request = fetch, offlineSource) {
  return slackRuntime(env, waitUntil, request, offlineSource).handle;
}
