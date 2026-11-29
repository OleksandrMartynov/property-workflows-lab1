// Клієнт бази для серверу (Server Components, Server Actions, Route Handlers) — від імені того, хто відкрив сторінку.
// Замість Supabase: локальний PGlite (src/lib/db/bootstrap.ts) і підписаний cookie сесії (src/lib/db/session.ts).
import { cookies } from "next/headers";
import { getDatabase } from "./bootstrap";
import { createDbClient } from "./client";
import { SESSION_COOKIE, verifySessionToken } from "./session";

/** id користувача з cookie сесії або null. */
export async function currentUserId(): Promise<string | null> {
  return verifySessionToken((await cookies()).get(SESSION_COOKIE)?.value);
}

/**
 * Клієнт бази від імені того, хто відкрив сторінку. auth.getClaims() — той самий контракт, що був у Supabase:
 * claims.sub = id користувача з перевіреного cookie (або null без входу), тож код сторінок і тести не змінились.
 */
export async function createClient() {
  const userId = await currentUserId();
  return {
    ...createDbClient(await getDatabase(), userId),
    auth: {
      getClaims: async () => ({ data: userId ? { claims: { sub: userId, email: null as string | null } } : null, error: null }),
    },
  };
}

export type ServerDbClient = Awaited<ReturnType<typeof createClient>>;
