// Лаб. 2: чернетки фонового розбору документа (міграції 20261130100000, 20261130120000) на справжньому Postgres
// (PGlite) зі справжніми ролями: authenticated (вебзастосунок) і document_worker (Azure Functions).
// Тест, який зловив би «permission denied for function request_document_draft» до розгортання.
import { beforeAll, describe, expect, it } from "vitest";
import { createTestDb, launch, type TestDb } from "./pglite";

let t: TestDb;
let MANAGER_A: string, MANAGER_B: string, VENDOR_V: string;
let RUN_A: string;

beforeAll(async () => {
  t = await createTestDb();
  MANAGER_A = t.users["manager.a@example.test"];
  MANAGER_B = t.users["manager.b@example.test"];
  VENDOR_V = t.users["vendor.v@example.test"];
  RUN_A = await launch(t, MANAGER_A, "Flat 12, leak");
}, 60_000);

const errorOf = (p: Promise<unknown>) =>
  p.then(
    () => "",
    (e: Error) => e.message,
  );

/** SQL від ролі обробника (Azure Function) в окремій транзакції. */
async function asWorker<T = Record<string, unknown>>(sql: string, params: unknown[] = []): Promise<T[]> {
  await t.db.exec("begin; set local role document_worker;");
  try {
    const { rows } = await t.db.query<T>(sql, params);
    await t.db.exec("commit");
    return rows;
  } catch (error) {
    await t.db.exec("rollback");
    throw error;
  }
}

const request = (userId: string, runId: string) =>
  t.asUser<{ id: string }>(userId, "select public.request_document_draft($1) as id", [runId]).then((rows) => rows[0].id);

describe("request_document_draft (вебзастосунок, роль authenticated)", () => {
  it("менеджер запуску створює чернетку в стані pending", async () => {
    const id = await request(MANAGER_A, RUN_A);
    const [draft] = await t.asUser<{ status: string; requested_by: string }>(MANAGER_A, "select status, requested_by from public.document_drafts where id = $1", [id]);
    expect(draft).toEqual({ status: "pending", requested_by: MANAGER_A });
  });

  it("чужий менеджер і підрядник — відмова (ті самі права, що й для документа запуску)", async () => {
    expect(await errorOf(request(MANAGER_B, RUN_A))).not.toBe("");
    expect(await errorOf(request(VENDOR_V, RUN_A))).not.toBe("");
  });

  it("чернетку бачить лише той, хто її запросив; прямого запису в таблицю немає", async () => {
    const id = await request(MANAGER_A, RUN_A);
    expect(await t.asUser(MANAGER_B, "select id from public.document_drafts where id = $1", [id])).toEqual([]);
    expect(await errorOf(t.asUser(MANAGER_A, "update public.document_drafts set status = 'ready' where id = $1", [id]))).toContain("permission denied");
    expect(await errorOf(t.asUser(MANAGER_A, "select public.complete_document_draft($1, 'ready', '{}'::jsonb, 'm')", [id]))).toContain("permission denied");
  });
});

describe("complete_document_draft / purge (Azure Function, роль document_worker)", () => {
  it("записує результат лише в pending; повторна доставка нічого не змінює", async () => {
    const id = await request(MANAGER_A, RUN_A);
    const draft = { status: "ok", kind: "request", category: "plumbing" };
    expect(await asWorker("select public.complete_document_draft($1, 'ready', $2, 'local/stub-parser') as ok", [id, draft])).toEqual([{ ok: true }]);
    expect(await asWorker("select public.complete_document_draft($1, 'refused', null, 'x') as ok", [id])).toEqual([{ ok: false }]);
    const [row] = await t.asUser<{ status: string; model: string }>(MANAGER_A, "select status, model from public.document_drafts where id = $1", [id]);
    expect(row).toEqual({ status: "ready", model: "local/stub-parser" });
  });

  it("обробник не читає таблиць напряму й не створює чернеток", async () => {
    expect(await errorOf(asWorker("select * from public.document_drafts"))).toContain("permission denied");
    expect(await errorOf(asWorker("select public.request_document_draft($1)", [RUN_A]))).toContain("permission denied");
  });

  it("purge прибирає чернетки, старші за поріг (не менше 10 хвилин)", async () => {
    const id = await request(MANAGER_A, RUN_A);
    await t.asService("update public.document_drafts set created_at = now() - interval '2 days' where id = $1", [id]);
    const [{ n }] = await asWorker<{ n: number }>("select public.purge_document_drafts() as n");
    expect(n).toBeGreaterThanOrEqual(1);
    expect(await t.asUser(MANAGER_A, "select id from public.document_drafts where id = $1", [id])).toEqual([]);
  });

  it("stale_runs — лише обробнику", async () => {
    expect(await asWorker("select * from public.stale_runs(1)")).toBeInstanceOf(Array);
    expect(await errorOf(t.asUser(MANAGER_A, "select * from public.stale_runs(1)"))).toContain("permission denied");
  });
});
