// A real Edge router and migrated local database. Only Auth, PostgREST's HTTP
// translation and the two external providers are simulated. No network calls.
import assert from "node:assert/strict";
import { createHmac, randomBytes } from "node:crypto";
import { createApp } from "../supabase/functions/slack/app.js";
import { slackbotFixture, slackConsent } from "./slackbot-fixture.js";
import { APP, PROJECT } from "../supabase/functions/_shared/pilot.js";
import { fixtureDatabase } from "./fixture.js";
import { snapshot } from "./inbox-fixture.js";

export const TEAM = "TFIXTURE";
export const preview = "https://preview.example.test";
export const edge = PROJECT + "/functions/v1/slack";
export const user = "UMANAGER";
export const advisory = {
  headline: "Start with one specific review that waited",
  points: [
    "Pick one recent review that sat for more than a day and describe the wait and its effect on the release, without guessing why it happened.",
    "Ask what changed in the review process before suggesting a fix, and reflect back what you hear so they know you listened.",
    "Agree one small, visible change together, such as a daily review window, rather than a general promise to be faster.",
  ],
  wording: "What changed between the request and the review? I’d like to understand what got in the way.",
  next_steps: ["Choose a review window and check back next week."],
};
export const examples = {
  prep: {
    topic: "Review the hand-off",
    opening: "We agreed to get the final copy ready. What changed?",
    question: "Where would a decision help?",
  },
  rehearse: {
    reply: "I expected a review first.",
    tip: "Check the agreement before naming an impact.",
    retry: "What did you expect to happen next?",
  },
  draft: {
    action: "Send revised copy",
    owner: "Me",
    date: "2042-05-05",
    check: "Confirm the deadline.",
  },
};
export function responseFixture(model, data) {
  return {
    status: "completed",
    model,
    output: [
      {
        type: "message",
        role: "assistant",
        content: [{ type: "output_text", text: JSON.stringify(data) }],
      },
    ],
  };
}

export async function pilotFixture(database, provider = {}) {
  const db = database || (await fixtureDatabase());
  const pending = [],
    calls = [],
    prompts = [],
    failures = [];
  const ids = (
    await db.query("select id from auth.users order by email")
  ).rows.map((u) => u.id);
  const [owner, manager, outsider] = ids;
  const as = (id, sql, ...args) =>
    db.transaction(async (tx) => {
      if (id) {
        if (id === "service") await tx.exec("set local role service_role");
        else {
          await tx.exec("set local role authenticated");
          await tx.query("select set_config('request.jwt.claim.sub',$1,true)", [
            id,
          ]);
        }
      }
      return (await tx.query(sql, args)).rows;
    });
  const one = async (id, sql, ...args) =>
    (await as(id, "select " + sql + " result", ...args))[0].result;
  const rpc = (id, name, args = {}) => {
    if (![name, ...Object.keys(args)].every((s) => /^[a-z_]+$/.test(s)))
      throw Error("Unknown RPC");
    const sql =
      name +
      "(" +
      Object.keys(args)
        .map((k, i) => k + "=>$" + (i + 1))
        .join(",") +
      ")";
    // node-postgres sends JS arrays as PostgreSQL array literals, whereas
    // PostgREST sends issues as JSONB. bot_ids intentionally remains text[].
    return one(
      id,
      sql,
      ...Object.entries(args).map(([key, value]) =>
        (name === "work_observe" && key === "issues") ||
        (name === "evaluate_job" && key === "results")
          ? JSON.stringify(value)
          : value,
      ),
    );
  };
  const target = await one(owner, "join_company('Owner','Fictional')");
  const other = await one(outsider, "join_company('Other','Elsewhere')");
  const invite = await one(owner, "invite_manager($1,'2@example.org')", target);
  await one(manager, "join_company('Morgan','',$1)", invite);
  const data = structuredClone(snapshot);
  data.people[0].goal = "Publish a clear hand-off guide";
  data.people[0].update = "Copy needs approval";
  data.meetings[0].repeat = 7;
  await one(manager, "save_dashboard($1,0,$2)", target, data);
  assert.equal(await rpc(manager, "pilot_access", { target }), false);
  await as(
    null,
    "insert into chief_private.pilot(company,allowed_team) values($1,$2)",
    target,
    TEAM,
  );
  const config = {
    SUPABASE_URL: PROJECT,
    APP_ORIGIN: preview,
    SLACK_OAUTH_ENABLED: "true",
    SLACK_APP_ID: APP,
    SLACK_TOKEN_ENCRYPTION_KEY: randomBytes(32).toString("base64"),
    SLACK_SIGNING_SECRET: crypto.randomUUID(),
    SLACK_CLIENT_ID: "fixture",
    COMPOSIO_API_KEY: crypto.randomUUID(),
    SUPABASE_SERVICE_ROLE_KEY: crypto.randomUUID(),
    SUPABASE_ANON_KEY: crypto.randomUUID(),
    OPENAI_API_KEY: crypto.randomUUID(),
    OPENAI_DAILY_BUDGET_CENTS: "500",
    ...provider.config,
  };
  const bot = slackbotFixture(config, TEAM, edge, provider, calls);
  const respond = async (url, options) => {
    const { headers, body } = options;
    if (url === PROJECT + "/auth/v1/user") {
      const id = headers.Authorization.slice(7);
      return ids.includes(id)
        ? Response.json({ id, email_confirmed_at: "ok" })
        : new Response(null, { status: 401 });
    }
    if (url.startsWith(PROJECT + "/rest/v1/rpc/")) {
      const name = url.split("/").pop();
      if (
        name === "pilot_health" &&
        (headers.Authorization
          ? headers.Authorization !==
            "Bearer " + config.SUPABASE_SERVICE_ROLE_KEY
          : headers.apikey !== config.SUPABASE_SERVICE_ROLE_KEY)
      )
        return new Response(null, { status: 403 });
      if (name === "pilot_health")
        return Response.json(await rpc("service", name));
      const actor =
        name === "session_ready" ? headers.Authorization.slice(7) : "service";
      assert.equal(
        headers.apikey,
        actor === "service"
          ? config.SUPABASE_SERVICE_ROLE_KEY
          : config.SUPABASE_ANON_KEY,
      );
      const value = await rpc(actor, name, JSON.parse(body));
      return Response.json(value);
    }
    if (url.startsWith("https://backend.composio.dev/api/v3.1/"))
      return bot.handle(url, options);
    if (url.startsWith("https://api.linear.app/") && provider.linear)
      return provider.linear(url, options);
    if (url === "https://api.openai.com/v1/responses") {
      assert.equal(headers.Authorization, "Bearer " + config.OPENAI_API_KEY);
      const p = JSON.parse(body);
      prompts.push(p);
      if (provider.response) return provider.response(p);
      return Response.json(
        responseFixture(p.model, examples[p.text.format.name.slice(8)] || advisory),
      );
    }
    throw Error("Unexpected external request");
  };
  const app = createApp(
    (key) => config[key] || "",
    (task) => pending.push(task),
    async (...args) => {
      try {
        return await respond(...args);
      } catch (e) {
        failures.push(e);
        throw e;
      }
    },
    provider.offlineSource,
  );
  const flush = async () => {
    while (pending.length) await Promise.all(pending.splice(0));
    if (failures.length) throw failures.shift();
  };
  const dashboard = (id, body, path = "/admin", origin = preview) =>
    app(
      new Request(edge + path, {
        method: "POST",
        headers: {
          origin,
          Authorization: "Bearer " + id,
          "content-type": "application/json",
        },
        body: JSON.stringify({ target, ...body }),
      }),
    );
  const beginInstall = async (status, id) => {
    const start = await dashboard(owner, { action: "start" });
    await flush();
    assert.equal(start.status, 200);
    const { url, state } = await start.json();
    assert.equal(url, slackConsent);
    assert.ok(!bot.callback.href.includes(state));
    const redirect = await app(new Request(bot.callbackURL(status, id)));
    assert.equal(redirect.status, 303);
    const location = new URL(redirect.headers.get("location"));
    assert.equal(location.origin, preview);
    assert.ok(!location.href.includes(bot.account.id));
    const params = new URLSearchParams(location.hash.slice(1));
    return {
      action: "finish",
      state,
      challenge: params.get("slack_state"),
      code: params.get("slack_code"),
    };
  };
  const install = async () => {
    const finish = await beginInstall();
    assert.equal((await dashboard(manager, finish)).status, 403);
    const connected = await dashboard(owner, finish);
    await flush();
    assert.deepEqual(await connected.json(), { connected: true });
    assert.equal((await dashboard(owner, finish)).status, 403);
    const [record] = await as(
      null,
      "select sealed from chief_private.installs",
    );
    assert.ok(record.sealed && !record.sealed.includes(bot.account.id));
    return finish.state;
  };
  const signed = async (payload, wait = true) => {
    const json = payload.type === "event_callback";
    const body = json
      ? JSON.stringify(payload)
      : new URLSearchParams(
          payload.command ? payload : { payload: JSON.stringify(payload) },
        ).toString();
    const timestamp = String(Math.floor(Date.now() / 1000));
    const signature = createHmac("sha256", config.SLACK_SIGNING_SECRET)
      .update("v0:" + timestamp + ":" + body)
      .digest("hex");
    const response = await app(
      new Request(edge, {
        method: "POST",
        body,
        headers: {
          "x-slack-request-timestamp": timestamp,
          "x-slack-signature": "v0=" + signature,
          "content-type": json
            ? "application/json"
            : "application/x-www-form-urlencoded",
        },
      }),
    );
    if (wait) await flush();
    return response;
  };
  const event = (
    evt,
    id = "Ev" + calls.length + "T" + crypto.randomUUID().replaceAll("-", ""),
  ) =>
    signed({
      type: "event_callback",
      team_id: TEAM,
      api_app_id: APP,
      event_id: id,
      event: evt,
    });
  const dm = (text, id, actor = user) => {
    const ts = "1700000000." + String(bot.messages.size + 1).padStart(6, "0");
    const row = { type: "message", channel_type: "im", channel: "DM123", user: actor, text, ts };
    bot.messages.set(ts, row);
    return event(row, id);
  };
  const offer = async (actor = user) => {
    await event({
      type: "app_home_opened",
      tab: "messages",
      channel: "DM123",
      user: actor,
    });
    const code = calls.at(-1).blocks.at(-1).elements[0].value;
    assert.ok(code);
    return code;
  };
  const redeem = (code, actor = user, trigger_id = crypto.randomUUID()) =>
    signed({
      type: "block_actions",
      team: { id: TEAM },
      user: { id: actor, team_id: TEAM },
      trigger_id,
      api_app_id: APP,
      channel: { id: "DM123" },
      actions: [{ action_id: "agent_pair", value: code }],
    });
  const pair = async (actor = user) => {
    await dm("menu", undefined, actor);
    assert.match(JSON.stringify(calls.at(-1)), /Rehearse feedback/);
    assert.doesNotMatch(
      JSON.stringify(calls.at(-1)),
      /Connect my account|verified Slack work email/,
    );
  };
  const slash = (text, actor = user) =>
    signed({
      team_id: TEAM,
      api_app_id: APP,
      user_id: actor,
      command: "/chief",
      channel_id: "C123",
      trigger_id: crypto.randomUUID(),
      text,
    });
  const view = () => ({
    ...calls.at(-1).view,
    id: "V123",
    hash: "hash",
    app_id: APP,
    team_id: TEAM,
  });
  const interactive = {
    team: { id: TEAM },
    api_app_id: APP,
    user: { id: user, team_id: TEAM },
  };
  const click = (
    id,
    data = {},
    current = view(),
    trigger_id = crypto.randomUUID(),
  ) =>
    signed({
      ...interactive,
      trigger_id,
      type: "block_actions",
      view: current,
      actions: [
        {
          action_id: id,
          ...(id.startsWith("choose_")
            ? { selected_option: { value: data.source } }
            : { value: JSON.stringify(data) }),
        },
      ],
    });
  const submit = (values, current = view()) =>
    signed({
      ...interactive,
      type: "view_submission",
      view: {
        ...current,
        state: {
          values: Object.fromEntries(
            Object.entries(values).map(([id, value]) => [
              id,
              {
                field: ["owner", "technique", "depth"].includes(id)
                  ? { selected_option: { value } }
                  : id === "date"
                    ? { selected_date: value }
                    : id === "time"
                      ? { selected_time: value }
                      : { value },
              },
            ]),
          ),
        },
      },
    });
  const setPreferences = async (settings = {}) =>
    rpc(manager, "coach_preferences", {
      target,
      settings: {
        ...(await rpc(manager, "coach_preferences", { target })),
        zone: "UTC",
        ...settings,
      },
    });
  return {
    db,
    one,
    as,
    rpc,
    target,
    other,
    data,
    owner,
    manager,
    outsider,
    config,
    app,
    request: respond,
    signed,
    dashboard,
    beginInstall,
    bot,
    install,
    dm,
    pair,
    offer,
    redeem,
    event,
    slash,
    click,
    submit,
    calls,
    prompts,
    view,
    flush,
    setPreferences,
  };
}
