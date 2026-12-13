import { PROJECT, uuid } from "../_shared/pilot.js";
import { projectServices } from "../_shared/project.js";
import { connectedRedirect, dashboardRequest, digest } from "../slack/oauth.js";
import { composio } from "../slack/composio.js";
import {
  profiles,
  configured,
  resourceFor,
  workIdentity,
} from "./providers.js";
import { normalise, verifiedEvent } from "./events.js";

const reply = (data, status = 200) =>
  Response.json(data, { status, headers: { "Cache-Control": "no-store" } });
const deny = (status = 403) =>
  reply(
    { error: "Connection unavailable. Check your permissions or try again." },
    status,
  );
const root = PROJECT + "/functions/v1/composio";
export function integrations(env, request = fetch) {
  const { service, user, rpc } = projectServices(env, request);
  const origin = env("APP_ORIGIN");
  const active =
    env("SLACK_OAUTH_ENABLED") === "true" &&
    Boolean(env("SLACK_SIGNING_SECRET"));
  return async (req) => {
    try {
      if (env("SUPABASE_URL") !== PROJECT || !service) return deny(503);
      const path = new URL(req.url).pathname.replace(/^\/functions\/v1\//, "/");
      if (path === "/composio/events") {
        const message = await verifiedEvent(
          req,
          env("COMPOSIO_WEBHOOK_SECRET"),
        );
        if (!message) return deny();
        const event = normalise(message);
        if (
          event &&
          (event.fact.kind === "expired" ||
            (active && configured(env, event.tool)))
        )
          await rpc("tool_event", event);
        return new Response(null, { status: 204 });
      }
      if (!/^https:\/\/[a-z0-9.-]+$/.test(origin)) return deny(503);
      if (path === "/composio/callback" && req.method === "GET")
        return connectedRedirect(req, origin, "tool");
      if (path !== "/composio/connect") return deny(404);
      return dashboardRequest(
        req,
        { origin },
        { user },
        async (
          who,
          { target, action, provider, resource, state, challenge, code },
        ) => {
          if (action === "catalogue") {
            const check = (tool) =>
              rpc("tool_connection", {
                target,
                who,
                tool,
                operation: "status",
              });
            const [manager, org] = await Promise.all([
              check("googlecalendar"),
              check("github"),
            ]);
            if (!manager && !org) return deny();
            return reply({
              enabled: Object.keys(profiles).filter(
                (tool) =>
                  active &&
                  configured(env, tool) &&
                  (profiles[tool].scope === "org" ? org : manager),
              ),
            });
          }
          if (!Object.hasOwn(profiles, provider)) return deny(400);
          const control = (operation, details = {}) =>
            rpc("tool_connection", {
              target,
              who,
              tool: provider,
              operation,
              details,
            });
          if (action === "disconnect")
            return (await control("disconnect"))
              ? reply({ disconnected: true })
              : deny();
          if (!(await control("status"))) return deny();
          if (action === "status")
            return reply({ enabled: active && configured(env, provider) });
          if (!active || !configured(env, provider)) return deny(503);
          if (action === "scan")
            return (await control("scan"))
              ? reply({ scheduled: true })
              : deny(409);
          const api = composio(env, request, provider);
          if (action === "start") {
            const project = resourceFor(provider, resource);
            if (profiles[provider].scope === "org" && !project)
              return deny(400);
            const id = env(
              "COMPOSIO_" + provider.toUpperCase() + "_AUTH_CONFIG_ID",
            );
            const browser = crypto.randomUUID(),
              correlation = crypto.randomUUID();
            const hash = await digest(browser + ":" + correlation);
            const ref = await control("start", {
              config: id,
              resource: project,
              hash,
            });
            if (!ref || ref.user !== workIdentity(provider, target, who))
              return deny(409);
            let result;
            try {
              result = await api.link(
                ref.user,
                root + "/callback?challenge=" + correlation,
              );
              if (
                !(await control("bind", {
                  hash,
                  account: result.reference.account,
                }))
              ) {
                await api.revoke(result.reference);
                throw Error("Grant cancelled");
              }
              return reply({ state: browser, url: result.url });
            } catch {
              await control("abort", { hash });
              return deny(503);
            }
          }
          if (
            action !== "finish" ||
            !uuid.test(state) ||
            !uuid.test(challenge) ||
            typeof code !== "string" ||
            code.length > 44
          )
            return deny(400);
          const hash = await digest(state + ":" + challenge);
          const ref = await control("consume", { hash });
          if (!ref) return deny();
          try {
            if (
              !code ||
              code !== (await digest(ref.account)) ||
              ref.user !== workIdentity(provider, target, who)
            )
              throw Error();
            await api.verify(ref);
          } catch {
            await control("abort", { hash });
            return code ? deny() : reply({ cancelled: true });
          }
          if (!(await control("activate", { hash, account: ref.account })))
            return deny(409);
          return reply({ connected: true });
        },
      );
    } catch {
      return deny(503);
    }
  };
}
