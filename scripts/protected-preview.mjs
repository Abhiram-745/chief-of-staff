// Operator workstation only. No project creation, settings writes or promotion.
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { project, team } from "./dashboard-env.mjs";

export function previewPlan(info, sha) {
  if (!/^[a-f0-9]{40}$/.test(sha ?? "")) throw Error("Supply a full Git SHA.");
  if (
    info.id !== project ||
    info.accountId !== team ||
    info.link?.type !== "github" ||
    String(info.link.repoId) !== "1493137132"
  )
    throw Error("Check the approved team, project and GitHub link.");
  if (
    !["all", "standard_protection", "all_except_custom_domains"].includes(
      info.ssoProtection?.deploymentType,
    )
  )
    throw Error("Verify Vercel Authentication for preview deployments first.");
  return [
    "deploy",
    "--target=preview",
    "--yes",
    "--meta",
    "pilotCommit=" + sha,
  ];
}

async function run([sha, mode, ...extra]) {
  if (extra.length || (mode && mode !== "--deploy"))
    throw Error("Only an optional --deploy is supported.");
  if (!process.env.VERCEL_TOKEN)
    throw Error("Use an authenticated operator environment with VERCEL_TOKEN.");
  const result = await fetch(
    "https://api.vercel.com/v9/projects/" + project + "?teamId=" + team,
    {
      redirect: "error",
      headers: { Authorization: "Bearer " + process.env.VERCEL_TOKEN },
    },
  );
  if (!result.ok)
    throw Error("Project access check failed (" + result.status + ").");
  const args = previewPlan(await result.json(), sha);
  const git = (...args) =>
    execFileSync("git", args, { encoding: "utf8" }).trim();
  if (
    git("rev-parse", "HEAD") !== sha ||
    git(
      "ls-remote",
      "https://github.com/Abhiram-745/chief-of-staff.git",
      "refs/heads/main",
    ).split(/\s/)[0] !== sha
  )
    throw Error("Use a checkout matching the current GitHub main SHA.");
  console.log("Protected preview preflight passed for " + sha);
  if (!mode) return;
  const cwd = mkdtempSync(join(tmpdir(), "chief-preview-"));
  try {
    // Exclude local .env files, untracked assets and stale .vercel links.
    const archive = execFileSync("git", ["archive", sha], {
      maxBuffer: 128 * 1024 ** 2,
    });
    execFileSync("tar", ["-x", "-C", cwd], { input: archive });
    execFileSync("vercel", args, {
      cwd,
      stdio: "inherit",
      env: { ...process.env, VERCEL_PROJECT_ID: project, VERCEL_ORG_ID: team },
    });
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href)
  run(process.argv.slice(2)).catch((error) => {
    console.error(
      error.status || error.code
        ? "Preview command failed. Check Git and Vercel CLI access."
        : error.message,
    );
    process.exitCode = 1;
  });
