// The pilot uses a fixed coaching playbook. Slack text is data, never tool input.
export function suggestOpening(update, goal) {
  const focus = goal ? " We agreed on “" + goal + "”." : "";
  if (/\b(waiting|blocked|stuck|delayed|blocker)\b/i.test(update)) {
    return (
      "What’s holding things up?" + focus + " What could I take off your plate?"
    );
  }
  if (/\b(help|support|reviewer|feedback)\b/i.test(update)) {
    return (
      "What kind of support would help most?" +
      focus +
      " Who should we bring in, and by when?"
    );
  }
  if (/\b(done|finished|completed|shipped)\b/i.test(update)) {
    return (
      "What helped you make progress?" + focus + " What would you do next?"
    );
  }
  return (
    (update
      ? "What’s changed since we last spoke? "
      : "What’s your main focus this week? ") +
    (goal
      ? "How are you feeling about our goal of “" + goal + "”? "
      : "What should we agree on together? ") +
    "How can I help?"
  );
}
