import { flows, toolNames, toolState } from "../_shared/flows.js";
import { healthLines } from "./coaching.js";
import { button, buttons, hint, plain, section } from "./flow-cards.js";

// Home mirrors the web Home: a greeting, one next step, today's 1:1s, what is
// slipping, quick actions and a privacy footer. Slack caches Home, so it shows
// counts and meeting times only. Names and work details open privately.
const header = (text) => ({ type: "header", text: plain(text.slice(0, 150)) });
const divider = { type: "divider" };
// Code-generated text only (numbers, times, fixed copy). Never names or
// model output, which stay in plain_text.
const code = (text) => ({
  type: "section",
  text: { type: "mrkdwn", text, verbatim: true },
});
const line = (text, accessory) => ({
  ...(typeof text === "string" ? section(text) : text),
  ...(accessory && { accessory }),
});
const jump = (text, url) => ({ ...button("source", text, {}), url });
const ref = (s, item, extra) => ({
  link: s.link,
  id: item.id,
  version: item.version,
  ...extra,
});
export const plural = (n, one, many = one + "s") =>
  n + " " + (n === 1 ? one : many);
export const dot = { attention: "🟠", scheduled: "🔵", done: "✅" };
const row = (n) => "`" + String(n).padStart(2, "0") + "`";

function local(zone, options, at = new Date()) {
  try {
    return new Intl.DateTimeFormat("en-GB", {
      timeZone: zone || "UTC",
      ...options,
    }).format(at);
  } catch {
    return null;
  }
}
const dayOf = (zone, at) =>
  local(zone, { year: "numeric", month: "2-digit", day: "2-digit" }, at)
    ?.split("/")
    .reverse()
    .join("-");
const clock = (zone, at) =>
  local(zone, { hour: "2-digit", minute: "2-digit" }, new Date(at));

export function greeting(zone) {
  const hour =
    zone && Number(local(zone, { hour: "numeric", hourCycle: "h23" }));
  if (!zone || !Number.isFinite(hour)) return "Welcome back.";
  if (hour >= 5 && hour < 12) return "Good morning.";
  if (hour >= 12 && hour < 18) return "Good afternoon.";
  return "Good evening.";
}
// The greeting block: a heavy headline, a lighter summary and the date.
export function intro(summary, prefs = {}, today) {
  const date =
    today && /^\d{4}-\d{2}-\d{2}$/.test(today)
      ? local(
          "UTC",
          { weekday: "long", day: "numeric", month: "long" },
          new Date(today + "T12:00:00Z"),
        )
      : null;
  return [
    header(greeting(prefs.zone)),
    hint(summary),
    hint(
      prefs.zone
        ? [date, prefs.zone, prefs.paused ? "Deliveries paused" : null]
            .filter(Boolean)
            .join("  ·  ")
        : "Set a time zone under Notifications on your dashboard.",
    ),
  ];
}
export const footer = () =>
  hint(
    "Only you can see this. Nothing is sent to your team without your review.",
  );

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
    const state = f.enabled
      ? preferences.paused
        ? "Paused"
        : dot.scheduled + " On"
      : "Off";
    blocks.push(
      line(
        flows[key].title + "\n" + flows[key].when + "  ·  " + state,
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
          [
            name && dot.attention + " " + name,
            item.evidence[0]?.title,
            item.why,
          ]
            .filter(Boolean)
            .join("\n"),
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
  const number = (i) => String(i + 1).padStart(2, "0") + "  ";
  if (future.length) {
    blocks.push(header("Upcoming 1:1s"));
    future.forEach((m, i) =>
      blocks.push(
        line(
          number(i) + m.name + " · " + fmt.format(new Date(m.start)),
          button("prep", "Prep", ref(s, m, { meeting: true })),
        ),
      ),
    );
  }
  if (recent.length) {
    blocks.push(header("Did you meet?"));
    recent.forEach((m, i) =>
      blocks.push(
        line(
          number(i) +
            m.name +
            " · " +
            fmt.format(new Date(m.start)) +
            "\n" +
            dot.attention +
            " No outcome yet",
          button("capture", "Capture notes", ref(s, m, { meeting: true })),
        ),
      ),
    );
  }
  const tasks = people
    .flatMap((p) => p.commitments.map((c) => ({ ...c, name: p.name })))
    .sort((a, b) => a.date.localeCompare(b.date));
  if (tasks.length) {
    const today = dayOf(zone);
    blocks.push(header("Open commitments"));
    for (const t of tasks.slice(0, 5))
      blocks.push(
        line(
          t.text +
            "\n" +
            (t.owner === "Me" ? "You" : t.name) +
            " · " +
            t.date +
            (today && t.date < today
              ? "  ·  " + dot.attention + " Overdue"
              : ""),
          t.source === "dashboard"
            ? null
            : button("complete", "Mark done", ref(s, { ...t, version: t.id })),
        ),
      );
  }
  return blocks;
}

// Home lists times and counts only. `parts` are the shared /chief pieces
// built in views.js (next step, review and quick-action buttons).
function todayBlocks(s, people, zone, today) {
  const now = Date.now();
  const meetings = people
    .flatMap((p) => p.meetings)
    .sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
  const todays = meetings
    .filter((m) => dayOf(zone, new Date(m.start)) === today)
    .slice(0, 6);
  const blocks = [header("Today’s 1:1s")];
  todays.forEach((m, i) => {
    const ended = Date.parse(m.end) <= now;
    const live = !ended && Date.parse(m.start) <= now;
    blocks.push(
      line(
        code(
          row(i + 1) +
            "   " +
            clock(zone, m.start) +
            "–" +
            clock(zone, m.end) +
            "   " +
            (ended
              ? dot.attention + " Needs an outcome"
              : live
                ? dot.scheduled + " In progress"
                : dot.scheduled + " Scheduled"),
        ),
        ended
          ? button("capture", "Capture notes", ref(s, m, { meeting: true }))
          : button("prep", "Prep", ref(s, m, { meeting: true })),
      ),
    );
  });
  const next = meetings.find(
    (m) => Date.parse(m.start) > now && !todays.includes(m),
  );
  if (!todays.length) blocks.push(hint("Nothing on your calendar today."));
  if (next && !todays.length) {
    const when = local(
      zone,
      {
        weekday: "short",
        day: "numeric",
        month: "short",
        hour: "2-digit",
        minute: "2-digit",
      },
      new Date(next.start),
    );
    blocks.push(
      line(
        "Next 1:1 · " + when,
        button("prep", "Prep", ref(s, next, { meeting: true })),
      ),
    );
  }
  return { blocks, todays };
}

export function performanceHome(s, parts, records, health, calendar, links) {
  const { people, signals, connections } = records;
  const prefs = links.prefs || {};
  const data = links.home || {};
  const zone = prefs.zone;
  const today = data.today || dayOf(zone);
  const blocks = [];
  if (records.manager) {
    const open = signals.filter((x) => ["new", "sent"].includes(x.state));
    const overdue = people.reduce(
      (n, p) => n + p.commitments.filter((c) => c.date < today).length,
      0,
    );
    const unheld = people.reduce(
      (n, p) =>
        n + p.meetings.filter((m) => Date.parse(m.end) <= Date.now()).length,
      0,
    );
    const commitments = people.reduce((n, p) => n + p.commitments.length, 0);
    const schedule = todayBlocks(s, people, zone, today);
    blocks.push(
      ...intro(
        overdue
          ? plural(overdue, "follow-up") +
              (overdue === 1 ? " needs" : " need") +
              " you today."
          : unheld
            ? plural(unheld, "1:1") +
              " still " +
              (unheld === 1 ? "needs" : "need") +
              " an outcome."
            : schedule.todays.length
              ? plural(schedule.todays.length, "1:1") +
                " on your calendar today."
              : parts.summary,
        prefs,
        today,
      ),
    );
    // One primary action per view: project work, then signals, then the
    // coaching next step.
    const work = data.work?.first;
    blocks.push(
      ...(work || !open.length
        ? parts.next
        : [
            header("Do this next"),
            section(
              plural(open.length, "work signal") +
                " to review. Details open privately.",
            ),
            buttons(button("draft", "Review next", ref(s, open[0]), "primary")),
          ]),
      ...schedule.blocks,
    );
    const slipping = [
      overdue && dot.attention + " " + plural(overdue, "overdue follow-up"),
      unheld &&
        dot.attention + " " + plural(unheld, "1:1") + " without an outcome",
      data.work?.stale &&
        dot.attention +
          " Project updates are delayed. Check Connections before acting.",
      !work &&
        data.work?.count &&
        dot.attention +
          " " +
          plural(data.work.count, "project commitment") +
          " to review",
      (work || !open.length) &&
        open.length &&
        dot.attention + " " + plural(open.length, "work signal") + " to review",
      data.unread &&
        dot.scheduled +
          " " +
          data.unread +
          " unread private update" +
          (data.unread === 1 ? "" : "s"),
    ].filter(Boolean);
    blocks.push(
      header("What’s slipping"),
      line(
        slipping.join("\n") || dot.done + " Nothing slipping. You’re on track.",
        parts.review,
      ),
      line(
        "Direct reports · " +
          plural(people.length, "person", "people") +
          " · " +
          plural(commitments, "open commitment") +
          "\nNames and details open in a private window.",
        button("reports", "View privately", { link: s.link }),
      ),
      parts.quick,
    );
  } else blocks.push(...intro(parts.summary, prefs, today));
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
    divider,
    ...flowBlocks(s, records, prefs, links.settings),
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
    divider,
    footer(),
    parts.tools(!records.manager),
  );
  return { type: "home", blocks };
}
