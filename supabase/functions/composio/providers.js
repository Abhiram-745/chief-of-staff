// Exact OAuth profiles. Only an operator-pinned config may initiate consent.
// No model, request body or trigger can supply a tool name or select a tenant.
const google = "https://www.googleapis.com/auth/";
export const profiles = Object.freeze({
  github: { scope: "org", scopes: ["read:user"] },
  jira: { scope: "org", scopes: ["read:jira-work"] },
  linear: { scope: "org", scopes: ["read"] },
  hubspot: { scope: "org", scopes: ["crm.objects.deals.read"] },
  notion: { scope: "org", scopes: [] }, // Notion capabilities must be reviewed on the integration.
  googlecalendar: {
    scope: "manager",
    scopes: [google + "calendar.events.readonly"],
  },
  gmail: { scope: "manager", scopes: [google + "gmail.metadata"] },
  googledrive: { scope: "manager", scopes: [google + "drive.readonly"] },
});
export const configured = (env, provider) =>
  Object.hasOwn(profiles, provider) &&
  Boolean(env("COMPOSIO_API_KEY")) &&
  /^ac_[a-zA-Z0-9_-]{4,128}$/.test(
    env("COMPOSIO_" + provider.toUpperCase() + "_AUTH_CONFIG_ID"),
  ) &&
  (provider !== "notion" ||
    env("COMPOSIO_NOTION_READ_ONLY_REVIEWED") === "true");

export function resourceFor(provider, raw) {
  const value = typeof raw === "string" ? raw.trim() : "";
  if (provider === "github")
    return /^[A-Za-z0-9-]+\/[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/.test(value)
      ? value.toLowerCase()
      : null;
  if (provider === "jira")
    return /^[a-z0-9-]+\.atlassian\.net\/[A-Z][A-Z0-9]{1,20}$/.test(value)
      ? value
      : null;
  if (provider === "linear" || provider === "notion")
    return /^[a-f\d-]{32,36}$/i.test(value) ? value.toLowerCase() : null;
  if (provider === "hubspot") return /^\d{1,18}$/.test(value) ? value : null;
  return null;
}
export function workIdentity(provider, company, manager) {
  return profiles[provider].scope === "org"
    ? "org:" + company
    : "mgr:" + company + ":" + manager;
}

export const fileId = (s) =>
  typeof s === "string" && /^[a-zA-Z0-9_-]{10,180}$/.test(s);
export function approvedRead(toolkit, call) {
  // This API is deliberately not exported as a generic tool runner.
  const read = async (ref, slug, version, args) => {
    const r = await call("tools/execute/" + slug, {
      version,
      user_id: ref.user,
      connected_account_id: ref.account,
      arguments: args,
    });
    if (r?.successful !== true || r.error) throw Error("Read failed");
    return r.data?.response_data ?? r.data;
  };
  if (toolkit === "googlecalendar")
    return {
      calendar: async (ref, at = new Date(), end = null) => {
        const range = {
          timeMin: at.toISOString(),
          timeMax:
            end?.toISOString() || new Date(+at + 28 * 86400000).toISOString(),
        };
        let token,
          items = [];
        for (let p = 0; p < 3; p++) {
          const page = await read(
            ref,
            "GOOGLECALENDAR_EVENTS_LIST",
            "20261207_00",
            {
              calendarId: "primary",
              ...range,
              singleEvents: true,
              showDeleted: false,
              maxResults: 100,
              orderBy: "startTime",
              ...(token && { pageToken: token }),
              fields:
                "nextPageToken,items(id,recurringEventId,status,start/dateTime,end/dateTime,attendeesOmitted,attendees(self,email,displayName,responseStatus,resource))",
            },
          );
          if (!Array.isArray(page?.items) || page.items.length > 100)
            throw Error("Incomplete calendar");
          items.push(...page.items);
          if (!page.nextPageToken) return items;
          token = page.nextPageToken;
          if (typeof token !== "string" || token.length > 2048) break;
        }
        throw Error("Incomplete calendar");
      },
    };
  if (toolkit === "googledrive")
    return {
      notes: async (ref, id) => {
        if (!fileId(id)) throw Error("Select one document");
        const r = await read(
          ref,
          "GOOGLEDRIVE_EXPORT_GOOGLE_WORKSPACE_FILE",
          "20261208_00",
          { fileId: id, mimeType: "text/plain" },
        );
        const value = typeof r === "string" ? r : r?.content;
        if (
          typeof value !== "string" ||
          value.length > 1200 ||
          !value.trim() ||
          /^https?:/i.test(value)
        )
          throw Error("Paste a short excerpt");
        return value;
      },
    };
  if (["github", "linear", "jira"].includes(toolkit))
    return {
      current: async (ref, resource, id) => {
        if (!resourceFor(toolkit, resource)) throw Error("Missing project");
        if (toolkit === "github") {
          const [owner, repo] = resource.split("/");
          const match = /^(pr|issue):(\d{1,10})$/.exec(id);
          if (!match) throw Error("Invalid reference");
          const pr = match[1] === "pr";
          return read(
            ref,
            pr ? "GITHUB_GET_A_PULL_REQUEST" : "GITHUB_GET_AN_ISSUE",
            "20261208_00",
            {
              owner,
              repo,
              [pr ? "pull_number" : "issue_number"]: Number(match[2]),
            },
          );
        }
        if (toolkit === "linear" && /^[a-f0-9-]{36}$/i.test(id)) {
          const data = await read(
            ref,
            "LINEAR_GET_LINEAR_ISSUE",
            "20261208_00",
            { issue_id: id },
          );
          const issue = data?.issue || data;
          return {
            data: {
              ...issue,
              assigneeId: issue.assignee?.id,
              projectId: issue.project?.id,
            },
            url: issue.url,
          };
        }
        if (toolkit === "jira" && /^[A-Z][A-Z0-9]+-\d+$/.test(id))
          return {
            issue: await read(ref, "JIRA_GET_ISSUE", "20261207_00", {
              issue_id_or_key: id,
            }),
          };
        throw Error("Unsupported reference");
      },
    };
  // No Gmail reads and no provider writes. Work events come from signed triggers.
  return {};
}
