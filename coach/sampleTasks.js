// Fixed, fictional input shared by the isolated browser walkthrough and local
// SQL fixtures. No company ID, user ID, URL, service key or provider account.
export const scenarios = {
  release: {
    name: "Friday release",
    key: "REL",
    tasks: [
      [
        "QA sign-off",
        "Maya Chen",
        2,
        "Blocked",
        true,
        "The release checklist needs a QA decision before it can be closed.",
      ],
      [
        "Update release notes",
        "Jon Ellis",
        4,
        "In progress",
        false,
        "The technical overview is ready. The final notes are due later this week.",
      ],
      [
        "Confirm the test environment",
        "Maya Chen",
        -1,
        "Done",
        false,
        "The test environment passed its readiness check.",
      ],
    ],
  },
  launch: {
    name: "Onboarding guide",
    key: "DOC",
    tasks: [
      [
        "Approve the welcome copy",
        "Sam Example",
        -2,
        "In review",
        false,
        "The agreed review date passed. The draft is still marked in review.",
      ],
      [
        "Publish the guide",
        "Ari Example",
        3,
        "In progress",
        false,
        "The content outline is ready for layout.",
      ],
      [
        "Agree the outline",
        "Sam Example",
        -4,
        "Done",
        false,
        "The outline was agreed at the last check-in.",
      ],
    ],
  },
};

export function dateOnly(at, offset = 0) {
  const d = new Date(at);
  d.setDate(d.getDate() + offset);
  return [
    d.getFullYear(),
    String(d.getMonth() + 1).padStart(2, "0"),
    String(d.getDate()).padStart(2, "0"),
  ].join("-");
}

export function sampleProject(scenario, at = new Date()) {
  if (!Object.hasOwn(scenarios, scenario)) throw Error("Unknown sample");
  const { key, name, tasks } = scenarios[scenario];
  return {
    project: name,
    fictional: true,
    status: "sample",
    checked: at.toISOString(),
    items: tasks.map(
      ([title, owner, offset, state, blocks, evidence], index) => {
        const id = key + "-" + (42 + index);
        const due = dateOnly(at, offset);
        const blocked = state === "Blocked";
        const closed = state === "Done";
        const kind = closed
          ? "done"
          : blocked
            ? "blocked"
            : due < dateOnly(at)
              ? "overdue"
              : "upcoming";
        const change = {
          blocked: "QA sign-off is now blocked",
          overdue: "The deadline passed while the work was still open",
          done: "Completed in the sample project",
          upcoming: "The work is in progress",
        }[kind];
        return {
          id,
          version: 1,
          kind,
          change,
          facts: {
            fictional: true,
            title,
            owner,
            due,
            state,
            blocks,
            evidence,
            dependency: blocks ? name : null,
            blocked,
            closed,
            key: id,
            url: null,
          },
        };
      },
    ),
  };
}

// Browser practice lasts only as long as this component. The real review RPC
// is never reused for fictional edits.
export function reviewSample(project, item, operation, text, now = Date.now()) {
  const current = project.items.find((it) => it.id === item.id);
  if (
    !current ||
    current.version !== item.version ||
    current.resolved ||
    !["blocked", "overdue"].includes(current.kind)
  )
    return null;
  const changes = {};
  switch (operation) {
    case "edit":
      if (typeof text !== "string" || !text.trim() || text.trim().length > 900)
        return null;
      changes.draft = text.trim();
      break;
    case "resolve":
      changes.resolved = new Date(now).toISOString();
      changes.snoozed = null;
      break;
    case "snooze":
      changes.snoozed = new Date(now + 86400000).toISOString();
      break;
    default:
      return null;
  }
  return {
    ...project,
    items: project.items.map((it) =>
      it === current ? { ...it, ...changes, version: it.version + 1 } : it,
    ),
  };
}
