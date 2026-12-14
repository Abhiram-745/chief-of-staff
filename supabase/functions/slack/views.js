import {
  dot,
  flowBlocks,
  footer,
  intro,
  performanceHome,
  plural,
  reportBlocks,
} from "./home.js";
import { playbook } from "../_shared/pilot.js";

// All user and model text goes into plain_text. Block IDs, actions and URLs
// come from code. A modal is a temporary editor, never the source of record.
const text = (value) => ({ type: "plain_text", text: value, emoji: false });
const section = (value, block_id) => ({
  type: "section",
  text: text(value),
  ...(block_id && { block_id }),
});
const context = (value) => ({ type: "context", elements: [text(value)] });
const divider = { type: "divider" };
const header = (value) => ({ type: "header", text: text(value) });
const modal = (title, blocks, meta, callback_id, submit) => ({
  type: "modal",
  title: text(title),
  close: text(submit ? "Cancel" : "Close"),
  ...(submit && { submit: text(submit) }),
  ...(callback_id && { callback_id }),
  ...(meta && { private_metadata: JSON.stringify(meta) }),
  blocks,
});
const button = (action_id, label, data = {}, primary = false) => ({
  type: "button",
  text: text(label),
  action_id,
  value: JSON.stringify(data),
  ...(primary && { style: "primary" }),
});
const actions = (...items) => ({
  type: "actions",
  elements: items.filter(Boolean),
});
const dashboard = (origin) => ({
  ...button("dashboard", "Open dashboard"),
  url: origin,
});
const option = (value, label) => ({ text: text(label.slice(0, 75)), value });
const select = (id, choices, initial) => ({
  type: "static_select",
  action_id: id,
  options: choices,
  ...(initial && {
    initial_option: choices.find((item) => item.value === initial),
  }),
});
const input = (id, label, element, optional = false) => ({
  type: "input",
  block_id: id,
  optional,
  label: text(label),
  element: { ...element, action_id: "field" },
});
const field = (id, label, value, max_length = 500, optional = false) =>
  input(
    id,
    label,
    {
      type: "plain_text_input",
      max_length,
      multiline: true,
      ...(value && { initial_value: value.slice(0, max_length) }),
    },
    optional,
  );
const privateHint = "Private to you. Review before saving.";
const scope = (s, data, extra) => ({
  link: s.link,
  revision: data.revision,
  version: data.preferences.version,
  ...extra,
});
const depth = () =>
  input(
    "depth",
    "Coaching depth",
    select(
      "depth",
      [
        option("normal", "Standard · GPT-5.4 mini"),
        option("deep", "Deeper coaching · GPT-5.4"),
      ],
      "normal",
    ),
  );
const technique = (choice) =>
  input(
    "technique",
    "Playbook technique",
    select(
      "technique",
      Object.entries(playbook).map(([id, p]) => option(id, p.title)),
      choice,
    ),
  );
const destination =
  "Only your private inbox and Slack Home update. Nobody else gets a message.";
const dateTime = (value, zone) =>
  new Intl.DateTimeFormat("en-GB", {
    dateStyle: "medium",
    timeStyle: "short",
    timeZone: zone,
  }).format(new Date(value)) +
  " · " +
  zone;
const choice = (kind) =>
  ({
    prep: "Prepare my 1:1",
    rehearse: "Rehearse feedback",
    notes: "Record outcome",
  })[kind];
const setup = () => [
  header("Performance OS"),
  section(
    "I coach full members of a workspace where this app is installed. Message me in Slack to start. No email sign-up is required.",
  ),
];
function nextStep(data) {
  if (!data) return {};
  if (data.briefReady)
    return {
      id: "inbox",
      label:
        "Your next 1:1 brief is ready. Review the agreement and opening before the conversation.",
    };
  if (data.followThrough)
    return {
      id: "notes",
      label:
        "A recent 1:1 is still open. Capture what you agreed while it’s fresh.",
    };
  if (data.unread)
    return {
      id: "inbox",
      label: "You have a private inbox update. Review it when you’re ready.",
    };
  if (data.soon)
    return {
      id: "prep",
      label:
        "You have a 1:1 in the next 24 hours. Check the last commitment and rehearse how to open.",
    };
  if (data.overdue)
    return {
      id: "review",
      label:
        "You have overdue follow-ups. Check what’s done and what still needs a decision.",
    };
  if (data.upcoming)
    return {
      id: "prep",
      label:
        "Start with a 1:1. Choose a technique and try an opening before the conversation.",
    };
  if (data.open)
    return {
      id: "review",
      label: "Review open commitments and decide which ones need a reminder.",
    };
  return {
    id: "dashboard",
    label:
      "Add a person, a goal and a 1:1 on the dashboard. Then come back here for private coaching.",
  };
}
const nextButtons = {
  inbox: "Open inbox",
  notes: "Record outcome",
  prep: "Prep a 1:1",
  review: "Review follow-ups",
};
function summary(data) {
  if (data.overdue)
    return (
      plural(data.overdue, "follow-up") +
      (data.overdue === 1 ? " needs" : " need") +
      " you today."
    );
  if (data.followThrough) return "A recent 1:1 still needs an outcome.";
  if (data.briefReady) return "Your next 1:1 brief is ready.";
  if (data.soon) return "You have a 1:1 in the next 24 hours.";
  if (data.work?.count)
    return (
      plural(data.work.count, "project commitment") +
      (data.work.count === 1 ? " needs" : " need") +
      " a look."
    );
  if (data.unread)
    return plural(data.unread, "private update") + " waiting for you.";
  if (data.open)
    return plural(data.open, "open follow-up") + ". Nothing overdue.";
  return "You’re all caught up.";
}
// The pieces Home, the /chief window and DMs share. Exactly one primary
// button: project work first, then the coaching next step.
function parts(s, data) {
  const next = nextStep(data);
  const work = data.work?.first;
  const action = work
    ? button("work_review", "Review next task", data.work.first, true)
    : next.id === "dashboard"
      ? { ...dashboard(s.origin), style: "primary" }
      : button(next.id, nextButtons[next.id], {}, true);
  return {
    summary: summary(data),
    next: [
      header("Do this next"),
      section(
        work
          ? data.work.count === 1
            ? "One project commitment needs attention."
            : data.work.count + " project commitments need attention."
          : next.label,
      ),
      actions(action),
    ],
    review: button("review", "Review follow-ups"),
    quick: actions(
      button("prep", "Prep a 1:1"),
      button("rehearse", choice("rehearse")),
      button("notes", "Notes → follow-ups"),
      button("inbox", "Inbox & digests"),
    ),
    tools: (inbox) =>
      actions(
        inbox && button("inbox", "Open inbox"),
        button("refresh", "Refresh"),
        dashboard(s.origin),
      ),
  };
}
export function menu(s, data, home = false) {
  let blocks;
  if (!data) blocks = setup(s.origin);
  else {
    const p = parts(s, data);
    const slipping = [
      data.overdue &&
        dot.attention + " " + plural(data.overdue, "overdue follow-up"),
      data.followThrough && dot.attention + " A recent 1:1 has no outcome yet",
      data.work?.stale &&
        dot.attention +
          " Project updates are delayed. Check Connections on your dashboard before acting.",
      data.unread &&
        dot.scheduled +
          " " +
          data.unread +
          " unread private update" +
          (data.unread === 1 ? "" : "s"),
    ].filter(Boolean);
    blocks = [
      ...intro(p.summary, data.preferences, data.today),
      ...p.next,
      header("Your 1:1s"),
      section(
        data.upcoming
          ? dot.scheduled +
              " " +
              plural(data.upcoming, "open 1:1") +
              (data.soon ? " · one in the next 24 hours" : "")
          : "No 1:1s scheduled. Add one on your dashboard.",
      ),
      header("What’s slipping"),
      {
        ...section(
          (slipping.length
            ? slipping.join("\n")
            : dot.done + " Nothing slipping. You’re on track.") +
            (data.open
              ? "\n" + plural(data.open, "open follow-up") + " in total"
              : ""),
        ),
        accessory: p.review,
      },
      p.quick,
      divider,
      footer(),
      p.tools(false),
    ];
  }
  return home
    ? { type: "home", blocks }
    : modal("Chief of Staff", blocks, data && scope(s, data));
}

export async function homeView(s, data) {
  const base = menu(s, data, true);
  if (!data || !s.performance) return base;
  const records = await s.performance("overview");
  if (!records) return menu(s, null, true);
  const [health, calendar, settings, connections] = await Promise.all([
    records.exec ? s.performance("exec") : null,
    records.manager ? s.calendarLink() : null,
    s.dashboardLink("settings"),
    s.dashboardLink("connections"),
  ]);
  if (!(await s.read("guard"))) return menu(s, null, true);
  return performanceHome(s, parts(s, data), records, health, calendar, {
    prefs: data.preferences,
    home: data,
    settings,
    connections,
  });
}
export async function reportView(s) {
  const [data, records] = await Promise.all([
    s.read("home"),
    s.performance("overview"),
  ]);
  if (!data || !records?.manager || !(await s.read("guard"))) return changed();
  return modal(
    "Private team review",
    reportBlocks(s, records, data.preferences.zone),
    scope(s, data),
  );
}
export async function flowView(s) {
  const [data, records, url] = await Promise.all([
    s.read("home"),
    s.performance("overview"),
    s.dashboardLink("settings"),
  ]);
  if (!data || !records) return changed();
  return modal(
    "Private flows",
    flowBlocks(s, records, data.preferences, url),
    scope(s, data),
  );
}
export const loading = (label = "Opening your workspace…") =>
  modal("Chief of Staff", [
    section(label),
    context("This window is private. You can close it at any time."),
  ]);
export const changed = () =>
  modal("Check your workspace", [
    section(
      "The workspace or your access may have changed. Reopen /chief to review the latest version before retrying.",
    ),
  ]);
export const notice = (title, message, s, next = "review") =>
  modal(
    title,
    [
      section(message),
      context(destination),
      actions(
        button("review", "Review follow-ups", {}, next === "review"),
        button("inbox", "Coach inbox", {}, next === "inbox"),
      ),
    ],
    { link: s.link },
  );

export function picker(s, data, kind) {
  const meetings = [...data.meetings].sort((a, b) =>
    kind === "notes"
      ? Number(b.past) - Number(a.past)
      : Number(a.past) - Number(b.past),
  );
  return modal(
    choice(kind),
    !meetings.length
      ? [
          section(
            "There’s no open 1:1 yet. Add a person, a goal and a meeting on the dashboard.",
          ),
          actions(dashboard(s.origin)),
        ]
      : [
          context(privateHint),
          section(
            kind === "notes"
              ? "Which meeting just finished?"
              : "Which conversation are you getting ready for?",
          ),
          actions({
            ...select(
              "choose_" + kind,
              meetings
                .slice(0, 100)
                .map((m) =>
                  option(m.id, m.date + " · " + m.start + " · " + m.name),
                ),
            ),
            placeholder: text("Choose a 1:1"),
          }),
        ],
    scope(s, data),
  );
}

function evidence(c) {
  return [
    header("What you’ve recorded"),
    section("Goal\n" + (c.goal || "No goal recorded.")),
    ...(c.update ? [section("Manager update\n" + c.update)] : []),
    section(
      "Prior commitments\n" +
        (c.commitments
          .map(
            (t) =>
              (t.owner === "Me" ? "You" : c.name) +
              " · " +
              t.date +
              (t.done ? " · Done" : " · Open") +
              "\n" +
              t.text,
          )
          .join("\n\n") || "None recorded. Ask before assuming an agreement."),
    ),
  ];
}
const who = (c) => section(c.name + " · " + c.date + " at " + c.start);
export function editor(s, c, kind, initial = "", method) {
  const selected =
    method || (kind === "rehearse" ? "feedback" : c.preferences.technique);
  const meta = scope(s, c, { meeting: c.id, technique: selected });
  if (kind === "notes")
    return modal(
      "After the 1:1",
      [
        who(c),
        context(privateHint),
        field(
          "notes",
          "What did you agree? Include one owner and date.",
          "",
          1200,
        ),
        context(
          "Only these notes and the local date go to the coach. Slack may retain submissions. Your dashboard saves only the action you confirm.",
        ),
        s.modelConfigured
          ? depth()
          : context("Playbook guidance only. AI coaching is off."),
      ],
      meta,
      "draft",
      "Draft follow-up",
    );
  return modal(
    choice(kind),
    [
      who(c),
      context(privateHint),
      ...evidence(c),
      divider,
      ...(kind === "rehearse"
        ? [field("opening", "Try your opening", initial, 1200)]
        : []),
      technique(selected),
      s.modelConfigured
        ? depth()
        : context("Playbook guidance only. AI coaching is off."),
      context(
        "The coach uses just this context and one technique. You’ll review the result before saving anything.",
      ),
    ],
    meta,
    kind,
    kind === "prep" ? "Prepare brief" : "Rehearse",
  );
}

export function suggested(s, c, kind, result, method) {
  const draft = result.suggestion;
  const meta = scope(s, c, {
    meeting: c.id,
    technique: method,
    origin: result.source,
  });
  const label = context(result.label + " · Unsaved");
  if (kind === "draft")
    return modal(
      "Confirm follow-up",
      [
        who(c),
        label,
        section(draft.check),
        field("text", "Agreed action", draft.action),
        input(
          "owner",
          "Who owns it?",
          select(
            "owner",
            [option("Me", "Me"), option("Report", c.name)],
            draft.owner === "Unknown" ? null : draft.owner,
          ),
        ),
        input("date", "Due date", {
          type: "datepicker",
          ...(draft.date && { initial_date: draft.date }),
        }),
        context(
          "Confirm to complete this 1:1 and save one follow-up. No notes, reminder or message will be added.",
        ),
      ],
      meta,
      "complete",
      "Confirm & save",
    );
  const lesson = playbook[method];
  const closing = actions(
    button("notes_here", "Record outcome"),
    button("review", "Review follow-ups"),
  );
  if (kind === "rehearse")
    return modal(
      "Practise the next line",
      [
        who(c),
        label,
        context(lesson.title),
        header("Possible reply · practice"),
        section(draft.reply),
        header("Coaching tip"),
        section(draft.tip),
        header("Try saying"),
        section(draft.retry, "suggested"),
        actions(button("again", "Rehearse again", {}, true)),
        closing,
      ],
      meta,
    );
  return modal(
    "Your 1:1 brief",
    [
      who(c),
      label,
      ...evidence(c),
      divider,
      header("What to raise"),
      section(draft.topic),
      context(lesson.title + " · " + lesson.method),
      header("Ask, don’t assume"),
      section(draft.question, "question"),
      header("Try opening with"),
      section(draft.opening, "suggested"),
      actions(
        button("again", "Rehearse this", {}, true),
        !c.past && !c.scheduled && button("brief", "Schedule private brief"),
      ),
      closing,
    ],
    meta,
  );
}

const timing = (p) =>
  context(
    "Times in " +
      p.zone +
      ". " +
      (p.paused ? "Delivery is paused. " : "") +
      (p.quiet ? "Quiet hours " + p.begins + "–" + p.ends + ". " : "") +
      (p.digest ? "Reminders join the " + p.digestAt + " digest. " : "") +
      destination,
  );
export function scheduleBrief(s, c, meta, opening, question) {
  if (!c.preferences.zone) return needZone(s);
  return modal(
    "Schedule private brief",
    [
      who(c),
      context(
        "This brief arrives 30 minutes before the 1:1, or on the next check if it’s sooner. It expires at the start.",
      ),
      section(
        playbook[meta.technique].title +
          "\nGoal · " +
          (c.goal || "No goal recorded."),
      ),
      field(
        "commitment",
        "Confirm one prior commitment",
        c.commitments[0]?.text,
      ),
      field("question", "Open question", question),
      field("opening", "Opening to deliver", opening, 600),
      timing(c.preferences),
    ],
    meta,
    "schedule_brief",
    "Confirm brief",
  );
}
const needZone = (s) =>
  modal(
    "Set your time zone",
    [
      section(
        "Open Notifications on your dashboard and save your time zone under Delivery preferences. Then try again.",
      ),
      actions(dashboard(s.origin)),
    ],
    { link: s.link },
  );
export function reminder(s, data, item) {
  if (!data.preferences.zone) return needZone(s);
  return modal(
    "Remind me",
    [
      section(item.text),
      context(
        "Owner · " +
          (item.owner === "Me" ? "Me" : item.name) +
          " · Due " +
          item.date,
      ),
      input("time", "Remind me on the due date", { type: "timepicker" }),
      timing(data.preferences),
    ],
    scope(s, data, { task: item.id }),
    "schedule_reminder",
    "Confirm reminder",
  );
}

function confirmButton(id, label, data, prompt) {
  return {
    ...button(id, label, data),
    confirm: {
      title: text(label),
      text: text(prompt.length > 300 ? prompt.slice(0, 295) + "…" : prompt),
      confirm: text(label),
      deny: text("Go back"),
    },
  };
}
function pages(key, items, start) {
  return [
    actions(
      start > 0 &&
        button(key + "_previous", "Previous", {
          start: Math.max(0, start - 5),
        }),
      start + 5 < items.length &&
        button(key + "_next", "Next", { start: start + 5 }),
      button(key, "Refresh"),
    ),
  ];
}
export function review(s, data, start = 0) {
  const items = data.tasks;
  const blocks = items.slice(start, start + 5).flatMap((t) => {
    const value = { source: t.id, kind: "reminder" };
    return [
      divider,
      section(t.text),
      context(
        (t.done ? "Done" : t.date < data.today ? "Overdue" : "Open") +
          " · " +
          (t.owner === "Me" ? "You · " + t.name : t.name) +
          " · " +
          t.date +
          (t.schedule ? " · Reminder " + t.schedule : ""),
      ),
      ...(!t.done
        ? [
            actions(
              confirmButton(
                "done",
                "Mark done",
                value,
                "Complete this follow-up and stop any pending reminder?\n" +
                  t.text,
              ),
              t.agreed &&
                !t.schedule &&
                t.date >= data.today &&
                button("remind", "Remind me", value),
            ),
          ]
        : []),
    ];
  });
  return modal(
    "Review follow-ups",
    [
      context(privateHint),
      ...(items.length
        ? blocks
        : [section("Your confirmed follow-ups will appear here.")]),
      ...pages("review", items, start),
      actions(
        button("inbox", "Coach inbox"),
        button("notes", "Record outcome"),
      ),
    ],
    scope(s, data),
  );
}
export function inbox(s, data, start = 0) {
  const items = data.items
    .filter((j) => ["pending", "paused", "delivered"].includes(j.status))
    .sort((a, b) => Number(Boolean(a.opened)) - Number(Boolean(b.opened)));
  const blocks = items.slice(start, start + 5).flatMap((j, i) => {
    const value = { source: j.source, kind: j.kind };
    const brief = j.kind === "brief";
    const lines = [];
    if (j.digestDay && j.digestDay !== items[start + i - 1]?.digestDay)
      lines.push(header("Digest · " + j.digestDay));
    lines.push(
      divider,
      section((brief ? "1:1 brief" : "Reminder") + " · " + j.name),
      context(
        (j.delivered
          ? j.opened
            ? "Read"
            : "New"
          : j.snoozed && j.status === "pending"
            ? "Snoozed"
            : j.status) +
          " · " +
          dateTime(j.delivered || j.snoozed || j.due, j.zone),
      ),
    );
    if (brief && j.delivered) {
      lines.push(
        context(
          (playbook[j.inputs.technique] || playbook.blocker).title +
            " · " +
            (j.inputs.origin === "demo"
              ? "Playbook fallback"
              : j.inputs.origin === "openai"
                ? "AI-assisted · reviewed"
                : "Reviewed playbook"),
        ),
        section(
          "Goal · " +
            (j.inputs.goal || "No goal recorded.") +
            "\nAgreed · " +
            j.inputs.commitment,
        ),
        section("Ask · " + j.inputs.question),
        section("Opening · " + j.message),
      );
    } else if (!brief)
      lines.push(
        section(j.inputs.text),
        context("Owner · " + (j.inputs.owner === "Me" ? "Me" : j.name)),
      );
    if (j.delivered) {
      if (!j.opened) lines.push(actions(button("read", "Mark read", value)));
    } else
      lines.push(
        actions(
          j.status === "pending"
            ? button("pause", "Pause", value)
            : button("resume", "Resume", value),
          j.status === "pending" && button("snooze", "Snooze 15 min", value),
          confirmButton(
            "cancel",
            "Cancel schedule",
            value,
            "Cancel permanently for this item?",
          ),
        ),
      );
    return lines;
  });
  return modal(
    "Coach inbox",
    [
      context(
        data.preferences.paused
          ? "Deliveries paused. Adjust preferences on your dashboard."
          : destination,
      ),
      ...(items.length
        ? blocks
        : [
            section(
              "Nothing scheduled yet. Prepare a 1:1 or choose Remind me on a follow-up.",
            ),
          ]),
      ...pages("inbox", items, start),
      actions(
        button("prep", choice("prep")),
        button("review", "Review follow-ups"),
        dashboard(s.origin),
      ),
    ],
    scope(s, data),
  );
}
