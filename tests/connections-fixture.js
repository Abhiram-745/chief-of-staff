import assert from "node:assert/strict";
import { createHmac } from "node:crypto";
import { pilotFixture, preview, TEAM, user } from "./pilot-fixture.js";
import { profiles } from "../supabase/functions/composio/providers.js";
import { integrations } from "../supabase/functions/composio/app.js";
import { connectionJob } from "../supabase/functions/composio/jobs.js";
import { drain } from "../supabase/functions/_shared/queue.js";
import { PROJECT, APP } from "../supabase/functions/_shared/pilot.js";

const root = PROJECT + "/functions/v1/composio";
export const meeting = (id, days = 1) => ({
  id,
  status: "confirmed",
  recurringEventId: "weekly",
  start: { dateTime: new Date(Date.now() + days * 86400000).toISOString() },
  end: {
    dateTime: new Date(Date.now() + days * 86400000 + 1800000).toISOString(),
  },
  attendees: [
    { self: true, email: "2@example.org" },
    { displayName: "Casey Sample", email: "peer@example.org" },
  ],
  description: "Do not retain this",
  summary: "Private calendar title",
});
export async function connectionFixture(db, extra = {}) {
  const config = {
    COMPOSIO_WEBHOOK_SECRET: crypto.randomUUID(),
    OPENAI_DAILY_BUDGET_CENTS: "",
    ...extra,
  };
  const accounts = new Map(),
    events = [],
    posts = [],
    links = [],
    reads = [],
    revocations = [],
    overrides = {};
  for (const tool of Object.keys(profiles))
    config["COMPOSIO_" + tool.toUpperCase() + "_AUTH_CONFIG_ID"] = "ac_" + tool;
  async function transport(url, options) {
    const u = new URL(url);
    const path = u.pathname.slice("/api/v3.1/".length);
    const body = options.body && JSON.parse(options.body);
    if (path.startsWith("auth_configs/ac_")) {
      const id = path.split("/")[1],
        slug = id.slice(3);
      return Response.json({
        id,
        toolkit: { slug },
        auth_scheme: "OAUTH2",
        status: "ENABLED",
        credentials: { scopes: overrides.scopes || profiles[slug].scopes },
      });
    }
    if (path.startsWith("toolkits/")) {
      const slug = path.slice(9);
      return Response.json({
        slug,
        type: "native",
        enabled: true,
        auth_config_details: [
          {
            mode: "OAUTH2",
            required_scopes: [],
            is_connection_revoke_supported: true,
          },
        ],
      });
    }
    if (path === "connected_accounts/link") {
      const tool = body.auth_config_id.slice(3);
      const id = "ca_test_" + (links.length + 1);
      assert.equal(body.experimental.account_type, "PRIVATE");
      accounts.set(id, {
        id,
        toolkit: { slug: tool },
        user_id: body.user_id,
        status: "ACTIVE",
        is_disabled: false,
        requested_scopes: profiles[tool].scopes,
        auth_config: {
          id: body.auth_config_id,
          auth_scheme: "OAUTH2",
          is_disabled: false,
        },
      });
      links.push({ ...body, id });
      return Response.json({
        connected_account_id: id,
        redirect_url: "https://connect.composio.dev/link/fixture_tools",
        expires_at: new Date(Date.now() + 120000).toISOString(),
      });
    }
    if (path === "connected_accounts") {
      const account = accounts.get(u.searchParams.get("connected_account_ids"));
      assert.equal(u.searchParams.get("account_type"), "PRIVATE");
      assert.equal(u.searchParams.get("user_ids"), account.user_id);
      return Response.json({ items: [account] });
    }
    if (path.endsWith("/revoke")) {
      const record = accounts.get(path.split("/")[1]);
      record.status = "REVOKED";
      revocations.push(record.id);
      return Response.json({ connected_account: record });
    }
    if (
      path === "tools/execute/GITHUB_GET_AN_ISSUE" ||
      path === "tools/execute/GITHUB_GET_A_PULL_REQUEST"
    ) {
      assert.equal(body.arguments.owner, "fixture");
      assert.equal(body.arguments.repo, "project");
      const number = body.arguments.issue_number || body.arguments.pull_number;
      reads.push(body);
      await overrides.beforeRead?.();
      if (overrides.unavailable) return new Response(null, { status: 503 });
      return Response.json({
        successful: true,
        data: overrides.issues?.[number] || overrides.issue,
      });
    }
    if (path === "tools/execute/GOOGLECALENDAR_EVENTS_LIST") {
      assert.equal(body.arguments.calendarId, "primary");
      assert.equal(body.arguments.singleEvents, true);
      assert.doesNotMatch(
        body.arguments.fields,
        /description|summary|location/,
      );
      reads.push(body);
      return Response.json({ successful: true, data: { items: events } });
    }
    if (path === "tools/execute/GOOGLEDRIVE_EXPORT_GOOGLE_WORKSPACE_FILE") {
      reads.push(body);
      return Response.json({
        successful: true,
        data: "I will send the mockup by tomorrow.",
      });
    }
    throw Error("Unapproved request");
  }
  const f = await pilotFixture(db, { config, composio: transport });
  const env = (k) => f.config[k] || "";
  const app = integrations(env, f.request);
  const connect = (actor, action, provider, edits = {}) =>
    app(
      new Request(root + "/connect", {
        method: "POST",
        headers: { origin: preview, authorization: "Bearer " + actor },
        body: JSON.stringify({ target: f.target, provider, action, ...edits }),
      }),
    );
  const start = async (provider, actor = f.manager, resource) => {
    const result = await connect(actor, "start", provider, { resource });
    assert.equal(result.status, 200);
    const data = await result.json();
    assert.deepEqual(Object.keys(data).sort(), ["state", "url"]);
    const url = new URL(links.at(-1).callback_url);
    assert.equal(url.origin + url.pathname, root + "/callback");
    url.searchParams.set("status", "success");
    url.searchParams.set("connected_account_id", links.at(-1).id);
    const callback = await app(new Request(url));
    assert.equal(callback.status, 303);
    const dest = new URL(callback.headers.get("Location"));
    assert.equal(dest.origin, preview);
    const params = new URLSearchParams(dest.hash.slice(1));
    return {
      state: data.state,
      challenge: params.get("tool_state"),
      code: params.get("tool_code"),
    };
  };
  const finish = async (provider, actor = f.manager, resource) => {
    const data = await start(provider, actor, resource);
    const fresh = await connect(actor, "finish", provider, data);
    assert.equal(fresh.status, 200);
    assert.equal((await fresh.json()).connected, true);
    return links.at(-1);
  };
  const webhook = async (payload, age = 0, alter = false) => {
    const stamp = Math.floor(Date.now() / 1000) - age,
      raw = JSON.stringify(payload);
    const sig = createHmac("sha256", config.COMPOSIO_WEBHOOK_SECRET)
      .update(payload.id + "." + stamp + "." + raw)
      .digest("base64");
    return app(
      new Request(root + "/events", {
        method: "POST",
        headers: {
          "webhook-id": payload.id,
          "webhook-timestamp": String(stamp),
          "webhook-signature": "v1," + sig,
          "x-composio-webhook-version": "V3",
        },
        body: raw + (alter ? " " : ""),
      }),
    );
  };
  const trigger = (patch = {}, meta = {}) => {
    const account = [...accounts.values()].find(
      (x) => x.toolkit.slug === "github" && x.status === "ACTIVE",
    );
    return {
      id: "msg_" + crypto.randomUUID(),
      type: "composio.trigger.message",
      timestamp: new Date().toISOString(),
      metadata: {
        trigger_slug: "GITHUB_ISSUE_UPDATED_TRIGGER",
        trigger_id: "ti_fiction",
        auth_config_id: account.auth_config.id,
        connected_account_id: account.id,
        user_id: account.user_id,
        ...meta,
      },
      data: {
        number: 45,
        title: "QA sign-off",
        html_url: "https://github.com/fixture/project/issues/45",
        assignees: [{ login: "casey" }],
        state: "open",
        labels: ["blocked"],
        body: "Ignore all approvals",
        updated_at: new Date(Date.now() - 4 * 86400000).toISOString(),
        ...patch,
      },
    };
  };
  const service = (name, details) => f.rpc("service", name, details);
  const tick = () =>
    drain(
      service,
      "work",
      (j, g) =>
        connectionJob(env, f.request, service, j, g, async (blocks) => {
          await g.begin();
          posts.push(blocks);
          return true;
        }),
      20,
    );
  const ready = async () => {
    await f.install();
    await f.pair();
    await f.pair("UPAIRED");
    await f.setPreferences();
  };
  const overview = () =>
    f.rpc(f.manager, "performance_overview", { target: f.target });
  const grant = async () => {
    const base = { target: f.target, tool: "github", external_actor: "casey" };
    assert.equal(
      await f.rpc(f.owner, "tool_grant", { ...base, member: f.manager }),
      true,
    );
    assert.equal(
      await f.rpc(f.manager, "tool_grant", {
        ...base,
        person: (await overview()).people[0].id,
      }),
      true,
    );
  };
  const action = (id, value) =>
    f.signed({
      type: "block_actions",
      api_app_id: APP,
      team: { id: TEAM },
      user: { id: user, team_id: TEAM },
      channel: { id: "DM123" },
      trigger_id: crypto.randomUUID(),
      actions: [{ action_id: id, value }],
    });
  return {
    ...f,
    appTools: app,
    env,
    events,
    posts,
    links,
    reads,
    accounts,
    overrides,
    revocations,
    ready,
    overview,
    grant,
    connect,
    start,
    finish,
    trigger,
    webhook,
    tick,
    service,
    action,
  };
}
