import { test } from "node:test";
import assert from "node:assert/strict";
import {
  reviewPlan,
  nextOccurrence,
  routineMode,
  plusDays,
} from "../routines.js";
const now = new Date("2026-12-14T10:00:00");
const meeting = {
  id: "one",
  person: 0,
  date: "2026-12-14",
  start: "11:00",
  minutes: 30,
  repeat: "7",
};
const state = {
  people: [{ name: "Sam", update: "Waiting on reviewer", goal: "Launch" }],
  meetings: [
    meeting,
    { ...meeting, id: "two", brief: "Handwritten opening" },
    { ...meeting, id: "three", finished: true, notes: "private" },
    { ...meeting, id: "four", date: "2026-12-15" },
  ],
  tasks: [
    { person: 0, text: "Review mockup", date: "2026-12-14" },
    { person: 1, text: "Other report", date: "2026-12-13" },
    {
      person: 0,
      text: "Completed",
      date: "2026-12-11",
      done: true,
      completed: "2026-12-12",
    },
    {
      person: 0,
      text: "Older",
      date: "2026-12-01",
      done: true,
      completed: "2026-12-07",
    },
    { person: 0, text: "Later", date: "2026-12-21" },
  ],
};
test("preview respects meeting window, saved drafts, report and task scope", () => {
  assert.deepEqual(reviewPlan(state, now).drafts, []);
  assert.deepEqual(
    reviewPlan(
      { ...state, routines: { prep: "paused", review: "paused" } },
      now,
    ).due,
    [],
  );
  assert.deepEqual(
    reviewPlan({ ...state, routines: { prep: "2026-12-15" } }, now).drafts,
    [],
  );
  assert.equal(
    reviewPlan({ ...state, routines: { prep: "on" } }, now).drafts.length,
    1,
  );
  const plan = reviewPlan(
    { ...state, routines: { review: "on" } },
    now,
    "drafts",
  );
  assert.equal(plan.prep, "Coach");
  assert.equal(plan.drafts.length, 1);
  assert.match(plan.drafts[0].opening, /Launch/);
  assert.match(plan.drafts[0].opening, /Review mockup/);
  assert.doesNotMatch(
    plan.drafts[0].opening,
    /Other report|private|Completed|Older|Later/,
  );
  assert.deepEqual(
    plan.due.map((t) => t.text),
    ["Other report", "Review mockup"],
  );
  assert.deepEqual(
    plan.completed.map((t) => t.text),
    ["Completed"],
  );
  assert.equal(meeting.brief, undefined);
});
test("snooze resumes on local date and paused stays paused", () => {
  assert.equal(routineMode("2026-12-15", "2026-12-14"), "Snoozed");
  assert.equal(routineMode("2026-12-15", "2026-12-15"), "Agent");
  assert.equal(routineMode("paused", "2026-12-16"), "Paused");
  assert.equal(routineMode("unknown", "2026-12-16"), "Coach");
  assert.equal(plusDays("2026-12-31", 1), "2027-01-01");
});
test("recurrence skips missed weeks, avoids duplicates and never copies notes", () => {
  const revised = {
    ...meeting,
    brief: "private",
    notes: "secret",
    owner: "Me",
    finished: true,
  };
  const next = nextOccurrence(revised, [], new Date("2026-12-28T12:00"));
  assert.deepEqual(next, {
    person: 0,
    date: "2027-01-04",
    start: "11:00",
    minutes: 30,
    repeat: "7",
  });
  assert.equal(
    nextOccurrence(meeting, [next], new Date("2026-12-28T12:00")),
    null,
  );
  assert.equal(
    nextOccurrence({ ...meeting, repeat: "14" }, [], now).date,
    "2026-12-28",
  );
  assert.equal(nextOccurrence({ ...meeting, repeat: "0" }, [], now), null);
});
