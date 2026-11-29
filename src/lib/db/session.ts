// Локальна сесія замість Supabase Auth: cookie `pw_session` = "<userId>.<expires>.<HMAC-SHA256>".
// Підпис — секретом SESSION_SECRET; без нього (локальна розробка) — фіксований dev-секрет із попередженням у журналі.
// Файл без "server-only" і без next/headers: його імпортують proxy, серверний клієнт і тести.
import { createHmac, scryptSync, timingSafeEqual } from "node:crypto";

export const SESSION_COOKIE = "pw_session";
export const SESSION_TTL_SECONDS = 60 * 60 * 8; // 8 годин

const DEV_SECRET = "dev-only-session-secret-change-me";
let warned = false;

function secret(): string {
  const value = process.env.SESSION_SECRET?.trim();
  if (value) return value;
  if (!warned && process.env.NODE_ENV === "production") {
    warned = true;
    console.warn(JSON.stringify({ event: "session.dev_secret", level: "warn" }));
  }
  return DEV_SECRET;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const sign = (payload: string) => createHmac("sha256", secret()).update(payload).digest("base64url");

export function createSessionToken(userId: string, now = Date.now()): string {
  const payload = `${userId}.${Math.floor(now / 1000) + SESSION_TTL_SECONDS}`;
  return `${payload}.${sign(payload)}`;
}

/** id користувача з чинного підпису й не простроченого cookie; інакше null. */
export function verifySessionToken(token: string | undefined | null, now = Date.now()): string | null {
  if (!token) return null;
  const [userId, expires, signature] = token.split(".");
  if (!userId || !expires || !signature || !UUID.test(userId)) return null;
  const expected = Buffer.from(sign(`${userId}.${expires}`));
  const given = Buffer.from(signature);
  if (expected.length !== given.length || !timingSafeEqual(expected, given)) return null;
  return Number(expires) * 1000 > now ? userId : null;
}

/** Перевірка пароля з auth.users.password_hash ("scrypt:<salt>:<hash>"). */
export function verifyPassword(password: string, stored: string | null | undefined): boolean {
  const [scheme, salt, hash] = (stored ?? "").split(":");
  if (scheme !== "scrypt" || !salt || !hash) return false;
  const actual = scryptSync(password, salt, 32);
  const expected = Buffer.from(hash, "hex");
  return expected.length === actual.length && timingSafeEqual(expected, actual);
}

export const sessionCookieOptions = {
  httpOnly: true,
  sameSite: "lax" as const,
  path: "/",
  secure: process.env.NODE_ENV === "production" && process.env.COOKIE_SECURE !== "false",
  maxAge: SESSION_TTL_SECONDS,
};
