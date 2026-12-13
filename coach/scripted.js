import { playbook } from "../supabase/functions/_shared/pilot.js";
import {
  clean,
  day,
  template,
} from "../supabase/functions/_shared/playbookSuggestions.js";

// The preview can offer practice without contacting the Edge or a provider.
// Project only this person's evidence. Do not reuse historical meeting notes.
export function scripted(
  { kind, source, technique, input = "" },
  snapshot,
  today,
) {
  const meeting = snapshot.meetings.find((m) => m.id === source && !m.finished);
  const person = meeting && snapshot.people[meeting.person];
  if (
    !person ||
    !day(today) ||
    !Object.hasOwn(playbook, technique) ||
    !["draft", "prep", "rehearse"].includes(kind) ||
    typeof input !== "string" ||
    input.length > 1200 ||
    (kind !== "prep" && !input.trim())
  )
    throw Error("Review the meeting and try again.");
  const context = { today, name: person.name };
  if (kind !== "draft") {
    context.goal = clean(person.goal, 400);
    context.update = clean(person.update, 500);
    context.commitments = snapshot.tasks
      .filter((t) => t.person === meeting.person)
      .sort(
        (a, b) =>
          Number(!!a.done) - Number(!!b.done) ||
          (a.done ? -1 : 1) * a.date.localeCompare(b.date) ||
          a.id.localeCompare(b.id),
      )
      .slice(0, 3)
      .map((t) => ({
        text: clean(t.text, 240),
        owner: t.owner,
        date: t.date,
        done: !!t.done,
      }));
  }
  return {
    source: "demo",
    label: "Scripted playbook · On this device",
    suggestion: template(kind, context, input, technique),
    ...(kind === "prep"
      ? {
          goal: context.goal,
          update: context.update,
          commitments: context.commitments,
        }
      : {}),
  };
}
