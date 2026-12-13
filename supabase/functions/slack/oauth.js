import { teamId, uuid } from "../_shared/pilot.js";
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
export async function digest(state) {
  return base64(await crypto.subtle.digest("SHA-256", encoder.encode(state)));
}

export const ownerId = () =>
  "chief_" + (crypto.randomUUID() + crypto.randomUUID()).replaceAll("-", "");

// The browser half never goes to Composio. The callback half is never sent
// in the start response. A pasted link, callback URL or account ID alone
// cannot complete the grant in either another user or another browser.
export async function connectedRedirect(req, origin, provider) {
  const query = new URL(req.url).searchParams;
  const challenge = query.get("challenge"),
    status = query.get("status");
  const account = query.get("connected_account_id");
  if (
    !uuid.test(challenge) ||
    !["success", "failed"].includes(status) ||
    ["challenge", "status", "connected_account_id"].some(
      (k) => query.getAll(k).length > 1,
    ) ||
    (status === "success" && !/^ca_[a-zA-Z0-9_-]{4,128}$/.test(account || ""))
  )
    return failure(400);
  const hash = new URLSearchParams({
    [provider + "_state"]: challenge,
    [provider + "_code"]: status === "success" ? await digest(account) : "",
  });
  return new Response(null, {
    status: 303,
    headers: {
      Location: origin + "/#" + hash,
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

// Slack OAuth and the token exchange are handled by Composio. Only a sealed
// connected-account reference is stored. The app signing secret remains in Edge
// so Slack can address its own App Home, slash command and actions directly.
export async function admin(request, config, services) {
  const { rpc, bot } = services;
  return dashboardRequest(
    request,
    config,
    services,
    async (actor, { target, action, state, code, challenge }) => {
      const broker = (operation, fields = {}) =>
        rpc("slack_broker", { target, actor, operation, ...fields });
      const install = (action, fields = {}) =>
        rpc("pilot_install", { target, actor, action, ...fields });
      const ref = async ({ team, sealed }) =>
        JSON.parse(await unseal(config.key, { company: target, team, sealed }));
      const cancel = async (nonce) => {
        const pending = await broker("cancel", { nonce });
        if (!pending?.sealed) return false;
        await bot.revoke(await ref(pending));
        return broker("cleared", { ciphertext: pending.sealed });
      };
      // A paused pilot or missing app signing secret must never prevent the
      // owner from withdrawing a grant. The database disables routing first.
      if (action === "disconnect") {
        const current = await install("disconnect");
        if (!current || !teamId.test(current.team)) return failure(403);
        await bot.revoke(await ref(current));
        if (!(await services.retire(current))) return failure(409);
        return json({ disconnected: true });
      }
      if (action === "cancel")
        return (await cancel(null)) ? json({ cancelled: true }) : failure(403);
      if (
        !config.enabled ||
        !config.clientId ||
        !config.secret ||
        !config.key ||
        !bot.configured
      )
        return failure(503);
      await tokenKey(config.key);
      if (action === "status") {
        const status = await broker("status");
        if (!status) return failure(403);
        if (status.pending) return json({ enabled: false, reason: "pending" });
        const reason = await bot.readiness();
        return json({ enabled: reason === "ready", reason, team: status.team });
      }
      if (action === "start") {
        const state = crypto.randomUUID(),
          challenge = crypto.randomUUID();
        const nonce = await digest(state + ":" + challenge);
        const start = await broker("start", { nonce });
        if (!teamId.test(start?.team || "")) return failure(403);
        const grant = await bot.link(
          ownerId(),
          config.callback + "?challenge=" + challenge,
        );
        // A lost bind acknowledgement is ambiguous. The stored reference, if
        // any, can be cancelled in Connections by the same company owner.
        const ciphertext = await seal(
          config.key,
          target,
          start.team,
          JSON.stringify(grant.reference),
        );
        if (!(await broker("bind", { nonce, ciphertext }))) {
          await bot.revoke(grant.reference);
          return failure(409);
        }
        return json({ url: grant.url, state });
      }
      if (
        action !== "finish" ||
        !uuid.test(state) ||
        !uuid.test(challenge) ||
        typeof code !== "string" ||
        code.length > 44
      )
        return failure(400);
      const nonce = await digest(state + ":" + challenge);
      const pending = await broker("consume", { nonce });
      if (!pending?.sealed || !teamId.test(pending.team)) return failure(403);
      if (!code)
        return (await cancel(nonce)) ? json({ cancelled: true }) : failure(409);
      let identity;
      try {
        const current = await ref(pending);
        if ((await digest(current.account)) !== code) throw Error();
        await bot.verify(current);
        identity = await bot.proxy(current, "auth.test", {});
        if (!identity.ok || identity.team_id !== pending.team) throw Error();
      } catch {
        await cancel(nonce);
        return failure(403);
      }
      // If the DB committed but the response was lost, do not revoke a
      // successful install. Refreshing Connections reads the authoritative row.
      const saved = await install("install", {
        nonce,
        workspace: pending.team,
        bot_id: identity.user_id,
        ciphertext: pending.sealed,
      });
      if (!saved) {
        await cancel(nonce);
        return failure(409);
      }
      return json({ connected: true });
    },
  );
}
