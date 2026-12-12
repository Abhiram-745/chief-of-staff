import { exercises } from "./playbook.js";
import { localDate, plusDays } from "../routines.js";

// One fictional conversation per opt-in. No company, Slack or profile imports.
const minute = 60000;
export const exampleNotes =
  "The copy is ready for review. Maya will send the revised onboarding copy to Design by tomorrow at 14:00.";
export const demoScope = Object.freeze({
  tenant: "practice",
  manager: "alex",
  meeting: "maya-onboarding",
});
export function scopeKey({ tenant, manager, meeting }) {
  if (
    ![tenant, manager, meeting].every(
      (id) => typeof id === "string" && id.length,
    )
  )
    throw Error("Missing coach scope");
  return "private-coach:v1:" + JSON.stringify([tenant, manager, meeting]);
}
export function scenario(scope, startsAt) {
  const key = scopeKey(scope);
  return {
    key,
    startsAt,
    endsAt: startsAt + 30 * minute,
    commitment: {
      key,
      source: "Last 1:1",
      confirmed: true,
      text: "I agreed to get the final onboarding copy to Maya by Thursday.",
    },
    observation: {
      key,
      source: "Open question from my notes",
      resolved: false,
      question:
        "Is missing copy still holding up the handoff, or has something else changed?",
    },
  };
}
function makeBrief(event) {
  const { commitment, observation, key } = event;
  if (
    commitment.key !== key ||
    observation.key !== key ||
    commitment.confirmed !== true ||
    observation.resolved !== false ||
    !observation.question.endsWith("?")
  )
    throw Error("Unverified context");
  const [skillId, skill, , prompt, close] = exercises.find(
    ([id]) => id === "blocker",
  );
  return {
    id: key + ":brief",
    skillId,
    skill,
    close,
    commitment,
    observation,
    opening:
      "Maya, I said I’d get you the final copy by Thursday. How did that go from your side? " +
      prompt,
  };
}

// Commands and clock ticks share one scoped state transition. The brief and
// reminder are the inbox items themselves. A retry can never append another.
export function matchesScope(state, key) {
  return (
    state?.key === key &&
    state.event?.key === key &&
    state.event.commitment?.key === key &&
    state.event.observation?.key === key &&
    (!state.brief ||
      (state.brief.id === key + ":brief" &&
        state.brief.commitment?.key === key &&
        state.brief.observation?.key === key)) &&
    (!state.action ||
      (state.brief &&
        state.action.id === key + ":action" &&
        Number.isFinite(state.action.dueAt))) &&
    (!state.reminder ||
      (state.action &&
        state.reminder.id === key + ":reminder" &&
        state.reminder.actionId === state.action.id))
  );
}
export function step(scope, state, command, now) {
  const key = scopeKey(scope);
  if (!Number.isFinite(now) || (state && !matchesScope(state, key)))
    throw Error("Invalid coach context");
  if (command.type === "enable") {
    if (state) return state;
    const event = scenario(scope, command.startsAt);
    if (!Number.isFinite(event.startsAt) || event.startsAt <= now)
      throw Error("Choose a future meeting");
    state = { key, event, paused: false };
  }
  if (!state) return null;
  if (command.type === "pause") return { ...state, paused: true };
  if (command.type === "resume") state = { ...state, paused: false };
  if (command.type === "complete" && state.action && !state.completedAt)
    return { ...state, completedAt: now };
  if (state.paused || state.completedAt) return state;
  if (command.type === "confirm" && !state.action) {
    if (!state.brief || now < state.event.endsAt)
      throw Error("Finish the meeting first");
    const { owner, text, when } = command.proposal;
    const dueAt = Date.parse(when);
    if (
      typeof text !== "string" ||
      !text.trim() ||
      text.trim().length > 500 ||
      !["Me", "Maya"].includes(owner) ||
      !Number.isFinite(dueAt) ||
      dueAt <= now ||
      localMinute(dueAt) !== when
    )
      throw Error("Check the action, owner and future local time.");
    return {
      ...state,
      action: { id: key + ":action", text: text.trim(), owner, dueAt },
    };
  }
  if (
    !state.brief &&
    now >= state.event.startsAt - 30 * minute &&
    now < state.event.startsAt
  ) {
    return { ...state, brief: makeBrief(state.event) };
  }
  if (state.action && !state.reminder && now >= state.action.dueAt) {
    return {
      ...state,
      reminder: {
        id: key + ":reminder",
        actionId: state.action.id,
        deliveredAt: now,
      },
    };
  }
  return state;
}

export function localMinute(ms) {
  const date = new Date(ms);
  return localDate(date) + "T" + date.toTimeString().slice(0, 5);
}

// Extract one explicit commitment. Keep the other notes out of the proposed
// action. Missing facts stay blank for the manager to supply.
export function propose(notes, now) {
  const clauses = notes
    .split(/[.?!;\n]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  const commitments = clauses.filter((s) =>
    /^(Maya|I|Alex)(?: will|['’]ll)\s/i.test(s),
  );
  const action = commitments.length === 1 ? commitments[0] : "";
  const who = action.match(/^(Maya|I|Alex)(?: will|['’]ll)\s+/i);
  const owner = who ? (/^maya$/i.test(who[1]) ? "Maya" : "Me") : "";
  let text = action.slice(who?.[0].length || 0);
  const due = text.match(
    /\s+(?:(?:by|on)\s+)?(today|tomorrow|\d{4}-\d{2}-\d{2})(?:\s+at)?\s+(\d{1,2})(?::(\d{2}))?\s*(am|pm)?$/i,
  );
  let when = "";
  if (due) {
    const day = localDate(new Date(now));
    const date =
      due[1].toLowerCase() === "tomorrow"
        ? plusDays(day, 1)
        : due[1].toLowerCase() === "today"
          ? day
          : due[1];
    const hour = Number(due[2]);
    const period = due[4]?.toLowerCase();
    const valid = period ? hour >= 1 && hour <= 12 : !!due[3] && hour < 24;
    const hours = period ? (hour % 12) + (period === "pm" ? 12 : 0) : hour;
    const candidate =
      date + "T" + String(hours).padStart(2, "0") + ":" + (due[3] || "00");
    const ms = Date.parse(candidate);
    if (valid && Number.isFinite(ms) && localMinute(ms) === candidate) {
      when = candidate;
      text = text.slice(0, due.index);
    }
  }
  return { owner, text: text.charAt(0).toUpperCase() + text.slice(1), when };
}
