// Operator-only. No new credentials are created. Use the existing authenticated
// deployment environment, never pass a credential as a command-line argument.
// Read-only by default. No values, API bodies or headers are logged.
import { pathToFileURL } from "node:url";
import {
  project,
  team,
  publicSettings,
  frameworkSetting,
} from "./dashboard-env.mjs";
const validName = /^VITE_[A-Z0-9_]{1,60}$/;
const managed = (key) =>
  publicSettings.has(key) ||
  frameworkSetting.test(key) ||
  ["VITE_VERCEL_PROJECT_ID", "VITE_VERCEL_DEPLOYMENT_ID"].includes(key);
const route = (version, path = "") =>
  "https://api.vercel.com/v" +
  version +
  "/projects/" +
  project +
  "/env" +
  path +
  "?teamId=" +
  team;
// The API may include encrypted data. Drop all fields except the metadata
// needed for an exact Preview-only match. Never load or print individual values.
function metadata(data) {
  const envs = Array.isArray(data) ? data : data.envs;
  if (!Array.isArray(envs) || data.pagination?.next) throw Error();
  return envs
    .filter(
      (e) =>
        typeof e.key === "string" &&
        e.key.startsWith("VITE_") &&
        !managed(e.key) &&
        (e.target?.includes("preview") || !Array.isArray(e.target)),
    )
    .map((e) => ({
      key: validName.test(e.key) ? e.key : "[invalid setting name]",
      id: e.id,
      updated: e.updatedAt,
      removable: Boolean(
        validName.test(e.key) &&
        /^[a-zA-Z0-9_-]{3,128}$/.test(e.id || "") &&
        Array.isArray(e.target) &&
        e.target.length === 1 &&
        e.target[0] === "preview" &&
        (!e.gitBranch || e.gitBranch === "main") &&
        !e.customEnvironmentIds?.length &&
        !e.edgeConfigId &&
        !e.contentHint &&
        !e.system &&
        !e.configurationId &&
        !e.sharedEnvironmentVariableId &&
        !e.integrationId &&
        !e.sunsetSecretId &&
        !e.edgeConfigTokenId &&
        !e.sharedEnvironmentVariable &&
        e.type !== "system" &&
        (!e.projectId || e.projectId === project),
      ),
    }));
}
export async function inspectSettings(token, remove, request = fetch) {
  if (!token) throw Error("No authorized Vercel session.");
  const call = async (method, url) => {
    const response = await request(url, {
      method,
      headers: { Authorization: "Bearer " + token },
      redirect: "error",
      signal: AbortSignal.timeout(15000),
    });
    if (!response.ok) throw Error();
    if (method === "GET") return metadata(await response.json());
    await response.body?.cancel();
  };
  const read = () => call("GET", route(10) + "&decrypt=false");
  const rows = await read();
  const summary = (records) =>
    records.map(({ key, removable }) => ({
      key,
      previewOnly:
        removable && records.filter((row) => row.key === key).length === 1,
    }));
  if (remove === undefined) return summary(rows);
  function unique(records) {
    const candidates = records.filter((e) => e.key === remove);
    if (candidates.length !== 1 || !candidates[0].removable) throw Error();
    return candidates[0];
  }
  const first = unique(rows);
  const current = unique(await read());
  if (first.id !== current.id || first.updated !== current.updated)
    throw Error();
  await call("DELETE", route(9, "/" + current.id));
  const after = await read();
  if (after.some((e) => e.key === remove || e.id === current.id)) throw Error();
  return summary(after);
}
if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  const args = process.argv.slice(2);
  if (
    args.length &&
    (args.length !== 2 || args[0] !== "--remove" || !validName.test(args[1]))
  ) {
    console.error(
      "Use no arguments to inspect or --remove VITE_NAME for one verified Preview-only setting.",
    );
    process.exitCode = 2;
  } else if (!process.env.VERCEL_TOKEN) {
    console.error(
      "Vercel operator access is unavailable here. No settings were requested or changed.",
    );
    process.exitCode = 2;
  } else
    try {
      const remaining = await inspectSettings(
        process.env.VERCEL_TOKEN,
        args[1],
      );
      if (args.length)
        console.log(
          "Verified removal of Preview-only setting " + args[1] + ".",
        );
      for (const row of remaining)
        console.log(
          row.key,
          row.previewOnly ? "Preview only" : "Review in Vercel",
        );
      if (!remaining.length)
        console.log("No unsupported custom VITE_ settings found for Preview.");
    } catch {
      console.error(
        "Could not verify a safe Preview-only change. Inspect the scoped Vercel project settings before retrying.",
      );
      process.exitCode = 1;
    }
}
