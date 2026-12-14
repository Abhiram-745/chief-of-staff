import { attention, sourceLink } from "../_shared/attention.js";
import { uuid } from "../_shared/pilot.js";
import { loading, changed, notice } from "./views.js";

const plain = (text) => ({ type: "plain_text", text, emoji: false });
const section = (text) => ({ type: "section", text: plain(text) });
const context = (text) => ({ type: "context", elements: [plain(text)] });
const actions = (...elements) => ({ type: "actions", elements });
const button = (id, title, params) => ({
  type: "button",
  action_id: id,
  text: plain(title),
  value: JSON.stringify(params),
});
const primary = (...args) => ({ ...button(...args), style: "primary" });
const reference = ({ id, version }) => ({ id, version });
const update = (view) => Response.json({ response_action: "update", view });
const empty = () => new Response(null, { status: 200 });
const preview = (title, blocks, meta, callback_id, submit) => ({
  type: "modal",
  title: plain(title),
  blocks,
  callback_id,
  private_metadata: JSON.stringify(meta),
  close: plain("Cancel"),
  submit: plain(submit),
});
const hidePreviews = {
  unfurl_links: false,
  unfurl_media: false,
  mrkdwn: false,
  parse: "none",
};
const dmPattern = /^D[A-Z0-9]+$/;

export function cardBlocks(data, status) {
  const { item, project, technique } = data;
  const f = item.facts,
    ref = reference(item);
  const { impact, next, question, credit } = attention(item, technique);
  const closed = Boolean(
    item.resolved || item.kind === "done" || item.kind === "upcoming",
  );
  // Test-only records never get a link to a real work tool. Live observations
  // have a strict SQL projection which excludes this field and requires a URL.
  const sample = f.fictional === true && f.url === null;
  const url = sourceLink(f.url, f.provider);
  if (!sample && !url) throw Error("Invalid issue URL");
  const open = sample
    ? []
    : [
        {
          ...button(
            "work_source",
            f.provider === "todoist" ? "Open Todoist" : "View in Linear",
            ref,
          ),
          url,
        },
      ];
  const blocks = [
    context(
      (sample ? "Fictional task  ·  " : "") +
        project +
        "  ·  " +
        (f.provider === "todoist" ? "Todoist" : f.key) +
        "  ·  " +
        {
          blocked: "🟠 Blocked",
          overdue: "🟠 Overdue",
          slipped: "🟠 Date moved",
          done: "✅ Completed",
          upcoming: "🔵 Open",
        }[item.kind],
    ),
    { type: "header", text: plain(f.title.slice(0, 145)) },
    section("Owner · " + f.owner + "     Due · " + (f.due || "No date set")),
    section(closed ? item.change + "." : item.change + ". " + impact),
    ...(!closed && !item.snoozed
      ? [section(question + " " + next), ...(credit ? [context(credit)] : [])]
      : []),
  ];
  if (status) blocks.push(context(status));
  if (closed) {
    if (open.length) blocks.push(actions(...open));
  } else if (item.snoozed || item.sent)
    blocks.push(actions(button("work_resolve", "Mark resolved", ref), ...open));
  else
    blocks.push(
      actions(
        primary(
          "work_review",
          item.draft ? "Review draft" : "Review / edit draft",
          ref,
        ),
        button("work_snooze", "Snooze 24h", ref),
        button("work_resolve", "Mark resolved", ref),
        ...open,
      ),
    );
  return blocks;
}
const cardBody = (data, status) => ({
  ...hidePreviews,
  text:
    "Performance OS · " +
    (data.item.facts.fictional ? "Fictional task · " : "") +
    (status || "A commitment needs attention"),
  blocks: cardBlocks(data, status),
});
async function refresh(s, data, status) {
  if (!dmPattern.test(data.dm) || !data.ts) return;
  await s.call("chat.update", {
    channel: data.dm,
    ts: data.ts,
    ...cardBody(data, status),
  });
  await s.patched(data.item);
}

// The destination comes only from a live SQL claim for the bound Slack actor.
// Ambiguous errors are terminal. Only Slack's explicit rejection allows retry.
export async function deliverCard(s, card, rpc) {
  let outcome = "unknown",
    channel_id = null,
    ts = null,
    delay_seconds = 60;
  if (!s?.link || s.actor !== card.actor || !/^U[A-Z0-9]+$/.test(s.actor))
    return;
  if (card.patch) {
    const i = card.item;
    const status = i.resolved
      ? "Resolved for you · Source unchanged"
      : i.kind === "done"
        ? "Task complete"
        : i.kind === "upcoming"
          ? "No longer blocked or overdue"
          : i.snoozed
            ? "Snoozed for 24 hours"
            : i.sent === "sent"
              ? "Message sent as approved"
              : i.sent
                ? "Check delivery on Today before following up."
                : i.approved
                  ? "Private draft approved"
                  : i.draft
                    ? "Private draft saved"
                    : "Evidence updated";
    await refresh(s, card, status);
    return;
  }
  try {
    const response =
      card.dm && card.ts && dmPattern.test(card.dm)
        ? await s.call("chat.update", {
            channel: card.dm,
            ts: card.ts,
            ...cardBody(card, "Back from snooze"),
          })
        : await s.call("chat.postMessage", {
            channel: s.actor,
            ...cardBody(card),
          });
    channel_id = response.channel;
    ts = response.ts;
    outcome = "sent";
  } catch (error) {
    if (error?.retryAfter) {
      outcome = "retry";
      delay_seconds = error.retryAfter;
    } else if (error?.rejected) outcome = "failed";
    console.warn("Private card delivery", outcome);
  }
  await rpc("work_receipt", {
    attempt_id: card.attempt,
    outcome,
    channel_id,
    ts,
    delay_seconds,
  });
}
function editor(s, data) {
  const { item, technique } = data;
  const { draft, method, question, credit } = attention(item, technique);
  const card = cardBlocks(data);
  const controls = card
    .at(-1)
    ?.elements?.filter((e) =>
      ["work_snooze", "work_resolve", "work_source"].includes(e.action_id),
    );
  const blocks = [
    ...card.slice(0, 4),
    ...(credit
      ? [context(credit + " · " + method), section(question)]
      : [context(method)]),
    ...(controls?.length ? [actions(...controls)] : []),
    {
      type: "input",
      block_id: "wording",
      label: plain("Edit your draft"),
      element: {
        type: "plain_text_input",
        action_id: "text",
        multiline: true,
        max_length: 900,
        initial_value: item.draft || draft,
      },
    },
  ];
  const canSend =
    s.staffSend && !item.facts.fictional && item.facts.provider !== "todoist";
  if (canSend)
    blocks.push({
      type: "input",
      block_id: "recipient",
      optional: true,
      label: plain("Recipient · paired teammate only"),
      element: {
        type: "users_select",
        action_id: "choose",
        placeholder: plain("Keep private, or choose a teammate"),
        ...(data.recipient && { initial_user: data.recipient }),
      },
    });
  blocks.push(
    context(
      canSend
        ? "Review the exact text and recipient on the next screen. Nothing has been sent."
        : "Private draft only. Sending to staff is disabled.",
    ),
  );
  return preview(
    "Review draft",
    blocks,
    { ...reference(item), link: s.link },
    "work_edit",
    "Review",
  );
}
function confirmDraft(s, data) {
  const { item, recipient } = data;
  const send =
    s.staffSend &&
    !item.facts.fictional &&
    item.facts.provider !== "todoist" &&
    /^U[A-Z0-9]+$/.test(recipient);
  return preview(
    send ? "Confirm message" : "Approve private draft",
    [
      send
        ? {
            type: "section",
            text: {
              type: "mrkdwn",
              text: "To <@" + recipient + "> · private message",
              verbatim: true,
            },
          }
        : section(
            "Only you · This saves your wording without sending a message.",
          ),
      section(item.draft),
      actions(button("work_revise", "Edit draft", reference(item))),
      context(
        send
          ? "Approve & send delivers exactly this text."
          : "You can review this draft on Today.",
      ),
    ],
    { ...reference(item), link: s.link },
    send ? "work_send" : "work_approve",
    send ? "Approve & send" : "Approve draft",
  );
}

// The slash command opens the editor directly and acknowledges the trigger
// before any source lookup. No task title or draft goes into a channel.
export async function nextReview(s, receipt, home) {
  const ref = home?.work?.first;
  if (!ref) return null;
  const data = await s.work("review:" + receipt, ref, "review");
  return data?.item ? editor(s, data) : changed();
}

export const workWrite = (p) =>
  (["work_edit", "work_approve", "work_send"].includes(p.view?.callback_id) &&
    p.type === "view_submission") ||
  (p.type === "block_actions" &&
    ["work_snooze", "work_resolve"].includes(p.actions?.[0]?.action_id));
export const isWork = (p) =>
  p.type === "view_submission"
    ? p.view?.callback_id?.startsWith("work_")
    : p.actions?.[0]?.action_id?.startsWith("work_");

async function sendReviewed(s, data) {
  let outcome = "unknown";
  try {
    await s.call("chat.postMessage", {
      channel: data.recipient,
      ...hidePreviews,
      text: data.item.draft,
      blocks: [section(data.item.draft)],
    });
    outcome = "sent";
  } catch (e) {
    if (e?.rejected || e?.retryAfter) outcome = "failed";
  }
  if (await s.sent(data.item.id, data.approval, outcome)) {
    await refresh(
      s,
      { ...data, item: { ...data.item, sent: outcome } },
      outcome === "sent"
        ? "Message sent as approved"
        : outcome === "failed"
          ? "Delivery failed. Check your connection."
          : "Delivery unconfirmed. Check Slack before following up.",
    );
  }
}

async function blockAction(s, p, receipt) {
  const a = p.actions[0];
  if (a.action_id === "work_source" || !s.link) return;
  const ref = JSON.parse(a.value);
  if (!uuid.test(ref.id) || !uuid.test(ref.version)) return;
  if (["work_snooze", "work_resolve"].includes(a.action_id)) {
    const snooze = a.action_id === "work_snooze";
    const data = await s.work(receipt, ref, snooze ? "snooze" : "resolve");
    if (data?.duplicate) return;
    const status = snooze
      ? "Snoozed for 24 hours"
      : "Resolved for you · Source unchanged";
    if (p.view?.type === "modal") {
      const view = data?.item
        ? notice(snooze ? "Snoozed" : "Resolved", status, s)
        : changed();
      await s.call("views.update", {
        view_id: p.view.id,
        hash: p.view.hash,
        view,
      });
    } else if (!data?.item)
      await s.call("views.open", { trigger_id: p.trigger_id, view: changed() });
    if (data?.item) await refresh(s, data, status);
    return;
  }
  if (!["work_review", "work_revise"].includes(a.action_id)) return;
  const view =
    p.view?.type === "modal"
      ? p.view
      : (
          await s.call("views.open", {
            trigger_id: p.trigger_id,
            view: loading(),
          })
        ).view;
  const data = await s.work("review:" + receipt, ref, "review");
  await s.call("views.update", {
    view_id: view.id,
    hash: view.hash,
    view: data?.item ? editor(s, data) : changed(),
  });
}

export async function workInteraction(s, p, receipt) {
  if (p.type === "block_actions") {
    s.background(blockAction(s, p, receipt));
    return empty();
  }
  try {
    const meta = JSON.parse(p.view.private_metadata);
    if (
      !s.link ||
      meta.link !== s.link ||
      !uuid.test(meta.id) ||
      !uuid.test(meta.version)
    )
      return update(changed());
    const callback = p.view.callback_id;
    if (callback === "work_edit") {
      const fields = p.view.state.values;
      const text = fields.wording.text.value?.trim();
      if (!text || text.length > 900)
        return Response.json({
          response_action: "errors",
          errors: { wording: "Enter 1–900 characters." },
        });
      const recipient = s.staffSend
        ? fields.recipient?.choose?.selected_user
        : null;
      const result = await s.work(receipt, meta, "edit", { text, recipient });
      if (result?.duplicate) return empty();
      if (result?.recipientDenied)
        return Response.json({
          response_action: "errors",
          errors: {
            recipient:
              "Choose a paired teammate from this company or leave blank.",
          },
        });
      if (!result?.item) return update(changed());
      s.background(refresh(s, result, "Private draft saved"));
      return update(confirmDraft(s, result));
    }
    const send = callback === "work_send" && s.staffSend;
    if (!send && callback !== "work_approve") return update(changed());
    const result = await s.work(receipt, meta, send ? "send" : "approve", {
      confirmed: true,
    });
    if (result?.duplicate) return empty();
    if (!result?.item) return update(changed());
    if (
      send &&
      (result.item.facts.fictional || result.item.facts.provider === "todoist")
    )
      return update(changed());
    if (send) s.background(sendReviewed(s, result));
    else s.background(refresh(s, result, "Draft approved · Only you"));
    return update(
      notice(
        send ? "Message approved" : "Private draft approved",
        send
          ? "Check the original card for the delivery status."
          : "Saved for you. No message was sent.",
        s,
      ),
    );
  } catch {
    return update(changed());
  }
}

// Performance cards are direct messages. Native plain-text blocks prevent
// mentions, unfurls and formatting supplied by a provider or language model.
export { shoulderCard } from "./flow-cards.js";
