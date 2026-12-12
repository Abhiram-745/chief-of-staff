import { PGlite } from "@electric-sql/pglite";
import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";

test("tenant isolation, email-bound one-use invites and optimistic locking", async () => {
  const db = new PGlite();
  try {
    await db.exec(`create role anon; create role authenticated; create role service_role bypassrls;
 create schema auth;
 create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz);
 create function auth.uid() returns uuid language sql as 'select current_setting(''request.jwt.claim.sub'')::uuid';
 grant usage on schema auth to authenticated;
 insert into auth.users select gen_random_uuid(),i||'@example.org',now() from generate_series(1,3) i;`);
    for (const file of readdirSync("supabase/migrations").sort())
      await db.exec(readFileSync("supabase/migrations/" + file, "utf8"));
    const query = async (sql, params = []) =>
      (await db.query(sql, params)).rows;
    const users = await query("select * from auth.users order by email");
    const login = async (i) =>
      query("select set_config('request.jwt.claim.sub',$1,false)", [
        users[i].id,
      ]);
    await db.exec("set role authenticated");
    await login(0);
    const [{ company }] = await query(
      "select join_company('Alex','Orbit') as company",
    );
    const [{ code }] = await query(
      "select invite_manager($1,'2@example.org') as code",
      [company],
    );
    const snapshot = { people: [], tasks: [], meetings: [], note: "private" };
    await query("select save_dashboard($1,0,$2)", [company, snapshot]);
    await assert.rejects(
      query("select save_dashboard($1,0,$2)", [company, snapshot]),
      /Workspace changed/,
    );
    const manage = async (action, i, tenant, nonce, team = null) =>
      (
        await query(
          "select manage_install($1,$2,$3,$4,$5,'Ubot','opaque') as result",
          [action, users[i].id, tenant, nonce, team],
        )
      )[0].result;
    await assert.rejects(
      manage("start", 0, company, "abc"),
      /permission denied/,
    );
    await assert.rejects(
      query("select * from chief_private.installs"),
      /permission denied/,
    );
    await assert.rejects(
      query("select slack_route('T1','U',true)"),
      /permission denied/,
    );
    await db.exec("set role service_role");
    assert.equal(await manage("start", 0, company, "expired"), true);
    await db.exec(
      "reset role; update chief_private.oauth set expires=now()-interval '1 second'; set role service_role",
    );
    assert.equal(await manage("consume", 0, company, "expired"), false);
    assert.equal(await manage("start", 0, company, "abc"), true);
    assert.equal(await manage("consume", 1, company, "abc"), null);
    assert.equal(await manage("consume", 0, company, "wrong"), false);
    assert.equal(await manage("consume", 0, company, "abc"), true);
    assert.equal(await manage("consume", 0, company, "abc"), false);
    assert.equal(await manage("install", 0, company, "abc", "T1"), true);
    await db.exec("set role authenticated");
    assert.deepEqual(
      (await query("select install_status($1) as status", [company]))[0].status,
      { team: "T1", revoking: false },
    );
    const [{ link }] = await query("select start_slack_link($1) as link", [
      company,
    ]);
    const command = "select slack_command('T1','U',$1,$2) as ok";
    await assert.rejects(query(command, ["link", link]), /permission denied/);
    await db.exec("set role service_role");
    assert.equal((await query(command, ["link", link]))[0].ok, true);
    assert.equal((await query(command, ["link", link]))[0].ok, false);
    const deliver =
      "select accept_slack_command('event','T1','U','save','Example') as ok";
    assert.equal((await query(deliver))[0].ok, true);
    assert.equal((await query(deliver))[0].ok, null);
    assert.equal(
      (await query("select slack_command('T2','U','save','Example') as ok"))[0]
        .ok,
      false,
    );
    assert.equal(
      (await query("select slack_command('T1','U2','save','Example') as ok"))[0]
        .ok,
      false,
    );
    await db.exec("set role authenticated");
    assert.equal((await query("select * from slack_inbox")).length, 1);
    await login(2);
    assert.deepEqual(await query("select * from slack_inbox"), []);
    assert.deepEqual(await query("select * from companies"), []);
    assert.deepEqual(await query("select * from manager_spaces"), []);
    await assert.rejects(
      query("select join_company('Third',null,$1)", [code]),
      /Invalid/,
    );
    await assert.rejects(
      query("select save_dashboard($1,1,$2)", [company, snapshot]),
      /access revoked/,
    );
    await assert.rejects(
      query("select start_slack_link($1)", [company]),
      /Installation required/,
    );
    const [{ other }] = await query(
      "select join_company('Third','Other') as other",
    );
    assert.equal(
      (await query("select install_status($1) as status", [company]))[0].status,
      null,
    );
    await db.exec("set role service_role");
    for (const team of ["T1", "T2"]) {
      assert.equal(await manage("start", 2, other, team), true);
      assert.equal(await manage("consume", 2, other, team), true);
      assert.equal(
        await manage("install", 2, other, team, team),
        team === "T2",
      );
    }
    await db.exec("set role authenticated");
    const [{ pair }] = await query("select start_slack_link($1) as pair", [
      other,
    ]);
    await db.exec("set role service_role");
    const route = async (team) =>
      (await query("select slack_route($1,'U',false) as result", [team]))[0]
        .result;
    assert.equal(await route("T3"), null);
    assert.equal(await route("T2"), null);
    assert.equal((await query(command, ["link", pair]))[0].ok, false);
    assert.equal(
      (await query(command.replace("T1", "T2"), ["link", pair]))[0].ok,
      true,
    );
    assert.equal((await route("T2")).company, other);
    assert.equal((await route("T1")).company, company);
    assert.equal(await manage("disconnect", 1, company, null), null);
    await manage("disconnect", 2, other, null);
    assert.equal(await route("T2"), null);
    assert.equal(
      (await query(command.replace("T1", "T2"), ["save", "no"]))[0].ok,
      false,
    );
    const retire = async (id, time, bot) =>
      (
        await query("select retire_install('T1',$1,$2,array[$3],null) as ok", [
          id,
          time,
          bot,
        ])
      )[0].ok;
    assert.equal(await retire("old", 1, "Ubot"), false);
    assert.equal(await retire("wrong", 9999999999, "Uother"), false);
    assert.equal(await retire("revoke", 9999999999, "Ubot"), true);
    assert.equal(await route("T1"), null);
    assert.equal((await query(command, ["save", "no"]))[0].ok, false);
    await db.exec("set role authenticated");
    const history = async (tenant) =>
      query("select * from admin_activity($1)", [tenant]);
    assert.deepEqual(await history(company), []);
    assert.deepEqual(
      (await history(other)).map((e) => e.kind),
      ["disconnect_requested", "connected"],
    );
    await assert.rejects(
      query("select * from chief_private.admin_events"),
      /permission denied/,
    );
    await login(1);
    await query("select join_company('Lee',null,$1)", [code]);
    await assert.rejects(
      query("select join_company('Lee',null,$1)", [code]),
      /Invalid/,
    );
    assert.equal((await query("select * from companies")).length, 1);
    assert.deepEqual(await query("select * from slack_inbox"), []);
    assert.deepEqual(await query("delete from slack_inbox returning id"), []);
    await assert.rejects(query(deliver), /permission denied/);
    assert.deepEqual(
      (await query("select * from manager_spaces")).map(
        (r) => r.dashboard.note,
      ),
      [undefined],
    );
    await assert.rejects(
      query("select invite_manager($1,'3@example.org')", [company]),
      /Owner/,
    );
    await assert.rejects(
      query("delete from manager_spaces"),
      /permission denied/,
    );
    assert.deepEqual(await history(company), []);
    await query("select save_dashboard($1,0,$2)", [
      company,
      { ...snapshot, note: "manager only" },
    ]);
    await login(0);
    assert.equal(
      (await query("select * from manager_spaces"))[0].dashboard.note,
      "private",
    );
    assert.equal((await query("select * from manager_spaces")).length, 1);
    const events = await history(company);
    assert.deepEqual(
      events.map((e) => e.kind),
      ["disconnected", "connected", "invite_issued"],
    );
    for (const event of events)
      assert.deepEqual(Object.keys(event), ["kind", "occurred_at"]);
    assert.deepEqual(await history(other), []);
    await db.exec("set role anon");
    await assert.rejects(history(company), /permission denied/);
    await assert.rejects(
      query("select * from manager_spaces"),
      /permission denied/,
    );
  } finally {
    await db.close();
  }
});
