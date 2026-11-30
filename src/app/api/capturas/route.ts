import { eq } from "drizzle-orm";
import { after } from "next/server";
import { db } from "@/db";
import { capturedExpenses, users } from "@/db/schema";
import { hashCaptureToken, parseReceipt } from "@/lib/capture";
import { money, today } from "@/lib/format";
import { notifyUser } from "@/lib/push";
import { isLimited, recordAttempt } from "@/lib/rate-limit";

const MAX_TEXT = 10_000;

/**
 * Recibe el texto de un comprobante desde el atajo del iPhone y lo guarda como compra por
 * confirmar, sin que el usuario salga de lo que está haciendo: la confirma después desde la
 * campanita de la app. Se autentica con el token personal del atajo, que viene en la
 * dirección (?token=) o en el encabezado Authorization.
 *
 * El cuerpo puede ser el texto tal cual o un JSON con `texto` y, opcional, `lugar`. La
 * respuesta es un texto corto para la notificación del atajo. Siempre con estado 200, para
 * que Atajos muestre el mensaje también cuando algo falla.
 */
export async function POST(request: Request) {
  const say = (message: string) =>
    new Response(message, { headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" } });

  const token =
    new URL(request.url).searchParams.get("token") ??
    request.headers.get("authorization")?.match(/^Bearer\s+(\S+)$/i)?.[1];
  const [user] = token
    ? await db
        .select({ id: users.id })
        .from(users)
        .where(eq(users.captureTokenHash, hashCaptureToken(token)))
    : [];
  if (!user) {
    return say("No se guardó: la dirección del atajo no es válida. Generá una nueva en Nightspend → Ajustes.");
  }

  const key = String(user.id);
  if (await isLimited("capture", key)) return say("No se guardó: mandaste muchos comprobantes seguidos. Probá en un rato.");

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
  if (!text) return say("No se guardó: no pude leer texto en la pantalla. Probá con el comprobante abierto.");

  await recordAttempt("capture", key);
  // Sin fecha en el comprobante, vale el día en que se mandó: se confirma después, quizás otro día.
  const parsed = parseReceipt(text);
  parsed.date ??= today();
  await db.insert(capturedExpenses).values({ userId: user.id, rawText: text, place, ...parsed });

  const what = [parsed.amount != null ? money(parsed.amount, parsed.currency) : null, parsed.description]
    .filter(Boolean)
    .join(" · ");
  // El aviso de la app sale después de responder, para no demorar al atajo. Al tocarlo se
  // abre Nightspend con la campanita abierta.
  const userId = user.id;
  after(() =>
    notifyUser(userId, {
      title: "Compra guardada",
      body: what ? `${what}. Tocá para confirmarla.` : "Tocá para completarla y confirmarla.",
      url: "/?compras=1",
    }),
  );
  return say(what ? `Guardada en Nightspend: ${what}` : "Guardada en Nightspend. Completá los datos desde la campanita.");
}
