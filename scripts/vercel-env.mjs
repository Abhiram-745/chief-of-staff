// No server credentials belong in a dashboard build, even on a private branch.
import { APP, PROJECT } from "../supabase/functions/_shared/pilot.js";
if (
  process.env.VERCEL_ENV === "production" ||
  (process.env.VERCEL_PROJECT_ID &&
    process.env.VERCEL_PROJECT_ID !== "prj_5KDrjmGiFdcB3RXsvjU6Ew7mfldy") ||
  (process.env.VERCEL_ORG_ID &&
    process.env.VERCEL_ORG_ID !== "team_unbeVj1zXB579yOyfraepzjz")
)
  throw Error("This pilot requires the approved protected Vercel preview.");
if (
  Object.keys(process.env).some((name) =>
    /^VITE_.*(?:OPENAI|SECRET|TOKEN|SERVICE_ROLE|ENCRYPTION|PRIVATE_KEY|LINEAR|SIGNING|INSTABOX|PASSWORD)/i.test(
      name,
    ),
  )
)
  throw Error("Remove private settings from the dashboard build.");
if (
  process.env.VITE_SLACK_OAUTH_ENABLED === "true" &&
  (process.env.VERCEL_ENV !== "preview" ||
    (process.env.VITE_SLACK_APP_ID && process.env.VITE_SLACK_APP_ID !== APP))
)
  throw Error("Slack is restricted to the sandbox preview.");
const origin = process.env.VITE_SUPABASE_URL?.replace(/\/$/, "");
if (
  origin !== PROJECT ||
  !process.env.VITE_SUPABASE_PUBLISHABLE_KEY?.startsWith("sb_publishable_")
) {
  throw Error(
    "Set the London public Supabase URL and publishable key in Vercel.",
  );
}
