// Спільний інтерфейс бази для двох драйверів (Лаб. 2):
//   • PGlite — Postgres у WASM усередині процесу (локальна розробка, тести, Лаб. 1);
//   • node-postgres (pg) — справжній сервер PostgreSQL (Azure Database for PostgreSQL Flexible Server).
// Застосунок користується лише transaction / query / exec — саме ця частина API PGlite, тож PGlite підходить
// під інтерфейс без обгортки, а для pg нижче — тонкий адаптер із пулом з'єднань.
import pg from "pg";

export type QueryResult<R> = { rows: R[] };

/** Транзакція (або з'єднання): параметризований запит і виконання SQL-скрипта без параметрів. */
export interface SqlTx {
  query<R = Record<string, unknown>>(sql: string, params?: unknown[]): Promise<QueryResult<R>>;
  exec(sql: string): Promise<unknown>;
}

export interface SqlDb extends SqlTx {
  transaction<R>(fn: (tx: SqlTx) => Promise<R>): Promise<R>;
}

export type DbKind = "pglite" | "postgres";

/**
 * Типи як у PGlite-налаштуваннях (bootstrap.ts) і як колись віддавав PostgREST: numeric і bigint — числами,
 * date — рядком YYYY-MM-DD (pg за замовчуванням робить з нього Date у локальному часовому поясі).
 * timestamptz лишається Date — його переводить у ISO normalizeRow у client.ts.
 */
const OID = { INT8: 20, NUMERIC: 1700, DATE: 1082 } as const;
const pgTypes = {
  getTypeParser(oid: number, format?: "text" | "binary") {
    if (oid === OID.INT8 || oid === OID.NUMERIC) return (value: string) => Number(value);
    if (oid === OID.DATE) return (value: string) => value;
    return pg.types.getTypeParser(oid, format);
  },
};

/** Значення параметрів: об'єкти й масиви — JSON (для jsonb), як у PGlite; pg інакше зробив би з масиву масив Postgres. */
const toParam = (value: unknown) =>
  value !== null && typeof value === "object" && !(value instanceof Date) && !Buffer.isBuffer(value) ? JSON.stringify(value) : value;

class PgTx implements SqlTx {
  constructor(private readonly client: pg.PoolClient | pg.Pool) {}

  async query<R>(sql: string, params: unknown[] = []): Promise<QueryResult<R>> {
    const result = await this.client.query({ text: sql, values: params.map(toParam), types: pgTypes });
    return { rows: result.rows as R[] };
  }

  async exec(sql: string): Promise<unknown> {
    // Без параметрів pg шле простий протокол — кілька команд через «;» в одному виклику, як exec у PGlite.
    return this.client.query({ text: sql, types: pgTypes });
  }
}

export class PgDatabase extends PgTx implements SqlDb {
  readonly kind: DbKind = "postgres";

  constructor(readonly pool: pg.Pool) {
    super(pool);
  }

  async transaction<R>(fn: (tx: SqlTx) => Promise<R>): Promise<R> {
    const client = await this.pool.connect();
    try {
      await client.query("begin");
      const result = await fn(new PgTx(client));
      await client.query("commit");
      return result;
    } catch (error) {
      await client.query("rollback").catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }

  /** Окреме з'єднання на весь виклик (для advisory lock на час міграцій). */
  async withConnection<R>(fn: (tx: SqlTx) => Promise<R>): Promise<R> {
    const client = await this.pool.connect();
    try {
      return await fn(new PgTx(client));
    } finally {
      client.release();
    }
  }

  end() {
    return this.pool.end();
  }
}

/**
 * Пул до PostgreSQL. DATABASE_URL — рядок підключення (postgres://user:pass@host:5432/db?sslmode=require);
 * PG_POOL_MAX — розмір пулу (типово 10: B1ms Azure дозволяє ≈50 з'єднань на весь сервер, ділимо між VM і Functions).
 */
export function createPgDatabase(connectionString: string, opts: { max?: number; applicationName?: string } = {}): PgDatabase {
  const url = new URL(connectionString);
  const sslRequired = url.searchParams.get("sslmode") === "require" || /\.postgres\.database\.azure\.com$/.test(url.hostname);
  url.searchParams.delete("sslmode"); // керуємо TLS самі, щоб pg не трактував sslmode=require як verify-full
  const pool = new pg.Pool({
    connectionString: url.toString(),
    max: opts.max ?? Number(process.env.PG_POOL_MAX ?? 10),
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
    application_name: opts.applicationName ?? "property-workflows",
    // Azure вимагає TLS; сертифікат сервера підписаний публічним CA (DigiCert), тож стандартна перевірка Node.js проходить.
    ssl: sslRequired ? { rejectUnauthorized: true } : undefined,
  });
  // Сервер може розірвати простоюване з'єднання (перезапуск, обслуговування Azure, failover). Без обробника pg
  // кидає подію 'error' нагору й валить увесь процес; з ним пул просто відкине зламане з'єднання й відкриє нове.
  pool.on("error", (error: Error & { code?: string }) => {
    console.error(JSON.stringify({ event: "db.pool_error", ts: new Date().toISOString(), code: error.code ?? error.name }));
  });
  return new PgDatabase(pool);
}
