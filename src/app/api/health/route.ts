// Публічна перевірка здоров'я: GET /api/health → { ok, sha, env, db, uptimeSec }. Без секретів і даних користувачів.
// db — чи відповідає локальна база PGlite на найдешевший запит. Використовують healthcheck Docker і CI (smoke).
import { NextResponse } from "next/server";
import { getDatabase } from "@/lib/db/bootstrap";

export const dynamic = "force-dynamic";

export async function GET() {
  let db: "ok" | "down" = "down";
  try {
    const database = await getDatabase();
    await database.query("select 1");
    db = "ok";
  } catch (error) {
    // Лише код/назва помилки (без тексту — він може містити шляхи й дані).
    const reason = (error as { code?: string; name?: string })?.code ?? (error as Error)?.name ?? "unknown";
    console.error(JSON.stringify({ event: "health.db_down", ts: new Date().toISOString(), reason }));
  }
  return NextResponse.json(
    { ok: db === "ok", sha: process.env.GIT_SHA ?? "local", env: process.env.APP_ENV ?? "local", db, uptimeSec: Math.round(process.uptime()) },
    { status: db === "ok" ? 200 : 503, headers: { "cache-control": "no-store" } },
  );
}
