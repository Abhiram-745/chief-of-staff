// Explicit projections keep the task independent of private meeting content.
export function recordOutcome(
  meeting,
  brief,
  { notes, text, owner, date },
  id,
) {
  const action = text.trim();
  if (
    !action ||
    action.length > 500 ||
    !["Report", "Me"].includes(owner) ||
    !validDay(date)
  )
    throw Error("Invalid follow-up");
  return {
    recap: {
      ...meeting,
      finished: true,
      brief,
      notes,
      agreement: action,
      owner,
      dateAgreed: date,
    },
    task: {
      id,
      meetingId: meeting.id,
      person: meeting.person,
      text: action,
      owner,
      date,
    },
  };
}
function validDay(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const time = Date.parse(value);
  return (
    Number.isFinite(time) && new Date(time).toISOString().startsWith(value)
  );
}
export function carryForward(task, date) {
  if (task.done || !validDay(date) || date <= task.date)
    throw Error("Choose a later date");
  return { ...task, date };
}
export function shareText(task, ownerName, selected) {
  const lines = [];
  if (selected.includes("action")) lines.push("Action: " + task.text);
  if (selected.includes("owner")) lines.push("Owner: " + ownerName);
  if (selected.includes("date")) lines.push("Due: " + task.date);
  return lines.join("\n");
}
