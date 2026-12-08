"use client";

import { CheckCircle2, X } from "lucide-react";
import { useEffect, useState } from "react";

const NOTICE_EVENT = "nightspend:notice";
const SECONDS = 8;

/** Muestra un aviso breve después de una acción, aunque el panel que la hizo ya se haya cerrado. */
export function showNotice(message: string) {
  window.dispatchEvent(new CustomEvent(NOTICE_EVENT, { detail: message }));
}

export function NoticeHost() {
  const [message, setMessage] = useState<string | null>(null);

  useEffect(() => {
    const onNotice = (event: Event) => setMessage((event as CustomEvent<string>).detail);
    window.addEventListener(NOTICE_EVENT, onNotice);
    return () => window.removeEventListener(NOTICE_EVENT, onNotice);
  }, []);

  useEffect(() => {
    if (!message) return;
    const timer = setTimeout(() => setMessage(null), SECONDS * 1000);
    return () => clearTimeout(timer);
  }, [message]);

  if (!message) return null;
  return (
    <div
      role="status"
      className="fixed inset-x-4 bottom-[calc(80px+env(safe-area-inset-bottom))] z-50 mx-auto flex max-w-md items-start gap-3 rounded-xl border border-good/40 bg-surface px-4 py-3 shadow-2xl shadow-black/50 md:bottom-6"
    >
      <CheckCircle2 size={18} className="mt-0.5 shrink-0 text-good" />
      <p className="flex-1 text-sm">{message}</p>
      <button
        type="button"
        onClick={() => setMessage(null)}
        aria-label="Cerrar aviso"
        className="-m-2 flex h-9 w-9 shrink-0 cursor-pointer items-center justify-center text-muted"
      >
        <X size={16} />
      </button>
    </div>
  );
}
