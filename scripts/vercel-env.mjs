// No server credentials belong in a dashboard build, even on a private branch.
import { APP, PROJECT } from "../supabase/functions/_shared/pilot.js";
import {
  project,
  team,
  publicSettings,
  frameworkSetting,
  removeFrameworkIds,
} from "./dashboard-env.mjs";
const env = process.env;
if (env.VERCEL_ENV === "production" || env.VERCEL_TARGET_ENV === "production")
  throw Error(
    "Production is disabled. Create a new Preview with --target=preview. Redeploying a production build keeps its target.",
  );
if (env.VERCEL_PROJECT_ID && env.VERCEL_PROJECT_ID !== project)
  throw Error(
    "Wrong Vercel project. Select the approved pilot project in PILOT.md.",
  );
if (env.VERCEL_ORG_ID && env.VERCEL_ORG_ID !== team)
  throw Error("Wrong Vercel team. Select the pilot team in PILOT.md.");
if (
  (env.VERCEL === "1" || env.VITE_SERVER_COACH_ENABLED === "true") &&
  env.VERCEL_ENV !== "preview"
)
  throw Error(
    "Preview environment missing. Check the deployment target and automatic system environment variables.",
  );
removeFrameworkIds(process.env);
for (const name of Object.keys(process.env)) {
  if (!name.startsWith("VITE_")) continue;
  if (frameworkSetting.test(name)) continue;
  if (!publicSettings.has(name)) {
    const setting = /^VITE_[A-Z0-9_]{1,60}$/.test(name)
      ? name
      : "an invalid name";
    throw Error(
      "Remove unsupported public settings from the dashboard build. Check Preview for " +
        setting +
        ".",
    );
  }
  if (
    name.endsWith("_ENABLED") &&
    !["true", "false"].includes(process.env[name])
  )
    throw Error("Dashboard switches must be true or false.");
}
if (
  (process.env.VITE_SLACK_OAUTH_ENABLED === "true" &&
    process.env.VERCEL_ENV !== "preview") ||
  (process.env.VITE_SLACK_APP_ID && process.env.VITE_SLACK_APP_ID !== APP)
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
