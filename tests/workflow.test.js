import { test } from "node:test";
import assert from "node:assert/strict";
import { recordOutcome, carryForward, shareText } from "../workflow.js";
const meeting = { id: "m", person: 0, brief: "private", goal: "private" };
const input = {
  text: "  Request review ",
  owner: "Report",
  date: "2026-12-12",
  notes: "confidential",
  excerpt: "private DM",
};
test("one private recap and one actionable task, with independent carry forward", () => {
  const { recap, task } = recordOutcome(meeting, "draft", input, "t");
  assert.deepEqual(task, {
    id: "t",
    meetingId: "m",
    text: "Request review",
    owner: "Report",
    date: "2026-12-12",
    person: 0,
  });
  assert.equal(recap.notes, input.notes);
  assert.deepEqual(carryForward(task, "2026-12-13"), {
    ...task,
    date: "2026-12-13",
  });
  assert.equal(recap.dateAgreed, "2026-12-12");
  for (const date of ["2026-12-12", "2025-12-12", "2027-02-30", "bad"])
    assert.throws(() => carryForward(task, date));
  assert.throws(() => carryForward({ ...task, done: true }, "2026-12-13"));
  for (const patch of [{ owner: "unknown" }, { date: "" }, { text: " " }])
    assert.throws(() =>
      recordOutcome(meeting, "draft", { ...input, ...patch }, "t"),
    );
});
test("share projection starts empty and ignores all non-task fields", () => {
  assert.equal(shareText(input, "Sam", []), "");
  assert.equal(
    shareText(input, "Sam", [
      "notes",
      "goal",
      "excerpt",
      "brief",
      "person",
      "meetingId",
      "__proto__",
    ]),
    "",
  );
  assert.equal(shareText(input, "Sam", ["owner"]), "Owner: Sam");
  assert.equal(
    shareText({ ...input, text: "Review" }, "Sam", ["date", "action"]),
    "Action: Review\nDue: 2026-12-12",
  );
});
