declare const EdgeRuntime: { waitUntil(task: Promise<unknown>): void };
import { slackHandler } from "./handler.js";

const env = (name: string) => Deno.env.get(name) || "";
const ids = (name: string) =>
  env(name)
    .split(",")
    .map((value) => value.trim())
    .filter(Boolean);

const handler = slackHandler(
  {
    secret: env("SLACK_SIGNING_SECRET"),
    app: env("SLACK_APP_ID"),
    team: env("SLACK_TEAM_ID"),
    managers: ids("SLACK_MANAGER_IDS"),
    channels: ids("SLACK_CHANNEL_IDS"),
  },
  {
    claim(receipt: string) {
      return rpc("claim_slack_event", { receipt });
    },
    command(
      receipt: string,
      sender: string,
      operation: string,
      content: string,
    ) {
      return rpc("accept_slack_command", {
        receipt,
        workspace: env("SLACK_TEAM_ID"),
        sender,
        operation,
        content,
      });
    },
    async call(method: string, payload: unknown) {
      const response = await fetch("https://slack.com/api/" + method, {
        method: "POST",
        headers: {
          Authorization: "Bearer " + env("SLACK_BOT_TOKEN"),
          "Content-Type": "application/json; charset=utf-8",
        },
        body: JSON.stringify(payload),
        signal: AbortSignal.timeout(method === "views.open" ? 2200 : 10000),
      });
      if (!response.ok || !(await response.json()).ok)
        throw new Error("Slack API error");
    },
    background(task: Promise<void>) {
      EdgeRuntime.waitUntil(task);
    },
  },
);
Deno.serve(handler);

async function rpc(name: string, args: Record<string, string>) {
  const key = env("SUPABASE_SERVICE_ROLE_KEY");
  const response = await fetch(env("SUPABASE_URL") + "/rest/v1/rpc/" + name, {
    method: "POST",
    headers: {
      apikey: key,
      Authorization: "Bearer " + key,
      "Content-Type": "application/json",
    },
    body: JSON.stringify(args),
    signal: AbortSignal.timeout(1800),
  });
  if (!response.ok) throw new Error("Receipt unavailable");
  const result = await response.json();
  if (result !== null && typeof result !== "boolean")
    throw new Error("Unexpected receipt result");
  return result;
}
