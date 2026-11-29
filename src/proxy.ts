// Next.js 16: proxy.ts замість middleware.ts (з --src-dir файл МАЄ лежати в src/).
// Без чинного cookie сесії — на /login?next=<шлях> (UX); дані захищають RLS бази і перевірка в кожній дії.
import { NextResponse, type NextRequest } from "next/server";
import { NEXT_PATH_HEADER, loginPath, returnPath } from "@/lib/auth/safe-next";
import { isPublicPath } from "@/lib/db/public-paths";
import { SESSION_COOKIE, verifySessionToken } from "@/lib/db/session";

export async function proxy(request: NextRequest) {
  // Куди вело посилання (AC-DSYS-08). Заголовок завжди перезаписуємо: значенню від клієнта не довіряємо.
  const target = returnPath(request.nextUrl.pathname, request.nextUrl.search);
  request.headers.set(NEXT_PATH_HEADER, target);

  const userId = verifySessionToken(request.cookies.get(SESSION_COOKIE)?.value);
  if (!userId && !isPublicPath(request.nextUrl.pathname)) {
    return NextResponse.redirect(new URL(loginPath(target), request.url));
  }
  return NextResponse.next({ request });
}

export const config = {
  matcher: [
    // Усі шляхи, крім статики Next.js, favicon і зображень.
    "/((?!_next/static|_next/image|favicon.ico|.*\\.(?:svg|png|jpg|jpeg|gif|webp)$).*)",
  ],
};
