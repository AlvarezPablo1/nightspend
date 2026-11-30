import { eq } from "drizzle-orm";
import webpush from "web-push";
import { db } from "@/db";
import { pushSubscriptions } from "@/db/schema";

/** La clave pública va al navegador para suscribirse; sin las dos claves, no hay avisos. */
export const vapidPublicKey = () => process.env.VAPID_PUBLIC_KEY || null;

let configured = false;
function configure() {
  const publicKey = process.env.VAPID_PUBLIC_KEY;
  const privateKey = process.env.VAPID_PRIVATE_KEY;
  if (!publicKey || !privateKey) return false;
  if (!configured) {
    // El "subject" identifica a quien manda los avisos ante Apple y Google.
    webpush.setVapidDetails(process.env.VAPID_SUBJECT || "https://nightspend.vercel.app", publicKey, privateKey);
    configured = true;
  }
  return true;
}

export type PushMessage = { title: string; body: string; url: string };

/**
 * Manda el aviso a todos los dispositivos del usuario. Nunca falla: si un aviso no sale, la
 * acción que lo pidió (por ejemplo, guardar una compra) igual quedó hecha.
 */
export async function notifyUser(userId: number, message: PushMessage) {
  if (!configure()) return;
  const devices = await db.select().from(pushSubscriptions).where(eq(pushSubscriptions.userId, userId));
  await Promise.all(
    devices.map(async (device) => {
      try {
        await webpush.sendNotification(
          { endpoint: device.endpoint, keys: { p256dh: device.p256dh, auth: device.auth } },
          JSON.stringify(message),
          { TTL: 24 * 3600, timeout: 5000 },
        );
      } catch (error) {
        const status = (error as { statusCode?: number }).statusCode;
        // 404/410: el dispositivo ya no acepta avisos (se desinstaló la app o se quitó el permiso).
        if (status === 404 || status === 410) {
          await db.delete(pushSubscriptions).where(eq(pushSubscriptions.id, device.id));
        } else {
          console.warn("No se pudo mandar el aviso", status ?? (error as Error).message);
        }
      }
    }),
  );
}
