// Локальна база замість Supabase: справжній Postgres у WASM (PGlite), що живе в процесі застосунку.
// Ті самі SQL-міграції (db/migrations) з RLS і функціями — бізнес-логіка лишається в базі, як і була, але без хмари,
// Docker чи окремого сервера. Дані — у теці PGLITE_DATA_DIR (типово .data/pglite); "memory://" — лише в пам'яті.
// Файл не імпортує "server-only": його використовують і тести (tests/db/*), і скрипти.
import { mkdirSync, readFileSync, readdirSync } from "node:fs";
import { dirname, join } from "node:path";
import { randomBytes, scryptSync } from "node:crypto";
import { PGlite, types } from "@electric-sql/pglite";

export type AppRole = "manager" | "admin" | "vendor";
interface DemoUser {
  email: string;
  full_name: string;
  role: AppRole;
}

/**
 * Емуляція того, що в Supabase було до наших міграцій: ролі Postgres, схема auth і auth.uid().
 * auth.uid() читає request.jwt.claim.sub — його ставить src/lib/db/client.ts на кожен запит користувача.
 * password_hash — локальна автентифікація (scrypt) замість Supabase Auth.
 */
export const AUTH_SHIM = `
  create role anon nologin;
  create role authenticated nologin;
  create role service_role nologin bypassrls;
  create role supabase_auth_admin nologin;
  create schema auth;
  create table auth.users (id uuid primary key, email text unique, password_hash text, raw_user_meta_data jsonb);
  create function auth.uid() returns uuid language sql stable as
    $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  grant usage on schema auth to anon, authenticated, service_role, supabase_auth_admin;
  grant execute on function auth.uid() to anon, authenticated, service_role;
  grant select, insert, delete on auth.users to supabase_auth_admin;
  grant usage on schema public to anon, authenticated, service_role;
`;

/** Корінь проєкту: process.cwd() (next dev/start, node server.mjs, vitest запускаються з кореня). */
const root = () => process.env.APP_ROOT ?? process.cwd();
const read = (...parts: string[]) => readFileSync(join(/* turbopackIgnore: true */ root(), ...parts), "utf8");

/** Детерміновані id демо-користувачів: однакові між перезапусками й у тестах. */
export const demoUserId = (index: number) => `a0000000-0000-0000-0000-${String(index + 1).padStart(12, "0")}`;

export function hashPassword(password: string): string {
  const salt = randomBytes(16).toString("hex");
  return `scrypt:${salt}:${scryptSync(password, salt, 32).toString("hex")}`;
}

export function demoUsers(): DemoUser[] {
  return JSON.parse(read("db", "demo-users.json")) as DemoUser[];
}

/**
 * PGlite повертає timestamptz як Date, numeric — як рядок, bigint — як BigInt. PostgREST (Supabase) віддавав JSON:
 * числа — числами, час — рядком ISO. Парсери нижче + normalizeRow у client.ts зберігають колишню форму даних.
 */
const PARSERS = {
  [types.NUMERIC]: (value: string) => Number(value),
  [types.INT8]: (value: string) => Number(value),
  [types.DATE]: (value: string) => value,
};

async function isInitialized(db: PGlite): Promise<boolean> {
  const { rows } = await db.query<{ ok: boolean }>("select to_regclass('public.profiles') is not null as ok");
  return rows[0]?.ok === true;
}

/** Схема, міграції, сид і демо-користувачі — один раз для нової бази. */
export async function migrate(db: PGlite, password = process.env.DEMO_USER_PASSWORD ?? "demo1234"): Promise<void> {
  await db.exec(AUTH_SHIM);
  const migrations = readdirSync(join(/* turbopackIgnore: true */ root(), "db", "migrations"))
    .filter((f) => f.endsWith(".sql"))
    // Порядок міграцій — за часовою міткою в імені, побайтово (не за локаллю).
    .sort((a, b) => Number(a > b) - Number(a < b));
  for (const file of migrations) await db.exec(read("db", "migrations", file));
  await db.exec(read("db", "seed.sql"));

  // Як колись scripts/create-demo-users.mjs: користувач auth → тригер створює профіль → service_role ставить роль.
  const users = demoUsers();
  await db.exec("begin; set local role supabase_auth_admin;");
  for (const [i, u] of users.entries()) {
    await db.query("insert into auth.users (id, email, password_hash, raw_user_meta_data) values ($1, $2, $3, $4)", [
      demoUserId(i),
      u.email,
      hashPassword(password),
      { full_name: u.full_name },
    ]);
  }
  await db.exec("commit; begin; set local role service_role;");
  for (const [i, u] of users.entries()) {
    await db.query("update public.profiles set role = $2 where id = $1", [demoUserId(i), u.role]);
  }
  await db.exec("commit");

  const runs = Number(process.env.SEED_RUNS ?? 0);
  if (runs > 0) await seedRuns(db, runs);
}

/**
 * Дані для аналізу продуктивності (SEED_RUNS=N): N запусків шаблону «Tenant move-in» від менеджерів A і B —
 * тією ж функцією launch_run, що й сторінка запуску, тож RLS і перевірки ті самі. Частина задач — виконана.
 */
export async function seedRuns(db: PGlite, count: number): Promise<void> {
  const managers = [demoUserId(1), demoUserId(2)];
  for (let i = 0; i < count; i++) {
    const manager = managers[i % managers.length];
    await db.transaction(async (tx) => {
      await tx.exec("set local role authenticated");
      await tx.query("select set_config('request.jwt.claim.sub', $1, true)", [manager]);
      const { rows } = await tx.query<{ id: string }>("select public.launch_run($1, $2, '{}'::jsonb) as id", [
        "10000000-0000-0000-0000-000000000001",
        `Apartment ${100 + i}, move-in`,
      ]);
      if (i % 3 === 0) {
        const { rows: tasks } = await tx.query<{ id: string }>(
          "select id from public.run_tasks where run_id = $1 and not required order by section_position, position limit 1",
          [rows[0].id],
        );
        for (const t of tasks) await tx.query("select * from public.complete_task($1)", [t.id]);
      }
    });
  }
}

/** Нова або наявна база в теці dataDir; міграції — лише для нової. */
export async function openDatabase(dataDir: string): Promise<PGlite> {
  if (!dataDir.includes("://")) mkdirSync(dirname(dataDir), { recursive: true });
  const db = new PGlite(dataDir, { parsers: PARSERS });
  await db.waitReady;
  if (!(await isInitialized(db))) await migrate(db);
  return db;
}

type GlobalWithDb = typeof globalThis & { __pwDb?: Promise<PGlite> };

/**
 * Одна база на процес. Next.js може завантажити цей модуль кілька разів (різні бандли сторінок і маршрутів),
 * тому екземпляр — на globalThis, а не в змінній модуля.
 */
export function getDatabase(): Promise<PGlite> {
  const g = globalThis as GlobalWithDb;
  g.__pwDb ??= openDatabase(process.env.PGLITE_DATA_DIR ?? join(/* turbopackIgnore: true */ root(), ".data", "pglite")).catch((error) => {
    g.__pwDb = undefined; // наступний запит спробує ще раз, а не отримає ту саму помилку назавжди
    throw error;
  });
  return g.__pwDb;
}
