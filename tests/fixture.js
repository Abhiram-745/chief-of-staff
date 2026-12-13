import { vector } from "@electric-sql/pglite/vector";
import { PGlite } from "@electric-sql/pglite";
import { createHash } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
// Synthetic Auth catalog for the real migration chain. No network connections.
export async function fixtureDatabase() {
  return migrateFixture(new PGlite({ extensions: { vector } }));
}

export async function migrateFixture(db) {
  await db.exec(`create role anon; create role authenticated; create role service_role bypassrls;
 create schema auth;
 create table auth.users(id uuid primary key,email text,email_confirmed_at timestamptz,raw_app_meta_data jsonb);
 create function auth.uid() returns uuid language sql as 'select current_setting(''request.jwt.claim.sub'')::uuid';
 create table auth.sessions(id uuid,user_id uuid,not_after timestamptz);
 create table auth.mfa_factors(user_id uuid,status text);
 create function auth.jwt() returns jsonb language sql as $$ select jsonb_build_object('session_id',auth.uid(),'aal',current_setting('test.aal',true)) $$;
 grant usage on schema auth to authenticated;
 insert into auth.users select gen_random_uuid(),i||'@example.org',now() from generate_series(1,3) i; insert into auth.sessions select id,id,null from auth.users;`);
  if (process.env.CHIEF_PGMQ_SQL) {
    // Optional local conformance run using upstream pgmq v1.5.1, never a live project.
    const sql = readFileSync(process.env.CHIEF_PGMQ_SQL, "utf8");
    if (
      createHash("sha256").update(sql).digest("hex") !==
      "65b9302faa660539584769a572b57f2df76ccf1b3a2153c37cefc57b8db633e9"
    )
      throw Error("Unexpected pgmq bundle");
    await db.exec(sql);
  }
  if (
    !(await db.query("select to_regnamespace('pgmq') is not null present"))
      .rows[0].present
  )
    await db.exec(readFileSync("tests/queue-fixture.sql", "utf8"));
  await db.exec("create extension if not exists vector");
  for (const file of readdirSync("supabase/migrations").sort())
    await db.exec(readFileSync("supabase/migrations/" + file, "utf8"));
  return db;
}
