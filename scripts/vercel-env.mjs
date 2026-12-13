// No server credentials belong in a dashboard build, even on a private branch.
import { APP, PROJECT } from "../supabase/functions/_shared/pilot.js";
if (
  process.env.VERCEL_ENV === "production" ||
  process.env.VERCEL_TARGET_ENV === "production" ||
  (process.env.VERCEL === "1" && process.env.VERCEL_ENV !== "preview") ||
  (process.env.VITE_SERVER_COACH_ENABLED === "true" &&
    process.env.VERCEL_ENV !== "preview") ||
  (process.env.VERCEL_PROJECT_ID &&
    process.env.VERCEL_PROJECT_ID !== "prj_5KDrjmGiFdcB3RXsvjU6Ew7mfldy") ||
  (process.env.VERCEL_ORG_ID &&
    process.env.VERCEL_ORG_ID !== "team_unbeVj1zXB579yOyfraepzjz")
)
  throw Error("This pilot requires the approved protected Vercel preview.");
const publicSettings = new Set([
  "VITE_SUPABASE_URL",
  "VITE_SUPABASE_PUBLISHABLE_KEY",
  "VITE_SLACK_OAUTH_ENABLED",
  "VITE_SLACK_APP_ID",
  "VITE_SERVER_COACH_ENABLED",
]);
for (const name of Object.keys(process.env)) {
  if (!name.startsWith("VITE_")) continue;
  if (
    /^VITE_VERCEL_(?:ENV|URL|TARGET_ENV|BRANCH_URL|PROJECT_PRODUCTION_URL|GIT_(?:PROVIDER|REPO_SLUG|REPO_OWNER|REPO_ID|COMMIT_(?:REF|SHA|MESSAGE|AUTHOR_LOGIN|AUTHOR_NAME)|PREVIOUS_SHA|PULL_REQUEST_ID))$/.test(
      name,
    )
  )
    continue;
  if (!publicSettings.has(name))
    throw Error("Remove unsupported public settings from the dashboard build.");
  if (
    name.endsWith("_ENABLED") &&
    !["true", "false"].includes(process.env[name])
  )
    throw Error("Dashboard switches must be true or false.");
}
if (
  process.env.VITE_SLACK_OAUTH_ENABLED === "true" &&
  (process.env.VERCEL_ENV !== "preview" ||
    (process.env.VITE_SLACK_APP_ID && process.env.VITE_SLACK_APP_ID !== APP))
)
  throw Error("Slack is restricted to the sandbox preview.");
const origin = process.env.VITE_SUPABASE_URL?.replace(/\/$/, "");
if (
  origin !== PROJECT ||
  !/^sb_publishable_[A-Za-z0-9_-]+$/.test(
    process.env.VITE_SUPABASE_PUBLISHABLE_KEY || "",
  )
) {
  throw Error(
    "Set the London public Supabase URL and publishable key in Vercel.",
  );
}
