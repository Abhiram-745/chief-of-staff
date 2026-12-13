import { createRequire } from "node:module";
import { execFileSync } from "node:child_process";
import { mkdtempSync, rmSync } from "node:fs";
import { join, resolve } from "node:path";
import { migrateFixture } from "../tests/fixture.js";

export async function postgres(path, cron = false) {
  if (!path) throw Error("Pass the local test tools directory. See README.");
  const tools = resolve(path);
  const { Client, types } = createRequire(join(tools, "package.json"))("pg");
  types.setTypeParser(20, Number);
  const bin = join(
    tools,
    "node_modules/@embedded-postgres/linux-x64/native/bin",
  );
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
      "-c listen_addresses='' -k " +
        dir +
        (cron
          ? " -c shared_preload_libraries=pg_cron -c cron.use_background_workers=on -c cron.database_name=postgres"
          : ""),
      "start",
    );
    started = true;
    const db = await connect();
    db.exec = (sql) => db.query(sql);
    // Install the local test extension before migrating so the real migration
    // registers the same in-app inbox schedule as the London database.
    if (cron) await db.exec("create extension pg_cron");
    await migrateFixture(db);
    db.close = close;
    db.connectFixture = connect;
    // A separate transaction and connection for each emulated PostgREST request.
    db.transaction = async (fn) => {
      const c = await connect();
      c.exec = (sql) => c.query(sql);
      try {
        await c.query("begin");
        const response = await fn(c);
        await c.query("commit");
        return response;
      } catch (error) {
        await c.query("rollback");
        throw error;
      } finally {
        clients.splice(clients.indexOf(c), 1);
        await c.end();
      }
    };
    return db;
  } catch (error) {
    await close();
    throw error;
  }
  async function close() {
    await Promise.all(clients.map((c) => c.end()));
    if (started) run("pg_ctl", "-m", "fast", "stop");
    rmSync(dir, { recursive: true });
  }
}
