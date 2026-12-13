import { PROJECT, uuid } from "../supabase/functions/_shared/pilot.js";
import {
  dashboardRequest,
  seal,
  unseal,
} from "../supabase/functions/slack/oauth.js";

// One selected project. No workspace search, comments, history, descriptions,
// email addresses or connected documents. Relations return only set membership.
const query = `query SelectedProject($where: ProjectFilter!) {
  projects(first: 1, filter: $where) {
    nodes {
      id slugId name url
      issues(first: 100) {
        pageInfo { hasNextPage }
        nodes { id identifier title url dueDate state { name type } assignee { displayName } }
      }
      blocked: issues(first: 100, filter: {hasBlockedByRelations: {eq: true}}) {
        pageInfo { hasNextPage } nodes { id }
      }
      blocking: issues(first: 100, filter: {hasBlockingRelations: {eq: true}}) {
        pageInfo { hasNextPage } nodes { id }
      }
    }
  }
}`;
const base = "https://api.linear.app";
const callback = PROJECT + "/functions/v1/slack/linear/callback";
const digest = async (value) =>
  btoa(
    String.fromCharCode(
      ...new Uint8Array(
        await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value)),
      ),
    ),
  );
const reply = (body, status = 200) =>
  Response.json(body, { status, headers: { "Cache-Control": "no-store" } });
const failure = (reason = "stale", delay = 0) =>
  Object.assign(Error("Source unavailable"), { reason, delay });
const text = (s, max) => {
  if (typeof s !== "string" || !s.trim()) throw failure();
  return s
    .replace(/[\u0000-\u001f\u007f\u202a-\u202e\u2066-\u2069]/gu, " ")
    .trim()
    .slice(0, max);
};
const safeLink = (value) => {
  const url = new URL(value);
  if (url.origin !== "https://linear.app" || url.username || url.password)
    throw failure();
  return url.pathname;
};
export function projectSelector(value) {
  if (typeof value !== "string" || value.length > 500) return null;
  const input = value.trim();
  if (uuid.test(input)) return { id: input.toLowerCase() };
  try {
    const match = safeLink(input).match(
      /^\/([a-zA-Z0-9_-]+)\/project\/[^/]*?([a-f0-9]{12})(?:\/.*)?$/i,
    );
    if (match) return { slugId: match[2].toLowerCase(), workspace: match[1] };
  } catch {}
  return null;
}

function full(field) {
  if (field?.pageInfo?.hasNextPage === true) throw failure("capacity");
  if (
    field?.pageInfo?.hasNextPage !== false ||
    !Array.isArray(field.nodes) ||
    field.nodes.length > 100
  )
    throw failure();
  return field.nodes;
}
export function projectFacts(project, expected) {
  if (!project) throw failure("permission");
  if (
    !uuid.test(project.id) ||
    !/^[a-z0-9]{6,32}$/i.test(project.slugId) ||
    (expected.id
      ? expected.id !== project.id
      : expected.slugId !== project.slugId)
  )
    throw failure("permission");
  const path = safeLink(project.url);
  const projectPath = path.match(
    /^\/([a-zA-Z0-9_-]+)\/project\/([^/]+)(?:\/.*)?$/,
  );
  if (!projectPath || !projectPath[2].endsWith(project.slugId)) throw failure();
  if (expected.workspace && expected.workspace !== projectPath[1])
    throw failure("permission");
  const blocked = new Set(full(project.blocked).map((row) => row.id));
  const blocking = new Set(full(project.blocking).map((row) => row.id));
  const issues = full(project.issues)
    .map((row) => {
      const issuePath = safeLink(row.url);
      if (
        !uuid.test(row.id) ||
        !/^[A-Z0-9_-]{1,32}-[0-9]+$/i.test(row.identifier) ||
        (!issuePath.startsWith(
          "/" + projectPath[1] + "/issue/" + row.identifier + "/",
        ) &&
          issuePath !== "/" + projectPath[1] + "/issue/" + row.identifier) ||
        ![
          "triage",
          "backlog",
          "unstarted",
          "started",
          "completed",
          "canceled",
          "duplicate",
        ].includes(row.state?.type) ||
        (row.dueDate !== null && !/^\d{4}-\d{2}-\d{2}$/.test(row.dueDate))
      )
        throw failure();
      const state = text(row.state.name, 60);
      return {
        id: row.id,
        key: row.identifier,
        title: text(row.title, 180),
        url:
          "https://linear.app/" + projectPath[1] + "/issue/" + row.identifier,
        owner: row.assignee ? text(row.assignee.displayName, 80) : "Unassigned",
        due: row.dueDate,
        state,
        closed: ["completed", "duplicate", "canceled"].includes(row.state.type),
        blocked: blocked.has(row.id) || /^blocked$/i.test(state),
        blocks: blocking.has(row.id),
      };
    })
    .filter(
      (_, index) =>
        !["canceled", "duplicate"].includes(
          project.issues.nodes[index].state.type,
        ),
    );
  return {
    project_info: {
      id: project.id,
      slugId: project.slugId,
      name: text(project.name, 100),
      url: "https://linear.app" + path,
    },
    issues,
  };
}

export function linearIntegration(env, services, request, waitUntil, deliver) {
  const id = env("LINEAR_CLIENT_ID");
  const secret = env("LINEAR_CLIENT_SECRET");
  const key = env("LINEAR_TOKEN_ENCRYPTION_KEY");
  const enabled =
    env("LINEAR_OAUTH_ENABLED") === "true" && Boolean(id && secret && key);
  const encrypt = (company, manager, generation, grant) =>
    seal(
      key,
      company,
      "linear:" + manager + ":" + generation,
      JSON.stringify(grant),
    );
  const http = (path, body, access) =>
    request(base + path, {
      method: "POST",
      signal: AbortSignal.timeout(8000),
      redirect: "error",
      headers: access
        ? {
            Authorization: "Bearer " + access,
            "Content-Type": "application/json",
          }
        : { "Content-Type": "application/x-www-form-urlencoded" },
      body: access ? JSON.stringify(body) : new URLSearchParams(body),
    });
  async function exchange(fields) {
    const r = await http("/oauth/token", {
      client_id: id,
      client_secret: secret,
      ...fields,
    });
    if (!r.ok)
      throw failure([400, 401].includes(r.status) ? "reconnect" : "stale");
    const t = await r.json();
    const scope = Array.isArray(t.scope)
      ? t.scope
      : String(t.scope).split(/[ ,]+/);
    if (
      scope.length !== 1 ||
      scope[0] !== "read" ||
      t.token_type?.toLowerCase() !== "bearer" ||
      typeof t.access_token !== "string" ||
      !t.access_token ||
      typeof t.refresh_token !== "string" ||
      !t.refresh_token ||
      !Number.isInteger(t.expires_in) ||
      t.expires_in < 60
    ) {
      if (t.access_token)
        await revoke({ access: t.access_token, refresh: t.refresh_token });
      throw failure("reconnect");
    }
    return {
      access: t.access_token,
      refresh: t.refresh_token,
      expires: Date.now() + t.expires_in * 1000,
    };
  }
  async function revoke(grant) {
    // Revoke refresh capability first. Do not declare an ambiguous failure a success.
    for (const kind of ["refresh", "access"]) {
      if (!grant[kind]) continue;
      const r = await http("/oauth/revoke", {
        token: grant[kind],
        token_type_hint: kind + "_token",
      });
      if (!r.ok) {
        const body = await r.json().catch(() => null);
        if (r.status !== 400 || body?.error !== "invalid_token")
          throw failure();
      }
    }
  }
  async function observe(token, project) {
    const where = project.id
      ? { id: { eq: project.id } }
      : { slugId: { eq: project.slugId } };
    const r = await http("/graphql", { query, variables: { where } }, token);
    if (r.status === 401) throw failure("reconnect");
    if (r.status === 403) throw failure("permission");
    if (!r.ok)
      throw failure("stale", Number(r.headers.get("Retry-After")) || 0);
    const body = await r.json();
    if (body.errors?.length) {
      const code = body.errors[0]?.extensions?.code;
      throw failure(
        code === "AUTHENTICATION_ERROR"
          ? "reconnect"
          : code === "FORBIDDEN"
            ? "permission"
            : "stale",
        code === "RATELIMITED" ? Number(r.headers.get("Retry-After")) || 0 : 0,
      );
    }
    if (!Array.isArray(body.data?.projects?.nodes)) throw failure();
    return projectFacts(body.data.projects.nodes[0], project);
  }

  async function sync(nonce, claimed) {
    if (!uuid.test(nonce) || !key) return false;
    const lease = (operation, details = {}) =>
      services.rpc("work_lease", { nonce, operation, details });
    const job = claimed || (await lease("claim"));
    if (!job) return false;
    try {
      let grant = JSON.parse(
        await unseal(key, {
          company: job.company,
          team: "linear:" + job.manager + ":" + job.generation,
          sealed: job.sealed,
        }),
      );
      if (job.revoke) {
        await revoke(grant);
        return Boolean(await lease("revoked"));
      }
      if (!enabled || env("SLACK_OAUTH_ENABLED") !== "true") throw failure();
      if (grant.expires <= Date.now() + 120000) {
        grant = await exchange({
          grant_type: "refresh_token",
          refresh_token: grant.refresh,
        });
        const sealed = await encrypt(
          job.company,
          job.manager,
          job.generation,
          grant,
        );
        if (!(await lease("renew", { sealed }))) {
          await revoke(grant);
          return false;
        }
      }
      if (!(await lease("active"))) return false;
      const snapshot = await observe(grant.access, job.project);
      if (!(await services.rpc("work_observe", { nonce, ...snapshot })))
        return false;
    } catch (error) {
      const reason = ["reconnect", "permission", "capacity"].includes(
        error?.reason,
      )
        ? error.reason
        : "stale";
      await lease("fail", {
        reason,
        delay: Math.min(86400, Math.max(0, Math.ceil(error?.delay || 0))),
      });
      console.warn("Project check unavailable", reason);
      return false;
    }
    const card = await services.rpc("work_card", { nonce });
    if (card) await deliver(card);
    return true;
  }
  function dashboard(req, config) {
    return dashboardRequest(
      req,
      config,
      services,
      async (who, { target, action, state, code, project, alerts }) => {
        const control = (operation, details = {}) =>
          services.rpc("work_connect", { target, who, operation, details });
        const denied = () =>
          reply({ error: "Review the connection and retry." }, 403);
        if (action === "status") {
          if (
            !(await services.rpc("pilot_read", {
              target,
              who,
              link: null,
              section: "guard",
            }))
          )
            return denied();
          return reply({ enabled: enabled && config.enabled });
        }
        if (action === "disconnect") {
          if (!(await control(action))) return denied();
        } else {
          if (!enabled || !config.enabled)
            return reply({ error: "Setup required" }, 503);
          if (action === "start") {
            const state = crypto.randomUUID();
            const proof =
              crypto.randomUUID().replaceAll("-", "") +
              crypto.randomUUID().replaceAll("-", "");
            if (!(await control("start", { hash: await digest(state), proof })))
              return denied();
            const challenge = (await digest(proof))
              .replaceAll("+", "-")
              .replaceAll("/", "_")
              .replace(/=+$/, "");
            const params = new URLSearchParams({
              client_id: id,
              scope: "read",
              response_type: "code",
              redirect_uri: callback,
              state,
              code_challenge: challenge,
              code_challenge_method: "S256",
            });
            return reply({
              url: "https://linear.app/oauth/authorize?" + params,
            });
          }
          if (action === "finish") {
            if (
              !uuid.test(state) ||
              typeof code !== "string" ||
              code.length > 1024
            )
              return denied();
            const attempt = await control("consume", {
              hash: await digest(state),
            });
            if (!attempt) return denied();
            if (!code) return reply({ cancelled: true });
            const grant = await exchange({
              grant_type: "authorization_code",
              redirect_uri: callback,
              code_verifier: attempt.proof,
              code,
            });
            const sealed = await encrypt(
              target,
              who,
              attempt.generation,
              grant,
            );
            if (
              !(await control("grant", {
                sealed,
                generation: attempt.generation,
              }))
            ) {
              await revoke(grant);
              return denied();
            }
            return reply({ connected: true });
          }
          if (action === "select") {
            const choice = projectSelector(project);
            if (!choice || typeof alerts !== "boolean")
              return reply({ error: "Invalid project" }, 400);
            if (!(await control(action, { project: choice, alerts })))
              return denied();
          } else if (action === "retry") {
            if (!(await control(action)))
              return reply({ error: "Try again in a minute" }, 429);
          } else if (action === "alerts" && typeof alerts === "boolean") {
            if (!(await control(action, { alerts }))) return denied();
            return reply({ saved: true });
          } else return denied();
        }
        const ticket = await services.rpc("work_request", { target, who });
        if (ticket)
          waitUntil(
            sync(ticket).catch(() =>
              console.warn("Project worker unavailable"),
            ),
          );
        return reply({ saved: true });
      },
    );
  }
  return { dashboard, sync, enabled };
}
