// Optional independent PostgreSQL concurrency test. Accepts a directory of
// test tools, never a connection string. Only a new private Unix socket is used.
import assert from "node:assert/strict";
import { postgres } from "./postgres-fixture.mjs";
import { fixtureInbox, approval, reminderAt } from "../tests/inbox-fixture.js";
import { closedBrowserSmoke } from "./inbox-smoke.mjs";

const db = await postgres(process.argv[2]);
const connect = db.connectFixture;
try {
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
  await db.close();
}
