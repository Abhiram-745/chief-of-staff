import { matchesScope, scopeKey, step } from "./loop.js";

// One simulated private inbox per demo tab. All writes, including delivery,
// replace one snapshot. No storage or timer exists in signed-in workspaces.
export function createSession(scope, storage, clock = Date.now) {
  const key = scopeKey(scope);
  let state = null,
    offset = 0;
  try {
    const saved = JSON.parse(storage.getItem(key));
    if (matchesScope(saved?.state, key) && Number.isFinite(saved.offset)) {
      state = saved.state;
      offset = saved.offset;
    }
  } catch {
    /* The demo can still run in memory. */
  }
  let transient = false;
  const now = () => clock() + offset;
  function dispatch(command = { type: "tick" }) {
    const previous = state;
    const before = offset;
    if (command.type === "reset") {
      state = null;
      offset = 0;
    } else {
      if (command.type === "advance" && state) {
        const target = state.action?.dueAt ?? state.event.endsAt;
        offset += Math.max(0, target - now());
      }
      state = step(scope, state, command, now());
    }
    if (state !== previous || before !== offset) {
      try {
        if (state) storage.setItem(key, JSON.stringify({ state, offset }));
        else storage.removeItem(key);
      } catch {
        transient = true;
      }
    }
    return { state, now: now(), transient };
  }
  return { dispatch, now };
}
