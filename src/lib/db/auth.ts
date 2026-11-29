// Вхід email + пароль проти локальної таблиці auth.users (замість supabase.auth.signInWithPassword).
import { getDatabase } from "./bootstrap";
import { verifyPassword } from "./session";
import { withSpan } from "@/lib/observability/tracing";

/** id користувача за правильних email і пароля; інакше null (без підказки, чи існує email). */
export async function authenticate(email: string, password: string): Promise<string | null> {
  return withSpan("auth.authenticate", {}, async () => {
    const db = await getDatabase();
    const { rows } = await db.transaction(async (tx) => {
      await tx.exec("set local role supabase_auth_admin");
      return tx.query<{ id: string; password_hash: string | null }>(
        "select id, password_hash from auth.users where lower(email) = lower($1)",
        [email],
      );
    });
    const user = rows[0];
    return user && verifyPassword(password, user.password_hash) ? user.id : null;
  });
}
