"use client";

import { Check, Copy } from "lucide-react";
import { useState, useTransition } from "react";
import { createCaptureToken } from "@/app/actions";

/** Genera la dirección personal del atajo (lleva el token) y la muestra una sola vez. */
export function CaptureToken({ configured }: { configured: boolean }) {
  const [token, setToken] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const [armed, setArmed] = useState(false);

  function generate() {
    // Reemplazar un token que ya funciona deja de lado el atajo actual: se pide confirmación.
    if (configured && !token && !armed) {
      setArmed(true);
      setTimeout(() => setArmed(false), 4000);
      return;
    }
    start(async () => {
      const result = await createCaptureToken();
      setError(result.error ?? null);
      setToken(result.token ?? null);
      setArmed(false);
    });
  }

  async function copy(label: string, value: string) {
    try {
      await navigator.clipboard.writeText(value);
      setCopied(label);
      setTimeout(() => setCopied(null), 2000);
    } catch {
      setError("No pude copiar. Seleccioná el texto y copialo a mano.");
    }
  }

  const origin = typeof window === "undefined" ? "" : window.location.origin;
  const fields = token ? [{ label: "Tu dirección personal", value: `${origin}/api/capturas?token=${token}` }] : [];

  return (
    <div className="space-y-3">
      {fields.map((f) => (
        <div key={f.label}>
          <span className="label">{f.label}</span>
          <div className="flex gap-2">
            <input readOnly value={f.value} className="input num min-w-0 flex-1 text-xs" onFocus={(e) => e.target.select()} />
            <button
              type="button"
              onClick={() => copy(f.label, f.value)}
              aria-label={`Copiar ${f.label}`}
              className="btn shrink-0 px-3"
            >
              {copied === f.label ? <Check size={16} /> : <Copy size={16} />}
            </button>
          </div>
        </div>
      ))}
      {token && (
        <p className="text-xs text-warn">
          Copiala ahora: por seguridad no se vuelve a mostrar. Es privada: con ella cualquiera puede mandarte compras. Si la
          perdés, generá otra.
        </p>
      )}
      {error && (
        <p role="alert" className="text-sm text-bad">
          {error}
        </p>
      )}
      <button type="button" onClick={generate} disabled={pending} className={token ? "btn w-full" : "btn btn-primary w-full"}>
        {pending
          ? "Generando…"
          : armed
            ? "Tocá de nuevo: el atajo actual deja de funcionar"
            : configured || token
              ? "Generar una dirección nueva"
              : "Generar mi dirección para el atajo"}
      </button>
    </div>
  );
}
