import { actionLabels } from "../_shared/signals/index.js";
import { coaching, healthLines } from "./coaching.js";

export const plain = (value) => ({
  type: "plain_text",
  text: value.slice(0, 2900),
  emoji: false,
});
export const section = (value) => ({ type: "section", text: plain(value) });
export const hint = (value) => ({
  type: "context",
  elements: [plain(value.slice(0, 1200))],
});
export const buttons = (...elements) => ({ type: "actions", elements });
export const button = (action, title, ref, style) => ({
  type: "button",
  action_id: "flow_" + action,
  text: plain(title),
  value: JSON.stringify(ref),
  ...(style && { style }),
});
const heading = (value) => ({
  type: "header",
  text: plain(value.slice(0, 140)),
});
const reference = (s, id, version, extra = {}) => ({
  id,
  version,
  link: s.link,
  ...extra,
});
const allowed =
  /^https:\/\/(?:github\.com\/[^/?#]+\/[^/?#]+\/(?:issues|pull)\/\d+|linear\.app\/[\w-]+\/issue\/[\w-]+|[a-z0-9-]+\.atlassian\.net\/browse\/[A-Z0-9-]+)$/;
export function sources(items, name) {
  return items.slice(0, 3).map((i) => {
    const facts = [
      i.title,
      i.owner === "Me" ? "You" : i.owner === "Report" ? name : null,
      i.due && "Due " + i.due,
      i.blocked ? "Marked blocked" : null,
    ].filter(Boolean);
    const link = allowed.test(i.url || "")
      ? { accessory: { ...button("source", "Open source", {}), url: i.url } }
      : {};
    return { ...section(facts.join(" · ")), ...link };
  });
}
export async function shoulderCard(s, { signal, context, technique }) {
  const ref = reference(s, signal.id, signal.version);
  const copy = await coaching(s, "signal_explain", context, {
    signal,
    technique,
  });
  return [
    heading(actionLabels[signal.kind] + " · " + context.name),
    section(signal.why),
    ...sources(signal.evidence, context.name),
    section("What we don’t know\n" + signal.unknown),
    section(copy.question + "\n" + copy.next),
    hint(copy.label + " · Private to you"),
    buttons(
      button("prep", "Prep 1:1", ref),
      button("draft", "Draft message", ref, "primary"),
      button("snooze", "Snooze", ref),
      button("dismiss", "Not relevant", ref),
    ),
  ];
}
export async function prepBlocks(s, context, technique, signal) {
  const answer = await coaching(s, "brief", context, { technique, signal });
  return [
    section("A possible opening\n" + answer.opening + "\n" + answer.question),
    ...(context.goal ? [section("Goal · " + context.goal)] : []),
    ...(context.commitments.length
      ? [
          section(
            "Open commitments\n" +
              context.commitments
                .map((c) =>
                  [
                    c.owner === "Me" ? "You" : context.name,
                    c.text,
                    c.date,
                  ].join(" · "),
                )
                .join("\n"),
          ),
        ]
      : []),
    ...sources(signal?.evidence || context.evidence || [], context.name),
    ...(context.skill ? [hint("Coaching practice · " + context.skill)] : []),
    hint(answer.label + " · Private to you"),
  ];
}
export async function flowCard(s, d) {
  if (d.kind === "shoulder_tap") return shoulderCard(s, d);
  if (d.kind === "pre_1on1") {
    const time = new Intl.DateTimeFormat("en-GB", {
      timeZone: d.zone,
      hour: "2-digit",
      minute: "2-digit",
    }).format(new Date(d.start));
    return [
      heading("1:1 with " + d.context.name + " · " + time),
      ...(await prepBlocks(s, d.context, d.technique)),
      buttons(
        button(
          "practise",
          "Rehearse opening",
          reference(s, d.meeting, d.version, { meeting: true }),
        ),
      ),
    ];
  }
  if (d.kind === "post_1on1")
    return [
      heading("Did you meet with " + d.name + "?"),
      section(
        "Capture one agreement while it’s fresh. Check the wording, owner and date before saving. No recording or automatic sharing.",
      ),
      hint(
        "Only you can see this. Nothing is sent to your team without your review.",
      ),
      buttons(
        button(
          "capture",
          "Capture agreement",
          reference(s, d.meeting, d.version, { meeting: true }),
          "primary",
        ),
      ),
    ];
  const exec = d.kind === "exec_digest";
  const wrap = d.kind === "friday_wrap";
  const lines = exec
    ? healthLines(d.org)
    : wrap
      ? [
          "✅ " + d.done + " follow-ups completed in the last seven days.",
          (d.due ? "🟠 " : "🔵 ") +
            d.open +
            " open · " +
            d.due +
            " due by the end of the next six days or earlier.",
        ]
      : [
          "🔵 " + d.upcoming + " 1:1s in the next seven days.",
          (d.due ? "🟠 " : "🔵 ") +
            d.open +
            " open follow-ups · " +
            d.due +
            " due by the end of the next six days or earlier.",
        ];
  const advice = await coaching(
    s,
    "digest",
    { today: d.today, summary: lines.join(" ") },
    { technique: d.technique },
  );
  return [
    heading(
      exec ? "Weekly company health" : wrap ? "Friday wrap" : "Monday plan",
    ),
    section(lines.join("\n")),
    section(
      advice.label.startsWith("Scripted")
        ? exec
          ? "Where would protected coaching time help this week?"
          : wrap
            ? "Which agreement needs a new date before next week?"
            : "Which commitment would benefit from your help first?"
        : advice.question + "\n" + advice.next,
    ),
    hint(advice.label + " · Only you can see this · Change delivery in Flows"),
  ];
}
