import { threadReadAllowed } from "./thread.js";
import { profiles, configured, approvedRead } from "../composio/providers.js";
// Server only. No agent-controlled URLs, tool discovery, task writes, account
// selection by the browser or credential export. Composio handles OAuth.
import { connectLink, taskId } from "../_shared/taskLinks.js";
import { APP, SCOPES } from "../_shared/pilot.js";
import { day } from "../_shared/playbookSuggestions.js";

const base = "https://backend.composio.dev/api/v3.1/";
const version = "20261201_00";
const accountId = (s) =>
  typeof s === "string" && /^ca_[a-zA-Z0-9_-]{4,128}$/.test(s);
const configId = (s) =>
  typeof s === "string" && /^ac_[a-zA-Z0-9_-]{4,128}$/.test(s);
export const slackRedirect =
  "https://backend.composio.dev/api/v1/auth-apps/add";
const exactScopes = (raw, want) => {
  const list =
    typeof raw === "string"
      ? raw
        ? raw.split(",").map((s) => s.trim())
        : []
      : raw;
  return (
    Array.isArray(list) &&
    list.length === want.length &&
    want.every((x) => list.includes(x))
  );
};
// Composio will not store an empty user-scope list for a custom Slackbot
// config: it fills in broad defaults, or keeps a literal placeholder that
// Slack rejects ("Invalid permissions requested"). So the app requests exactly
// one harmless user scope. emoji:read only lists the workspace's custom emoji.
// No other user scope is ever accepted.
const USER_SCOPES = ["emoji:read"];
const noUserScopes = (value) => value == null || exactScopes(value, []);
const userScopesFor = (toolkit, value) =>
  toolkit === "slackbot" ? exactScopes(value, USER_SCOPES) : noUserScopes(value);
const allowedMethods = new Set([
  "conversations.replies",
  "auth.test",
  "assistant.threads.setSuggestedPrompts",
  "agents.sessions.setStatus",
  "chat.startStream",
  "chat.appendStream",
  "chat.stopStream",
  "users.info",
  "users.list",
  "views.publish",
  "views.open",
  "views.update",
  "chat.postMessage",
  "chat.update",
]);
const queryMethods = new Set(["users.info", "users.list", "conversations.replies"]);
const failure = (reason = "stale", delay = 0) =>
  Object.assign(Error("Provider unavailable"), { reason, delay });

export function clean(value, max) {
  if (typeof value !== "string" || !value.trim()) throw failure();
  const plain = value
    .replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/gu, " ")
    .replace(/\[([^\]]+)\]\(https?:\/\/[^)]*\)/gi, "$1")
    .replace(
      /https?:\/\/\S+|<[@!#][^>]*>|@(channel|everyone|here)\b/gi,
      "[link]",
    )
    .trim()
    .slice(0, max);
  if (!plain) throw failure();
  return plain;
}

// Todoist IDs are not UUIDs. Generate a stable, provider-namespaced UUIDv8
// for the existing unique (generation,issue) key, never a random ID per tick.
async function issueId(id) {
  const digest = await crypto.subtle.digest(
    "SHA-256",
    new TextEncoder().encode("todoist/task/" + id),
  );
  const bytes = new Uint8Array(digest, 0, 16);
  bytes[6] = (bytes[6] & 15) | 128;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join(
    "",
  );
  return [
    hex.slice(0, 8),
    hex.slice(8, 12),
    hex.slice(12, 16),
    hex.slice(16, 20),
    hex.slice(20),
  ].join("-");
}

function calendar(input) {
  if (input == null) return null;
  const s = input.date;
  if (
    typeof s !== "string" ||
    !/^\d{4}-\d\d-\d\d(?:T\d\d:\d\d(?::\d\d(?:\.\d+)?)?(?:Z|[+-]\d\d:\d\d)?)?$/.test(
      s,
    ) ||
    !day(s.slice(0, 10)) ||
    !Number.isFinite(Date.parse(s))
  )
    throw failure();
  return s.slice(0, 10);
}

export function projectInfo(project, id) {
  // Only a personal, non-inbox project. Do not read any tasks if a project
  // has become shared, was archived, or belongs to a team.
  if (
    !taskId(id) ||
    project?.id !== id ||
    (project.is_shared ?? project.shared) !== false ||
    project.shared === true ||
    project.is_link_sharing_enabled === true ||
    project.can_assign_tasks === true ||
    project.inbox_project !== false ||
    project.is_archived !== false ||
    project.is_deleted ||
    project.is_frozen ||
    project.workspace_id != null ||
    project.team_id != null ||
    project.is_team_project
  )
    throw failure("permission");
  return {
    id,
    slugId: id,
    name: clean(project.name, 100),
    url: "https://app.todoist.com/app/project/" + id,
  };
}

export async function taskFacts(page, id) {
  if (!Array.isArray(page?.results) || !Object.hasOwn(page, "next_cursor"))
    throw failure();
  if (page.next_cursor !== null || page.results.length > 100)
    throw failure("capacity");
  const seen = new Set();
  return Promise.all(
    page.results.map(async (row) => {
      if (
        !taskId(row?.id) ||
        seen.has(row.id) ||
        row.project_id !== id ||
        row.is_deleted ||
        row.assignee_id != null ||
        row.responsible_uid != null ||
        !Array.isArray(row.labels) ||
        !row.labels.every((l) => typeof l === "string")
      )
        throw failure("permission");
      seen.add(row.id);
      const blocked = row.labels.some(
        (l) => l.trim().toLowerCase() === "blocked",
      );
      const closed =
        row.checked === true || row.is_completed === true || !!row.completed_at;
      return {
        id: await issueId(row.id),
        key: row.id,
        title: clean(row.content, 180),
        owner: "You",
        url: "https://app.todoist.com/app/task/" + row.id,
        due: calendar(row.deadline) || calendar(row.due),
        state: closed ? "Completed" : blocked ? "Blocked" : "Open",
        blocked,
        closed,
        blocks: false,
      };
    }),
  );
}

// Never use the broad managed Slack apps or a user-token configuration.
// The local app's Client ID, issuer and scope set must all match before consent.
function readConfig(c, toolkit, clientId) {
  const creds = c?.credentials;
  if (
    !configId(c?.id) ||
    c.toolkit?.slug?.toLowerCase() !== toolkit ||
    c.auth_scheme !== "OAUTH2" ||
    c.status !== "ENABLED" ||
    c.proxy_config != null ||
    !userScopesFor(toolkit, creds?.user_scopes)
  )
    return null;
  if (toolkit === "slackbot") {
    if (
      c.is_composio_managed !== false ||
      !clientId ||
      creds?.client_id !== clientId ||
      (creds.oauth_redirect_uri &&
        creds.oauth_redirect_uri !== slackRedirect) ||
      !exactScopes(creds.scopes, SCOPES) ||
      !exactScopes(creds.user_scopes, USER_SCOPES)
    )
      return null;
  } else if (Object.hasOwn(profiles, toolkit)) {
    if (!exactScopes(creds?.scopes, profiles[toolkit].scopes)) return null;
  } else if (
    c.is_composio_managed !== true ||
    !exactScopes(creds?.scopes, ["data:read"])
  )
    return null;
  return c.id;
}

// Never propagate provider payloads, account IDs, signed URLs or error bodies
// in errors or logs. Bound each read before parsing a single page.
async function boundedJson(response) {
  const reader = response.body?.getReader();
  if (!reader) throw failure();
  const decoder = new TextDecoder();
  let text = "",
    size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > 1024 * 1024) {
      await reader.cancel();
      throw failure("capacity");
    }
    text += decoder.decode(value, { stream: true });
  }
  try {
    return JSON.parse(text + decoder.decode());
  } catch {
    throw failure();
  }
}

export function composio(env, request, toolkit = "todoist") {
  const work = Object.hasOwn(profiles, toolkit);
  if (!work && !["todoist", "slackbot"].includes(toolkit))
    throw failure("configuration");
  const bot = toolkit === "slackbot";
  const scopes = work ? profiles[toolkit].scopes : bot ? SCOPES : ["data:read"];
  const clientId = env("SLACK_CLIENT_ID");
  const eligible = (c) => readConfig(c, toolkit, clientId);
  const key = env("COMPOSIO_API_KEY");
  const pinned = env("COMPOSIO_" + toolkit.toUpperCase() + "_AUTH_CONFIG_ID");
  async function call(
    path,
    body,
    method = body ? "POST" : "GET",
    missing = false,
    timeout = 6000,
  ) {
    if (!key) throw failure("configuration");
    const response = await request(base + path, {
      method,
      redirect: "error",
      signal: AbortSignal.timeout(timeout),
      headers: {
        "x-api-key": key,
        Accept: "application/json",
        ...(body && { "Content-Type": "application/json" }),
      },
      ...(body && { body: JSON.stringify(body) }),
    });
    if (missing && response.status === 404) return null;
    if (response.status === 429)
      throw failure(
        "stale",
        Math.max(
          60,
          Math.min(
            86400,
            parseInt(response.headers.get("Retry-After"), 10) || 60,
          ),
        ),
      );
    if (!response.ok)
      throw failure(
        response.status === 401 || response.status === 403
          ? "configuration"
          : "stale",
      );
    return response.status === 204 ? {} : boundedJson(response);
  }
  // Read the toolkit's mandatory scopes at consent time. Even an exact
  // config must not initiate OAuth if the provider would append wider access.
  // The operator sees only compatibility flags, never credential fields.
  async function capability() {
    if (!key) return null;
    try {
      const t = await call("toolkits/" + toolkit);
      const mode = t?.auth_config_details?.find((m) => m.mode === "OAUTH2");
      if (
        t?.slug?.toLowerCase() !== toolkit ||
        t.type !== "native" ||
        !t.enabled ||
        !Array.isArray(mode?.required_scopes)
      )
        return null;
      const fields = mode.fields?.auth_config_creation;
      const all = [...(fields?.required || []), ...(fields?.optional || [])];
      return {
        compatible: mode.required_scopes.every((s) => scopes.includes(s)),
        revoke: mode.is_connection_revoke_supported === true,
        ...(bot && {
          userScopeControl: all.some((f) => f.name === "user_scopes"),
          requiresVerificationToken: Boolean(
            fields?.required?.some((f) => f.name === "verification_token"),
          ),
        }),
      };
    } catch {
      return null;
    }
  }
  async function config() {
    if (work && !configured(env, toolkit)) return null;
    if (pinned) {
      if (!configId(pinned)) return null;
      const item = await call("auth_configs/" + pinned);
      return eligible(item) === pinned ? pinned : null;
    }
    const page = await call(
      "auth_configs?toolkit_slug=" + toolkit + "&show_disabled=false&limit=100",
    );
    if (!Array.isArray(page?.items) || page.next_cursor) return null;
    const safe = page.items.map(eligible).filter(Boolean);
    return safe.length === 1 ? safe[0] : null;
  }
  async function link(user, callback) {
    const [id, policy] = await Promise.all([config(), capability()]);
    if (!id || !policy?.compatible) throw failure("configuration");
    const r = await call("connected_accounts/link", {
      auth_config_id: id,
      user_id: user,
      callback_url: callback,
      experimental: { account_type: "PRIVATE" },
    });
    if (
      !accountId(r.connected_account_id) ||
      !connectLink(r.redirect_url) ||
      (r.experimental && r.experimental.account_type !== "PRIVATE") ||
      !(Date.parse(r.expires_at) > Date.now())
    )
      throw failure();
    return {
      url: r.redirect_url,
      reference: { toolkit, config: id, account: r.connected_account_id, user },
    };
  }

  async function verify(ref, revoking = false) {
    if (
      ref?.toolkit !== toolkit ||
      !accountId(ref?.account) ||
      !configId(ref.config) ||
      !(work
        ? (profiles[toolkit].scope === "org"
            ? /^org:[a-f0-9-]{36}$/
            : /^mgr:[a-f0-9-]{36}:[a-f0-9-]{36}$/
          ).test(ref.user)
        : /^chief_[a-f0-9]{64}$/.test(ref.user))
    )
      throw failure("permission");
    const query = new URLSearchParams({
      toolkit_slugs: toolkit,
      auth_config_ids: ref.config,
      connected_account_ids: ref.account,
      user_ids: ref.user,
      account_type: "PRIVATE",
      limit: "2",
    });
    const page = await call("connected_accounts?" + query);
    if (!Array.isArray(page?.items) || page.next_cursor) throw failure();
    if (page.items.length === 0) {
      if (revoking) {
        const found = await call(
          "connected_accounts/" + ref.account,
          null,
          "GET",
          true,
        );
        if (!found || found.status === "REVOKED") return "REVOKED";
        throw failure("permission");
      }
      throw failure("reconnect");
    }
    const owned = (a) =>
      a?.id === ref.account &&
      a.auth_config?.id === ref.config &&
      a.toolkit?.slug?.toLowerCase() === toolkit &&
      a.auth_config.auth_scheme === "OAUTH2" &&
      (!Object.hasOwn(a, "user_id") || a.user_id === ref.user) &&
      (!a.experimental || a.experimental.account_type === "PRIVATE");
    const a = page.items[0];
    if (page.items.length !== 1 || !owned(a)) throw failure("permission");
    if (revoking) return a.status;
    if (
      a.status !== "ACTIVE" ||
      a.is_disabled !== false ||
      a.auth_config.is_disabled !== false
    )
      throw failure(
        ["REVOKED", "EXPIRED", "FAILED"].includes(a.status)
          ? "reconnect"
          : "permission",
      );
    // List results may omit the requested scope snapshot. Only examine the
    // metadata of this one verified account and reject absent or wider scopes.
    const detail = a.requested_scopes
      ? a
      : await call("connected_accounts/" + ref.account);
    if (
      !owned(detail) ||
      detail.status !== "ACTIVE" ||
      detail.is_disabled !== false ||
      detail.auth_config.is_disabled !== false ||
      !exactScopes(detail.requested_scopes, scopes) ||
      !userScopesFor(toolkit, detail.requested_user_scopes) ||
      (work && (!configured(env, toolkit) || !pinned)) ||
      (pinned && pinned !== ref.config)
    )
      throw failure("permission");
    return "ACTIVE";
  }

  async function revoke(ref) {
    const state = await verify(ref, true);
    if (state === "REVOKED") return;
    if (["INITIATED", "INITIALIZING", "FAILED"].includes(state)) {
      await call("connected_accounts/" + ref.account, null, "DELETE", true);
      return;
    }
    const r = await call("connected_accounts/" + ref.account + "/revoke", {});
    if (
      r?.connected_account?.id !== ref.account ||
      r.connected_account.status !== "REVOKED"
    )
      throw failure();
  }

  async function read(ref, project, tasks) {
    // These two read-only actions are the complete tool surface. Neither the
    // manager nor a model controls the action, query, owner or credentials.
    if (!taskId(project)) throw failure("permission");
    const slug = tasks ? "TODOIST_GET_ALL_TASKS" : "TODOIST_GET_PROJECT";
    const r = await call("tools/execute/" + slug, {
      version,
      user_id: ref.user,
      connected_account_id: ref.account,
      arguments: { project_id: project, ...(tasks ? { limit: 100 } : {}) },
    });
    if (r?.successful !== true || r.error) {
      const status = r?.data?.status_code ?? r?.data?.statusCode;
      throw failure(
        status === 401
          ? "reconnect"
          : [403, 404].includes(status)
            ? "permission"
            : "stale",
      );
    }
    let data = r.data;
    if (typeof data === "string") {
      try {
        data = JSON.parse(data);
      } catch {
        throw failure();
      }
    }
    return data?.response_data ?? data;
  }
  async function observe(ref, id, active) {
    await verify(ref);
    if (!(await active())) throw failure();
    const project_info = projectInfo(await read(ref, id, false), id);
    if (!(await active())) throw failure();
    const issues = await taskFacts(await read(ref, id, true), id);
    return { project_info, issues };
  }
  async function readiness(policy) {
    if (!key) return "missing_key";
    try {
      const [id, p] = await Promise.all([
        config(),
        policy === undefined ? capability() : policy,
      ]);
      if (!p) return "unavailable";
      if (!p.compatible) return "permissions_required";
      return id
        ? "ready"
        : bot
          ? "bot_config_required"
          : "read_only_config_required";
    } catch (e) {
      return e?.reason === "configuration" ? "access_required" : "unavailable";
    }
  }
  // Composio holds the bot token. Only fixed Slack methods may be proxied.
  // No arbitrary endpoints, channel reads, trigger subscriptions or user tokens.
  async function proxy(ref, method, body, scope) {
    if (!bot || ref?.toolkit !== toolkit || !allowedMethods.has(method))
      throw failure("permission");
    if (method === "conversations.replies" && !threadReadAllowed(scope, body)) throw failure("permission");
    let result;
    try {
      result = await call(
        "tools/execute/proxy",
        {
          connected_account_id: ref.account,
          user_id: ref.user,
          endpoint: "https://slack.com/api/" + method,
          method: method === "conversations.replies" ? "GET" : "POST",
          // Slack's users.* read methods ignore a JSON body and answer
          // user_not_found. They only read query parameters.
          ...(queryMethods.has(method)
            ? {
                parameters: Object.entries(body).map(([name, value]) => ({
                  name,
                  value: String(value),
                  type: "query",
                })),
              }
            : { body }),
        },
        "POST",
        false,
        method === "views.open" ? 2050 : 7000,
      );
    } catch (e) {
      if (e?.delay) throw Object.assign(failure(), { retryAfter: e.delay });
      throw e;
    }
    const headers = new Headers(result?.headers || {});
    if (result?.status === 429)
      throw Object.assign(failure(), {
        retryAfter: Math.max(
          60,
          Math.min(86400, parseInt(headers.get("retry-after"), 10) || 60),
        ),
      });
    if (result?.status !== 200 || typeof result?.data?.ok !== "boolean")
      throw failure();
    if (
      method === "auth.test" &&
      result.data.ok &&
      (!/^B[A-Z0-9]{1,31}$/.test(result.data.bot_id || "") ||
        !/^U[A-Z0-9]{1,31}$/.test(result.data.user_id || "") ||
        result.data.is_enterprise_install === true ||
        (result.data.app_id && result.data.app_id !== APP) ||
        (headers.has("x-oauth-scopes") &&
          !exactScopes(headers.get("x-oauth-scopes"), SCOPES)))
    )
      throw failure("permission");
    return result.data;
  }
  const shared = {
    configured: Boolean(key),
    config,
    readiness,
    capability,
    link,
    verify,
    revoke,
  };
  if (work) return { ...shared, ...approvedRead(toolkit, call) };
  return bot ? { ...shared, proxy } : { ...shared, observe };
}
