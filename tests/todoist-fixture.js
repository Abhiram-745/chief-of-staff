// In-process provider doubles. No Slack, Composio, OpenAI or Todoist requests
// can escape the injected transport, including on unrecognised paths.
import assert from "node:assert/strict";
import {
  pilotFixture,
  responseFixture,
  preview,
  edge,
} from "./pilot-fixture.js";
import { workInteractions } from "./work-fixture.js";

export const projectId = "6aZ8w9qNpL3X";
export const projectUrl =
  "https://app.todoist.com/app/project/launch-rehearsal-" + projectId;
export const consent = "https://connect.composio.dev/link/fixture_only";
export const task = (attr = {}) => ({
  id: "6FXkRzC9HQwv",
  project_id: projectId,
  content: "QA sign-off",
  description: "Private notes that must stay out of the assistant",
  labels: ["blocked"],
  due: { date: "2042-05-05" },
  assignee_id: null,
  checked: false,
  ...attr,
});
export async function todoistFixture(db, config = {}) {
  const main = task();
  const auth = {
    id: "ac_fictional",
    auth_scheme: "OAUTH2",
    is_composio_managed: true,
    toolkit: { slug: "todoist" },
    status: "ENABLED",
    credentials: { scopes: "data:read" },
  };
  const account = {
    id: "ca_fictional",
    auth_config: { id: auth.id, auth_scheme: "OAUTH2", is_disabled: false },
    toolkit: { slug: "todoist" },
    status: "ACTIVE",
    is_disabled: false,
    requested_scopes: ["data:read"],
    experimental: { account_type: "PRIVATE" },
  };
  const project = {
    id: projectId,
    name: "Launch rehearsal",
    is_archived: false,
    inbox_project: false,
    is_shared: false,
  };
  const provider = {
    account,
    auth,
    project,
    tasks: [main],
    accounts: [account],
    configs: [auth],
    reads: [],
    posts: [],
    revocations: 0,
    config: { COMPOSIO_API_KEY: crypto.randomUUID(), ...config },
    callback: null,
    response: (p) =>
      Response.json(responseFixture(p.model, { choice: "decision" })),
    composio: async (url, opts) => {
      const u = new URL(url),
        path = u.pathname.slice("/api/v3.1/".length);
      assert.equal(opts.redirect, "error");
      assert.ok(opts.headers["x-api-key"] === provider.config.COMPOSIO_API_KEY);
      const body = opts.body && JSON.parse(opts.body);
      if (path === "auth_configs") {
        assert.equal(u.searchParams.get("toolkit_slug"), "todoist");
        assert.equal(opts.method, "GET");
        return Response.json({ items: provider.configs, next_cursor: null });
      }
      if (path === "auth_configs/" + auth.id) return Response.json(auth);
      if (path === "connected_accounts/link") {
        assert.equal(opts.method, "POST");
        assert.match(body.user_id, /^chief_[0-9a-f]{64}$/);
        assert.deepEqual(body.experimental, { account_type: "PRIVATE" });
        assert.equal(body.auth_config_id, auth.id);
        account.user_id = body.user_id;
        provider.callback = new URL(body.callback_url);
        assert.equal(
          provider.callback.origin + provider.callback.pathname,
          edge + "/todoist/callback",
        );
        return Response.json({
          redirect_url: provider.redirect || consent,
          connected_account_id: account.id,
          expires_at: new Date(Date.now() + 60000).toISOString(),
        });
      }
      if (path === "connected_accounts") {
        assert.equal(opts.method, "GET");
        assert.equal(u.searchParams.get("connected_account_ids"), account.id);
        assert.equal(u.searchParams.get("user_ids"), account.user_id);
        assert.equal(u.searchParams.get("auth_config_ids"), auth.id);
        assert.equal(u.searchParams.get("account_type"), "PRIVATE");
        assert.equal(u.searchParams.get("toolkit_slugs"), "todoist");
        return Response.json({ items: provider.accounts, next_cursor: null });
      }
      if (path === "connected_accounts/" + account.id) {
        if (opts.method === "DELETE") {
          provider.revocations++;
          return new Response(null, { status: 204 });
        }
        assert.equal(opts.method, "GET");
        return Response.json(account);
      }
      if (path === "connected_accounts/" + account.id + "/revoke") {
        assert.equal(opts.method, "POST");
        provider.revocations++;
        account.status = "REVOKED";
        return Response.json({ connected_account: account });
      }
      assert.equal(opts.method, "POST");
      const isProject = path === "tools/execute/TODOIST_GET_PROJECT";
      if (!isProject) assert.equal(path, "tools/execute/TODOIST_GET_ALL_TASKS");
      assert.deepEqual(body, {
        version: "20261201_00",
        user_id: account.user_id,
        connected_account_id: account.id,
        arguments: {
          project_id: projectId,
          ...(isProject ? {} : { limit: 100 }),
        },
      });
      provider.reads.push(isProject ? "project" : "tasks");
      if (provider.beforeRead) await provider.beforeRead(isProject);
      if (provider.fail)
        return new Response(null, {
          status: provider.fail,
          headers: { "Retry-After": "180" },
        });
      return Response.json({
        successful: true,
        error: null,
        data: isProject
          ? project
          : {
              response_data: {
                results: provider.tasks,
                next_cursor: provider.cursor || null,
              },
            },
      });
    },
    slack: async (call) => {
      if (
        !["chat.postMessage", "chat.update"].includes(call.method) ||
        !call.blocks?.some(
          (b) => b.type === "header" && b.text?.text === main.content,
        )
      )
        return;
      provider.posts.push(call);
      if (provider.slackError)
        return new Response(null, {
          status: provider.slackError,
          headers: { "Retry-After": "120" },
        });
      return Response.json({ ok: true, channel: "DPRIVATE", ts: "111.00001" });
    },
  };
  const f = await pilotFixture(db, provider);
  const { as, rpc, manager, target } = f;
  const connect = (action, args = {}, actor = manager) =>
    f.dashboard(actor, { action, ...args }, "/todoist");
  const callbackURL = (status = "success", id = account.id) => {
    const url = new URL(provider.callback);
    url.searchParams.set("connected_account_id", id);
    url.searchParams.set("status", status);
    return url.href;
  };
  const start = async (status, id) => {
    const r = await connect("start");
    await f.flush();
    assert.equal(r.status, 200);
    const { url, state } = await r.json();
    assert.equal(url, consent);
    assert.ok(!provider.callback.href.includes(state));
    const result = await f.app(new Request(callbackURL(status, id)));
    assert.equal(result.status, 303);
    const dest = new URL(result.headers.get("location"));
    assert.equal(dest.origin, preview);
    assert.ok(!dest.href.includes(account.id));
    const hash = new URLSearchParams(dest.hash.slice(1));
    return {
      state,
      challenge: hash.get("todoist_state"),
      code: hash.get("todoist_code"),
    };
  };
  const ready = async () => {
    await f.install();
    await f.pair();
    await f.setPreferences({ quiet: false, digest: false });
  };
  const link = async () => {
    await ready();
    const finish = await start();
    const res = await connect("finish", finish);
    await f.flush();
    assert.deepEqual(await res.json(), { connected: true });
    return finish;
  };
  const choose = async (alerts = true) => {
    const result = await connect("select", { project: projectUrl, alerts });
    await f.flush();
    assert.equal(result.status, 200);
  };
  const today = (id = manager) => rpc(id, "work_today", { target });
  const trigger = async () => {
    await as(
      null,
      "update chief_private.work_sources set next_check=now()-interval '1 second' where company_id=$1 and manager_id=$2 and next_check is not null",
      target,
      manager,
    );
    return rpc("service", "work_request", { target, who: manager });
  };
  const dispatch = async (ticket) =>
    f.app(
      new Request(edge + "/work-sync", {
        method: "POST",
        body: JSON.stringify({ ticket }),
      }),
    );
  const sync = async () => {
    const res = await dispatch(await trigger());
    await f.flush();
    return res;
  };
  return {
    ...f,
    provider,
    main,
    connect,
    callbackURL,
    start,
    ready,
    link,
    choose,
    today,
    trigger,
    dispatch,
    sync,
    ...workInteractions(f),
  };
}
