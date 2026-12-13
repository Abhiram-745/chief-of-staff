import { normalise, calendarCandidates } from "../composio/events.js";
import { configured, workIdentity } from "../composio/providers.js";
import { composio } from "../slack/composio.js";

export function confirmedObservation(tool, row, current, now = new Date()) {
  const { resource, actor, fact } = row;
  const slug =
    tool === "github"
      ? fact.kind === "pr"
        ? "GITHUB_PULL_REQUEST_UPDATED"
        : "GITHUB_ISSUE_UPDATED_TRIGGER"
      : tool === "jira"
        ? "JIRA_ISSUE_UPDATED"
        : "LINEAR_ISSUE_UPDATED_TRIGGER";
  const parsed = normalise({
    type: "composio.trigger.message",
    timestamp: now.toISOString(),
    data: current,
    metadata: {
      trigger_slug: slug,
      trigger_id: "current",
      user_id: row.ref.user,
      connected_account_id: row.ref.account,
      auth_config_id: row.ref.config,
    },
  });
  if (
    !parsed ||
    parsed.tool !== tool ||
    parsed.fact.actor !== actor ||
    parsed.fact.resource !== resource
  )
    return false;
  return Object.entries(fact).every(
    ([key, value]) =>
      Object.hasOwn(parsed.fact, key) && parsed.fact[key] === value,
  );
}
// No credentials, raw bodies, provider exceptions or personal notes in logs.
// The current item must match both the authorised assignment and the evidence.
export async function verifyEvidence(env, request, rpc, job, data, guard) {
  const changed = (reason, cid, fact) =>
    rpc("flow_changed", { ticket: job.ticket, cid, reason, fact });
  if (data.calendar) {
    const ref = await rpc("tool_job", { operation: "ref", ticket: job.ticket });
    if (
      !ref ||
      ref.toolkit !== "googlecalendar" ||
      ref.user !== workIdentity("googlecalendar", job.company, job.manager) ||
      ref.config !== env("COMPOSIO_GOOGLECALENDAR_AUTH_CONFIG_ID") ||
      !(await guard.check())
    )
      return false;
    const api = composio(env, request, "googlecalendar");
    const event = data.calendar,
      at = Date.parse(event.start) - 1000;
    const rows = await api.calendar(ref, new Date(at), new Date(at + 2000));
    if (
      !calendarCandidates(rows, at).some(
        (c) =>
          c.email === event.peer &&
          c.meetings.some(
            (m) =>
              m.id === event.id &&
              m.series === event.series &&
              Date.parse(m.start) === Date.parse(event.start) &&
              Date.parse(m.end) === Date.parse(event.end),
          ),
      )
    ) {
      await changed("calendar", ref.id, event);
      return false;
    }
  }
  const checked = new Map();
  for (const row of data.sources || []) {
    const { ref, resource, fact } = row;
    const tool = ref.toolkit;
    if (
      !configured(env, tool) ||
      ref.config !==
        env("COMPOSIO_" + tool.toUpperCase() + "_AUTH_CONFIG_ID") ||
      ref.user !== workIdentity(tool, job.company, job.manager) ||
      !(await guard.check())
    )
      return false;
    try {
      if (!checked.has(ref.id)) {
        const api = composio(env, request, tool);
        await api.verify(ref);
        checked.set(ref.id, api);
      }
      const current = await checked.get(ref.id).current(ref, resource, fact.id);
      if (!confirmedObservation(tool, row, current)) {
        await changed("changed", ref.id, fact);
        return false;
      }
    } catch (e) {
      if (["permission", "reconnect"].includes(e?.reason)) {
        await changed("expired", ref.id, fact);
        return false;
      }
      await changed("stale", ref.id, fact);
      throw Error("Evidence unavailable");
    }
  }
  return true;
}
