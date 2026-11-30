import { eq } from "drizzle-orm";
import { db } from "@/db";
import { capturedExpenses, users } from "@/db/schema";
import { hashCaptureToken, parseReceipt } from "@/lib/capture";
import { isLimited, recordAttempt } from "@/lib/rate-limit";

const MAX_TEXT = 10_000;

/**
 * Recibe el texto de un comprobante desde el atajo del iPhone y lo deja como compra por
 * confirmar. No usa la sesión: se autentica con el token personal del atajo.
 * Devuelve la dirección para abrir la compra en la app y confirmarla.
 */
export async function POST(request: Request) {
  const token = request.headers.get("authorization")?.match(/^Bearer\s+(\S+)$/i)?.[1];
  if (!token) return Response.json({ error: "Falta el token del atajo" }, { status: 401 });
  const [user] = await db
    .select({ id: users.id })
    .from(users)
    .where(eq(users.captureTokenHash, hashCaptureToken(token)));
  if (!user) return Response.json({ error: "Token inválido. Generá uno nuevo en Ajustes." }, { status: 401 });

  const key = String(user.id);
  if (await isLimited("capture", key)) {
    return Response.json({ error: "Demasiados comprobantes seguidos. Probá en un rato." }, { status: 429 });
  }

  let body: { texto?: unknown; lugar?: unknown };
  try {
    body = await request.json();
  } catch {
    return Response.json({ error: "El atajo tiene que mandar JSON" }, { status: 400 });
  }
  const text = typeof body.texto === "string" ? body.texto.trim().slice(0, MAX_TEXT) : "";
  if (!text) return Response.json({ error: "No llegó el texto del comprobante" }, { status: 400 });
  const place = typeof body.lugar === "string" ? body.lugar.trim().slice(0, 200) || null : null;

  await recordAttempt("capture", key);
  const parsed = parseReceipt(text);
  const [captured] = await db
    .insert(capturedExpenses)
    .values({ userId: user.id, rawText: text, place, ...parsed })
    .returning({ id: capturedExpenses.id });

  return Response.json({
    url: new URL(`/por-confirmar/${captured.id}`, request.url).toString(),
    ...parsed,
  });
}
