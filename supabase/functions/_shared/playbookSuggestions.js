// Pure, deterministic playbook shared with the browser. Keep all provider
// credentials, network clients, prompts and quota logic in the Edge adapter.
import { playbook } from "./pilot.js";
export const clean = (s, limit) =>
  typeof s === "string" ? s.trim().slice(0, limit) : "";
export const day = (value) =>
  /^\d{4}-\d{2}-\d{2}$/.test(value) &&
  Number.isFinite(Date.parse(value)) &&
  new Date(value).toISOString().slice(0, 10) === value;

function tomorrow(today) {
  return new Date(Date.parse(today) + 86400000).toISOString().slice(0, 10);
}

export function template(kind, context, input, technique) {
  const method = playbook[technique];
  if (kind === "draft") {
    const commitments = input
      .split(/[\n.!?]+/)
      .map((line) => line.trim())
      .filter((line) =>
        /\b(?:I|they|report|manager|[\p{L}-]+)(?: will|['’]ll) /iu.test(line),
      );
    const match =
      commitments.length === 1 &&
      !/\b(?:and|then)\s+(?:[\p{L} -]+(?: will|['’]ll)|also|to)\b/iu.test(
        commitments[0],
      ) &&
      commitments[0].match(
        /^([\p{L} -]+?)(?: will|['’]ll) (.+?)(?: by (today|tomorrow|\d{4}-\d{2}-\d{2}))?$/iu,
      );
    const who = match?.[1]?.toLowerCase();
    const due = match?.[3]?.toLowerCase();
    const report = context.name?.split(" ")[0].toLowerCase();
    const owner = ["i", "manager"].includes(who)
      ? "Me"
      : who && ["they", "report", report].includes(who)
        ? "Report"
        : "Unknown";
    return {
      action: clean(match?.[2], 500),
      owner,
      date: day(due)
        ? due
        : due === "today"
          ? context.today
          : due === "tomorrow"
            ? tomorrow(context.today)
            : "",
      check: match
        ? "Check the wording, owner and date against the agreement."
        : "Choose one commitment, name the owner and agree a date.",
    };
  }
  const prior = context.commitments[0];
  const focus = clean(prior?.text || context.goal, 116);
  const anchor = prior
    ? "Last time we agreed on “" + focus + "”."
    : focus
      ? "Our goal is “" + focus + "”."
      : "Let’s compare what we each expected.";
  if (kind === "rehearse") {
    const asks = input.includes("?");
    return {
      reply:
        technique === "delegation"
          ? "I’d like to own the decision. What can I decide without checking first?"
          : technique === "feedback"
            ? "I saw that differently. Can we go back to what we agreed and what changed?"
            : "I could use help getting a decision. Can we work out who should ask?",
      tip: !asks
        ? "Leave space for their account. Ask one question before offering a solution."
        : /\b(always|never|fault|failed|lazy)\b/i.test(input)
          ? "Replace the judgement with the specific agreement and ask what changed."
          : "Reflect back what you heard. " + method.next,
      retry: anchor + " " + method.question,
    };
  }
  return {
    topic: focus
      ? "Check progress on “" + focus + "”"
      : "Clarify the next outcome together",
    opening:
      anchor +
      (technique === "delegation"
        ? " What would you like to take the lead on?"
        : technique === "feedback"
          ? " How did it play out for you?"
          : " What has changed since we last spoke?"),
    question: method.question,
  };
}
