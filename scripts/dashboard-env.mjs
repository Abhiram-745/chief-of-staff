// Public dashboard settings. Vercel's framework metadata is never application
// configuration. In particular the Vite plugin now injects deployment and
// project identifiers as well as the other framework environment variables.
export const project = "prj_5KDrjmGiFdcB3RXsvjU6Ew7mfldy";
export const team = "team_unbeVj1zXB579yOyfraepzjz";
export const frameworkSetting =
  /^VITE_VERCEL_(?:ENV|OBSERVABILITY_CLIENT_CONFIG|URL|TARGET_ENV|BRANCH_URL|PROJECT_PRODUCTION_URL|GIT_(?:PROVIDER|REPO_SLUG|REPO_OWNER|REPO_ID|COMMIT_(?:REF|SHA|MESSAGE|AUTHOR_LOGIN|AUTHOR_NAME)|PREVIOUS_SHA|PULL_REQUEST_ID))$/;
export const publicSettings = new Set([
  "VITE_SUPABASE_URL",
  "VITE_SUPABASE_PUBLISHABLE_KEY",
  "VITE_SLACK_OAUTH_ENABLED",
  "VITE_SLACK_APP_ID",
  "VITE_SERVER_COACH_ENABLED",
]);

export function removeFrameworkIds(env) {
  if (env.VERCEL !== "1" || env.VERCEL_ENV !== "preview") return;
  // Discard only the exact mirrors of verified runtime IDs. A hand-set stale
  // value, an unrecognised public name, or a project mismatch must still fail.
  if (
    env.VERCEL_PROJECT_ID === project &&
    env.VITE_VERCEL_PROJECT_ID === project
  )
    delete env.VITE_VERCEL_PROJECT_ID;
  if (
    /^dpl_[a-zA-Z0-9]{10,80}$/.test(env.VERCEL_DEPLOYMENT_ID || "") &&
    env.VITE_VERCEL_DEPLOYMENT_ID === env.VERCEL_DEPLOYMENT_ID
  )
    delete env.VITE_VERCEL_DEPLOYMENT_ID;
}

export function clientDefines(env) {
  return Object.fromEntries(
    [...publicSettings].map((key) => [
      "import.meta.env." + key,
      JSON.stringify(env[key] ?? ""),
    ]),
  );
}
