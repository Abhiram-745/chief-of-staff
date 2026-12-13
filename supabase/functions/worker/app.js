import { PROJECT, uuid } from "../_shared/pilot.js";
import { projectServices } from "../_shared/project.js";
import { drain } from "../_shared/queue.js";
import { evaluate } from "../_shared/signals/index.js";
import { slackRuntime } from "../slack/app.js";
import { flowCard, section, buttons, button } from "../slack/flow-cards.js";
import { connectionJob } from "../composio/jobs.js";
import { verifyEvidence } from "./evidence.js";

const output = (status, data = { error: "Unavailable" }) =>
  Response.json(data, { status, headers: { "cache-control": "no-store" } });
export function createWorker(env, waitUntil, request = fetch) {
  const { operator, rpc, service } = projectServices(env, request);
  const slack = slackRuntime(env, waitUntil, request);
  const run = async (job, guard) => {
    const { ticket, kind } = job;
    const destination = async () => {
      const route = await rpc("job_destination", { ticket });
      if (
        !route ||
        route.binding !== job.binding ||
        route.manager !== job.manager ||
        route.company !== job.company ||
        !/^U[A-Z0-9]{1,31}$/.test(route.actor)
      )
        return null;
      return slack.session(route, route.actor);
    };
    const post = (session, blocks) =>
      session.call("chat.postMessage", {
        channel: session.actor,
        text: "Performance OS · Private update",
        blocks,
        unfurl_links: false,
        unfurl_media: false,
        mrkdwn: false,
      });
    if (kind === "revoke") return connectionJob(env, request, rpc, job, guard);
    if (!slack.enabled) return false;
    if (kind === "patch") {
      const session = await destination();
      if (!session?.link) return false;
      await session.ready();
      await guard.begin();
      const p = await rpc("performance_patch", { ticket });
      if (!p) return false;
      const title =
        {
          acted: "Resolved",
          snoozed: "Snoozed for 24 hours",
          dismissed: "Dismissed",
        }[p.state] ||
        (p.hasDraft ? "Draft saved privately" : "The evidence changed");
      const ref = { id: p.id, version: p.version, link: session.link };
      const blocks = [section(title + " · View the current status in Today.")];
      if (["sent", "new"].includes(p.state))
        blocks.push(
          buttons(
            button("draft", "Review draft", ref),
            button("snooze", "Snooze", ref),
            button("dismiss", "Not relevant", ref),
          ),
        );
      await session.call("chat.update", {
        channel: p.dm,
        ts: p.ts,
        text: title,
        blocks,
        mrkdwn: false,
      });
      return true;
    }
    if (kind === "calendar")
      return connectionJob(env, request, rpc, job, guard, async (blocks) => {
        const session = await destination();
        if (!session?.link) return false;
        await session.ready();
        await guard.begin();
        if (!(await rpc("tool_job", { ticket, operation: "ref" })))
          return false;
        await post(session, blocks);
        return true;
      });
    if (
      job.data.connection &&
      !(await connectionJob(env, request, rpc, job, guard))
    )
      return false;
    if (kind === "rules") {
      const snapshot = await rpc("evaluate_job", { ticket });
      return (
        !!snapshot &&
        !!(await rpc("evaluate_job", {
          ticket,
          snapshot,
          results: evaluate(snapshot),
        }))
      );
    }
    const data = await rpc("flow_delivery", { ticket, operation: "inspect" });
    if (!data || data.kind !== kind) return false;
    const session = await destination();
    if (!session?.link) return false;
    await session.ready();
    if (!(await verifyEvidence(env, request, rpc, job, data, guard)))
      return false;
    const blocks = await flowCard(session, data);
    // The same versioned snapshot, time window, link and budget must still
    // hold after coaching and the provider check. No staff address is accepted.
    const mark = (operation) =>
      rpc("flow_delivery", {
        ticket,
        operation,
        fingerprint: data.fingerprint,
      });
    await guard.begin();
    if (!(await mark("reserve"))) return false;
    const reply = await post(session, blocks);
    const posted =
      /^D[A-Z0-9]{1,31}$/.test(reply.channel) &&
      /^\d{6,16}\.\d{1,9}$/.test(reply.ts)
        ? { dm: reply.channel, ts: reply.ts }
        : null;
    if (
      !(await rpc("flow_delivery", {
        ticket,
        operation: "sent",
        fingerprint: data.fingerprint,
        posted,
      }))
    )
      throw Error("Receipt unavailable");
    return true;
  };
  return async (req) => {
    try {
      const path = new URL(req.url).pathname.replace(/^\/functions\/v1\//, "/");
      if (!service || env("SUPABASE_URL") !== PROJECT) return output(503);
      if (path !== "/worker" && path !== "/worker/") return output(404);
      if (req.method !== "POST" || req.headers.has("origin"))
        return output(403);
      const raw = await req.text();
      if (raw.length > 120) return output(400);
      let body;
      try {
        body = JSON.parse(raw || "{}");
      } catch {
        return output(400);
      }
      if (!body || typeof body !== "object" || Array.isArray(body))
        return output(400);
      if (Object.keys(body).length) {
        if (
          Object.keys(body).length !== 1 ||
          !uuid.test(body.ticket) ||
          !(await rpc("consume_flow_wake", body))
        )
          return output(403);
      } else if (!(await operator(req.headers))) return output(403);
      const events = slack.enabled ? await slack.drain() : 0;
      let planned = slack.enabled ? await rpc("performance_plan", {}) : 0;
      let processed = await drain(rpc, "work", run, 8);
      if (slack.enabled && processed) {
        planned += await rpc("performance_plan", {});
        processed += await drain(rpc, "work", run, 5);
      }
      return output(200, {
        events,
        planned,
        processed,
        delivery: slack.enabled,
      });
    } catch {
      console.warn("Private worker unavailable");
      return output(503);
    }
  };
}
