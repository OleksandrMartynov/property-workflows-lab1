// Лаб. 2: драйвер PostgreSQL (src/lib/db/driver.ts) без сервера — пул pg замінено фейком, що записує команди.
// Перевіряємо контракт, на який спирається застосунок: транзакція (begin/commit/rollback, з'єднання повертається
// в пул), параметри jsonb як у PGlite, типи як у PostgREST, TLS для Azure. Справжній сервер — job postgres у CI.
import pg from "pg";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createPgDatabase, PgDatabase } from "@/lib/db/driver";
import { databaseKind, getDatabase } from "@/lib/db/bootstrap";

type Parser = (value: string) => unknown;
type Call = { text: string; values?: unknown[]; types?: { getTypeParser: (oid: number, format?: string) => Parser } };

function fakePool(fail?: (text: string) => boolean) {
  const calls: Call[] = [];
  let released = 0;
  const run = async (q: string | Call) => {
    const call: Call = typeof q === "string" ? { text: q } : { text: q.text, values: q.values, types: q.types };
    calls.push(call);
    if (fail?.(call.text)) throw Object.assign(new Error("boom"), { code: "XX000" });
    return { rows: [{ ok: true }] };
  };
  const client = { query: run, release: () => void released++ };
  const pool = { query: run, connect: async () => client, on: () => pool, end: async () => {} };
  return { pool: pool as unknown as pg.Pool, calls, released: () => released };
}

describe("PgDatabase", () => {
  it("transaction: begin → запити → commit, з'єднання повертається в пул", async () => {
    const { pool, calls, released } = fakePool();
    const db = new PgDatabase(pool);
    const rows = await db.transaction(async (tx) => {
      await tx.exec("set local role authenticated");
      return (await tx.query("select $1::uuid", ["a0000000-0000-0000-0000-000000000002"])).rows;
    });
    expect(rows).toEqual([{ ok: true }]);
    expect(calls.map((c) => c.text)).toEqual(["begin", "set local role authenticated", "select $1::uuid", "commit"]);
    expect(released()).toBe(1);
  });

  it("помилка в транзакції — rollback і з'єднання все одно повертається", async () => {
    const { pool, calls, released } = fakePool((t) => t.startsWith("insert"));
    const db = new PgDatabase(pool);
    await expect(db.transaction((tx) => tx.query("insert into x values (1)"))).rejects.toThrow("boom");
    expect(calls.map((c) => c.text)).toEqual(["begin", "insert into x values (1)", "rollback"]);
    expect(released()).toBe(1);
  });

  it("об'єкти й масиви в параметрах — JSON (jsonb), як у PGlite; дата й null — як є", async () => {
    const { pool, calls } = fakePool();
    const date = new Date("2026-11-30T00:00:00Z");
    await new PgDatabase(pool).query("select $1, $2, $3, $4", [{ full_name: "A" }, [1, 2], date, null]);
    expect(calls[0].values).toEqual(['{"full_name":"A"}', "[1,2]", date, null]);
  });

  it("withConnection — одне з'єднання на весь виклик (advisory lock міграцій)", async () => {
    const { pool, calls, released } = fakePool();
    await new PgDatabase(pool).withConnection(async (tx) => {
      await tx.query("select pg_advisory_lock(1)");
      await tx.query("select pg_advisory_unlock(1)");
    });
    expect(calls).toHaveLength(2);
    expect(released()).toBe(1);
  });
});

describe("createPgDatabase", () => {
  it("Azure (*.postgres.database.azure.com) — TLS із перевіркою сертифіката; sslmode у рядку не передаємо в pg", async () => {
    const db = createPgDatabase("postgres://pw_app:secret@psql-x.postgres.database.azure.com:5432/property_workflows?sslmode=require", { max: 3 });
    const options = (db.pool as unknown as { options: { ssl: unknown; max: number; connectionString: string } }).options;
    expect(options.ssl).toEqual({ rejectUnauthorized: true });
    expect(options.max).toBe(3);
    expect(options.connectionString).not.toContain("sslmode");
    await db.end();
  });

  it("локальний сервер без sslmode — без TLS", async () => {
    const db = createPgDatabase("postgres://u:p@localhost:5432/db");
    expect((db.pool as unknown as { options: { ssl: unknown } }).options.ssl).toBeUndefined();
    await db.end();
  });

  it("парсери типів: numeric/bigint — числа, date — рядок (як у PGlite і PostgREST), решта — стандартні pg", async () => {
    const { pool, calls } = fakePool();
    await new PgDatabase(pool).query("select 1");
    const parse = (oid: number, raw: string) => calls[0].types?.getTypeParser(oid, "text")(raw);
    expect(parse(1700, "12.50")).toBe(12.5);
    expect(parse(20, "42")).toBe(42);
    expect(parse(1082, "2026-11-30")).toBe("2026-11-30");
    expect(parse(16, "t")).toBe(true);
  });
});

describe("bootstrap: вибір бази", () => {
  let saved: string | undefined;
  beforeEach(() => {
    saved = process.env.DATABASE_URL;
  });
  afterEach(() => {
    process.env.DATABASE_URL = saved;
    if (saved === undefined) delete process.env.DATABASE_URL;
  });

  it("DATABASE_URL задано — PostgreSQL; ні — PGlite", () => {
    process.env.DATABASE_URL = "postgres://u:p@localhost/db";
    expect(databaseKind()).toBe("postgres");
    delete process.env.DATABASE_URL;
    expect(databaseKind()).toBe("pglite");
  });

  it("недоступний PostgreSQL — getDatabase відхиляється й наступний виклик пробує знову", async () => {
    process.env.DATABASE_URL = "postgres://u:p@127.0.0.1:1/db";
    await expect(getDatabase()).rejects.toThrow("ECONNREFUSED");
    // Кеш скинуто: інакше застосунок назавжди лишився б з тією самою помилкою.
    expect((globalThis as { __pwDb?: unknown }).__pwDb).toBeUndefined();
  });
});
