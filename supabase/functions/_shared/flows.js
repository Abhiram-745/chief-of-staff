// Labels, timing and next steps are shared by the dashboard and Slack.
export const flows = {
  shoulder_tap: {
    title: "Work signals",
    when: "Up to three a week",
    description:
      "Get a private card when work slips or a milestone deserves recognition.",
  },
  pre_1on1: {
    title: "1:1 brief",
    when: "45 minutes before",
    description:
      "Review agreements, the current goal and one opening question.",
  },
  post_1on1: {
    title: "Capture an agreement",
    when: "After the meeting",
    description: "Confirm whether you met. Review one follow-up before saving.",
  },
  monday_plan: {
    title: "Monday plan",
    when: "Monday at 08:30",
    description: "Choose which commitment or 1:1 to make time for.",
  },
  friday_wrap: {
    title: "Friday wrap",
    when: "Friday at 16:00",
    description: "Look back at finished work and agree what carries forward.",
  },
  exec_digest: {
    title: "Executive digest",
    when: "Monday at 08:00",
    description: "See group trends when at least five managers are eligible.",
  },
};
export const toolNames = {
  googlecalendar: "Google Calendar",
  googledrive: "Google Drive",
  gmail: "Gmail",
  jira: "Jira",
  github: "GitHub",
  linear: "Linear",
  hubspot: "HubSpot",
  notion: "Notion",
};
export const toolState = {
  active: "Connected",
  pending: "Finish consent",
  revoking: "Disconnect pending",
  stale: "Updates delayed",
  reconnect: "Reconnect needed",
};
