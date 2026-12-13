import * as ui from "./views.js";
import { nextReview } from "./card.js";
import { playbook } from "../_shared/pilot.js";

const ack = () => new Response(null, { status: 200 });
const update = (view) => Response.json({ response_action: "update", view });
const invalid = (id, error) =>
  Response.json({ response_action: "errors", errors: { [id]: error } });
const field = (view, id) => {
  const f = view?.state?.values?.[id]?.field;
  return (
    f?.value ??
    f?.selected_option?.value ??
    f?.selected_date ??
    f?.selected_time ??
    ""
  ).trim();
};
const blockText = (view, id) =>
  view.blocks?.find((b) => b.block_id === id)?.text?.text || "";
const pickerKinds = ["prep", "rehearse", "notes"];
const readOps = ["pause", "snooze", "resume", "cancel", "read", "done"];
const commands = {
  flows: "flows",
  tasks: "tasks",
  task: "tasks",
  prep: "prep",
  prepare: "prep",
  rehearse: "rehearse",
  feedback: "rehearse",
  review: "review",
  commitments: "review",
  notes: "notes",
  inbox: "inbox",
};
const command = (arg) => {
  const key = typeof arg === "string" ? arg.trim().toLowerCase() : "";
  return Object.hasOwn(commands, key) ? commands[key] : "menu";
};

export function isWrite(payload) {
  return payload.type === "view_submission"
    ? ["complete", "schedule_brief", "schedule_reminder"].includes(
        payload.view?.callback_id,
      )
    : payload.type === "block_actions" &&
        readOps.includes(payload.actions?.[0]?.action_id);
}

function metadata(s, view) {
  const meta = JSON.parse(view.private_metadata || "{}");
  if (!s.link || meta.link !== s.link) throw Error("Stale link");
  return meta;
}
function current(data, meta) {
  if (
    !data ||
    data.revision !== meta.revision ||
    data.preferences.version !== meta.version
  )
    throw Error("Stale view");
  return data;
}
async function loadView(s, id, value, view, meta) {
  if (id === "flows" && s.performance) return ui.flowView(s);
  if (pickerKinds.includes(id))
    return ui.picker(s, await s.read("meetings"), id);
  if (
    id === "review" ||
    id === "inbox" ||
    /^(review|inbox)_(next|previous)$/.test(id)
  ) {
    const kind = id.split("_")[0];
    return ui[kind](s, await s.read(kind), value.start || 0);
  }
  if (id.startsWith("choose_") && pickerKinds.includes(id.slice(7))) {
    const c = current(await s.read("context", value.source), meta);
    return ui.editor(s, c, id.slice(7));
  }
  if (["again", "notes_here", "brief"].includes(id)) {
    const c = current(await s.read("context", meta.meeting), meta);
    const opening = blockText(view, "suggested");
    if (id === "brief")
      return ui.scheduleBrief(s, c, meta, opening, blockText(view, "question"));
    return ui.editor(
      s,
      c,
      id === "again" ? "rehearse" : "notes",
      opening,
      meta.technique,
    );
  }
  if (id === "remind") {
    const data = current(await s.read("review"), meta);
    const task = data.tasks.find(
      (t) => t.id === value.source && t.agreed && !t.done && !t.schedule,
    );
    if (!task) return ui.changed();
    return ui.reminder(s, data, task);
  }
  return ui.menu(s, await s.read("home"));
}

async function replace(s, view_id, view, hash) {
  // Recheck the link after long-running work, right before rendering data.
  if (s.link && view.private_metadata) {
    const guard = await s.read("guard");
    const meta = metadata(s, view);
    if (
      !guard ||
      (meta.revision !== undefined && guard.revision !== meta.revision)
    )
      view = ui.changed();
  }
  await s.call("views.update", { view_id, view, ...(hash && { hash }) });
}

// Timed refreshes carry counts only. Reveal a manager's details when they open Home.
export async function publishHome(s, summaryOnly = false) {
  const data = s.link ? await s.read("home") : null;
  await s.call("views.publish", {
    user_id: s.actor,
    view: summaryOnly ? ui.menu(s, data, true) : await ui.homeView(s, data),
  });
}

async function navigate(s, payload, receipt) {
  const view = payload.view;
  const action = payload.actions?.[0];
  const id = payload.command ? command(payload.text) : action?.action_id;
  if (id === "dashboard") return;
  if (id === "refresh" && view?.type === "home") return publishHome(s);
  const inside = view?.type === "modal";
  if (!s.link) {
    const setup = ui.menu(s, null);
    if (inside) return replace(s, view.id, setup, view.hash);
    return s.call("views.open", {
      trigger_id: payload.trigger_id,
      view: setup,
    });
  }
  if (!inside) {
    // Use the short-lived trigger before loading the private snapshot.
    const opened = await s.call("views.open", {
      trigger_id: payload.trigger_id,
      view: ui.loading(),
    });
    if (!opened?.view?.id) return;
    try {
      const home = id === "tasks" ? await s.read("home") : null;
      const next =
        id === "tasks"
          ? (await nextReview(s, receipt, home)) || ui.menu(s, home)
          : await loadView(s, id, {}, null, null);
      await replace(s, opened.view.id, next, opened.view.hash);
    } catch {
      await replace(s, opened.view.id, ui.changed(), opened.view.hash);
    }
    return;
  }
  try {
    const meta = metadata(s, view);
    const value = action.selected_option
      ? { source: action.selected_option.value }
      : JSON.parse(action.value || "{}");
    if (readOps.includes(id)) {
      const result = await s.write(receipt, meta, id, value.source, {
        kind: value.kind,
      });
      if (result?.duplicate) return;
      const next = id === "done" ? "review" : "inbox";
      await replace(
        s,
        view.id,
        await loadView(s, next, {}, view, meta),
        view.hash,
      );
      return;
    }
    await replace(
      s,
      view.id,
      await loadView(s, id, value, view, meta),
      view.hash,
    );
  } catch {
    await replace(s, view.id, ui.changed(), view.hash);
  }
}

// Slack requires an acknowledgement within 3 seconds. Return a progress view
// with no actions, then replace the same view after the bounded provider call.
async function generate(s, view, meta, kind, method, input, deeper) {
  // Allow the submission acknowledgement to replace the form first, even
  // when a missing provider key makes the local template return immediately.
  const acknowledged = new Promise((resolve) => setTimeout(resolve, 400));
  try {
    const c = current(await s.read("context", meta.meeting), meta);
    const result = await s.generate({
      kind,
      context: c,
      technique: method,
      input,
      deeper,
    });
    await acknowledged;
    await replace(s, view.id, ui.suggested(s, c, kind, result, method));
  } catch {
    await acknowledged;
    await replace(s, view.id, ui.changed());
  }
}

async function submit(s, view, receipt) {
  const meta = metadata(s, view);
  const id = view.callback_id;
  const get = (key) => field(view, key);
  if (["prep", "rehearse", "draft"].includes(id)) {
    const method = id === "draft" ? meta.technique : get("technique");
    if (!Object.hasOwn(playbook, method)) return update(ui.changed());
    const key = id === "draft" ? "notes" : "opening";
    const input = id === "prep" ? "" : get(key);
    if (id !== "prep" && (!input || input.length > 1200))
      return invalid(key, "Enter up to 1,200 characters.");
    const deeper = get("depth") === "deep";
    s.background(generate(s, view, meta, id, method, input, deeper));
    return update(
      ui.loading(
        id === "draft"
          ? "Drafting one action…"
          : id === "prep"
            ? "Preparing your 1:1…"
            : "Rehearsing your opening…",
      ),
    );
  }
  if (id === "complete") {
    if (!get("text") || get("text").length > 500)
      return invalid("text", "Review one action of up to 500 characters.");
    if (!["Me", "Report"].includes(get("owner")))
      return invalid("owner", "Choose an owner.");
    if (!get("date")) return invalid("date", "Choose a date.");
    const result = await s.write(receipt, meta, "complete", meta.meeting, {
      text: get("text"),
      owner: get("owner"),
      date: get("date"),
    });
    if (result?.duplicate) return ack();
    return update(
      ui.notice(
        "Follow-up saved",
        "Your 1:1 is complete. Review follow-ups to mark it done or opt in to a reminder.",
        s,
      ),
    );
  }
  if (id === "schedule_brief" || id === "schedule_reminder") {
    const brief = id === "schedule_brief";
    if (brief) {
      if (!get("commitment"))
        return invalid("commitment", "Confirm the previous commitment.");
      if (get("question").length < 2 || !get("question").endsWith("?"))
        return invalid(
          "question",
          "End the open question with a question mark.",
        );
      if (!get("opening"))
        return invalid("opening", "Enter the opening you want to receive.");
    } else if (!get("time"))
      return invalid("time", "Choose your reminder time.");
    const result = await s.write(
      receipt,
      meta,
      "schedule",
      brief ? meta.meeting : meta.task,
      brief
        ? {
            kind: "brief",
            commitment: get("commitment"),
            question: get("question"),
            opening: get("opening"),
            technique: meta.technique,
            origin: meta.origin,
          }
        : { kind: "reminder", time: get("time") },
    );
    if (result?.duplicate) return ack();
    return update(
      ui.notice(
        "Schedule confirmed",
        brief ? "Private brief scheduled." : "Private reminder scheduled.",
        s,
        "inbox",
      ),
    );
  }
  return update(ui.changed());
}
export async function interact(s, payload, receipt) {
  if (payload.type === "view_submission") {
    if (!s.link) return update(ui.menu(s, null));
    try {
      return await submit(s, payload.view, receipt);
    } catch {
      return update(ui.changed());
    }
  }
  s.background(navigate(s, payload, receipt));
  return ack();
}
