"use client";

import { BellRing } from "lucide-react";
import { useEffect, useState, useTransition } from "react";
import { removePushSubscription, savePushSubscription } from "@/app/actions";

type State = "loading" | "unsupported" | "needs-install" | "blocked" | "off" | "on";

function keyToBytes(base64: string) {
  const padded = (base64 + "=".repeat((4 - (base64.length % 4)) % 4)).replace(/-/g, "+").replace(/_/g, "/");
  return Uint8Array.from(atob(padded), (c) => c.charCodeAt(0));
}

const isIOS = () => /iPad|iPhone|iPod/.test(navigator.userAgent);
const isInstalled = () =>
  window.matchMedia("(display-mode: standalone)").matches ||
  (navigator as Navigator & { standalone?: boolean }).standalone === true;

/** Activa o desactiva los avisos push en este dispositivo. */
export function PushToggle({ publicKey }: { publicKey: string | null }) {
  const [state, setState] = useState<State>("loading");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  useEffect(() => {
    (async () => {
      if (!publicKey || !("serviceWorker" in navigator) || !("PushManager" in window)) {
        // En el iPhone los avisos solo existen en la app agregada a la pantalla de inicio.
        setState(isIOS() && !isInstalled() ? "needs-install" : "unsupported");
        return;
      }
      if (Notification.permission === "denied") return setState("blocked");
      const check = (async () => {
        const registration = await navigator.serviceWorker.register("/sw.js", { scope: "/", updateViaCache: "none" });
        return registration.pushManager.getSubscription();
      })();
      // Si el navegador no responde, no se queda esperando para siempre.
      const timeout = new Promise<never>((_, reject) => setTimeout(() => reject(new Error("timeout")), 8000));
      const subscription = await Promise.race([check, timeout]);
      setState(subscription ? "on" : "off");
    })().catch(() => setState("unsupported"));
  }, [publicKey]);

  function enable() {
    start(async () => {
      setError(null);
      try {
        // El permiso se pide con el toque del botón: iOS no lo permite de otra forma.
        const permission = await Notification.requestPermission();
        if (permission !== "granted") {
          setState(permission === "denied" ? "blocked" : "off");
          return;
        }
        const registration = await navigator.serviceWorker.ready;
        const subscription = await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: keyToBytes(publicKey!),
        });
        const result = await savePushSubscription(subscription.toJSON());
        if (result.error) {
          await subscription.unsubscribe();
          setError(result.error);
          return;
        }
        setState("on");
      } catch {
        setError("No se pudieron activar los avisos. Probá de nuevo.");
      }
    });
  }

  function disable() {
    start(async () => {
      const registration = await navigator.serviceWorker.ready;
      const subscription = await registration.pushManager.getSubscription();
      if (subscription) {
        await removePushSubscription(subscription.endpoint);
        await subscription.unsubscribe();
      }
      setState("off");
    });
  }

  const note: Partial<Record<State, string>> = {
    loading: "Revisando si este dispositivo puede recibir avisos…",
    unsupported: "Este navegador no permite avisos.",
    "needs-install":
      "En el iPhone, los avisos funcionan desde la app: abrí Nightspend desde el ícono de la pantalla de inicio y activalos ahí.",
    blocked: "Los avisos están bloqueados. Activalos en los ajustes del teléfono → Notificaciones → Nightspend.",
  };

  return (
    <div className="space-y-2">
      {state === "on" && (
        <p className="flex items-center gap-2 text-sm">
          <BellRing size={16} className="text-good" /> Los avisos están activados en este dispositivo.
        </p>
      )}
      {note[state] && <p className="text-sm text-muted">{note[state]}</p>}
      {(state === "off" || state === "on") && (
        <button
          type="button"
          onClick={state === "on" ? disable : enable}
          disabled={pending}
          className={state === "on" ? "btn w-full" : "btn btn-primary w-full"}
        >
          {pending ? "Un momento…" : state === "on" ? "Desactivar avisos en este dispositivo" : "Activar avisos"}
        </button>
      )}
      {error && (
        <p role="alert" className="text-sm text-bad">
          {error}
        </p>
      )}
    </div>
  );
}
