// Мінімальний клієнт у стилі supabase-js поверх бази застосунку (PGlite локально чи PostgreSQL у хмарі, driver.ts): from(...).select(...).eq(...), insert, update і
// rpc(...). Сторінки й дії застосунку лишилися майже без змін, а кожен запит виконується як у Supabase: у транзакції
// з роллю `authenticated` (або `anon`) і auth.uid() = id користувача — тож RLS-політики та функції бази з міграцій
// працюють як раніше. Підтримано лише ту частину синтаксису PostgREST, яку використовує застосунок.
import type { SqlDb, SqlTx as Transaction } from "./driver";
import { trace } from "@opentelemetry/api";
import { observeDbQuery } from "@/lib/observability/db";
import { metrics } from "@/lib/observability/metrics";
import type { Database } from "./database.types";

type Schema = Database["public"];
type Relations = Schema["Tables"] & Schema["Views"];
export type RelationName = keyof Relations & string;
export type RowOf<K extends RelationName> = Relations[K]["Row"];
export type FunctionName = keyof Schema["Functions"] & string;
type Elem<R> = R extends readonly (infer E)[] ? E : R;

export type DbError = { message: string; code: string; details?: string; hint?: string };
/** Як у supabase-js: або дані без помилки, або помилка без даних. */
export type DbResult<T = unknown> =
  | { data: T; error: null; count: number | null; status: number }
  | { data: null; error: DbError; count: number | null; status: number };

type Runner = <R>(fn: (tx: Transaction) => Promise<R>) => Promise<R>;
type CountOption = { count?: "exact"; head?: boolean };

const IDENT = /^[a-z_][a-z0-9_]*$/;
const ident = (name: string) => {
  if (!IDENT.test(name)) throw new Error(`db: invalid identifier "${name}"`);
  return `"${name}"`;
};

/** Зв'язки між таблицями для вкладених select (PostgREST визначав їх за FK). */
const RELATIONS: Record<string, { many: boolean; table: string; local: string; foreign: string }> = {
  "run_tasks.runs": { many: false, table: "runs", local: "run_id", foreign: "id" },
  "runs.run_tasks": { many: true, table: "run_tasks", local: "id", foreign: "run_id" },
};

type Column = { kind: "col"; name: string; alias: string } | { kind: "embed"; rel: string; inner: boolean; cols: string[]; alias: string };

/** "id, name, runs(case_name), run_tasks!inner(id)" → колонки; коми всередині дужок не розділяють. */
export function parseColumns(spec: string): Column[] {
  const parts: string[] = [];
  let depth = 0;
  let current = "";
  for (const ch of spec) {
    if (ch === "(") depth++;
    if (ch === ")") depth--;
    if (ch === "," && depth === 0) {
      parts.push(current);
      current = "";
    } else current += ch;
  }
  parts.push(current);
  return parts
    .map((p) => p.trim())
    .filter(Boolean)
    .map((part): Column => {
      const embed = /^(?:(\w+):)?(\w+)(!inner)?\(([^]*)\)$/.exec(part);
      if (embed) {
        const cols = embed[4].split(",").map((c) => c.trim()).filter(Boolean);
        return { kind: "embed", rel: embed[2], inner: Boolean(embed[3]), cols, alias: embed[1] ?? embed[2] };
      }
      const [alias, name] = part.includes(":") ? part.split(":").map((s) => s.trim()) : [part, part];
      return { kind: "col", name, alias };
    });
}

/** Date → рядок ISO (як у JSON PostgREST). */
function normalizeRow(row: Record<string, unknown>): Record<string, unknown> {
  for (const [key, value] of Object.entries(row)) if (value instanceof Date) row[key] = value.toISOString();
  return row;
}

function toDbError(error: unknown): DbError {
  const e = error as { message?: string; code?: string; detail?: string; hint?: string };
  return { message: e?.message ?? String(error), code: e?.code ?? "XX000", details: e?.detail, hint: e?.hint };
}

type Filter = { column: string; sql: (ref: string, p: (v: unknown) => string) => string };

class Params {
  values: unknown[] = [];
  add = (value: unknown) => {
    this.values.push(value);
    return `$${this.values.length}`;
  };
}

/** Тип результату функції: набір рядків, один складений рядок чи скаляр (для rpc). */
const rpcShapes = new Map<string, "set" | "row" | "scalar">();

export class QueryBuilder<T = unknown> implements PromiseLike<DbResult<T>> {
  private mode: "select" | "insert" | "update" | "rpc" = "select";
  private columns = "*";
  private returning: string | null = null;
  private countOpt: CountOption = {};
  private filters: Filter[] = [];
  private orders: { column: string; ascending: boolean }[] = [];
  private limitN: number | null = null;
  private offsetN: number | null = null;
  private singleMode: "single" | "maybe" | null = null;
  private values: Record<string, unknown> | null = null;
  private rpcArgs: Record<string, unknown> = {};

  constructor(
    private readonly run: Runner,
    private readonly target: string,
    rpc = false,
  ) {
    if (rpc) this.mode = "rpc";
  }

  static rpc(run: Runner, fn: string, args: Record<string, unknown> = {}) {
    const qb = new QueryBuilder(run, fn, true);
    qb.rpcArgs = args;
    return qb;
  }

  select(columns = "*", opts: CountOption = {}) {
    if (this.mode === "insert" || this.mode === "update") this.returning = columns;
    else {
      this.columns = columns;
      this.countOpt = opts;
    }
    return this;
  }

  insert(values: Record<string, unknown>) {
    this.mode = "insert";
    this.values = values;
    return this;
  }

  update(values: Record<string, unknown>) {
    this.mode = "update";
    this.values = values;
    return this;
  }

  private where(column: string, sql: Filter["sql"]) {
    this.filters.push({ column, sql });
    return this;
  }

  eq(column: string, value: unknown) {
    return this.where(column, (ref, p) => `${ref} = ${p(value)}`);
  }
  neq(column: string, value: unknown) {
    return this.where(column, (ref, p) => `${ref} <> ${p(value)}`);
  }
  gt(column: string, value: unknown) {
    return this.where(column, (ref, p) => `${ref} > ${p(value)}`);
  }
  gte(column: string, value: unknown) {
    return this.where(column, (ref, p) => `${ref} >= ${p(value)}`);
  }
  lt(column: string, value: unknown) {
    return this.where(column, (ref, p) => `${ref} < ${p(value)}`);
  }
  lte(column: string, value: unknown) {
    return this.where(column, (ref, p) => `${ref} <= ${p(value)}`);
  }
  ilike(column: string, pattern: string) {
    return this.where(column, (ref, p) => `${ref}::text ilike ${p(pattern)}`);
  }
  in(column: string, values: readonly unknown[]) {
    if (!values.length) return this.where(column, () => "false");
    return this.where(column, (ref, p) => `${ref} in (${values.map((v) => p(v)).join(", ")})`);
  }
  is(column: string, value: null | boolean) {
    return this.where(column, (ref) => `${ref} is ${value === null ? "null" : value ? "true" : "false"}`);
  }
  not(column: string, operator: "is" | "eq", value: unknown) {
    if (operator === "is") return this.where(column, (ref) => `${ref} is not ${value === null ? "null" : String(Boolean(value))}`);
    return this.where(column, (ref, p) => `${ref} <> ${p(value)}`);
  }

  order(column: string, opts: { ascending?: boolean } = {}) {
    this.orders.push({ column, ascending: opts.ascending ?? true });
    return this;
  }
  limit(n: number) {
    this.limitN = n;
    return this;
  }
  range(from: number, to: number) {
    this.offsetN = from;
    this.limitN = to - from + 1;
    return this;
  }
  single(): QueryBuilder<Elem<T>> {
    this.singleMode = "single";
    return this as unknown as QueryBuilder<Elem<T>>;
  }
  maybeSingle(): QueryBuilder<Elem<T> | null> {
    this.singleMode = "maybe";
    return this as unknown as QueryBuilder<Elem<T> | null>;
  }

  then<R1 = DbResult<T>, R2 = never>(
    onfulfilled?: ((value: DbResult<T>) => R1 | PromiseLike<R1>) | null,
    onrejected?: ((reason: unknown) => R2 | PromiseLike<R2>) | null,
  ): PromiseLike<R1 | R2> {
    return this.execute().then(onfulfilled, onrejected);
  }

  /** Умови: колонки базової таблиці й embed-фільтри ("run_tasks.assignee_id") окремо. */
  private splitFilters() {
    const base = this.filters.filter((f) => !f.column.includes("."));
    const embedded = new Map<string, Filter[]>();
    for (const f of this.filters.filter((x) => x.column.includes("."))) {
      const [rel] = f.column.split(".");
      embedded.set(rel, [...(embedded.get(rel) ?? []), f]);
    }
    return { base, embedded };
  }

  private buildFrom(params: Params): { from: string; where: string; cols: string } {
    const { base, embedded } = this.splitFilters();
    const conds = base.map((f) => f.sql(`t.${ident(f.column)}`, params.add));
    const cols: string[] = [];

    for (const col of parseColumns(this.columns)) {
      if (col.kind === "col") {
        cols.push(col.name === "*" ? "t.*" : `t.${ident(col.name)} as ${ident(col.alias)}`);
        continue;
      }
      const rel = RELATIONS[`${this.target}.${col.rel}`];
      if (!rel) throw new Error(`db: unknown relation ${this.target}.${col.rel}`);
      const relConds = [`e.${ident(rel.foreign)} = t.${ident(rel.local)}`];
      for (const f of embedded.get(col.rel) ?? []) relConds.push(f.sql(`e.${ident(f.column.split(".")[1])}`, params.add));
      const obj = `json_build_object(${col.cols.map((c) => `'${ident(c).slice(1, -1)}', e.${ident(c)}`).join(", ")})`;
      const fromRel = `from public.${ident(rel.table)} e where ${relConds.join(" and ")}`;
      cols.push(
        rel.many
          ? `coalesce((select json_agg(${obj}) ${fromRel}), '[]'::json) as ${ident(col.alias)}`
          : `(select ${obj} ${fromRel} limit 1) as ${ident(col.alias)}`,
      );
      if (col.inner) conds.push(`exists (select 1 ${fromRel})`);
    }

    const from = this.mode === "rpc" ? this.rpcCall(params) : `public.${ident(this.target)} t`;
    return { from, where: conds.length ? ` where ${conds.join(" and ")}` : "", cols: cols.join(", ") };
  }

  private rpcCall(params: Params) {
    const args = Object.entries(this.rpcArgs)
      .filter(([, v]) => v !== undefined)
      .map(([k, v]) => `${ident(k)} => ${params.add(v !== null && typeof v === "object" ? JSON.stringify(v) : v)}`);
    return `public.${ident(this.target)}(${args.join(", ")}) t`;
  }

  private async rpcShape(tx: Transaction): Promise<"set" | "row" | "scalar"> {
    const cached = rpcShapes.get(this.target);
    if (cached) return cached;
    const { rows } = await tx.query<{ retset: boolean; typtype: string }>(
      `select p.proretset as retset, t.typtype from pg_proc p join pg_type t on t.oid = p.prorettype
        join pg_namespace n on n.oid = p.pronamespace where n.nspname = 'public' and p.proname = $1 limit 1`,
      [this.target],
    );
    const shape = !rows[0] ? "set" : rows[0].retset ? "set" : rows[0].typtype === "c" ? "row" : "scalar";
    rpcShapes.set(this.target, shape);
    return shape;
  }

  private tail(params: Params) {
    const order = this.orders.length
      ? ` order by ${this.orders.map((o) => `t.${ident(o.column)} ${o.ascending ? "asc" : "desc"}`).join(", ")}`
      : "";
    const limit = this.limitN !== null ? ` limit ${params.add(this.limitN)}` : "";
    const offset = this.offsetN !== null ? ` offset ${params.add(this.offsetN)}` : "";
    return order + limit + offset;
  }

  private async executeIn(tx: Transaction): Promise<DbResult<unknown>> {
    if (this.mode === "insert" || this.mode === "update") return this.executeWrite(tx);

    if (this.mode === "rpc" && (await this.rpcShape(tx)) !== "set") {
      const params = new Params();
      const { rows } = await tx.query<Record<string, unknown>>(`select (${this.rpcCall(params).slice(0, -2)}) as v`, params.values);
      const value = rows[0]?.v ?? null;
      return { data: value instanceof Date ? value.toISOString() : value, error: null, count: null, status: 200 };
    }

    let count: number | null = null;
    if (this.countOpt.count === "exact") {
      const params = new Params();
      const { from, where } = this.buildFrom(params);
      const { rows } = await tx.query<{ c: number }>(`select count(*)::int as c from ${from}${where}`, params.values);
      count = rows[0]?.c ?? 0;
      // PostgREST: сторінка за межами результату — 416 PGRST103.
      if (this.offsetN && this.offsetN >= count && this.offsetN > 0) {
        return { data: null, count, status: 416, error: { code: "PGRST103", message: "Requested range not satisfiable" } };
      }
      if (this.countOpt.head) return { data: null, error: null, count, status: 200 };
    }

    const params = new Params();
    const { from, where, cols } = this.buildFrom(params);
    const { rows } = await tx.query<Record<string, unknown>>(`select ${cols} from ${from}${where}${this.tail(params)}`, params.values);
    return this.shape(rows.map(normalizeRow), count);
  }

  private async executeWrite(tx: Transaction): Promise<DbResult<unknown>> {
    const params = new Params();
    const entries = Object.entries(this.values ?? {});
    const returning = this.returning ? ` returning ${parseColumns(this.returning).map((c) => (c.kind === "col" ? (c.name === "*" ? "*" : ident(c.name)) : "")).filter(Boolean).join(", ")}` : "";
    let sql: string;
    if (this.mode === "insert") {
      sql = `insert into public.${ident(this.target)} (${entries.map(([k]) => ident(k)).join(", ")}) values (${entries.map(([, v]) => params.add(v)).join(", ")})${returning}`;
    } else {
      const set = entries.map(([k, v]) => `${ident(k)} = ${params.add(v)}`).join(", ");
      const conds = this.filters.map((f) => f.sql(ident(f.column), params.add));
      sql = `update public.${ident(this.target)} set ${set}${conds.length ? ` where ${conds.join(" and ")}` : ""}${returning}`;
    }
    const { rows } = await tx.query<Record<string, unknown>>(sql, params.values);
    return this.returning ? this.shape(rows.map(normalizeRow), null) : { data: null, error: null, count: null, status: 204 };
  }

  private shape(rows: Record<string, unknown>[], count: number | null): DbResult<unknown> {
    if (!this.singleMode) return { data: rows, error: null, count, status: 200 };
    if (rows.length === 1) return { data: rows[0], error: null, count, status: 200 };
    if (rows.length === 0 && this.singleMode === "maybe") return { data: null, error: null, count, status: 200 };
    return {
      data: null,
      count,
      status: 406,
      error: { code: "PGRST116", message: "JSON object requested, multiple (or no) rows returned" },
    };
  }

  async execute(): Promise<DbResult<T>> {
    const op = this.mode === "rpc" ? "rpc" : this.mode;
    return observeDbQuery(op, this.target, async () => {
      try {
        return (await this.run((tx) => this.executeIn(tx))) as DbResult<T>;
      } catch (error) {
        return { data: null, error: toDbError(error), count: null, status: 400 };
      }
    });
  }
}

export type DbClient = ReturnType<typeof createDbClient>;

/**
 * Клієнт від імені користувача (userId) чи анонімного відвідувача (null). Кожен запит — окрема транзакція:
 * у PGlite вона ж серіалізує паралельні запити (одне з'єднання), у PostgreSQL — бере з'єднання з пулу.
 */
export function createDbClient(db: SqlDb, userId: string | null) {
  const run: Runner = (fn) => {
    const queued = performance.now();
    return db.transaction(async (tx) => {
      // Очікування з'єднання (черга PGlite чи вільне з'єднання пулу pg) — окремо від виконання.
      const waitMs = performance.now() - queued;
      metrics().dbWait.observe(waitMs / 1000);
      trace.getActiveSpan()?.setAttribute("db.lock_wait_ms", Math.round(waitMs * 100) / 100);
      await tx.exec(`set local role ${userId ? "authenticated" : "anon"}`);
      if (userId) await tx.query("select set_config('request.jwt.claim.sub', $1, true)", [userId]);
      return fn(tx);
    });
  };
  return {
    from: <K extends RelationName>(table: K) => new QueryBuilder<RowOf<K>[]>(run, table),
    rpc: <F extends FunctionName>(fn: F, args: Schema["Functions"][F]["Args"] = {} as Schema["Functions"][F]["Args"]) =>
      QueryBuilder.rpc(run, fn, args as Record<string, unknown>) as QueryBuilder<Schema["Functions"][F]["Returns"]>,
  };
}
