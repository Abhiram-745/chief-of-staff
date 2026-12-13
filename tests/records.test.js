import { test } from "node:test";
import assert from "node:assert/strict";
import { pilotFixture } from "./pilot-fixture.js";

export async function member(f, tenant = f.target, name = "Fictional") {
  const id = crypto.randomUUID();
  await f.as(
    null,
    "insert into auth.users values($1,$2,now(),null)",
    id,
    id + "@example.org",
  );
  await f.as(null, "insert into auth.sessions values($1,$1,null)", id);
  await f.as(
    null,
    "insert into public.manager_spaces(company_id,manager_id,display_name) values($1,$2,$3)",
    tenant,
    id,
    name,
  );
  return id;
}
test("Default-deny records, scoped backfill, intact notes and ending reporting lines", async (t) => {
  const f = await pilotFixture();
  t.after(() => f.db.close());
  const { target, other, owner, manager, outsider, as, one, rpc } = f;
  const view = (who, company = target) =>
    rpc(who, "performance_overview", { target: company });
  const rows = await as(
    null,
    "select relname,relrowsecurity from pg_class where relnamespace='chief_private'::regnamespace and relkind='r'",
  );
  for (const name of "people reporting_lines goals commitments meetings connections signal_events signals flows memory_notes playbook_chunks playbook_overlays exec_rollups member_roles".split(
    " ",
  )) {
    assert.ok(
      rows.some((x) => x.relname === name && x.relrowsecurity),
      name,
    );
    await assert.rejects(
      as(owner, "select * from chief_private." + name),
      /permission denied/,
    );
  }
  assert.equal(await view(outsider), null);
  assert.equal(await view(owner, other), null);
  assert.deepEqual((await view(owner)).people, []);
  const initial = await view(manager),
    person = initial.people[0];
  assert.equal(initial.people.length, 1);
  assert.equal(person.name, f.data.people[0].name);
  assert.equal(person.goals[0].title, f.data.people[0].goal);
  assert.equal(person.commitments[0].text, f.data.tasks[0].text);
  assert.equal(person.meetings.length, 1);
  assert.doesNotMatch(
    JSON.stringify(initial),
    /unselected|Private opening|notes_ref|connected_account_id/,
  );
  assert.equal(initial.flows.length, 5);
  assert.ok(initial.flows.every((flow) => !flow.enabled));
  await assert.rejects(
    as(
      null,
      "insert into chief_private.goals(company_id,manager_id,person_id,title,source_key) values($1,$2,$3,'other','invalid')",
      target,
      owner,
      person.id,
    ),
    /foreign key/,
  );
  await assert.rejects(
    as(
      null,
      "insert into chief_private.reporting_lines(company_id,manager_id,report_person_id,manager_person_id) values($1,$2,$3,$4)",
      other,
      outsider,
      person.id,
      crypto.randomUUID(),
    ),
    /foreign key/,
  );
  await assert.rejects(
    as(manager, "select chief_private.manager_overview($1,$2)", target, owner),
    /permission denied/,
  );
  await as(
    null,
    "update chief_private.member_roles set expires_at=now()-interval '1 hour' where manager_id=$1",
    manager,
  );
  assert.equal(await view(manager), null);
  await as(
    null,
    "update chief_private.member_roles set expires_at=null where manager_id=$1",
    manager,
  );
  const changed = structuredClone(f.data);
  changed.tasks[0].done = true;
  await rpc(manager, "save_dashboard", {
    target,
    expected: 1,
    payload: changed,
  });
  assert.equal((await view(manager)).people[0].id, person.id);
  assert.equal((await view(manager)).people[0].commitments.length, 0);
  assert.deepEqual(
    await one(
      manager,
      "(select dashboard from manager_spaces where company_id=$1)",
      target,
    ),
    changed,
  );
  await as(
    null,
    "update chief_private.reporting_lines set effective_to=current_date where report_person_id=$1",
    person.id,
  );
  assert.deepEqual((await view(manager)).people, []);
  await rpc(owner, "change_access", { target, member: manager, paused: true });
  assert.equal(await view(manager), null);
});
test("Executive rollups need five active managers, suppress small complements and hide expired roles", async (t) => {
  const f = await pilotFixture();
  t.after(() => f.db.close());
  const { target, owner, manager, outsider, as, rpc } = f;
  const exec = (who) =>
    rpc(who, "performance_overview", { target, section: "exec" });
  assert.equal(await exec(manager), null);
  assert.equal(await exec(outsider), null);
  const aggregate = await member(f);
  await as(
    null,
    "update chief_private.member_roles set role='exec' where manager_id=$1",
    aggregate,
  );
  const cohort = [owner, manager, await member(f), await member(f)];
  assert.deepEqual(await exec(owner), { suppressed: true, minimum: 5 });
  assert.deepEqual(
    (await rpc(aggregate, "performance_overview", { target })).flows.map(
      (x) => x.kind,
    ),
    ["exec_digest"],
  );
  cohort.push(await member(f));
  const first = await exec(aggregate);
  assert.equal(first.org.activeManagers, 5);
  assert.equal(first.org.coverage, null);
  assert.equal(first.org.followThrough, null);
  assert.equal(first.teams, null);
  for (const who of cohort) {
    if (who !== manager)
      await rpc(who, "save_dashboard", {
        target,
        expected: 0,
        payload: f.data,
      });
  }
  await as(
    null,
    "update chief_private.people set team_key='Delivery' where company_id=$1 and is_manager",
    target,
  );
  await as(
    null,
    "update chief_private.meetings set held_at=now()-interval '1 day' where held_at is not null",
  );
  await as(
    null,
    "update chief_private.commitments set due_date=current_date,status='done'",
  );
  const metrics = await exec(owner);
  assert.equal(metrics.org.followThrough, 100);
  assert.equal(metrics.org.coverage, 100);
  assert.equal(metrics.teams[0].team, "Delivery");
  assert.doesNotMatch(
    JSON.stringify(metrics),
    /Maya|@|teammate|hand-off|manager_id|[a-f0-9]{8}-/,
  );
  await member(f);
  assert.equal((await exec(owner)).teams, null);
  await as(
    null,
    "update chief_private.member_roles set expires_at=now()-interval '1 second' where manager_id=$1",
    aggregate,
  );
  assert.equal(await exec(aggregate), null);
  await assert.rejects(
    as(
      null,
      "insert into chief_private.member_roles values($1,$2,'coach',null)",
      target,
      manager,
    ),
    /check constraint/,
  );
  await as(
    null,
    "insert into chief_private.member_roles values($1,$2,'coach',now()+interval '1 hour')",
    target,
    aggregate,
  );
  assert.equal(await exec(aggregate), null);
});
