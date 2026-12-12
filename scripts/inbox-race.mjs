// Optional independent PostgreSQL concurrency test. Accepts a directory of
// test tools, never a connection string. Only a new private Unix socket is used.
import assert from "node:assert/strict";
import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { migrateFixture } from "../tests/fixture.js";
import { fixtureInbox, approval, reminderAt } from "../tests/inbox-fixture.js";
import { closedBrowserSmoke } from "./inbox-smoke.mjs";

if (!process.argv[2])
  throw Error("Pass the local test tools directory. See README.");
const tools = resolve(process.argv[2]);
const { Client } = createRequire(join(tools, "package.json"))("pg");
const bin = join(tools, "node_modules/@embedded-postgres/linux-x64/native/bin");
const dir = mkdtempSync("/tmp/chief-race-");
const run = (cmd, ...args) =>
  execFileSync(join(bin, cmd), ["-D", join(dir, "data"), ...args], {
    env: { LANG: "C", PATH: "/usr/bin:/bin" },
    stdio: "pipe",
  });
let started = false;
const clients = [];
async function connect() {
  const client = new Client({
    host: dir,
    port: 5432,
    user: "postgres",
    database: "postgres",
    ssl: false,
    statement_timeout: 5000,
  });
  await client.connect();
  clients.push(client);
  return client;
}
try {
  run("initdb", "--no-locale", "-E", "UTF8", "-A", "trust", "-U", "postgres");
  run(
    "pg_ctl",
    "-l",
    join(dir, "server.log"),
    "-o",
    "-c listen_addresses='' -k " + dir,
    "start",
  );
  started = true;
  const db = await connect();
  db.exec = (sql) => db.query(sql);
  await migrateFixture(db);
  const a = await connect(),
    b = await connect();
  const count = async (client, when) =>
    (await client.query("select chief_private.deliver_coach($1) n", [when]))
      .rows[0].n;
  await closedBrowserSmoke(db, async (when) => {
    // Hold the winning transaction open until the other worker has scanned
    // the same due queue. A missing SKIP LOCKED will hit statement_timeout.
    await a.query("begin");
    try {
      assert.equal(await count(a, when), 1);
      assert.equal(await count(b, when), 0);
      await a.query("commit");
    } catch (e) {
      await a.query("rollback");
      throw e;
    }
    assert.equal(await count(b, when), 0);
    console.log(
      "Overlapping PostgreSQL workers delivered 1 + 0, retry delivered 0",
    );
  });
  // A revocation that has acquired the membership lock wins, even while
  // uncommitted. No worker may see a stale permission or block behind it.
  await db.exec("reset role");
  const account = await fixtureInbox(db);
  const { company, users, one, login, save, rows, command } = account;
  const invite = await one(
    "select invite_manager($1,'2@example.org') result",
    company,
  );
  await login(1);
  await one("select join_company('Fictional','',$1) result", invite);
  await save(company);
  await command(company, "reminder", "task", "schedule", approval);
  await a.query("begin");
  await a.query("set local role authenticated");
  await a.query("select set_config('request.jwt.claim.sub',$1,true)", [
    users[0].id,
  ]);
  await a.query("select change_access($1,$2,true)", [company, users[1].id]);
  assert.equal(await count(b, reminderAt), 0);
  await a.query("commit");
  assert.equal(await count(b, reminderAt), 0);
  await assert.rejects(rows(company), /unavailable/);
  console.log("Concurrent membership revocation prevented delivery");
} finally {
  await Promise.all(clients.map((c) => c.end()));
  if (started) run("pg_ctl", "-m", "fast", "stop");
  rmSync(dir, { recursive: true });
}
