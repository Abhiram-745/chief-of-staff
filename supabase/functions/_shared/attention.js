import { playbook } from "./pilot.js";

// Evidence and suggested next steps are deliberately separate. We never infer
// a cause, a dependent milestone name or a person's intent from a missed date.
export function attention(item, technique = "blocker") {
  const f = item.facts;
  const urgent = item.kind === "blocked" || item.kind === "overdue";
  const blocked = item.kind === "blocked";
  // Only the local fixture can supply this explicit dependency. The real
  // provider projection gives us a boolean and no milestone name.
  const dependency =
    f.fictional === true && blocked && f.blocks && f.dependency;
  const impact = dependency
    ? "It’s holding up the " + dependency + "."
    : f.blocks
      ? "It’s holding up another open issue."
      : blocked
        ? "A decision or some support may help move it forward."
        : item.kind === "overdue"
          ? "Check whether the work is finished or needs a new date."
          : item.kind === "done"
            ? "This task is complete."
            : "The work is still open.";
  const next = dependency
    ? "Ask which decision is missing and agree a time to check back."
    : !urgent
      ? item.kind === "done"
        ? "No follow-up needed."
        : "Check the plan before the due date."
      : f.owner === "Unassigned"
        ? "Agree who will take this on and when to check back."
        : blocked
          ? "Ask what would unblock it and agree a check-in."
          : "Ask what’s holding it up and agree a new date.";
  const question = playbook[technique]?.question || playbook.blocker.question;
  const draft =
    "I saw that “" +
    f.title +
    "” " +
    (blocked ? "is marked blocked." : "was due on " + f.due + ".") +
    " " +
    question +
    " " +
    (blocked ? "When should we check back?" : "What date looks realistic now?");
  return {
    impact,
    next,
    draft,
    method: playbook[technique]?.method || playbook.blocker.method,
  };
}

export function sourceLink(url) {
  return typeof url === "string" &&
    /^https:\/\/linear\.app\/[a-zA-Z0-9_-]+\/issue\/[a-zA-Z0-9_-]+$/.test(url)
    ? url
    : null;
}
