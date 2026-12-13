import { uuid } from "../_shared/pilot.js";
import { day } from "../_shared/playbookSuggestions.js";
import { fileId } from "../composio/providers.js";
import { loading, changed, flowView, reportView } from "./views.js";
import { coaching } from "./coaching.js";
import {
  button,
  buttons,
  plain,
  hint,
  section,
  prepBlocks,
  sources,
} from "./flow-cards.js";

const action = (p) =>
  p.type === "view_submission" ? p.view.callback_id : p.actions?.[0]?.action_id;
export const flowAction = (p) => action(p)?.startsWith("flow_");
const writing = [
  "flow_toggle",
  "flow_snooze",
  "flow_dismiss",
  "flow_resolve",
  "flow_save",
  "flow_confirm",
  "flow_complete",
];
export const flowWrite = (p) => writing.includes(action(p));
const ack = () => new Response(null, { status: 200 });
const update = (view) => Response.json({ response_action: "update", view });
const error = (key, message) =>
  Response.json({ response_action: "errors", errors: { [key]: message } });
const modal = (title, blocks, ref, id, label) => ({
  type: "modal",
  title: plain(title),
  blocks,
  close: plain(label ? "Cancel" : "Done"),
  ...(ref && { private_metadata: JSON.stringify(ref) }),
  ...(id && { callback_id: "flow_" + id, submit: plain(label) }),
});
const input = (key, title, element, optional = false) => ({
  type: "input",
  block_id: key,
  label: plain(title),
  optional,
  element: { ...element, action_id: "field" },
});
const entry = (value, max_length = 1200, multiline = true) => ({
  type: "plain_text_input",
  max_length,
  multiline,
  ...(value && { initial_value: value }),
});
const get = (v, key) => {
  const f = v.state?.values?.[key]?.field;
  return (
    f?.value ??
    f?.selected_date ??
    f?.selected_option?.value ??
    ""
  ).trim();
};
const metadata = (s, value) => {
  const m = JSON.parse(value || "{}");
  if (
    !s.link ||
    m.link !== s.link ||
    !uuid.test(m.version) ||
    (m.kind == null && !uuid.test(m.id))
  )
    throw Error("Review expired");
  return m;
};
const hear = (s, m, topic) =>
  s.performance(
    m.meeting ? "meeting" : "signal",
    m.id,
    m.version,
    topic ? { topic } : {},
  );
const notice = (title, message) => modal(title, [section(message)]);
const replace = (s, id, view, hash) =>
  s.call("views.update", { view_id: id, view, ...(hash && { hash }) });
const editor = (m, context, drive) =>
  modal(
    "Capture a 1:1",
    [
      section(
        "With " +
          context.name +
          " · Choose one source. Only the agreement you confirm will be saved.",
      ),
      input("notes", "Paste a short excerpt", entry(""), drive),
      ...(drive
        ? [
            input(
              "document",
              "Or enter one Google Docs file ID",
              entry("", 180, false),
              true,
            ),
            hint(
              "Only this document will be read. For long Meet notes, paste the relevant excerpt instead.",
            ),
          ]
        : []),
      hint(
        "Exclude sensitive details. The selected excerpt may be used for AI extraction if enabled.",
      ),
    ],
    m,
    "extract",
    "Review proposal",
  );
function proposal(m, context, p) {
  const options = [
    { text: plain("Me"), value: "Me" },
    { text: plain(context.name.slice(0, 68)), value: "Report" },
  ];
  const initial = options.find((o) => o.value === p.owner);
  return modal(
    "Review follow-up",
    [
      section(
        "1:1 with " +
          context.name +
          " · Check the agreement. Saving also marks this meeting as held.",
      ),
      input("text", "One action", entry(p.action, 500)),
      input("owner", "Responsible for this action", {
        type: "static_select",
        options,
        ...(initial && { initial_option: initial }),
      }),
      input("date", "Agreed date", {
        type: "datepicker",
        ...(p.date && { initial_date: p.date }),
      }),
      input(
        "memory",
        "Private coaching context",
        {
          type: "checkboxes",
          options: [
            {
              text: plain("Use this action in coaching for 30 days"),
              value: "remember",
            },
          ],
        },
        true,
      ),
      hint(p.check + " · " + p.label + " · Nothing will be sent."),
    ],
    m,
    "confirm",
    "Confirm and save",
  );
}
async function review(s, id, m, receipt) {
  if (["snooze", "dismiss", "resolve", "complete"].includes(id)) {
    const result = await s.performance(id, m.id, m.version, {}, receipt);
    if (!result) return changed();
    return notice(
      {
        snooze: "Snoozed for 24 hours",
        dismiss: "Dismissed",
        resolve: "Resolved",
        complete: "Completed",
      }[id],
      "Today reflects the change. No message was sent to your team.",
    );
  }
  const data = await hear(s, m, id === "practise" ? "feedback" : null);
  if (!data?.context) return changed();
  const c = data.context;
  if (id === "capture" && m.meeting && data.canCapture) {
    const records = await s.performance("overview");
    return editor(
      m,
      c,
      records?.connections.some(
        (t) => t.provider === "googledrive" && t.status === "active",
      ),
    );
  }
  if (id === "practise")
    return modal(
      "Rehearse privately",
      [
        section(
          "Practise with " +
            c.name +
            ". Describe one event and ask for their perspective.",
        ),
        input("opening", "What would you say?", entry("")),
        hint(
          "Private role-play. No message or transcript is saved to the dashboard.",
        ),
      ],
      m,
      "rehearse",
      "Practise",
    );
  if (id === "prep") {
    const blocks = await prepBlocks(s, c, "blocker", m.meeting ? null : data);
    if (!(await hear(s, m))) return changed();
    return modal(
      "Prepare a 1:1",
      [
        section("With " + c.name),
        ...blocks,
        buttons(button("practise", "Rehearse opening", m)),
      ],
      m,
    );
  }
  if (id !== "draft" || m.meeting) return changed();
  const p = data.draft
    ? null
    : await coaching(s, "feedback_draft", c, {
        input: data.why,
        signal: data,
        technique: "feedback",
      });
  if (!(await hear(s, m))) return changed();
  return modal(
    "Private draft",
    [
      section("For your conversation with " + c.name + ". " + data.why),
      ...sources(data.evidence, c.name),
      input(
        "text",
        "Edit your wording",
        entry(data.draft || [p.opening, p.question].join(" "), 900),
      ),
      hint(
        (p ? p.label : "Your saved draft") +
          " · Only you can see this draft. Nothing will be sent.",
      ),
      buttons(
        button("resolve", "Mark resolved", m),
        button("practise", "Rehearse", m),
      ),
    ],
    m,
    "save",
    "Save privately",
  );
}
async function navigate(s, p, id, receipt, publish) {
  const a = p.actions[0];
  if (id === "source") return;
  let v = p.view?.type === "modal" ? p.view : null;
  if (id === "toggle" && ["home", "modal"].includes(p.view?.type)) {
    const m = metadata(s, a.value);
    const result = await s.performance(
      "toggle",
      null,
      m.version,
      { kind: m.kind, enabled: m.enabled },
      receipt,
    );
    if (v)
      return replace(
        s,
        v.id,
        result
          ? await flowView(s)
          : notice(
              "Review preferences",
              "Set your time zone under Notifications or reopen /chief flows.",
            ),
        v.hash,
      );
    if (!result)
      await s.call("views.open", {
        trigger_id: p.trigger_id,
        view: notice(
          "Review preferences",
          "Check your pairing and set a time zone in Flows, then refresh Home.",
        ),
      });
    return publish(s);
  }
  if (!v)
    v = (
      await s.call("views.open", { trigger_id: p.trigger_id, view: loading() })
    )?.view;
  if (!v?.id) return;
  let next;
  try {
    if (id === "reports") {
      if (p.view?.type !== "home" || JSON.parse(a.value).link !== s.link)
        throw Error("Stale pairing");
      next = await reportView(s);
    } else {
      const m = metadata(s, a.value);
      next = await review(s, id, m, receipt);
    }
  } catch {
    next = changed();
  }
  await replace(s, v.id, next, v.hash);
  if (flowWrite(p) && p.view?.type === "home") await publish(s);
}
async function generate(s, v, m, id, input, document) {
  const settled = new Promise((resolve) => setTimeout(resolve, 400));
  let next;
  try {
    const context = (await hear(s, m, id === "rehearse" ? "feedback" : null))
      ?.context;
    if (!context) throw Error();
    const excerpt = document ? await s.notes(document) : input;
    if (!excerpt) throw Error();
    const p = await coaching(
      s,
      id === "rehearse" ? "rehearse" : "capture_extract",
      context,
      { input: excerpt, technique: "feedback" },
    );
    if (!(await hear(s, m))) throw Error();
    next =
      id === "rehearse"
        ? modal(
            "Practice round",
            [
              section("One possible response\n" + p.reply),
              section(p.tip),
              section("Try this\n" + p.retry),
              hint(p.label),
              buttons(button("practise", "Try again", m)),
            ],
            m,
          )
        : proposal({ ...m, origin: document ? "drive" : "slack" }, context, p);
  } catch {
    next = document
      ? notice(
          "Check your document",
          "Choose a connected Google Doc with at most 1,200 characters, or paste a short excerpt. Nothing was saved.",
        )
      : changed();
  }
  await settled;
  await replace(s, v.id, next);
}
export async function flowInteraction(s, p, receipt, publish) {
  if (!s.link || !s.performance)
    return new Response("Forbidden", { status: 403 });
  const id = action(p).slice(5);
  if (p.type === "block_actions") {
    s.background(navigate(s, p, id, receipt, publish));
    return ack();
  }
  try {
    const v = p.view,
      m = metadata(s, v.private_metadata);
    if (id === "extract" || id === "rehearse") {
      const extracting = id === "extract",
        key = extracting ? "notes" : "opening";
      const input = get(v, key),
        doc = extracting ? get(v, "document") : "";
      if (extracting && !m.meeting) return update(changed());
      if (doc && !fileId(doc))
        return error(
          "document",
          "Use the file ID only, or paste the excerpt above.",
        );
      if (Boolean(input) === Boolean(doc) || input.length > 1200)
        return error(key, "Choose one source of up to 1,200 characters.");
      s.background(generate(s, v, m, id, input, doc));
      return update(
        loading(
          extracting ? "Proposing one agreement…" : "Practising your opening…",
        ),
      );
    }
    const text = get(v, "text");
    if (!text || text.length > (id === "save" ? 900 : 500))
      return error("text", "Review the wording.");
    if (id === "save" && !m.meeting) {
      const result = await s.performance(
        "edit",
        m.id,
        m.version,
        { text },
        receipt,
      );
      return update(
        result
          ? modal("Draft saved", [
              section("Saved privately to Today. Nobody has been contacted."),
              buttons(
                button("resolve", "Mark resolved", {
                  ...m,
                  version: result.version,
                }),
              ),
            ])
          : changed(),
      );
    }
    if (
      id !== "confirm" ||
      !m.meeting ||
      !["slack", "drive"].includes(m.origin)
    )
      return update(changed());
    const owner = get(v, "owner"),
      date = get(v, "date");
    if (!["Me", "Report"].includes(owner))
      return error("owner", "Choose who owns the action.");
    if (!day(date)) return error("date", "Choose the agreed date.");
    const remember =
      v.state?.values?.memory?.field?.selected_options?.[0]?.value ===
      "remember";
    const saved = await s.performance(
      "confirm",
      m.id,
      m.version,
      { text, owner, date, remember, confirmed: true, origin: m.origin },
      receipt,
    );
    return update(
      saved?.saved
        ? notice(
            "Follow-up saved",
            "Review the action in People. Your notes have not been shared.",
          )
        : changed(),
    );
  } catch {
    return update(changed());
  }
}
