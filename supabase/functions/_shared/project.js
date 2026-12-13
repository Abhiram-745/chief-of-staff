import { PROJECT, uuid } from "./pilot.js";
export function projectServices(env, request = fetch) {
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
  // A project's current sb_secret key and the Edge runtime's legacy service
  // JWT need not be identical. Let the same project's service-only RPC
  // authorize the supplied credential. Never add our own privilege here.
  async function operator(headers) {
    if (headers.has("origin")) return false;
    const bearer = headers
      .get("authorization")
      ?.match(/^Bearer ([\w.-]{24,4096})$/)?.[1];
    const apikey = headers.get("apikey") || (bearer && anonymous);
    if (!apikey || !/^[\w.-]{24,4096}$/.test(apikey)) return false;
    try {
      const check = await post(
        "/rest/v1/rpc/pilot_health",
        { apikey, ...(bearer && { Authorization: "Bearer " + bearer }) },
        {},
      );
      if (!check.ok) {
        await check.body?.cancel();
        return false;
      }
      const data = await check.json();
      return (
        Number.isInteger(data?.approved) && typeof data?.cron === "boolean"
      );
    } catch {
      return false;
    }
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
  return { user, rpc, operator, service };
}
