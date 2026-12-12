import { suggestOpening } from "./coaching.js";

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

function input(id, label, value, limit, optional = false) {
  const element = {
    type: "plain_text_input",
    action_id: "content",
    multiline: true,
    max_length: limit,
  };
  if (value) element.initial_value = value.slice(0, limit);
  return { type: "input", block_id: id, label: text(label), optional, element };
}

function prepView(update) {
  return {
    type: "modal",
    callback_id: "chief_prepare",
    title: text("Prepare a conversation"),
    submit: text("Prepare brief"),
    close: text("Cancel"),
    blocks: [
      section(
        "Review the excerpt and remove private details. Your brief opens here. Use fictional data in this pilot.",
      ),
      input("update", "What happened?", update, 1200),
      input("goal", "What did you agree on?", "", 400, true),
    ],
  };
}
function briefBlocks(update, goal) {
  return [
    section("Update shared for this conversation\n" + update),
    section(
      goal
        ? "Agreed goal\n" + goal
        : "Start by checking what you both agreed to.",
    ),
    section("Suggested opening\n" + suggestOpening(update, goal)),
    section(
      "Before you finish, agree on one action, who owns it and when you’ll check back.",
    ),
  ];
}
function submit(view) {
  const values = view.state?.values;
  const update = values?.update?.content?.value?.trim();
  const goal = values?.goal?.content?.value?.trim() || "";
  if (!update || update.length > 1200)
    return Response.json({
      response_action: "errors",
      errors: { update: "Enter a short update." },
    });
  if (goal.length > 400)
    return Response.json({
      response_action: "errors",
      errors: { goal: "Shorten the goal to 400 characters." },
    });
  return Response.json({
    response_action: "push",
    view: {
      type: "modal",
      title: text("Your 1:1 brief"),
      close: text("Back"),
      blocks: briefBlocks(update, goal),
    },
  });
}

export function slackHandler(config, backend) {
  return async (request) => {
    if (request.method !== "POST")
      return new Response("POST required", { status: 405 });
    if (!config.secret || !config.app)
      return new Response("Setup required", { status: 503 });
    const body = await request.text();
    if (!(await verified(body, request.headers, config.secret)))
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
    if (!payload || typeof payload !== "object") return denied();
    if (
      payload.type === "url_verification" &&
      typeof payload.challenge === "string"
    )
      return Response.json({ challenge: payload.challenge });
    const team = payload.team_id || payload.team?.id;
    if (payload.api_app_id !== config.app || !/^T[A-Z0-9]+$/.test(team || ""))
      return denied();
    if (payload.type === "event_callback") {
      const event = payload.event;
      if (!/^[A-Za-z0-9]+$/.test(payload.event_id || "")) return denied();
      if (["tokens_revoked", "app_uninstalled"].includes(event?.type)) {
        const bot_ids =
          event.type === "tokens_revoked" ? event.tokens?.bot : null;
        if (
          !Number.isSafeInteger(payload.event_time) ||
          (event.type === "tokens_revoked" &&
            (!Array.isArray(bot_ids) || !bot_ids.length))
        )
          return ack();
        await backend.revoke({
          workspace: team,
          receipt: payload.event_id,
          event_time: payload.event_time,
          bot_ids,
        });
        return ack();
      }
      if (
        event?.type !== "message" ||
        event.channel_type !== "im" ||
        !event.channel?.startsWith("D") ||
        event.bot_id ||
        event.subtype ||
        !/^U[A-Z0-9]+$/.test(event.user || "") ||
        payload.is_ext_shared_channel ||
        !payload.event_id
      )
        return ack();
      const update = typeof event.text === "string" && event.text.trim();
      if (!update) return ack();
      const services = await backend.route(
        team,
        event.user,
        linkPattern.test(update),
      );
      if (!services) return ack();
      let reply;
      try {
        reply = await directReply(
          services,
          payload.event_id,
          event.user,
          update,
        );
      } catch {
        // A failed transaction can be retried safely by Slack.
        return new Response("Receipt unavailable", { status: 503 });
      }
      if (reply) {
        services.background(
          services
            .call("chat.postMessage", {
              channel: event.channel,
              text: "Chief of Staff · Private coaching",
              blocks: reply,
              unfurl_links: false,
              unfurl_media: false,
            })
            .catch(() => console.error("Slack DM delivery failed")),
        );
      }
      return ack();
    }
    const actor = payload.user_id || payload.user?.id;
    if (!/^U[A-Z0-9]+$/.test(actor || "")) return denied();
    const services = await backend.route(team, actor, false);
    if (!services) return denied();
    const hash = await crypto.subtle.digest("SHA-256", encoder.encode(body));
    if (
      !(await services.claim(
        "interaction:" + btoa(String.fromCharCode(...new Uint8Array(hash))),
      ))
    )
      return ack();
    if (
      payload.type === "view_submission" &&
      payload.view?.callback_id === "chief_prepare"
    )
      return submit(payload.view);
    const shortcut =
      payload.type === "message_action" &&
      payload.callback_id === "chief_message";
    if (!shortcut && payload.command !== "/chief") return denied();
    if (!payload.trigger_id) return denied();
    // Unapproved channels can open a blank form, but their content stays out of the brief.
    const permitted =
      config.channels.includes(payload.channel?.id) &&
      payload.channel.id.startsWith("C") &&
      !payload.is_ext_shared_channel;
    const update = shortcut
      ? permitted
        ? payload.message?.text
        : ""
      : payload.text;
    try {
      await services.call("views.open", {
        trigger_id: payload.trigger_id,
        view: prepView(update || ""),
      });
      return ack();
    } catch {
      return new Response("Could not open brief", { status: 502 });
    }
  };
}

const linkPattern = /^link\s+([\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12})$/i;
async function directReply(services, receipt, sender, update) {
  const link = linkPattern.exec(update);
  const save = /^save:/i.test(update);
  const excerpt = save ? update.slice(5).trim() : "";
  if (link || (save && excerpt && excerpt.length <= 1200)) {
    const result = await services.command(
      receipt,
      sender,
      link ? "link" : "save",
      link ? link[1] : excerpt,
    );
    if (result === null) return null;
    if (link)
      return [
        section(
          result
            ? "Linked. DM “save: UPDATE” to add an item to your private dashboard inbox."
            : "Link failed. Check your code or disconnect an existing link first.",
        ),
      ];
    return [
      section(
        result
          ? "Saved to your private Slack inbox in Chief of Staff. Refresh the inbox to review it."
          : "Generate a code in Slack inbox and link this account before saving.",
      ),
    ];
  }
  // Only an opaque receipt reaches the database for ordinary messages.
  if (!(await services.claim(receipt))) return null;
  if (save) return [section("Send 1–1,200 characters after “save:”.")];
  if (/^(hi|hello|help)$/i.test(update) || /^link(?:\s|$)/i.test(update))
    return [
      section(
        "DM an update for a private brief. To sync, generate a code in your dashboard and DM “link CODE”. Use only your own code. Then DM “save: UPDATE” to add an item to your private inbox.",
      ),
    ];
  return briefBlocks(update.slice(0, 1200), "");
}
