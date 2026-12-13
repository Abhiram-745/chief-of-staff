// The caller selects the report and technique through an authorised query.
// Only the bounded fields projected by responses.js reach a tool-free model.
export async function coaching(
  s,
  kind,
  context,
  { input = "", technique = "blocker", signal, deeper = false } = {},
) {
  const update = [
    signal?.why,
    ...(signal?.evidence || context.evidence || [])
      .slice(0, 3)
      .map((item) => item.title),
  ]
    .filter(Boolean)
    .join(" · ");
  const answer = await s.generate({
    kind,
    technique,
    deeper,
    input,
    context: { ...context, update: update || context.update },
  });
  const live = answer.source === "openai";
  // Appreciation should never sound like a demand for corrective action.
  const positive = signal?.kind === "recognise";
  return {
    ...answer.suggestion,
    ...(!live &&
      positive &&
      (kind === "feedback_draft"
        ? {
            opening: "Thank you for seeing this through.",
            question: "What helped you get it over the line?",
          }
        : {
            question: "What made the difference this time?",
            next: "Recognise the specific contribution privately.",
          })),
    label: live
      ? "AI coaching · " + answer.label
      : "Scripted playbook · AI unavailable",
  };
}
export function healthLines(org) {
  const metric = (v, suffix = "") => (v == null ? "withheld" : v + suffix);
  return [
    org.activeManagers +
      " active managers · " +
      metric(org.coverage, "%") +
      " 1:1 coverage (21 days)",
    "Follow-through (28 days) · " + metric(org.followThrough, "%"),
    "Managers with a goal at risk · " + metric(org.goalsAtRisk),
    "Managers with open support signals · " + metric(org.support),
    "Figures are group totals. Small groups are withheld.",
  ];
}
