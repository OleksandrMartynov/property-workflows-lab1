// Міграції для керованого PostgreSQL (Лаб. 2: Azure Database for PostgreSQL Flexible Server) — окремий крок
// розгортання, від імені адміністратора сервера. Застосунок і Azure Functions потім підключаються власними
// логін-ролями з мінімальними правами (pw_app, pw_worker), які створює/оновлює цей самий крок.
//   DATABASE_ADMIN_URL=postgres://admin:***@<server>.postgres.database.azure.com:5432/property_workflows?sslmode=require \
//   APP_DB_PASSWORD=*** WORKER_DB_PASSWORD=*** node db/migrate-cli.mjs
// Ідемпотентно: повторний запуск застосовує лише нові файли з db/migrations (облік — pw_meta.schema_migrations).
import pg from "pg";
import { migratePostgres, seedRuns } from "./migrate.mjs";

const url = process.env.DATABASE_ADMIN_URL ?? process.env.DATABASE_URL;
if (!url) {
  console.error("DATABASE_ADMIN_URL is required");
  process.exit(2);
}

const parsed = new URL(url);
const tls = parsed.searchParams.get("sslmode") === "require" || parsed.hostname.endsWith(".postgres.database.azure.com");
parsed.searchParams.delete("sslmode");
const pool = new pg.Pool({ connectionString: parsed.toString(), max: 2, ssl: tls ? { rejectUnauthorized: true } : undefined, application_name: "pw-migrate" });

// Той самий контракт, що й SqlDb у src/lib/db/driver.ts: query / exec / transaction (+ withConnection).
const toParam = (v) => (v !== null && typeof v === "object" && !(v instanceof Date) ? JSON.stringify(v) : v);
const wrap = (client) => ({
  query: async (sql, params = []) => ({ rows: (await client.query(sql, params.map(toParam))).rows }),
  exec: (sql) => client.query(sql),
});
const db = {
  ...wrap(pool),
  async transaction(fn) {
    const client = await pool.connect();
    try {
      await client.query("begin");
      const result = await fn(wrap(client));
      await client.query("commit");
      return result;
    } catch (error) {
      await client.query("rollback").catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  },
  async withConnection(fn) {
    const client = await pool.connect();
    try {
      return await fn(wrap(client));
    } finally {
      client.release();
    }
  },
};

const log = (event, fields = {}) => console.log(JSON.stringify({ event, ts: new Date().toISOString(), ...fields }));

try {
  const started = Date.now();
  const result = await migratePostgres(db, {
    appPassword: process.env.APP_DB_PASSWORD,
    workerPassword: process.env.WORKER_DB_PASSWORD,
    log: (msg) => log("db.migrate.step", { step: msg }),
  });
  const runs = Number(process.env.SEED_RUNS ?? 0);
  if (result.seeded && runs > 0) await seedRuns(db, runs);
  log("db.migrate.done", { applied: result.applied.length, seeded: result.seeded, seedRuns: result.seeded ? runs : 0, ms: Date.now() - started });
} catch (error) {
  log("db.migrate.failed", { code: error?.code ?? error?.name ?? "unknown" });
  console.error(error);
  process.exitCode = 1;
} finally {
  await pool.end();
}
