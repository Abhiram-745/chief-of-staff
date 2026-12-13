import { SCOPES as scopes, teamId, uuid } from "../_shared/pilot.js";
const encoder = new TextEncoder();
const base64 = (bytes) => btoa(String.fromCharCode(...new Uint8Array(bytes)));
const decode = (value) => Uint8Array.from(atob(value), (c) => c.charCodeAt(0));
const json = (data, status = 200) =>
  Response.json(data, { status, headers: { "Cache-Control": "no-store" } });
const failure = (status) =>
  json({ error: "Slack connection unavailable" }, status);

function tokenKey(key) {
  const raw = decode(key);
  if (raw.length !== 32) throw Error("Invalid encryption configuration");
  return crypto.subtle.importKey("raw", raw, "AES-GCM", false, [
    "encrypt",
    "decrypt",
  ]);
}
function parameters(iv, company, team) {
  return {
    name: "AES-GCM",
    iv,
    additionalData: encoder.encode(company + ":" + team),
  };
}
export async function seal(key, company, team, token) {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const encrypted = await crypto.subtle.encrypt(
    parameters(iv, company, team),
    await tokenKey(key),
    encoder.encode(token),
  );
  return base64(iv) + "." + base64(encrypted);
}
export async function unseal(key, { company, team, sealed }) {
  const [iv, data] = sealed.split(".");
  return new TextDecoder().decode(
    await crypto.subtle.decrypt(
      parameters(decode(iv), company, team),
      await tokenKey(key),
      decode(data),
    ),
  );
}
async function digest(state) {
  return base64(await crypto.subtle.digest("SHA-256", encoder.encode(state)));
}

export function callback(request, config, provider = "slack") {
  if (!config.origin || !config.enabled) return failure(503);
  const params = new URL(request.url).searchParams;
  const state = params.get("state") || "";
  if (
    !uuid.test(state) ||
    params.getAll("state").length !== 1 ||
    params.getAll("code").length > 1 ||
    (params.has("error") && params.has("code"))
  )
    return failure(400);
  const code = params.get("code") || "";
  if (code.length > 1024) return failure(400);
  // Return through the fixed dashboard origin. The browser must still have the initiating session.
  return new Response(null, {
    status: 303,
    headers: {
      Location:
        config.origin +
        "/#" +
        new URLSearchParams({
          [provider + "_state"]: state,
          [provider + "_code"]: code,
        }),
      "Referrer-Policy": "no-referrer",
      "Cache-Control": "no-store",
    },
  });
}

export async function dashboardRequest(request, config, services, run) {
  if (!config.origin || request.headers.get("origin") !== config.origin)
    return failure(403);
  const cors = {
    "Access-Control-Allow-Origin": config.origin,
    "Access-Control-Allow-Headers":
      "authorization, apikey, content-type, x-client-info",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    Vary: "Origin",
  };
  if (request.method === "OPTIONS")
    return new Response(null, { status: 204, headers: cors });
  async function handle() {
    if (request.method !== "POST") return failure(405);
    const auth = request.headers.get("authorization");
    if (!auth?.startsWith("Bearer ")) return failure(401);
    const actor = await services.user(auth);
    if (!actor) return failure(401);
    const body = await request.json();
    if (!uuid.test(body?.target)) return failure(400);
    return run(actor, body);
  }
  let response;
  try {
    response = await handle();
  } catch {
    response = failure(502);
  }
  for (const [key, value] of Object.entries(cors))
    response.headers.set(key, value);
  return response;
}

export async function admin(request, config, services) {
  return dashboardRequest(
    request,
    config,
    services,
    async (actor, { target, action, state, code }) => {
      const manage = (action, values = {}) =>
        services.rpc("pilot_install", { actor, target, action, ...values });
      if (action === "disconnect") {
        const installation = await manage("disconnect");
        if (!installation || !teamId.test(installation.team))
          return failure(403);
        const token = await unseal(config.key, installation);
        const response = await services.slack("auth.revoke", {}, token);
        if (response.ok && response.revoked !== true) return failure(502);
        if (
          !response.ok &&
          !["token_revoked", "invalid_auth", "account_inactive"].includes(
            response.error,
          )
        )
          return failure(502);
        await services.retire(installation);
        return json({ disconnected: true });
      }
      if (
        !config.enabled ||
        !config.clientId ||
        !config.clientSecret ||
        !config.secret ||
        !config.app ||
        !config.key
      )
        return failure(503);
      await tokenKey(config.key);
      if (action === "start") {
        const state = crypto.randomUUID();
        const permitted = await manage("start", { nonce: await digest(state) });
        if (!teamId.test(permitted)) return failure(403);
        const query = new URLSearchParams({
          client_id: config.clientId,
          scope: scopes.join(","),
          team: permitted,
          redirect_uri: config.callback,
          state,
        });
        return json({ url: "https://slack.com/oauth/v2/authorize?" + query });
      }
      if (
        action !== "finish" ||
        !uuid.test(state) ||
        typeof code !== "string" ||
        code.length > 1024
      )
        return failure(400);
      const nonce = await digest(state);
      const permitted = await manage("consume", { nonce });
      if (!teamId.test(permitted)) return failure(403);
      if (!code) return json({ cancelled: true });
      const grant = await services.slack("oauth.v2.access", {
        client_id: config.clientId,
        client_secret: config.clientSecret,
        redirect_uri: config.callback,
        code,
      });
      const team = grant.team?.id;
      const granted = new Set(
        typeof grant.scope === "string" ? grant.scope.split(",") : [],
      );
      if (
        !grant.ok ||
        grant.app_id !== config.app ||
        team !== permitted ||
        grant.is_enterprise_install ||
        !/^U[A-Z0-9]+$/.test(grant.bot_user_id || "") ||
        grant.token_type !== "bot" ||
        typeof grant.access_token !== "string" ||
        !grant.access_token ||
        grant.refresh_token ||
        grant.authed_user?.access_token ||
        grant.authed_user?.scope ||
        grant.incoming_webhook ||
        granted.size !== scopes.length ||
        !scopes.every((scope) => granted.has(scope))
      )
        return failure(403);
      const identity = await services.slack(
        "auth.test",
        {},
        grant.access_token,
      );
      if (
        !identity.ok ||
        identity.team_id !== team ||
        identity.user_id !== grant.bot_user_id
      )
        return failure(403);
      const ciphertext = await seal(
        config.key,
        target,
        team,
        grant.access_token,
      );
      if (
        !(await manage("install", {
          nonce,
          workspace: team,
          bot_id: grant.bot_user_id,
          ciphertext,
        }))
      )
        return failure(409);
      return json({ connected: true });
    },
  );
}
