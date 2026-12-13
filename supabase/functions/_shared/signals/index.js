import { day } from "../playbookSuggestions.js";
const DAY = 86400000;
// Only dated facts for one verified report and one source. No language model,
// incoming user text, message history, employee scores or implied intentions.
export function evaluate({ items, today, asOf }) {
  if (
    !Array.isArray(items) ||
    !day(today) ||
    !Number.isFinite(Date.parse(asOf))
  )
    throw Error("Invalid observations");
  const results = [];
  const sorted = [...items].sort((a, b) => a.id.localeCompare(b.id));
  const old = (when, days) => Date.parse(asOf) - Date.parse(when) >= days * DAY;
  const overdue = (f) => day(f.due) && f.due < today;
  function add(kind, rows, why, unknown) {
    if (!rows.length) return;
    results.push({
      kind,
      ids: rows.slice(0, 3).map((i) => i.id),
      why,
      unknown,
    });
  }
  const open = sorted.filter((f) => !f.done);
  const carry = open.filter(
    (f) => f.kind === "ticket" && (f.carried === true || overdue(f)),
  );
  if (carry.length >= 2)
    add(
      "carry",
      carry,
      "At least two open tickets are past due or marked carried over.",
      "Which dates still hold, and which need a new agreement?",
    );
  const blocked = open.filter((f) => f.blocked === true && old(f.updated, 3));
  add(
    "blocker",
    blocked,
    "A task marked blocked hasn’t changed in at least three days.",
    "The source doesn’t say what would unblock it.",
  );
  add(
    "gap",
    open.filter((f) => f.kind === "meeting" && old(f.updated, 21)),
    "There’s no confirmed 1:1 on record for at least 21 days.",
    "You may have met outside the calendar. Check before scheduling another conversation.",
  );
  add(
    "commitment",
    open.filter(
      (f) => f.kind === "commitment" && f.confirmed === true && overdue(f),
    ),
    "An agreed follow-up is still open after its due date.",
    "The work may be complete even if the record hasn’t been updated.",
  );
  add(
    "stalled_pr",
    open.filter((f) => f.kind === "pr" && old(f.updated, 3)),
    "An open pull request has no recorded update for three days.",
    "Is it waiting for review, or is the next step elsewhere?",
  );
  add(
    "recognise",
    sorted.filter(
      (f) =>
        f.done === true &&
        f.delivered === true &&
        ["goal", "milestone", "ticket", "pr"].includes(f.kind) &&
        !old(f.updated, 7) &&
        Date.parse(f.updated) <= Date.parse(asOf),
    ),
    "A milestone shipped or a goal was completed this week.",
    "Ask what helped before drawing conclusions about the work.",
  );
  return results;
}
export const actionLabels = {
  blocker: "Check what would unblock this",
  carry: "Agree which date to revisit",
  gap: "Confirm the last 1:1",
  commitment: "Check the agreement",
  stalled_pr: "Check who can review",
  recognise: "Recognise this",
};
