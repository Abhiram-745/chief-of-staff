import { suggestOpening } from "./supabase/functions/slack/coaching.js";

export function localDate(date) {
  return [
    date.getFullYear(),
    String(date.getMonth() + 1).padStart(2, "0"),
    String(date.getDate()).padStart(2, "0"),
  ].join("-");
}
export function plusDays(day, count) {
  const date = new Date(day + "T12:00");
  date.setDate(date.getDate() + count);
  return localDate(date);
}

// Keep local wall time across DST. Never copy notes or the last opening.
export function nextOccurrence(meeting, meetings, now) {
  const { person, start, minutes, repeat } = meeting;
  if (!["7", "14"].includes(repeat)) return null;
  let date = meeting.date;
  do {
    date = plusDays(date, Number(repeat));
  } while (new Date(date + "T" + start) <= now);
  if (
    meetings.some(
      (m) => m.person === person && m.date === date && m.start === start,
    )
  )
    return null;
  return { person, date, start, minutes, repeat };
}
export function routineMode(value, day) {
  if (value === "on") return "Agent";
  if (value === "paused") return "Paused";
  if (/^\d{4}-\d{2}-\d{2}$/.test(value))
    return value <= day ? "Agent" : "Snoozed";
  return "Coach";
}

// Recompute on demand from the current manager snapshot. No stored duplicate of
// private context, no background network calls and nothing to deliver to Slack.
export function reviewPlan(
  { people, tasks, meetings, routines = {} },
  now,
  requested,
) {
  const today = localDate(now);
  const through = plusDays(today, 6);
  const prep = routineMode(routines.prep, today);
  const review = routineMode(routines.review, today);
  const prepActive = prep === "Agent" || requested === "drafts";
  const reviewActive = review === "Agent" || requested === "digest";
  const open = (prepActive || reviewActive ? tasks : [])
    .filter((t) => !t.done)
    .sort((a, b) => a.date.localeCompare(b.date));
  const drafts = (prepActive ? meetings : [])
    .filter((m) => {
      const remaining = new Date(m.date + "T" + m.start) - now;
      return !m.finished && !m.brief && remaining >= 0 && remaining <= 86400000;
    })
    .sort((a, b) => (a.date + a.start).localeCompare(b.date + b.start))
    .map((m) => {
      const p = people[m.person];
      const commitments = open.filter(
        (t) => t.person === m.person && t.date <= m.date,
      );
      const question = commitments.length
        ? "\n\nLast commitment: " +
          commitments[0].text +
          "\nWhat changed, and what should we agree next?"
        : "";
      return {
        meeting: m,
        opening: suggestOpening(p.update, p.goal) + question,
        commitments: commitments.length,
      };
    });
  const due = (reviewActive ? open : []).filter((t) => t.date <= through);
  const completed = (reviewActive ? tasks : []).filter(
    (t) => t.done && t.completed >= plusDays(today, -6) && t.completed <= today,
  );
  return {
    today,
    through,
    drafts,
    due,
    completed,
    prep,
    review,
  };
}
