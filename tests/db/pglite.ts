// Тестова база: справжній Postgres у WASM (PGlite) з емульованими ролями Supabase — та сама, що й у застосунку.
// Взято з демо курсу й спрощено під наші ролі:
// https://github.com/koldovsky/2026-quitcode-06-leave-portal-demo/blob/main/tests/d./pglite.ts (ADR 0002).
// Застосовує ті самі db/migrations/*.sql і db/seed.sql, що й job db-deploy у CI, без Docker.
// Межа емуляції: Auth, PostgREST і JWT — спрощені (auth.uid() читає request.jwt.claim.sub).
import { PGlite } from "@electric-sql/pglite";
import { demoUserId, demoUsers, migrate } from "@/lib/db/bootstrap";

export interface TestDb {
  db: PGlite;
  /** id користувачів за email із supabase/demo-users.json. */
  users: Record<string, string>;
  /** SQL від імені користувача (role authenticated, auth.uid() = id) в окремій транзакції. */
  asUser<T = Record<string, unknown>>(userId: string, sql: string, params?: unknown[]): Promise<T[]>;
  /** SQL від ролі authenticated без ідентичності (auth.uid() = null) — перевірка, що RLS вимагає користувача. */
  asAuthenticatedWithoutUid<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]>;
  /** SQL без входу (role anon, як запит лише з публічним ключем) в окремій транзакції. */
  asAnon<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]>;
  /** SQL в обхід RLS (як Dashboard / service_role) — для підготовки й перевірки результату. */
  asService<T = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<T[]>;
}

async function inTransaction<T>(db: PGlite, role: string, userId: string | null, sql: string, params: unknown[]) {
  await db.exec(`begin; set local role ${role};`);
  try {
    if (userId) await db.query("select set_config('request.jwt.claim.sub', $1, true)", [userId]);
    const result = await db.query<T>(sql, params);
    await db.exec("commit");
    return result.rows;
  } catch (error) {
    await db.exec("rollback").catch(() => {});
    throw error;
  }
}

export async function createTestDb(): Promise<TestDb> {
  // Та сама ініціалізація, що й у застосунку (src/lib/db/bootstrap.ts), але база лише в пам'яті.
  const db = new PGlite();
  await migrate(db, "test-password");
  const users: Record<string, string> = {};
  for (const [i, u] of demoUsers().entries()) users[u.email] = demoUserId(i);

  return {
    db,
    users,
    asUser: <T,>(userId: string, sql: string, params: unknown[] = []) =>
      inTransaction<T>(db, "authenticated", userId, sql, params),
    asAuthenticatedWithoutUid: <T,>(sql: string, params: unknown[] = []) =>
      inTransaction<T>(db, "authenticated", null, sql, params),
    asAnon: <T,>(sql: string, params: unknown[] = []) => inTransaction<T>(db, "anon", null, sql, params),
    asService: <T,>(sql: string, params: unknown[] = []) => inTransaction<T>(db, "service_role", null, sql, params),
  };
}

/** Шаблон «Tenant move-in» з міграції 20261019174350_run_launch.sql: 2 секції, 5 задач, 3 обов'язкові. */
export const TENANT_MOVE_IN = {
  id: "10000000-0000-0000-0000-000000000001",
  taskIds: [
    "30000000-0000-0000-0000-000000000111",
    "30000000-0000-0000-0000-000000000112",
    "30000000-0000-0000-0000-000000000113",
    "30000000-0000-0000-0000-000000000121",
    "30000000-0000-0000-0000-000000000122",
  ],
} as const;

/** Запуск так, як його робить server action: public.launch_run від імені користувача. */
export async function launch(
  t: TestDb,
  userId: string,
  caseName: string,
  assignees: Record<string, string> = {},
  templateId: string = TENANT_MOVE_IN.id,
): Promise<string> {
  const [row] = await t.asUser<{ id: string }>(userId, "select public.launch_run($1, $2, $3) as id", [
    templateId,
    caseName,
    assignees,
  ]);
  return row.id;
}

/** Збереження незбережених змін шаблону як нової версії — так, як це робить адміністратор у редакторі (ADR 0006). */
export async function publish(t: TestDb, adminId: string, templateId: string): Promise<number> {
  const [row] = await t.asUser<{ n: number }>(adminId, "select public.save_template_version($1) as n", [templateId]);
  return row.n;
}
export { AUTH_SHIM as SUPABASE_SHIM } from "@/lib/db/bootstrap";
