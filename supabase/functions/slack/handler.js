import { flowAction, flowWrite, flowInteraction } from "./flows.js";
import { calendarAction, reviewCalendar } from "./calendar.js";
import { isWork, workWrite, workInteraction } from "./card.js";
import { interact, isWrite, publishHome } from "./interactions.js";
import { teamId } from "../_shared/pilot.js";
import { classify } from "./agent.js";
import { menu } from "./views.js";

const encoder = new TextEncoder();
const text = (value) => ({ type: "plain_text", text: value, emoji: false });
const section = (value) => ({ type: "section", text: text(value) });
const ack = () => new Response(null, { status: 200 });
const denied = () => new Response("Forbidden", { status: 403 });

async function verified(body, headers, secret) {
  const timestamp = headers.get("x-slack-request-timestamp");
  const signature = headers.get("x-slack-signature") || "";
  if (
    !timestamp ||
    !/^\d+$/.test(timestamp) ||
    Math.abs(Date.now() / 1000 - Number(timestamp)) > 300 ||
    !/^v0=[a-f0-9]{64}$/.test(signature)
  )
    return false;
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["verify"],
  );
  const bytes = Uint8Array.from(signature.slice(3).match(/../g), (pair) =>
    parseInt(pair, 16),
  );
  return crypto.subtle.verify(
    "HMAC",
    key,
    bytes,
    encoder.encode("v0:" + timestamp + ":" + body),
  );
}

const linkPattern = /^link\s+([\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12})$/i;
const actorPattern = /^U[A-Z0-9]{1,31}$/;
const dmPattern = /^D[A-Z0-9]{1,31}$/;

async function eventRequest(payload, team, backend) {
  const { event, event_id: receipt, event_time } = payload;
  if (!/^[A-Za-z0-9]{1,80}$/.test(receipt || "") || !event) return denied();
  if (["tokens_revoked", "app_uninstalled"].includes(event.type)) {
    const bot_ids = event.type === "tokens_revoked" ? event.tokens?.bot : null;
    if (
      !Number.isSafeInteger(event_time) ||
      (event.type === "tokens_revoked" &&
        (!Array.isArray(bot_ids) || !bot_ids.length))
    )
      return ack();
    await backend.revoke({ workspace: team, receipt, event_time, bot_ids });
    return ack();
  }
  if (backend.enqueue) {
    if (payload.is_ext_shared_channel) return ack();
    const action = classify(event);
    if (action && !(await backend.enqueue(team, event.user, receipt, action)))
      return denied();
    return ack();
  }
  if (
    !actorPattern.test(event.user || "") ||
    event.bot_id ||
    event.subtype ||
    payload.is_ext_shared_channel ||
    event.is_ext_shared_channel
  )
    return ack();
  if (event.type === "app_home_opened" && event.tab === "home") {
    const s = await backend.route(team, event.user, receipt);
    if (!s) return denied();
    if (!s.duplicate) s.background(publishHome(s));
    return ack();
  }
  if (
    event.type !== "message" ||
    event.channel_type !== "im" ||
    !dmPattern.test(event.channel || "") ||
    typeof event.text !== "string" ||
    !event.text.trim()
  )
    return ack();

  const update = event.text.trim();
  const code = linkPattern.exec(update)?.[1];
  const save = /^save:/i.test(update);
  const excerpt = save && update.slice(5).trim();
  const operation = code
    ? "link"
    : excerpt && excerpt.length <= 1200
      ? "save"
      : null;
  // Pairing and deliberate saves claim the receipt inside the SQL transaction.
  // Ordinary DMs and commands never transfer the message text into storage.
  const s = await backend.route(team, event.user, operation ? null : receipt);
  if (!s || s.duplicate) return ack();
  let blocks;
  if (operation) {
    const ok = await s.command(receipt, operation, code || excerpt);
    if (ok === null) return ack();
    blocks = [
      section(
        !ok
          ? "Check your account and generate a fresh link code in Connections. Use only your own code."
          : code
            ? "Linked. Choose a project in Connections. Use /chief tasks to review your next commitment or /chief prep for a 1:1."
            : "Saved privately under Connections on your dashboard.",
      ),
    ];
  } else if (!s.link || /^link(?:\s|$)/i.test(update)) {
    blocks = menu(s, null).blocks;
  } else if (save) {
    blocks = [section("Send 1–1,200 characters after “save:”.")];
  } else {
    blocks = [
      section(
        "Choose a private coaching task below. I haven’t saved this message. To keep an update in Connections, send “save: UPDATE”.",
      ),
      ...menu(s, await s.read("home")).blocks,
    ];
  }
  // The only chat destination is the originating one-to-one bot conversation.
  s.background(
    s.call("chat.postMessage", {
      channel: event.channel,
      text: "Chief of Staff · Private coaching",
      blocks,
      unfurl_links: false,
      unfurl_media: false,
      mrkdwn: false,
    }),
  );
  return ack();
}

export function slackHandler(config, backend) {
  return async (request) => {
    if (request.method !== "POST")
      return new Response("POST required", { status: 405 });
    if (!config.secret || !config.app)
      return new Response("Setup required", { status: 503 });
    const body = await request.text();
    if (
      body.length > 256000 ||
      !(await verified(body, request.headers, config.secret))
    )
      return denied();
    let payload;
    try {
      if (request.headers.get("content-type")?.includes("application/json"))
        payload = JSON.parse(body);
      else {
        const form = new URLSearchParams(body);
        payload = form.has("payload")
          ? JSON.parse(form.get("payload"))
          : Object.fromEntries(form);
      }
    } catch {
      return new Response("Malformed payload", { status: 400 });
    }
    if (
      !payload ||
      typeof payload !== "object" ||
      (payload.authorizations &&
        (!Array.isArray(payload.authorizations) ||
          payload.authorizations.some((a) => !a)))
    )
      return denied();
    const team = payload.team_id || payload.team?.id;
    if (
      [
        team,
        payload.team?.id,
        payload.event?.team,
        payload.event?.user_team,
        payload.user?.team_id,
        payload.view?.team_id,
        payload.view?.app_installed_team_id,
        payload.context_team_id,
      ].some((t) => t != null && t !== team) ||
      [
        payload.api_app_id,
        payload.view?.app_id,
        ...(payload.authorizations || []).map((a) => a.api_app_id),
      ].some((a) => a != null && a !== config.app) ||
      payload.authorizations?.some((a) => a.team_id && a.team_id !== team) ||
      payload.is_enterprise_install === true
    )
      return denied();
    if (
      payload.type === "url_verification" &&
      typeof payload.challenge === "string"
    )
      return Response.json({ challenge: payload.challenge });
    if (
      payload.api_app_id !== config.app ||
      !teamId.test(team) ||
      (config.team && config.team !== team)
    )
      return denied();
    try {
      if (payload.type === "event_callback")
        return await eventRequest(payload, team, backend);
      const actor = payload.user_id || payload.user?.id;
      if (!actorPattern.test(actor || "") || payload.is_ext_shared_channel)
        return denied();
      const slash = payload.command === "/chief" && !payload.type;
      const action =
        payload.type === "block_actions" &&
        payload.actions?.length === 1 &&
        (["home", "modal"].includes(payload.view?.type) ||
          dmPattern.test(payload.channel?.id || ""));
      const submit =
        payload.type === "view_submission" && payload.view?.type === "modal";
      if (!(slash || action || submit) || (!submit && !payload.trigger_id))
        return denied();
      const hash = await crypto.subtle.digest("SHA-256", encoder.encode(body));
      const receipt =
        "interaction:" + btoa(String.fromCharCode(...new Uint8Array(hash)));
      if (
        action &&
        payload.actions[0]?.action_id === "agent_pair" &&
        backend.enqueue
      ) {
        const button = payload.actions[0];
        if (
          !dmPattern.test(payload.channel?.id || "") ||
          typeof button.value !== "string" ||
          !/^[0-9a-f-]{36}$/i.test(button.value)
        )
          return denied();
        const id = Array.from(new Uint8Array(hash), (b) =>
          b.toString(16).padStart(2, "0"),
        ).join("");
        if (
          !(await backend.enqueue(team, actor, id, {
            kind: "menu",
            channel: payload.channel.id,
          }))
        )
          return denied();
        return ack();
      }
      const s = await backend.route(
        team,
        actor,
        isWrite(payload) || workWrite(payload) || flowWrite(payload)
          ? null
          : receipt,
      );
      if (!s) return denied();
      if (s.duplicate) return ack();
      if (flowAction(payload))
        return await flowInteraction(s, payload, receipt, publishHome);
      if (calendarAction(payload)) return await reviewCalendar(s, payload);
      if (isWork(payload)) return await workInteraction(s, payload, receipt);
      return await interact(s, payload, receipt);
    } catch {
      return new Response("Request unavailable", { status: 503 });
    }
  };
}
