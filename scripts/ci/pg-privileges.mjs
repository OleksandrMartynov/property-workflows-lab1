// Перевірка принципу мінімальних прав на справжньому PostgreSQL (Лаб. 2; CI, сервіс postgres:16).
// Після db/migrate-cli.mjs: логін-ролі pw_app (вебзастосунок) і pw_worker (Azure Functions) мають лише те,
// що потрібно, і лише після явного SET LOCAL ROLE (членство WITH INHERIT FALSE).
//   PG_HOST=localhost APP_DB_PASSWORD=… WORKER_DB_PASSWORD=… node scripts/ci/pg-privileges.mjs
import pg from "pg";

const host = process.env.PG_HOST ?? "localhost";
const db = process.env.PG_DATABASE ?? "property_workflows";
const connect = async (user, password) => {
  const client = new pg.Client({ host, port: 5432, database: db, user, password });
  await client.connect();
  return client;
};

let failed = 0;
async function check(name, fn) {
  try {
    await fn();
    console.log(`ok   ${name}`);
  } catch (error) {
    failed++;
    console.log(`FAIL ${name}: ${error.message}`);
  }
}
const denied = async (client, sql, params = []) => {
  try {
    await client.query("savepoint s");
    await client.query(sql, params);
  } catch (error) {
    await client.query("rollback to savepoint s");
    if (error.code === "42501") return; // insufficient_privilege
    throw new Error(`expected permission denied, got ${error.code}`);
  }
  throw new Error("expected permission denied, query succeeded");
};

const app = await connect("pw_app", process.env.APP_DB_PASSWORD);
const worker = await connect("pw_worker", process.env.WORKER_DB_PASSWORD);
await app.query("begin");
await worker.query("begin");

await check("pw_app без SET ROLE не читає auth.users (паролі)", () => denied(app, "select * from auth.users"));
await check("pw_app без SET ROLE не читає public.runs", () => denied(app, "select * from public.runs"));
await check("pw_app не може стати service_role (BYPASSRLS)", () => denied(app, "set local role service_role"));
await check("pw_app → authenticated без auth.uid(): RLS не віддає жодного запуску", async () => {
  await app.query("set local role authenticated");
  const { rows } = await app.query("select count(*)::int as n from public.runs");
  if (rows[0].n !== 0) throw new Error(`visible runs: ${rows[0].n}`);
  await app.query("reset role");
});
await check("pw_app → authenticated менеджера: бачить лише свої запуски", async () => {
  await app.query("set local role authenticated");
  await app.query("select set_config('request.jwt.claim.sub', 'a0000000-0000-0000-0000-000000000002', true)");
  const { rows } = await app.query("select count(*)::int as n, count(*) filter (where run_manager_id <> 'a0000000-0000-0000-0000-000000000002')::int as foreign from public.runs");
  if (rows[0].n === 0 || rows[0].foreign !== 0) throw new Error(JSON.stringify(rows[0]));
  await app.query("reset role");
});

await check("pw_app → authenticated менеджера: може запросити фоновий розбір документа свого запуску", async () => {
  await app.query("set local role authenticated");
  await app.query("select set_config('request.jwt.claim.sub', 'a0000000-0000-0000-0000-000000000002', true)");
  const { rows: runs } = await app.query("select id from public.runs where run_manager_id = 'a0000000-0000-0000-0000-000000000002' limit 1");
  const { rows } = await app.query("select public.request_document_draft($1) as id", [runs[0].id]);
  if (!rows[0].id) throw new Error("no draft id");
  await app.query("reset role");
});

await check("pw_worker без SET ROLE не читає document_drafts", () => denied(worker, "select * from public.document_drafts"));
await check("pw_worker → document_worker не читає таблиць напряму", async () => {
  await worker.query("set local role document_worker");
  await denied(worker, "select * from public.document_drafts");
  await denied(worker, "select * from public.runs");
  await worker.query("reset role");
});
await check("pw_worker → document_worker може лише функції обробника", async () => {
  await worker.query("set local role document_worker");
  const { rows } = await worker.query("select public.complete_document_draft(gen_random_uuid(), 'ready', '{}'::jsonb, 'm') as ok");
  if (rows[0].ok !== false) throw new Error("unknown draft must not be updated");
  await worker.query("select public.purge_document_drafts()");
  await denied(worker, "select public.request_document_draft(gen_random_uuid())");
  await worker.query("reset role");
});
await check("pw_worker не може стати authenticated", () => denied(worker, "set local role authenticated"));

await app.query("rollback");
await worker.query("rollback");
await app.end();
await worker.end();
if (failed) {
  console.log(`${failed} check(s) failed`);
  process.exit(1);
}
console.log("least-privilege checks passed");
