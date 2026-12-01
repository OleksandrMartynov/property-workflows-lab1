// База застосунку — один з двох драйверів за однаковим інтерфейсом (src/lib/db/driver.ts):
//   • DATABASE_URL задано → PostgreSQL (Лаб. 2: Azure Database for PostgreSQL Flexible Server, пул pg). Схему
//     готує окремий крок розгортання (db/migrate-cli.mjs) від імені адміністратора; застосунок підключається
//     роллю pw_app з мінімальними правами й міграцій сам не запускає.
//   • інакше → PGlite: Postgres у WASM у процесі застосунку (локальна розробка й тести, Лаб. 1). Ті самі SQL-міграції
//     (db/migrations) з RLS і функціями; дані — у теці PGLITE_DATA_DIR (типово .data/pglite), "memory://" — у пам'яті.
// Файл не імпортує "server-only": його використовують і тести (tests/db/*), і скрипти.
import { mkdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { PGlite, types } from "@electric-sql/pglite";
import { isInitialized, migrate } from "../../../db/migrate.mjs";
import { createPgDatabase, type DbKind, type SqlDb } from "./driver";

export { AUTH_SHIM, demoUserId, demoUsers, hashPassword, migrate, seedRuns } from "../../../db/migrate.mjs";
export type AppRole = "manager" | "admin" | "vendor";

/** Корінь проєкту: process.cwd() (next dev/start, node server.mjs, vitest запускаються з кореня). */
const root = () => process.env.APP_ROOT ?? process.cwd();

/**
 * PGlite повертає timestamptz як Date, numeric — як рядок, bigint — як BigInt. PostgREST (Supabase) віддавав JSON:
 * числа — числами, час — рядком ISO. Парсери нижче + normalizeRow у client.ts зберігають колишню форму даних.
 * Ті самі правила для pg — у driver.ts.
 */
const PARSERS = {
  [types.NUMERIC]: (value: string) => Number(value),
  [types.INT8]: (value: string) => Number(value),
  [types.DATE]: (value: string) => value,
};

/** Нова або наявна база PGlite у теці dataDir; міграції — лише для нової. */
export async function openDatabase(dataDir: string): Promise<PGlite> {
  if (!dataDir.includes("://")) mkdirSync(dirname(dataDir), { recursive: true });
  const db = new PGlite(dataDir, { parsers: PARSERS });
  await db.waitReady;
  if (!(await isInitialized(db))) await migrate(db);
  return db;
}

/** Який драйвер використовує процес: за наявністю DATABASE_URL. */
export const databaseKind = (): DbKind => (process.env.DATABASE_URL ? "postgres" : "pglite");

/** PostgreSQL: пул до сервера. Схема має бути готова (db/migrate-cli.mjs) — інакше чесна помилка на старті. */
async function openPostgres(url: string): Promise<SqlDb> {
  const db = createPgDatabase(url);
  if (!(await isInitialized(db))) {
    await db.end();
    throw new Error("database schema is missing: run `node db/migrate-cli.mjs` before starting the app");
  }
  return db;
}

type GlobalWithDb = typeof globalThis & { __pwDb?: Promise<SqlDb> };

/**
 * Одна база (пул) на процес. Next.js може завантажити цей модуль кілька разів (різні бандли сторінок і маршрутів),
 * тому екземпляр — на globalThis, а не в змінній модуля.
 */
export function getDatabase(): Promise<SqlDb> {
  const g = globalThis as GlobalWithDb;
  const url = process.env.DATABASE_URL;
  g.__pwDb ??= (url ? openPostgres(url) : openDatabase(process.env.PGLITE_DATA_DIR ?? join(/* turbopackIgnore: true */ root(), ".data", "pglite"))).catch(
    (error) => {
      g.__pwDb = undefined; // наступний запит спробує ще раз, а не отримає ту саму помилку назавжди
      throw error;
    },
  );
  return g.__pwDb;
}
