import { eq } from "drizzle-orm";
import { db } from "@/db";
import { capturedExpenses, users } from "@/db/schema";
import { hashCaptureToken, parseReceipt } from "@/lib/capture";
import { isLimited, recordAttempt } from "@/lib/rate-limit";

const MAX_TEXT = 10_000;

/**
 * Recibe el texto de un comprobante desde el atajo del iPhone y lo deja como compra por
 * confirmar. No usa la sesión: se autentica con el token personal del atajo, que viene en
 * la dirección (?token=) o en el encabezado Authorization.
 *
 * El cuerpo puede ser el texto tal cual (lo más simple de armar en Atajos) o un JSON con
 * `texto` y, opcional, `lugar`. La respuesta es siempre una dirección en texto plano, para
 * que el atajo la abra directamente: la compra para confirmar o, si algo falla, una
 * pantalla que explica qué pasó.
 */
export async function POST(request: Request) {
  const open = (path: string) =>
    new Response(new URL(path, request.url).toString(), {
      headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
    });

  const token =
    new URL(request.url).searchParams.get("token") ??
    request.headers.get("authorization")?.match(/^Bearer\s+(\S+)$/i)?.[1];
  const [user] = token
    ? await db
        .select({ id: users.id })
        .from(users)
        .where(eq(users.captureTokenHash, hashCaptureToken(token)))
    : [];
  if (!user) return open("/atajo?problema=token");

  const key = String(user.id);
  if (await isLimited("capture", key)) return open("/atajo?problema=limite");

  let text = "";
  let place: string | null = null;
  if (request.headers.get("content-type")?.includes("json")) {
    const body = (await request.json().catch(() => ({}))) as { texto?: unknown; lugar?: unknown };
    text = typeof body.texto === "string" ? body.texto : "";
    place = typeof body.lugar === "string" ? body.lugar.trim().slice(0, 200) || null : null;
  } else {
    text = await request.text();
  }
  text = text.trim().slice(0, MAX_TEXT);
  if (!text) return open("/atajo?problema=vacio");

  await recordAttempt("capture", key);
  const [captured] = await db
    .insert(capturedExpenses)
    .values({ userId: user.id, rawText: text, place, ...parseReceipt(text) })
    .returning({ id: capturedExpenses.id });
  return open(`/por-confirmar/${captured.id}`);
}
