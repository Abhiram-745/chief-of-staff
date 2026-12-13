import { composio } from "../slack/composio.js";
import { calendarCandidates } from "./events.js";
import { configured, workIdentity } from "./providers.js";

// Verification uses the job's immutable reference, never a caller-supplied
// account or tool. The worker must still recheck local authority before posting.
export async function connectionJob(env, request, rpc, job, guard, send) {
  const control = (operation, details = {}) =>
    rpc("tool_job", { ticket: job.ticket, operation, details });
  const ref = await control("ref");
  if (!ref || !(await guard.check())) return false;
  const api = composio(env, request, ref.toolkit);
  if (job.kind === "revoke") {
    await api.revoke(ref);
    return !!(await control("revoked"));
  }
  if (
    !configured(env, ref.toolkit) ||
    env("COMPOSIO_" + ref.toolkit.toUpperCase() + "_AUTH_CONFIG_ID") !==
      ref.config ||
    ref.user !== workIdentity(ref.toolkit, job.company, job.manager)
  )
    return false;
  let choices;
  try {
    await api.verify(ref);
    if (job.kind === "calendar") {
      if (ref.toolkit !== "googlecalendar" || !(await guard.check()))
        return false;
      choices = calendarCandidates(await api.calendar(ref));
    }
  } catch (error) {
    if (["permission", "reconnect"].includes(error?.reason)) {
      await control("expired");
      return false;
    }
    await control("stale");
    throw Error("Temporarily unavailable");
  }
  if (!(await control("checked"))) return false;
  if (job.kind !== "calendar") return true;
  const batch = await control("propose", { candidates: choices });
  if (!batch || !(await guard.check())) return false;
  const text = (value) => ({ type: "plain_text", text: value, emoji: false });
  const blocks = [
    {
      type: "section",
      text: text(
        choices.length
          ? "I found recurring two-person meetings. Choose which ones are 1:1s with your direct reports. Nothing has been added yet."
          : "No recurring two-person meetings found in the next four weeks. You can add a 1:1 from Today.",
      ),
    },
  ];
  if (choices.length)
    blocks.push({
      type: "actions",
      elements: [
        {
          type: "button",
          action_id: "calendar_review",
          text: text("Review 1:1s"),
          value: batch,
          style: "primary",
        },
      ],
    });
  return send(blocks);
}
