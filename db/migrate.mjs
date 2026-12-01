// Міграції, сид і демо-користувачі — спільно для обох драйверів бази (Лаб. 2):
//   • PGlite (локально, тести): нова база в пам'яті чи в теці — увесь набір один раз;
//   • PostgreSQL (Azure Database for PostgreSQL Flexible Server): ідемпотентно, лише нові міграції
//     (облік у pw_meta.schema_migrations), під advisory lock — щоб два процеси не мігрували одночасно.
// Plain JS (JSDoc), а не TypeScript: модуль імпортує і застосунок (src/lib/db/bootstrap.ts), і CLI db/migrate-cli.mjs,
// який запускається в Docker-образі без компіляції TypeScript.
import { randomBytes, scryptSync } from "node:crypto";
import { readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";

/** @typedef {{ query: (sql: string, params?: unknown[]) => Promise<{ rows: any[] }>, exec: (sql: string) => Promise<unknown> }} SqlTx */
/** @typedef {SqlTx & { transaction: <R>(fn: (tx: SqlTx) => Promise<R>) => Promise<R> }} SqlDb */

/** Корінь проєкту: process.cwd() (next dev/start, node server.mjs, vitest, CLI запускаються з кореня). */
const root = () => process.env.APP_ROOT ?? process.cwd();
const read = (...parts) => readFileSync(join(/* turbopackIgnore: true */ root(), ...parts), "utf8");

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

/**
 * Те саме для керованого PostgreSQL: ідемпотентно і без прав суперкористувача. Адміністратор сервера Azure має
 * CREATEROLE, але не SUPERUSER, тож: (1) BYPASSRLS для service_role — лише якщо дозволено (інакше роль без нього:
 * у хмарі сид виконує власник таблиць, а він RLS і так обходить); (2) членство адміністратора в ролях — щоб
 * міграції й сид могли робити SET ROLE.
 */
const AUTH_SHIM_POSTGRES = `
  do $$
  begin
    if not exists (select 1 from pg_roles where rolname = 'anon') then create role anon nologin; end if;
    if not exists (select 1 from pg_roles where rolname = 'authenticated') then create role authenticated nologin; end if;
    if not exists (select 1 from pg_roles where rolname = 'supabase_auth_admin') then create role supabase_auth_admin nologin; end if;
    if not exists (select 1 from pg_roles where rolname = 'service_role') then
      begin
        create role service_role nologin bypassrls;
      exception when insufficient_privilege then
        create role service_role nologin;
      end;
    end if;
  end
  $$;
  grant anon, authenticated, service_role, supabase_auth_admin to current_user;
  create schema if not exists auth;
  create table if not exists auth.users (id uuid primary key, email text unique, password_hash text, raw_user_meta_data jsonb);
  create or replace function auth.uid() returns uuid language sql stable as
    $$ select nullif(current_setting('request.jwt.claim.sub', true), '')::uuid $$;
  grant usage on schema auth to anon, authenticated, service_role, supabase_auth_admin;
  grant execute on function auth.uid() to anon, authenticated, service_role;
  grant select, insert, delete on auth.users to supabase_auth_admin;
  grant usage on schema public to anon, authenticated, service_role;
  create schema if not exists pw_meta;
  create table if not exists pw_meta.schema_migrations (version text primary key, applied_at timestamptz not null default now());
`;

/** Запис в обліку міграцій, що позначає виконаний сид (db/seed.sql + демо-користувачі). */
const SEED_MARK = "~seed";

/** Детерміновані id демо-користувачів: однакові між перезапусками й у тестах. */
export const demoUserId = (index) => `a0000000-0000-0000-0000-${String(index + 1).padStart(12, "0")}`;

/** @param {string} password */
export function hashPassword(password) {
  const salt = randomBytes(16).toString("hex");
  return `scrypt:${salt}:${scryptSync(password, salt, 32).toString("hex")}`;
}

/** @returns {{ email: string, full_name: string, role: "manager" | "admin" | "vendor" }[]} */
export function demoUsers() {
  return JSON.parse(read("db", "demo-users.json"));
}

/** Файли міграцій за часовою міткою в імені, побайтово (не за локаллю). */
export function migrationFiles() {
  return readdirSync(join(/* turbopackIgnore: true */ root(), "db", "migrations"))
    .filter((f) => f.endsWith(".sql"))
    .sort((a, b) => Number(a > b) - Number(a < b));
}

/** @param {SqlTx} db */
export async function isInitialized(db) {
  const { rows } = await db.query("select to_regclass('public.profiles') is not null as ok");
  return rows[0]?.ok === true;
}

/**
 * Демо-користувачі: рядок у auth.users (тригер створює профіль) → роль у профілі.
 * PGlite: роль ставить service_role (BYPASSRLS). PostgreSQL: власник таблиць (поточний користувач) — у керованому
 * сервері service_role може не мати BYPASSRLS.
 * @param {SqlDb} db @param {string} password @param {"pglite" | "postgres"} kind
 */
async function seedDemoUsers(db, password, kind) {
  const users = demoUsers();
  await db.transaction(async (tx) => {
    await tx.exec("set local role supabase_auth_admin");
    for (const [i, u] of users.entries()) {
      await tx.query(
        "insert into auth.users (id, email, password_hash, raw_user_meta_data) values ($1, $2, $3, $4) on conflict (id) do nothing",
        [demoUserId(i), u.email, hashPassword(password), { full_name: u.full_name }],
      );
    }
  });
  await db.transaction(async (tx) => {
    if (kind === "pglite") await tx.exec("set local role service_role");
    for (const [i, u] of users.entries()) await tx.query("update public.profiles set role = $2 where id = $1", [demoUserId(i), u.role]);
  });
}

/**
 * Дані для аналізу продуктивності (SEED_RUNS=N): N запусків шаблону «Tenant move-in» від менеджерів A і B —
 * тією ж функцією launch_run, що й сторінка запуску, тож RLS і перевірки ті самі. Частина задач — виконана.
 * @param {SqlDb} db @param {number} count
 */
export async function seedRuns(db, count) {
  const managers = [demoUserId(1), demoUserId(2)];
  for (let i = 0; i < count; i++) {
    const manager = managers[i % managers.length];
    await db.transaction(async (tx) => {
      await tx.exec("set local role authenticated");
      await tx.query("select set_config('request.jwt.claim.sub', $1, true)", [manager]);
      const { rows } = await tx.query("select public.launch_run($1, $2, '{}'::jsonb) as id", [
        "10000000-0000-0000-0000-000000000001",
        `Apartment ${100 + i}, move-in`,
      ]);
      if (i % 3 === 0) {
        const { rows: tasks } = await tx.query(
          "select id from public.run_tasks where run_id = $1 and not required order by section_position, position limit 1",
          [rows[0].id],
        );
        for (const t of tasks) await tx.query("select * from public.complete_task($1)", [t.id]);
      }
    });
  }
}

/**
 * Нова база PGlite: схема, усі міграції, сид і демо-користувачі — один раз.
 * @param {SqlDb} db @param {string} [password]
 */
export async function migrate(db, password = process.env.DEMO_USER_PASSWORD ?? "demo1234") {
  await db.exec(AUTH_SHIM);
  for (const file of migrationFiles()) await db.exec(read("db", "migrations", file));
  await db.exec(read("db", "seed.sql"));
  await seedDemoUsers(db, password, "pglite");
  const runs = Number(process.env.SEED_RUNS ?? 0);
  if (runs > 0) await seedRuns(db, runs);
}

/**
 * Логін-ролі з мінімальними правами для хмари: pw_app (вебзастосунок на VM) і pw_worker (Azure Functions).
 * Кожна лише перемикається на свою роль (SET LOCAL ROLE): власних прав на таблиці не має, тож усе під RLS.
 * Паролі — з Key Vault (передає скрипт розгортання); порожній пароль — роль не створюємо/не змінюємо.
 * @param {SqlTx} tx @param {{ appPassword?: string, workerPassword?: string }} logins
 */
async function ensureLoginRoles(tx, { appPassword, workerPassword }) {
  const roles = [
    { name: "pw_app", password: appPassword, memberOf: ["anon", "authenticated", "supabase_auth_admin"] },
    { name: "pw_worker", password: workerPassword, memberOf: ["document_worker"] },
  ];
  for (const role of roles) {
    if (!role.password) continue;
    const { rows } = await tx.query("select 1 from pg_roles where rolname = $1", [role.name]);
    // Пароль — лише як літерал у DDL (CREATE/ALTER ROLE не приймають параметрів); format('%L') екранує його в базі.
    const { rows: ddl } = await tx.query(
      `select format(${rows.length ? "'alter role %I with login password %L'" : "'create role %I with login password %L'"}, $1::text, $2::text) as sql`,
      [role.name, role.password],
    );
    await tx.exec(ddl[0].sql);
    // INHERIT FALSE: права ролей діють лише після явного SET LOCAL ROLE, а не «завжди» (PostgreSQL 16+).
    await tx.exec(`grant ${role.memberOf.join(", ")} to ${role.name} with inherit false, set true`);
  }
}

/**
 * Керований PostgreSQL: ідемпотентно. Перший запуск — увесь набір + сид; далі — лише нові міграції.
 * Advisory lock тримає одне з'єднання на весь час: паралельний запуск (дві VM, перезапуск) чекає, а не дублює.
 * @param {SqlDb & { withConnection: <R>(fn: (tx: SqlTx) => Promise<R>) => Promise<R> }} db
 * @param {{ password?: string, appPassword?: string, workerPassword?: string, log?: (msg: string) => void }} [opts]
 * @returns {Promise<{ applied: string[], seeded: boolean }>}
 */
export async function migratePostgres(db, opts = {}) {
  const log = opts.log ?? (() => {});
  return db.withConnection(async (conn) => {
    await conn.query("select pg_advisory_lock(hashtext('property-workflows-migrations'))");
    try {
      await conn.exec(AUTH_SHIM_POSTGRES);
      const { rows } = await conn.query("select version from pw_meta.schema_migrations");
      const done = new Set(rows.map((r) => r.version));
      const applied = [];
      for (const file of migrationFiles()) {
        if (done.has(file)) continue;
        // Кожна міграція — окрема транзакція разом із записом в облік: або вся, або жодна.
        await conn.exec(`begin;\n${read("db", "migrations", file)}\n;`);
        await conn.query("insert into pw_meta.schema_migrations (version) values ($1)", [file]);
        await conn.exec("commit");
        applied.push(file);
        log(`applied ${file}`);
      }
      // Сид — один раз, окремим записом в обліку: якщо попередній запуск упав між міграціями й сидом, цей досидить.
      const { rows: seededRows } = await conn.query("select 1 from pw_meta.schema_migrations where version = $1", [SEED_MARK]);
      const fresh = seededRows.length === 0;
      if (fresh) {
        await conn.exec(read("db", "seed.sql"));
        /** @type {SqlDb} */
        const onConn = {
          query: (sql, params) => conn.query(sql, params),
          exec: (sql) => conn.exec(sql),
          transaction: async (fn) => {
            await conn.exec("begin");
            try {
              const result = await fn(conn);
              await conn.exec("commit");
              return result;
            } catch (error) {
              await conn.exec("rollback");
              throw error;
            }
          },
        };
        await seedDemoUsers(onConn, opts.password ?? process.env.DEMO_USER_PASSWORD ?? "demo1234", "postgres");
        await conn.query("insert into pw_meta.schema_migrations (version) values ($1)", [SEED_MARK]);
        log("seeded demo data");
      }
      await ensureLoginRoles(conn, { appPassword: opts.appPassword, workerPassword: opts.workerPassword });
      return { applied, seeded: fresh };
    } catch (error) {
      await conn.exec("rollback").catch(() => undefined);
      throw error;
    } finally {
      await conn.query("select pg_advisory_unlock(hashtext('property-workflows-migrations'))").catch(() => undefined);
    }
  });
}
