import { randomBytes } from "node:crypto";
import assert from "node:assert/strict";
import { pilotFixture, user, TEAM, preview, edge } from "./pilot-fixture.js";
import { APP } from "../supabase/functions/_shared/pilot.js";
export const projectId = "ac944fa2-cbf6-45f9-94f1-6883d64184f1";
export const projectUrl =
  "https://linear.app/fictional/project/release-c1a2b3c4d5e6/overview";

export function issue(n, fields = {}) {
  return {
    id: crypto.randomUUID(),
    identifier: "REL-" + n,
    url: "https://linear.app/fictional/issue/REL-" + n + "/title",
    title: "QA sign-off",
    state: { name: "In progress", type: "started" },
    assignee: { displayName: "Maya Chen" },
    dueDate: "2020-01-01",
    ...fields,
  };
}
const page = (nodes) => ({ nodes, pageInfo: { hasNextPage: false } });
export async function workFixture(db) {
  const main = issue(42);
  const project = {
    id: projectId,
    name: "Friday release",
    slugId: "c1a2b3c4d5e6",
    url: projectUrl,
    issues: page([main]),
    blocked: page([]),
    blocking: page([{ id: main.id }]),
  };
  const access = crypto.randomUUID(),
    refresh = crypto.randomUUID();
  const provider = {
    project,
    access,
    refresh,
    checks: 0,
    grants: 0,
    revokes: 0,
    scope: "read",
    errors: [],
    posts: [],
    config: {
      LINEAR_CLIENT_ID: "fictional-client",
      LINEAR_CLIENT_SECRET: crypto.randomUUID(),
      LINEAR_TOKEN_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
      LINEAR_OAUTH_ENABLED: "true",
    },
    linear: async (url, { headers, body, redirect, method }) => {
      assert.equal(method, "POST");
      assert.equal(redirect, "error");
      if (url.endsWith("/oauth/token")) {
        provider.grants++;
        assert.equal(
          body.get("client_secret"),
          provider.config.LINEAR_CLIENT_SECRET,
        );
        if (body.get("grant_type") === "refresh_token")
          assert.equal(body.get("refresh_token"), refresh);
        else {
          assert.equal(body.get("grant_type"), "authorization_code");
          assert.equal(body.get("redirect_uri"), edge + "/linear/callback");
          const hash = await crypto.subtle.digest(
            "SHA-256",
            new TextEncoder().encode(body.get("code_verifier")),
          );
          if (provider.challenge)
            assert.equal(
              Buffer.from(hash).toString("base64url"),
              provider.challenge,
            );
        }
        return Response.json({
          access_token: access,
          refresh_token: refresh,
          token_type: "Bearer",
          expires_in: provider.ttl || 86400,
          scope: provider.scope,
        });
      }
      if (url.endsWith("/oauth/revoke")) {
        assert.ok([refresh, access].includes(body.get("token")));
        provider.revokes++;
        return new Response(null, { status: 200 });
      }
      assert.equal(url, "https://api.linear.app/graphql");
      assert.equal(headers.Authorization, "Bearer " + access);
      const { query, variables } = JSON.parse(body);
      assert.doesNotMatch(query, /mutation|comments|description|email|history/);
      assert.ok(
        variables.where?.id?.eq === projectId ||
          variables.where?.slugId?.eq === project.slugId,
      );
      provider.checks++;
      return provider.failure
        ? new Response(null, { status: provider.failure })
        : Response.json({
            data: { projects: { nodes: provider.missing ? [] : [project] } },
          });
    },
    slack: async (call) => {
      if (call.method !== "chat.postMessage" && call.method !== "chat.update")
        return;
      if (
        call.method === "chat.postMessage" &&
        call.text.startsWith("Chief of Staff · Private coaching")
      )
        return;
      provider.posts.push(call);
      if (provider.limit)
        return new Response(null, {
          status: 429,
          headers: { "Retry-After": "120" },
        });
      if (provider.uncertain) return new Response(null, { status: 503 });
      return Response.json({ ok: true, channel: "DPRIVATE", ts: "111.00001" });
    },
  };
  const f = await pilotFixture(db, provider);
  const { target, manager, rpc, as } = f;
  const connect = (action, args = {}, actor = manager) =>
    f.dashboard(actor, { action, ...args }, "/linear");
  const start = async () => {
    const response = await connect("start");
    assert.equal(response.status, 200);
    const url = new URL((await response.json()).url);
    assert.equal(
      url.origin + url.pathname,
      "https://linear.app/oauth/authorize",
    );
    assert.equal(url.searchParams.get("scope"), "read");
    assert.equal(url.searchParams.get("code_challenge_method"), "S256");
    provider.challenge = url.searchParams.get("code_challenge");
    const callback = await f.app(
      new Request(
        edge +
          "/linear/callback?code=mock&state=" +
          url.searchParams.get("state"),
      ),
    );
    assert.equal(callback.status, 303);
    const redirect = new URL(callback.headers.get("location"));
    assert.equal(redirect.origin, preview);
    return {
      state: new URLSearchParams(redirect.hash.slice(1)).get("linear_state"),
      code: "mock",
    };
  };
  const link = async () => {
    await f.install();
    await f.pair();
    await f.setPreferences();
    const finish = await start();
    assert.equal((await connect("finish", finish)).status, 200);
    return finish;
  };
  const choose = async (alerts = true) => {
    assert.equal(
      (await connect("select", { project: projectUrl, alerts })).status,
      200,
    );
    await f.flush();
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
  const sync = async () => dispatch(await trigger());
  return {
    ...f,
    provider,
    main,
    connect,
    start,
    link,
    choose,
    today,
    trigger,
    dispatch,
    sync,
    ...workInteractions(f),
  };
}

export function workInteractions(f) {
  const action = (actionId, item, event = crypto.randomUUID(), actor = user) =>
    f.signed({
      api_app_id: APP,
      team: { id: TEAM },
      user: { id: actor, team_id: TEAM },
      type: "block_actions",
      channel: { id: "DPRIVATE" },
      trigger_id: event,
      actions: [
        {
          action_id: "work_" + actionId,
          value: JSON.stringify({ id: item.id, version: item.version }),
        },
      ],
    });
  const modal = (view, values = {}) =>
    f.signed({
      api_app_id: APP,
      team: { id: TEAM },
      user: { id: user, team_id: TEAM },
      type: "view_submission",
      view: { ...view, id: "VMODAL", state: { values } },
    });
  return { action, modal };
}
