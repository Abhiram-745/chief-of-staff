import { playbook } from "./pilot.js";

// The model can select an approved coaching move, never an explanation for
// the delay. Every factual line comes directly from a bounded observation.
export const moves = {
  decision: {
    question: "Which decision would let this move forward?",
    next: "Agree who can make that decision and when to check back.",
  },
  support: {
    question: "What could I take off your plate to help this move?",
    next: "Offer one specific way to help, then agree a check-in.",
  },
  scope: {
    question: "What’s the smallest useful part we can finish first?",
    next: "Agree what to finish first and set a realistic date for it.",
  },
  timing: {
    question: "What’s a realistic date for the next step?",
    next: "Confirm what’s left and agree a new date together.",
  },
};

function recommendation(item, technique) {
  const facts = item.facts;
  const moved = item.kind === "slipped";
  const blocked = item.kind === "blocked";
  const impact = blocked
    ? facts.due
      ? "The due date may be at risk."
      : "Check what’s needed to restart the work."
    : moved
      ? "Anyone relying on the earlier date may need to adjust their plan."
      : item.kind === "overdue"
        ? "Check whether the work is finished or needs a new date."
        : item.kind === "done"
          ? "The task is complete."
          : "The task is still open.";
  const choice = Object.hasOwn(moves, item.coaching)
    ? item.coaching
    : blocked
      ? "decision"
      : "timing";
  const method = playbook[technique] || playbook.blocker;
  const { question, next } = moves[choice];
  const observation = blocked
    ? " is marked blocked"
    : moved
      ? " moved from " + facts.slippedFrom + " to " + facts.due
      : " was due on " + facts.due;
  return {
    impact,
    next,
    question,
    method: method.method,
    draft:
      "I noticed “" +
      facts.title +
      "”" +
      observation +
      ". " +
      question +
      " When should we check back?",
    credit: item.coaching
      ? "AI-selected playbook question"
      : "Playbook question",
  };
}

// Evidence and suggested next steps are deliberately separate. We never infer
// a cause, a dependent milestone name or a person's intent from a missed date.
export function attention(item, technique = "blocker") {
  const f = item.facts;
  if (f.provider === "todoist") return recommendation(item, technique);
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
    question,
    next,
    draft,
    method: playbook[technique]?.method || playbook.blocker.method,
  };
}

export function sourceLink(url, provider) {
  if (provider === "todoist")
    return typeof url === "string" &&
      /^https:\/\/app\.todoist\.com\/app\/task\/[A-Za-z0-9]{6,64}$/.test(url)
      ? url
      : null;
  return typeof url === "string" &&
    /^https:\/\/linear\.app\/[a-zA-Z0-9_-]+\/issue\/[a-zA-Z0-9_-]+$/.test(url)
    ? url
    : null;
}
