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
    const [{ link }] = await query("select start_slack_link($1) as link", [
      company,
    ]);
    const command = "select slack_command('T','U',$1,$2) as ok";
    await assert.rejects(query(command, ["link", link]), /permission denied/);
    await db.exec("set role service_role");
    assert.equal((await query(command, ["link", link]))[0].ok, true);
    assert.equal((await query(command, ["link", link]))[0].ok, false);
    const deliver =
      "select accept_slack_command('event','T','U','save','Example') as ok";
    assert.equal((await query(deliver))[0].ok, true);
    assert.equal((await query(deliver))[0].ok, null);
    assert.equal(
      (await query("select slack_command('T2','U','save','Example') as ok"))[0]
        .ok,
      false,
    );
    assert.equal(
      (await query("select slack_command('T','U2','save','Example') as ok"))[0]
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
    await db.exec("set role anon");
    await assert.rejects(
      query("select * from manager_spaces"),
      /permission denied/,
    );
  } finally {
    await db.close();
  }
});
