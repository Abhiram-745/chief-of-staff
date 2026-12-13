import { flows, toolNames, toolState } from "../_shared/flows.js";
import { healthLines } from "./coaching.js";
import { button, buttons, hint, plain, section } from "./flow-cards.js";

const header = (text) => ({ type: "header", text: plain(text) });
const line = (text, accessory) => ({
  ...section(text),
  ...(accessory && { accessory }),
});
const jump = (text, url) => ({ ...button("source", text, {}), url });
const ref = (s, item, extra) => ({
  link: s.link,
  id: item.id,
  version: item.version,
  ...extra,
});
export function flowBlocks(s, records, preferences, settings) {
  const blocks = [
    header("Flows"),
    hint(
      preferences.paused
        ? "Private delivery is paused. You can still ask for help."
        : preferences.zone
          ? "Private to you · " + preferences.zone + " · Quiet hours apply"
          : "Set a time zone under Notifications before turning on a flow.",
    ),
  ];
  if (!records.scheduled)
    blocks.push(
      hint(
        "Scheduled Slack delivery is waiting for workspace setup. You can save your preferences now.",
      ),
    );
  for (const key of Object.keys(flows)) {
    const f = records.flows.find((x) => x.kind === key);
    if (!f) continue;
    blocks.push(
      line(
        flows[key].title +
          " · " +
          flows[key].when +
          "\n" +
          (f.enabled ? (preferences.paused ? "Paused" : "On") : "Off"),
        button("toggle", f.enabled ? "Turn off" : "Turn on", {
          link: s.link,
          kind: f.kind,
          enabled: !f.enabled,
          version: f.version,
        }),
      ),
    );
  }
  if (settings) blocks.push(buttons(jump("Notification settings", settings)));
  return blocks;
}
// Slack can cache Home between visits. Read names and work details only
// for a signed, manager-initiated modal, under the current pairing.
export function reportBlocks(s, { people, signals }, zone) {
  const blocks = [];
  const open = signals.filter((x) => x.state === "new" || x.state === "sent");
  if (open.length) {
    blocks.push(header("Needs attention"));
    for (const item of open.slice(0, 3)) {
      const name = people.find((p) => p.id === item.report)?.name;
      blocks.push(
        line(
          [name, item.evidence[0]?.title, item.why].filter(Boolean).join("\n"),
          button("draft", item.draft ? "Edit draft" : "Review", ref(s, item)),
        ),
      );
    }
  }
  blocks.push(
    header("Direct reports"),
    section(
      people.length
        ? people
            .slice(0, 12)
            .map((p) => p.name + (p.role ? " · " + p.role : ""))
            .join("\n") +
            (people.length > 12 ? "\nSee all reports in People." : "")
        : "Add a person in the dashboard or confirm your recurring 1:1s from Calendar.",
    ),
  );
  const dates = people
    .flatMap((p) => p.meetings.map((m) => ({ ...m, name: p.name })))
    .sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
  const future = dates
    .filter((x) => Date.parse(x.start) > Date.now())
    .slice(0, 4);
  const recent = dates.filter((x) => Date.parse(x.end) <= Date.now()).slice(-2);
  const fmt = new Intl.DateTimeFormat("en-GB", {
    timeZone: zone || "UTC",
    day: "numeric",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
  if (future.length) {
    blocks.push(header("Upcoming 1:1s"));
    for (const m of future)
      blocks.push(
        line(
          m.name + " · " + fmt.format(new Date(m.start)),
          button("prep", "Prep", ref(s, m, { meeting: true })),
        ),
      );
  }
  if (recent.length) {
    blocks.push(header("Did you meet?"));
    for (const m of recent)
      blocks.push(
        line(
          m.name + " · " + fmt.format(new Date(m.start)),
          button("capture", "Capture notes", ref(s, m, { meeting: true })),
        ),
      );
  }
  const tasks = people
    .flatMap((p) => p.commitments.map((c) => ({ ...c, name: p.name })))
    .sort((a, b) => a.date.localeCompare(b.date));
  if (tasks.length) {
    blocks.push(header("Open commitments"));
    for (const t of tasks.slice(0, 5))
      blocks.push(
        line(
          t.text + "\n" + (t.owner === "Me" ? "You" : t.name) + " · " + t.date,
          t.source === "dashboard"
            ? null
            : button("complete", "Mark done", ref(s, { ...t, version: t.id })),
        ),
      );
  }
  return blocks;
}

export function performanceHome(s, menu, records, health, calendar, links) {
  const { people, signals, connections } = records;
  const actions = menu.blocks.filter(
    (b) =>
      b.type === "actions" &&
      b.elements.some((e) =>
        ["prep", "notes", "inbox", "work_review"].includes(e.action_id),
      ),
  );
  const blocks = [header("Performance OS"), hint("Your private workspace")];
  if (records.manager) {
    if (
      menu.blocks.some(
        (b) =>
          b.type === "actions" &&
          b.elements.some((e) => e.action_id === "work_review"),
      )
    )
      blocks.push(
        ...actions.filter((b) => b.elements[0]?.action_id === "work_review"),
      );
    const open = signals.filter((x) => ["new", "sent"].includes(x.state));
    if (open.length)
      blocks.push(
        line(
          open.length + " work signals to review",
          button("draft", "Review next", ref(s, open[0])),
        ),
      );
    const dates = people
      .flatMap((p) => p.meetings)
      .filter((m) => Date.parse(m.start) > Date.now())
      .sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
    const count = people.reduce((n, p) => n + p.commitments.length, 0);
    blocks.push(
      header("Direct reports"),
      line(
        people.length + " direct reports · " + count + " open commitments",
        button("reports", "View privately", { link: s.link }),
      ),
    );
    if (dates.length) {
      const when = new Intl.DateTimeFormat("en-GB", {
        timeZone: links.prefs.zone || "UTC",
        day: "numeric",
        month: "short",
        hour: "2-digit",
        minute: "2-digit",
      }).format(new Date(dates[0].start));
      blocks.push(
        line(
          "Next 1:1 · " + when,
          button("prep", "Prep", ref(s, dates[0], { meeting: true })),
        ),
      );
    }
    blocks.push(
      ...actions.filter((b) =>
        b.elements.some((e) => ["prep", "notes"].includes(e.action_id)),
      ),
    );
    if (links.home.unread)
      blocks.push(
        hint(
          links.home.unread +
            " unread private update" +
            (links.home.unread === 1 ? "" : "s"),
        ),
      );
  }
  if (records.exec) {
    blocks.push(
      header("Weekly company health"),
      section(
        health?.org
          ? healthLines(health.org).join("\n")
          : "Available when at least five managers are active. Individual notes and names stay private.",
      ),
    );
  }
  blocks.push(
    ...flowBlocks(s, records, links.prefs, links.settings),
    header("Connections"),
    section(
      connections.length
        ? connections
            .map((t) => toolNames[t.provider] + " · " + toolState[t.status])
            .join("\n")
        : "Slack paired. Connect an approved tool to add work context.",
    ),
    buttons(
      ...(calendar ? [jump("Connect Google Calendar", calendar)] : []),
      jump("Manage connections", links.connections),
    ),
    ...actions.filter((b) => b.elements.some((e) => e.action_id === "inbox")),
  );
  return { type: "home", blocks };
}
