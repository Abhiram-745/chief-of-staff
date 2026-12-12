import test from "node:test";
import assert from "node:assert/strict";
import { fixtureDatabase } from "./fixture.js";
import {
  fixtureInbox,
  prep,
  approval,
  briefAt,
  reminderAt,
  snapshot,
} from "./inbox-fixture.js";

test("private PostgreSQL coach schedules and delivery boundaries", async (t) => {
  const db = await fixtureDatabase();
  try {
    const { company, users, login, create, save, rows, command, tick, one } =
      await fixtureInbox(db);
    const schedule = (
      target,
      kind = "brief",
      details = kind === "brief" ? prep : approval,
    ) =>
      command(
        target,
        kind,
        kind === "brief" ? "next" : "task",
        "schedule",
        details,
      );
    const action = (target, op) => command(target, "reminder", "task", op);
    const fresh = async () => {
      const c = await create();
      await save(c);
      return c;
    };
    await t.test(
      "no implicit delivery, no unverified schedule, no worker privilege",
      async () => {
        assert.equal(await tick(reminderAt), 0);
        assert.deepEqual(await rows(company), []);
        for (const args of [
          { confirmed: false },
          { confirmed: null },
          { revision: 2 },
          { question: "Not a question" },
          { zone: "Unknown/Zone" },
          { notes: "omit" },
        ]) {
          await assert.rejects(
            schedule(company, "brief", { ...prep, ...args }),
          );
        }
        await assert.rejects(
          schedule(company, "reminder", { ...approval, time: "25:61" }),
        );
        await assert.rejects(
          schedule(company, "reminder", { ...approval, text: "Other action" }),
        );
        await assert.rejects(
          command(company, "brief", "absent", "schedule", prep),
        );
        await assert.rejects(
          one("select chief_private.deliver_coach() result"),
          /permission denied/,
        );
        await assert.rejects(
          db.query("select * from chief_private.coach_deliveries"),
          /permission denied/,
        );
        await db.exec("set role anon");
        await assert.rejects(rows(company), /permission denied/);
        await assert.rejects(schedule(company), /permission denied/);
        await login(0);
        assert.deepEqual(await rows(company), []);
      },
    );
    await t.test(
      "one confirmed projection and one question without raw notes, rollback and retry",
      async () => {
        await schedule(company);
        await schedule(company);
        await schedule(company, "reminder");
        assert.equal(await tick("2042-05-04T09:29:59Z"), 0);
        assert.equal(
          (await rows(company)).filter((r) => r.delivered).length,
          0,
        );
        await db.exec("begin");
        assert.equal(await tick(briefAt), 1);
        await db.exec("rollback");
        assert.equal(await tick(briefAt), 1);
        assert.equal(await tick(briefAt), 0);
        const inbox = await rows(company);
        assert.equal(inbox.length, 2);
        assert.equal(inbox[0].status, "delivered");
        assert.match(inbox[0].message, /final copy/);
        assert.equal(inbox[0].inputs.question, prep.question);
        assert.doesNotMatch(JSON.stringify(inbox), /Private unselected/);
        await command(company, "brief", "next", "read");
        assert.ok((await rows(company))[0].opened);
        await action(company, "pause");
        assert.equal(await tick(reminderAt), 0);
        await action(company, "resume");
        assert.equal(await tick(reminderAt), 1);
        assert.equal(await tick(reminderAt), 0);
        assert.equal((await rows(company))[0].inputs.owner, "Me");
        assert.equal((await rows(company))[0].message, snapshot.tasks[0].text);
      },
    );
    await t.test(
      "same source IDs remain private per manager and per company, including against company owners",
      async () => {
        const other = await fresh();
        await schedule(other, "brief", {
          ...prep,
          commitment: "Other workspace",
        });
        assert.equal(await tick(briefAt), 1);
        assert.doesNotMatch(
          JSON.stringify(await rows(company)),
          /Other workspace/,
        );
        const code = await one(
          "select invite_manager($1,'2@example.org') result",
          company,
        );
        await login(1);
        await assert.rejects(rows(other), /unavailable/);
        await assert.rejects(schedule(other), /unavailable/);
        await one("select join_company('Taylor','',$1) result", code);
        assert.deepEqual(await rows(company), []);
        await assert.rejects(action(company, "cancel"));
        await save(company);
        await schedule(company, "brief", {
          ...prep,
          commitment: "Second manager agreement",
        });
        await schedule(company, "reminder");
        await login(0);
        assert.doesNotMatch(
          JSON.stringify(await rows(company)),
          /Second manager/,
        );
        const access = (paused) =>
          one(
            "select change_access($1,$2,$3) result",
            company,
            users[1].id,
            paused,
          );
        assert.equal(await access(true), true);
        await login(1);
        await assert.rejects(rows(company), /unavailable/);
        await assert.rejects(action(company, "resume"), /unavailable/);
        assert.equal(await tick(briefAt), 0);
        await login(0);
        await access(false);
        assert.equal(await tick(reminderAt), 0);
        await login(1);
        assert.deepEqual(
          (await rows(company)).map((r) => r.status),
          ["cancelled", "cancelled"],
        );
        await login(0);
      },
    );
    await t.test(
      "cancellation, completion, carry-forward and stale briefs cannot deliver",
      async () => {
        for (const mode of [
          "cancel",
          "complete",
          "carry",
          "edit",
          "finish",
          "remove",
        ]) {
          const target = await fresh();
          const brief = mode === "finish" || mode === "remove";
          await schedule(target, brief ? "brief" : "reminder");
          if (mode === "cancel") {
            await action(target, "cancel");
            await action(target, "cancel");
            await assert.rejects(action(target, "resume"));
            await assert.rejects(schedule(target, "reminder"));
          } else {
            const data = structuredClone(snapshot);
            if (mode === "complete") {
              await action(target, "pause");
              data.tasks[0].done = true;
            }
            if (mode === "carry") data.tasks[0].date = "2042-05-06";
            if (mode === "edit") data.tasks[0].owner = "Report";
            if (mode === "finish")
              data.meetings[0] = { ...data.meetings[1], id: "next" };
            if (mode === "remove") data.meetings.shift();
            await save(target, data, 1);
            await save(target, snapshot, 2);
          }
          assert.equal(await tick(brief ? briefAt : reminderAt), 0);
          assert.ok(
            ["cancelled", "completed"].includes((await rows(target))[0].status),
          );
        }
        const expired = await fresh();
        await schedule(expired);
        assert.equal(await tick("2042-05-04T10:00:00Z"), 0);
        assert.equal((await rows(expired))[0].status, "expired");
      },
    );
    await t.test("time zones, member deletion, expired sessions", async () => {
      const target = await fresh();
      await schedule(target, "reminder", {
        ...approval,
        zone: "Europe/London",
      });
      assert.equal(
        Date.parse((await rows(target))[0].due),
        Date.parse("2042-05-05T13:00Z"),
      );
      await db.exec("reset role");
      await db.query("delete from manager_spaces where company_id=$1", [
        target,
      ]);
      assert.equal(
        await one(
          "select count(*)::int result from chief_private.coach_deliveries where company_id=$1",
          target,
        ),
        0,
      );
      await db.exec(
        "update auth.sessions set not_after=now();set role authenticated",
      );
      await assert.rejects(rows(company), /Session verification/);
      await assert.rejects(schedule(company), /Session verification/);
    });
  } finally {
    await db.close();
  }
});
