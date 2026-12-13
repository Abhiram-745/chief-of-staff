import { APP, PROJECT, uuid } from "../_shared/pilot.js";
import { todoistProject } from "../_shared/taskLinks.js";
import {
  dashboardRequest,
  seal,
  unseal,
  digest,
  ownerId,
  connectedRedirect,
} from "./oauth.js";
import { composio } from "./composio.js";

const root = PROJECT + "/functions/v1/slack/todoist/callback";
const reply = (value, status = 200) =>
  Response.json(value, { status, headers: { "Cache-Control": "no-store" } });
const denied = (status = 403) =>
  reply({ error: "Review this connection in Settings." }, status);
export function todoistIntegration(
  env,
  services,
  request,
  waitUntil,
  slack,
  prepareDelivery,
  choose,
) {
  const api = composio(env, request);
  const { rpc } = services;
  const enabled = Boolean(
    api.configured &&
    slack.origin &&
    slack.enabled &&
    slack.secret &&
    slack.app === APP &&
    slack.key &&
    slack.clientId,
  );
  const reasonFor = (err) =>
    ["reconnect", "permission", "capacity"].includes(err?.reason)
      ? err.reason
      : "stale";
  const delayFor = (err) =>
    Math.max(0, Math.min(86400, Math.ceil(err?.delay || 0)));
  const realm = (manager, generation) =>
    "todoist:" + manager + ":" + generation;
  const reference = async ({ company, manager, generation, sealed }) =>
    JSON.parse(
      await unseal(slack.key, {
        company,
        team: realm(manager, generation),
        sealed,
      }),
    );
  const readiness = api.readiness;
  async function sync(nonce, job) {
    if (!job || job.provider !== "todoist") return false;
    const lease = (operation, details = {}) =>
      rpc("work_lease", { nonce, operation, details });
    let ref, snapshot;
    try {
      ref = await reference(job);
      if (job.revoke) {
        await api.revoke(ref);
        return Boolean(await lease("revoked"));
      }
      if (!enabled || !(await lease("active"))) return false;
      snapshot = await api.observe(ref, job.project.id, () => lease("active"));
      if (!(await rpc("work_observe", { nonce, ...snapshot }))) return false;
    } catch (err) {
      const reason = reasonFor(err);
      await lease("fail", { reason, delay: delayFor(err) });
      console.warn("Private task check unavailable", reason);
      return false;
    }
    const card = await rpc("work_card", { nonce });
    if (!card) return true;
    // Only a fresh, authorized claim may lead to inference. The final check
    // closes the gap if the user resolves, pauses, disconnects or opts out
    // while the provider is responding. Never retry an ambiguous Slack POST.
    const attempt_id = card.attempt || null;
    const gate = (details = {}) =>
      rpc("todoist_delivery", {
        observed: card.observed,
        attempt_id,
        item_id: card.item.id,
        expected: card.item.version,
        choice: null,
        ...details,
      });
    let checked,
      deliver,
      retryDelay = 60;
    try {
      const choice = card.patch ? null : await choose(card);
      if (await gate()) {
        deliver = await prepareDelivery(card);
        let deniedBySource = {};
        try {
          if (choice) {
            // A slow model must not recommend work that has since closed,
            // moved, or changed. Re-read only the same two allowed resources.
            const again = await api.observe(ref, job.project.id, gate);
            const sameTask = (rows) =>
              rows.find((f) => f.key === card.item.facts.key);
            if (
              JSON.stringify(sameTask(snapshot.issues)) !==
              JSON.stringify(sameTask(again.issues))
            )
              throw Error("Changed evidence");
          } else await api.verify(ref);
        } catch (error) {
          deniedBySource = {
            denial: reasonFor(error),
            backoff: delayFor(error),
          };
        }
        checked = await gate({ choice, ...deniedBySource });
      }
    } catch (err) {
      retryDelay = err?.retryAfter || 60;
      console.warn("Private recommendation verification unavailable");
    }
    if (!checked) {
      if (attempt_id)
        await rpc("work_receipt", {
          attempt_id,
          outcome: "retry",
          delay_seconds: retryDelay,
        });
      return false;
    }
    await deliver(checked);
    return true;
  }
  async function wake(target, who) {
    const nonce = await rpc("work_request", { target, who });
    if (nonce)
      waitUntil(
        (async () => {
          const job = await rpc("work_lease", { nonce, operation: "claim" });
          await sync(nonce, job);
        })().catch(() => console.warn("Private task worker unavailable")),
      );
  }
  const callback = (req) =>
    enabled ? connectedRedirect(req, slack.origin, "todoist") : denied(503);
  function dashboard(req) {
    return dashboardRequest(
      req,
      slack,
      services,
      async (
        who,
        { action, target, state, challenge, code, project, alerts },
      ) => {
        const control = (operation, details = {}) =>
          rpc("todoist_link", { target, who, operation, details });
        const cancel = async (generation) => {
          if (await control("abort", { generation })) await wake(target, who);
        };
        if (action === "disconnect") {
          if (!(await control("disconnect"))) return denied();
          await wake(target, who);
          return reply({ saved: true });
        }
        if (action === "status") {
          if (!(await control("status"))) return denied();
          const reason = !api.configured
            ? "missing_key"
            : enabled
              ? await readiness()
              : "paused";
          return reply({ enabled: reason === "ready", reason });
        }
        if (!enabled) return denied(503);
        if (action === "start") {
          const state = crypto.randomUUID(),
            challenge = crypto.randomUUID(),
            user = ownerId();
          const hash = await digest(state + ":" + challenge);
          const pending = await control("start", { hash, proof: user });
          if (!pending) return denied();
          const generation = pending.generation;
          let result;
          try {
            result = await api.link(user, root + "?challenge=" + challenge);
            const sealed = await seal(
              slack.key,
              target,
              realm(who, generation),
              JSON.stringify(result.reference),
            );
            if (!(await control("bind", { hash, generation, sealed })))
              throw Error();
            return reply({ url: result.url, state });
          } catch {
            await cancel(generation);
            if (result)
              await api
                .revoke(result.reference)
                .catch(() =>
                  console.warn("Incomplete task connection requires review"),
                );
            return denied(503);
          }
        }
        if (action === "finish") {
          if (
            !uuid.test(state) ||
            !uuid.test(challenge) ||
            typeof code !== "string" ||
            code.length > 44
          )
            return denied(400);
          const pending = await control("consume", {
            hash: await digest(state + ":" + challenge),
          });
          if (!pending) return denied();
          const { generation } = pending;
          try {
            if (!code) {
              await cancel(generation);
              return reply({ cancelled: true });
            }
            const ref = await reference({
              ...pending,
              company: target,
              manager: who,
            });
            if ((await digest(ref.account)) !== code) throw Error();
            await api.verify(ref);
            if (!(await control("grant", { generation }))) throw Error();
            return reply({ connected: true });
          } catch {
            await cancel(generation);
            return denied();
          }
        }
        if (action === "select") {
          const id = todoistProject(project);
          if (!id || typeof alerts !== "boolean") return denied(400);
          if (!(await control("select", { project: { id }, alerts })))
            return denied();
        } else if (action === "alerts" && typeof alerts === "boolean") {
          if (!(await control("alerts", { alerts }))) return denied();
          return reply({ saved: true });
        } else if (action === "retry") {
          if (!(await control("retry"))) return denied(429);
        } else return denied(400);
        await wake(target, who);
        return reply({ saved: true });
      },
    );
  }
  return {
    enabled,
    readiness,
    capability: api.capability,
    dashboard,
    callback,
    sync,
  };
}
