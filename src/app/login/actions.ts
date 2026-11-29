"use server";

import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { safeNext } from "@/lib/auth/safe-next";
import { authenticate } from "@/lib/db/auth";
import { SESSION_COOKIE, createSessionToken, sessionCookieOptions } from "@/lib/db/session";
import { logEvent } from "@/lib/log";
import { countEvent } from "@/lib/observability/metrics";

// Вхід email + пароль проти локальної бази (auth.users, scrypt). Реєстрації немає: демо-користувачів створює
// міграція локальної бази (db/demo-users.json, пароль — DEMO_USER_PASSWORD, типово «demo1234»).
// Після входу — на сторінку, на яку вело посилання (AC-DSYS-08): прихований next проходить safeNext (лише відносний шлях
// цього сайту, інакше «/»), тож вхід не стає відкритим перенаправленням. Помилка входу зберігає next у адресі.
export async function login(formData: FormData) {
  const next = safeNext(formData.get("next"));
  const back = (error: string) => `/login?error=${error}${next === "/" ? "" : `&next=${encodeURIComponent(next)}`}`;
  const email = String(formData.get("email") ?? "").trim();
  const password = String(formData.get("password") ?? "");

  if (!email || !password) {
    redirect(back("missing"));
  }

  const userId = await authenticate(email, password);
  if (!userId) {
    // Не підказуємо, чи існує email. У журнал — лише факт невдалого входу, без email.
    countEvent("login", "error");
    logEvent("auth.login_failed", {}, {}, "warn");
    redirect(back("invalid"));
  }

  countEvent("login", "ok");
  (await cookies()).set(SESSION_COOKIE, createSessionToken(userId), sessionCookieOptions);
  revalidatePath("/", "layout");
  redirect(next);
}

export async function signOut() {
  (await cookies()).delete(SESSION_COOKIE);
  revalidatePath("/", "layout");
  redirect("/login");
}
