import { clean } from "../slack/composio.js";
import { day } from "../_shared/playbookSuggestions.js";
import { resourceFor } from "./providers.js";

const encoder = new TextEncoder();
export async function verifiedEvent(req, secret, now = Date.now()) {
  const h = req.headers,
    id = h.get("webhook-id"),
    ts = h.get("webhook-timestamp"),
    sig = h.get("webhook-signature");
  if (
    !secret ||
    req.method !== "POST" ||
    h.has("origin") ||
    h.get("x-composio-webhook-version") !== "V3" ||
    !/^msg_[a-zA-Z0-9_-]{1,124}$/.test(id || "") ||
    !/^\d{10}$/.test(ts || "") ||
    Math.abs(now / 1000 - Number(ts)) > 300 ||
    !/^v1,[A-Za-z0-9+/]{43}=$/.test(sig || "")
  )
    return null;
  try {
    const reader = req.body.getReader(),
      decoder = new TextDecoder("utf-8", { fatal: true });
    let size = 0,
      body = "";
    while (true) {
      const part = await reader.read();
      if (part.done) break;
      size += part.value.byteLength;
      if (size > 256000) {
        await reader.cancel();
        return null;
      }
      body += decoder.decode(part.value, { stream: true });
    }
    body += decoder.decode();
    const key = await crypto.subtle.importKey(
      "raw",
      encoder.encode(secret),
      { name: "HMAC", hash: "SHA-256" },
      false,
      ["verify"],
    );
    const ok = await crypto.subtle.verify(
      "HMAC",
      key,
      Uint8Array.from(atob(sig.slice(3)), (c) => c.charCodeAt(0)),
      encoder.encode(id + "." + ts + "." + body),
    );
    if (!ok) return null;
    const payload = JSON.parse(body);
    const at = Date.parse(payload?.timestamp);
    if (
      payload.id !== id ||
      !Number.isFinite(at) ||
      at > now + 300000 ||
      at < now - 86400000
    )
      return null;
    return payload;
  } catch {
    return null;
  }
}
function github(slug, d) {
  const pr = slug.includes("PULL_REQUEST");
  const url = new URL(d.html_url || d.url);
  const match = url.pathname.match(
    /^\/([A-Za-z0-9.-]+\/[A-Za-z0-9._-]+)\/(issues|pull)\/(\d+)$/,
  );
  if (
    !match ||
    url.origin !== "https://github.com" ||
    url.username ||
    url.password ||
    url.hash ||
    url.search ||
    match[3] !== String(d.number) ||
    match[2] !== (pr ? "pull" : "issues")
  )
    return null;
  const labels = Array.isArray(d.labels)
    ? d.labels.map((x) => (typeof x === "string" ? x : x?.name))
    : [];
  const actor = pr
    ? d.createdBy || d.user?.login
    : d.assignees?.length === 1
      ? d.assignees[0]?.login
      : undefined;
  const done = pr
    ? ["closed", "merged"].includes(d.action) || d.state === "closed"
    : d.state === "closed";
  if (!pr && !["open", "closed"].includes(d.state)) return null;
  return {
    resource: match[1].toLowerCase(),
    id: (pr ? "pr:" : "issue:") + d.number,
    actor,
    title: d.title,
    url: url.href,
    kind: pr ? "pr" : "ticket",
    updated: d.updated_at || d.updatedAt,
    done,
    delivered: pr
      ? d.action === "merged" || d.merged === true
      : done && labels.includes("milestone") && d.state_reason === "completed",
    blocked: labels.includes("blocked"),
    carried: labels.includes("carried-over"),
  };
}
function issue(provider, d) {
  if (provider === "linear") {
    const i = d.data;
    const url = new URL(d.url);
    if (
      url.origin !== "https://linear.app" ||
      !/^\/[a-zA-Z0-9_-]+\/issue\/[a-zA-Z0-9_-]+(?:\/[^/]*)?$/.test(
        url.pathname,
      ) ||
      url.username ||
      url.password
    )
      return null;
    const state = i.state?.type;
    if (!state) return null;
    return {
      kind: "ticket",
      id: i.id,
      title: i.title,
      resource: i.projectId,
      actor: i.assigneeId,
      url: url.origin + url.pathname.split("/").slice(0, 4).join("/"),
      due: i.dueDate,
      updated: i.updatedAt,
      blocked: i.state?.name?.toLowerCase() === "blocked",
      done: ["completed", "canceled"].includes(state),
    };
  }
  const i = d.issue,
    f = i.fields;
  const host = new URL(i.self).hostname;
  if (
    !/^[a-z0-9-]+\.atlassian\.net$/.test(host) ||
    !/^[A-Z][A-Z0-9]+-\d+$/.test(i.key) ||
    !i.key.startsWith(f.project.key + "-") ||
    !f.status?.statusCategory?.key
  )
    return null;
  return {
    kind: "ticket",
    id: i.key,
    title: f.summary,
    resource: host + "/" + f.project.key,
    actor: f.assignee?.accountId,
    url: "https://" + host + "/browse/" + i.key,
    updated: f.updated,
    due: f.duedate,
    done: f.status.statusCategory.key === "done",
    blocked: f.status.name?.toLowerCase() === "blocked",
    carried: f.labels?.includes("carried-over"),
  };
}
const triggers = {
  GITHUB_PULL_REQUEST_UPDATED: "github",
  GITHUB_PULL_REQUEST_EVENT: "github",
  GITHUB_PULL_REQUEST_STATE_CHANGED_TRIGGER: "github",
  GITHUB_ISSUE_UPDATED_TRIGGER: "github",
  GITHUB_ISSUE_STATE_CHANGED_TRIGGER: "github",
  LINEAR_ISSUE_UPDATED_TRIGGER: "linear",
  JIRA_ISSUE_UPDATED: "jira",
};
export function normalise(payload) {
  try {
    const { id: receipt, timestamp: occurred, metadata: m, data: d } = payload;
    if (payload.type === "composio.connected_account.expired")
      return {
        receipt,
        account: d.id,
        config: d.auth_config.id,
        identity: d.user_id || null,
        tool: d.toolkit.slug.toLowerCase(),
        occurred,
        fact: { kind: "expired" },
      };
    if (
      payload.type !== "composio.trigger.message" ||
      !Object.hasOwn(triggers, m.trigger_slug) ||
      !m.trigger_id ||
      !m.user_id ||
      !m.connected_account_id ||
      !m.auth_config_id
    )
      return null;
    const tool = triggers[m.trigger_slug];
    const row = tool === "github" ? github(m.trigger_slug, d) : issue(tool, d);
    if (
      !row ||
      !resourceFor(tool, row.resource) ||
      !row.id ||
      (row.actor != null && !/^[-\w.:@]{1,128}$/.test(row.actor)) ||
      (row.due && !day(row.due))
    )
      return null;
    const updated = Date.parse(row.updated || occurred);
    if (!Number.isFinite(updated) || updated > Date.parse(occurred) + 300000)
      return null;
    const fact = {
      id: String(row.id),
      actor: row.actor || null,
      resource: resourceFor(tool, row.resource),
      title: clean(row.title, 180),
      url: row.url,
      due: row.due || null,
      kind: row.kind,
      updated: new Date(updated).toISOString(),
      done: !!row.done,
      blocked: !!row.blocked,
      carried: !!row.carried,
      delivered: !!row.delivered,
    };
    return {
      receipt,
      account: m.connected_account_id,
      config: m.auth_config_id,
      identity: m.user_id,
      tool,
      occurred,
      fact,
    };
  } catch {
    return null;
  }
}

export function calendarCandidates(rows, now = Date.now()) {
  const groups = new Map(),
    seen = new Set();
  for (const event of rows) {
    if (
      event?.status !== "confirmed" ||
      event.attendeesOmitted ||
      !Array.isArray(event.attendees) ||
      event.attendees.length !== 2 ||
      ![event.id, event.recurringEventId].every(
        (x) => typeof x === "string" && /^[a-z0-9_-]{3,180}$/i.test(x),
      ) ||
      seen.has(event.id) ||
      event.attendees.some(
        (a) => !a || a.resource || a.responseStatus === "declined",
      ) ||
      event.attendees.filter((a) => a.self === true).length !== 1
    )
      continue;
    const peer = event.attendees.find((a) => !a.self);
    const email =
      typeof peer?.email === "string" ? peer.email.trim().toLowerCase() : "";
    const start = Date.parse(event.start?.dateTime),
      end = Date.parse(event.end?.dateTime);
    if (
      !/^[^@\s<>]{1,96}@[^@\s<>]+\.[^@\s<>]+$/.test(email) ||
      email.length > 254 ||
      email === event.attendees.find((a) => a.self).email?.toLowerCase() ||
      !(
        start > now &&
        start <= now + 28 * 86400000 &&
        end > start &&
        end - start <= 3 * 3600000
      )
    )
      continue;
    seen.add(event.id);
    const key = email + "/" + event.recurringEventId;
    if (!groups.has(key))
      groups.set(key, {
        id: crypto.randomUUID(),
        email,
        name: clean(peer.displayName?.trim() || email.split("@")[0], 80),
        meetings: [],
      });
    const group = groups.get(key);
    if (group.meetings.length < 8)
      group.meetings.push({
        id: event.id,
        series: event.recurringEventId,
        start: new Date(start).toISOString(),
        end: new Date(end).toISOString(),
      });
  }
  return [...groups.values()].slice(0, 10);
}
