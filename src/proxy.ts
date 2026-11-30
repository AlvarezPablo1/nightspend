import { NextResponse, type NextRequest } from "next/server";
import { readSession, SESSION_COOKIE } from "@/lib/session";

/** Pantallas que se usan sin sesión. Con sesión, mandan al inicio. */
const AUTH_PAGES = new Set(["/login", "/registro"]);

export async function proxy(request: NextRequest) {
  // El backup mensual y el atajo del iPhone no tienen sesión: se autentican con su propio secreto.
  if (request.nextUrl.pathname === "/api/cron/backup" || request.nextUrl.pathname === "/api/capturas") {
    return NextResponse.next();
  }
  // Lo que abre el atajo cuando algo falla: se tiene que ver aunque Safari no tenga sesión.
  if (request.nextUrl.pathname === "/atajo") return NextResponse.next();

  const valid = !!(await readSession(request.cookies.get(SESSION_COOKIE)?.value));
  const isAuthPage = AUTH_PAGES.has(request.nextUrl.pathname);

  if (!valid && !isAuthPage) {
    if (request.nextUrl.pathname.startsWith("/api/")) {
      return NextResponse.json({ error: "No autorizado" }, { status: 401 });
    }
    // Después de entrar, vuelve a donde quería ir (por ejemplo, una compra que abrió el atajo).
    const login = new URL("/login", request.url);
    const target = request.nextUrl.pathname + request.nextUrl.search;
    if (target !== "/") login.searchParams.set("volver", target);
    return NextResponse.redirect(login);
  }
  if (valid && isAuthPage) return NextResponse.redirect(new URL("/", request.url));
  return NextResponse.next();
}

export const config = {
  matcher: ["/((?!_next/static|_next/image|manifest.webmanifest|icon|apple-icon|favicon.ico).*)"],
};
