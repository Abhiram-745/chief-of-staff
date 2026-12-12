import { rehearse } from "../coach/rehearsal.js";
import { rehearseFixture } from "../supabase/functions/_shared/rehearsal.js";
import test from "node:test";
import assert from "node:assert/strict";
import {
  demoScope,
  exampleNotes,
  localMinute,
  step,
  propose,
  scopeKey,
} from "../coach/loop.js";
import { createSession } from "../coach/session.js";
import { exercises } from "../coach/playbook.js";

const start = new Date(2026, 11, 14, 10, 0).getTime();
const minute = 60000;
function fixture() {
  const data = new Map();
  let clock = start - 60 * minute;
  const storage = {
    getItem: (key) => data.get(key),
    setItem: (key, value) => data.set(key, value),
    removeItem: (key) => data.delete(key),
  };
  const open = (scope = demoScope) =>
    createSession(scope, storage, () => clock);
  const { dispatch } = open();
  const tick = (time, type = "tick") => {
    clock = time;
    return dispatch({ type }).state;
  };
  const enable = () => dispatch({ type: "enable", startsAt: start }).state;
  const confirm = () =>
    dispatch({ type: "confirm", proposal: propose(exampleNotes, clock) }).state;
  return { data, open, dispatch, tick, enable, confirm };
}

test("opt-in produces one scoped brief at the pre-meeting boundary, including after retries and restart", () => {
  const { enable, tick, open } = fixture();
  assert.equal(tick(start - 60 * minute), null);
  assert.equal(enable().brief, undefined);
  assert.equal(tick(start - 30 * minute - 1).brief, undefined);
  const state = tick(start - 30 * minute);
  const { brief } = state;
  assert.equal(brief.skillId, exercises[0][0]);
  assert.ok(brief.opening.includes(exercises[0][3]));
  assert.equal(brief.commitment.confirmed, true);
  assert.match(brief.commitment.text, /Thursday/);
  assert.equal(brief.observation.resolved, false);
  assert.match(brief.observation.question, /\?$/);
  assert.ok(!brief.opening.includes("still holding"));
  assert.equal(enable(), state);
  assert.equal(tick(start - minute), state);
  assert.deepEqual(open().dispatch().state, state);
  assert.equal(tick(start + minute), state);
  assert.match(rehearse("You missed it.").tip, /open question/);
  assert.match(rehearse(brief.opening).reply, /reviewer/);
});
test("paused prep waits and a missed window never sends a stale brief", () => {
  for (const [resume, expected] of [
    [start - minute, true],
    [start, false],
  ]) {
    const { enable, tick } = fixture();
    enable();
    tick(start - 40 * minute, "pause");
    assert.equal(tick(start - 10 * minute).brief, undefined);
    assert.equal(!!tick(resume, "resume").brief, expected);
  }
});
test("extract one owner, action and local time without carrying unrelated notes, require manager confirmation", () => {
  const { enable, tick, confirm, data, dispatch } = fixture();
  enable();
  tick(start - minute);
  assert.throws(confirm, /meeting/);
  const after = start + 30 * minute;
  const s = tick(after);
  const draft = propose(exampleNotes, after);
  assert.deepEqual(draft, {
    owner: "Maya",
    text: "Send the revised onboarding copy to Design",
    when: "2026-12-15T14:00",
  });
  assert.deepEqual(propose("I’ll ask Design by 2026-12-16 at 09:30", after), {
    owner: "Me",
    text: "Ask Design",
    when: "2026-12-16T09:30",
  });
  assert.deepEqual(propose("Discussed handoff", after), {
    owner: "",
    when: "",
    text: "",
  });
  assert.deepEqual(propose("Maya will review tomorrow at 2pm", after), {
    owner: "Maya",
    text: "Review",
    when: "2026-12-15T14:00",
  });
  assert.equal(propose("I will send. Maya will confirm.", after).text, "");
  assert.equal(propose("I will send by tomorrow at 26:00", after).when, "");
  assert.equal(s.action, undefined);
  assert.ok(!data.get(scopeKey(demoScope)).includes("ready for review"));
  for (const bad of [
    { text: "  " },
    { owner: "Other" },
    { when: "2026-02-31T12:00" },
    { when: localMinute(after) },
  ]) {
    assert.throws(() =>
      dispatch({ type: "confirm", proposal: { ...draft, ...bad } }),
    );
  }
  const saved = confirm();
  assert.equal(saved.action.owner, "Maya");
  assert.equal(saved.action.text, draft.text);
  assert.equal(confirm(), saved);
  assert.equal(JSON.stringify(saved).includes("ready for review"), false);
});
test("clock retries, reopening and overdue resume have only one private reminder, early completion suppresses delivery", () => {
  for (const variant of ["normal", "paused", "complete", "restart"]) {
    const { enable, tick, confirm, open } = fixture();
    enable();
    tick(start - minute);
    tick(start + 31 * minute);
    const { action } = confirm();
    const at = action.dueAt;
    assert.equal(tick(at - 1).reminder, undefined);
    if (variant === "complete") {
      tick(at - 1, "complete");
      assert.equal(tick(at + 1).reminder, undefined);
      assert.equal(open().dispatch().state.reminder, undefined);
      continue;
    }
    if (variant === "paused") {
      tick(at - 1, "pause");
      assert.equal(tick(at).reminder, undefined);
      tick(at + minute, "resume");
    }
    const sent = tick(
      at + (variant === "paused" ? minute : variant === "restart" ? 5000 : 0),
    );
    assert.equal(sent.reminder.actionId, action.id);
    assert.equal(
      sent.reminder.deliveredAt,
      variant === "paused"
        ? at + minute
        : variant === "restart"
          ? at + 5000
          : at,
    );
    assert.equal(tick(at + 2 * minute), sent);
    assert.deepEqual(open().dispatch().state, sent);
    tick(at + 3 * minute, "complete");
    assert.deepEqual(tick(at + 4 * minute).reminder, sent.reminder);
  }
});
test("shared storage isolates companies, managers and meetings, rejecting a different scope or unverified source", () => {
  const { open, tick, enable, data } = fixture();
  const state = enable();
  for (const patch of [
    { tenant: "other" },
    { manager: "other" },
    { meeting: "other" },
  ]) {
    const scope = { ...demoScope, ...patch };
    assert.equal(open(scope).dispatch().state, null);
    data.set(scopeKey(scope), JSON.stringify({ state, offset: 0 }));
    assert.equal(open(scope).dispatch().state, null);
    assert.throws(
      () => step(scope, state, { type: "tick" }, start - minute),
      /context/,
    );
  }
  for (const [source, patch] of [
    ["commitment", { confirmed: false }],
    ["observation", { resolved: true }],
    ["observation", { key: "another tenant" }],
  ]) {
    const modified = structuredClone(state);
    Object.assign(modified.event[source], patch);
    assert.throws(
      () => step(demoScope, modified, { type: "tick" }, start - minute),
      /context/,
    );
  }
  assert.ok(tick(start - minute).brief);
});
test("the optional server rehearsal accepts only a reply and sends no opening or meeting details", async () => {
  const opening = "Private rehearsal text. How can I help?";
  const fallback = await rehearseFixture(opening);
  assert.equal(fallback.source, "scripted");
  let request;
  const result = await rehearseFixture(opening, {
    reply: async (input) => {
      request = input;
      return { reply: "I could use a reviewer." };
    },
  });
  assert.deepEqual(Object.keys(request).sort(), ["asks", "offers", "role"]);
  assert.ok(!JSON.stringify(request).includes("Private rehearsal text"));
  assert.equal(result.reply, "I could use a reviewer.");
  assert.deepEqual(
    await rehearseFixture(opening, {
      reply: async () => ({ reply: "Saved", action: "schedule" }),
    }),
    fallback,
  );
  assert.deepEqual(
    await rehearseFixture(opening, {
      reply: async () => {
        throw Error("offline");
      },
    }),
    fallback,
  );
});
test("a due action restored without a running tab is delivered once and clearing it removes only that scope", () => {
  const { open, data, tick, enable, confirm } = fixture();
  enable();
  tick(start - minute);
  tick(start + 31 * minute);
  const { action } = confirm();
  const other = { ...demoScope, tenant: "another" };
  open(other).dispatch({ type: "enable", startsAt: start + 60 * minute });
  const delayed = createSession(
    demoScope,
    {
      getItem: (key) => data.get(key),
      setItem: (key, value) => data.set(key, value),
      removeItem: (key) => data.delete(key),
    },
    () => action.dueAt + 3600000,
  );
  const snapshot = delayed.dispatch();
  assert.equal(snapshot.state.reminder.deliveredAt, action.dueAt + 3600000);
  assert.equal(delayed.dispatch().state, snapshot.state);
  delayed.dispatch({ type: "reset" });
  assert.equal(data.has(scopeKey(demoScope)), false);
  assert.equal(data.has(scopeKey(other)), true);
});
