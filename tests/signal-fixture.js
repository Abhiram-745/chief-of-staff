// Local database and in-process transport only. No provider grant, OAuth state,
// access token, placeholder URL or deployment entry point for test records.
import assert from "node:assert/strict";
import { sampleProject } from "../coach/sampleTasks.js";
import { deliverCard } from "../supabase/functions/slack/card.js";
import { pilotFixture, user } from "./pilot-fixture.js";
import { workInteractions } from "./work-fixture.js";

export async function signalFixture(db, scenario = "release") {
  const sample = sampleProject(scenario);
  const provider = {
    posts: [],
    async slack(call) {
      if (!["chat.postMessage", "chat.update"].includes(call.method)) return;
      if (call.text.startsWith("Chief of Staff · Private coaching")) return;
      assert.equal(
        call.channel,
        call.method === "chat.update" ? "DPRIVATE" : user,
      );
      assert.match(call.text, /Fictional task/);
      assert.doesNotMatch(
        JSON.stringify(call),
        /linear|https?:\/\/|users_select/i,
      );
      provider.posts.push(call);
      return Response.json({ ok: true, channel: "DPRIVATE", ts: "111.00001" });
    },
  };
  const f = await pilotFixture(db, provider);
  const { as, manager, target, rpc } = f;
  const service = (name, args) => rpc("service", name, args);
  const today = (id = manager) => rpc(id, "work_today", { target });
  // Explicit test operator input after an actual local pairing. No browser
  // can create a new source, issue a ticket or write the evidence.
  async function selectSample(alerts = false) {
    const rows = await as(
      null,
      `
      insert into chief_private.work_sources(company_id,manager_id,binding,status,alerts,project,checked_at,next_check)
      select l.company_id,l.manager_id,l.binding,'live',$3,
        jsonb_build_object('fictional',true,'name',$4::text),now(),now()
      from public.slack_links l where l.company_id=$1 and l.manager_id=$2
        and l.actor is not null and chief_private.pilot_member(l.company_id,l.manager_id,l.binding)
      returning generation`,
      target,
      manager,
      alerts,
      sample.project,
    );
    assert.equal(rows.length, 1);
  }
  const control = (operation, details = {}) =>
    service("work_connect", { target, who: manager, operation, details });
  async function trigger() {
    await as(
      null,
      "update chief_private.work_sources set next_check=now()-interval '1 second' where company_id=$1 and manager_id=$2 and next_check is not null",
      target,
      manager,
    );
    return service("work_request", { target, who: manager });
  }
  const lease = (nonce, operation, details = {}) =>
    service("work_lease", { nonce, operation, details });
  const facts = sample.items.map((i) => ({ ...i, issue: crypto.randomUUID() }));
  // A local fixture replaces only the source read. Use the same classification,
  // lease, private projection, claim, receipt and signed interactions as the pilot.
  async function dispatch(nonce) {
    if (!nonce) return 403;
    const job = await lease(nonce, "claim");
    if (!job) return 403;
    assert.equal(job.sealed, null);
    assert.equal(job.project.fictional, true);
    assert.equal(job.manager, manager);
    assert.equal(job.company, target);
    if (provider.failure) {
      await lease(nonce, "fail", { reason: provider.failure });
      return 503;
    }
    const [row] = await as(
      null,
      `with checked as (
      update chief_private.work_sources s set checked_at=clock_timestamp(), status='live',
        next_check=clock_timestamp()+interval '5 minutes',failures=0
        where s.ticket=$1 and s.claimed and s.lease_until>clock_timestamp()
          and s.project->>'fictional'='true' and s.sealed is null
          and chief_private.pilot_member(s.company_id,s.manager_id,s.binding)
          and chief_private.preferences(s.company_id,s.manager_id)->>'paused'='false'
        returning s.generation
      ), inserted as (
        insert into chief_private.work_items(generation,issue,facts,kind,change_note)
          select generation,(record->>'issue')::uuid,record->'facts',
            chief_private.work_kind(record->'facts',(current_timestamp at time zone $3)::date),
            record->>'change' from checked cross join jsonb_array_elements($2::jsonb) as record
          on conflict(generation,issue) do nothing
      ) select exists(select from checked) as ok`,
      nonce,
      JSON.stringify(facts),
      job.zone,
    );
    if (!row.ok) return 403;
    const card = await service("work_card", { nonce });
    if (card) {
      assert.equal(card.route.manager, manager);
      assert.equal(card.actor, user);
      await deliverCard(
        {
          actor: user,
          link: card.route.binding,
          call: async (method, body) =>
            (await provider.slack({ method, ...body })).json(),
          patched: ({ id, version }) =>
            service("work_patched", { item_id: id, expected: version }),
        },
        card,
        service,
      );
    }
    return 204;
  }
  const sync = async () => dispatch(await trigger());
  return {
    ...f,
    ...workInteractions(f),
    provider,
    sample,
    selectSample,
    lease,
    today,
    trigger,
    dispatch,
    sync,
    control,
    localTasks: true,
  };
}
