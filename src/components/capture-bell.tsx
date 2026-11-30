"use client";

import { Bell, ChevronDown, MapPin, Trash2 } from "lucide-react";
import { useEffect, useState } from "react";
import { confirmCapture, discardCapture } from "@/app/actions";
import { money, moneyInput, shortDate } from "@/lib/format";
import type { Currency } from "@/db/schema";
import { ExpenseForm, type ExpenseOptions } from "./expense-form";
import { ActionButton, KeepSheetOpen, Sheet } from "./forms";

export type PendingCapture = {
  id: number;
  amount: number | null;
  currency: Currency;
  date: string | null;
  description: string | null;
  place: string | null;
  rawText: string;
};

function CaptureItem({ capture, options }: { capture: PendingCapture; options: ExpenseOptions }) {
  const [open, setOpen] = useState(false);
  // Si ya cargaste algo con la misma descripción, se proponen su categoría y su medio de pago.
  const previous = capture.description
    ? options.suggestions.find((s) => s.description.toLowerCase() === capture.description!.toLowerCase())
    : undefined;

  return (
    <li className="border-b border-line last:border-b-0">
      <button
        type="button"
        onClick={() => setOpen(!open)}
        aria-expanded={open}
        className="flex min-h-14 w-full cursor-pointer items-center gap-3 py-2 text-left"
      >
        <div className="min-w-0 flex-1">
          <p className="truncate">{capture.description ?? "Sin destinatario"}</p>
          <p className="flex items-center gap-1 truncate text-xs text-muted">
            {capture.date ? shortDate(capture.date) : "Sin fecha"}
            {capture.place && (
              <>
                {" · "}
                <MapPin size={12} className="shrink-0" /> <span className="truncate">{capture.place}</span>
              </>
            )}
          </p>
        </div>
        <span className="num shrink-0">{capture.amount != null ? money(capture.amount, capture.currency) : "Sin monto"}</span>
        <ChevronDown size={16} className={`shrink-0 text-muted transition-transform ${open ? "rotate-180" : ""}`} />
      </button>
      {open && (
        <div className="pb-4">
          <ExpenseForm
            action={confirmCapture}
            hiddenId={capture.id}
            submitLabel="Guardar en mis gastos"
            options={options}
            initial={{
              description: capture.description ?? "",
              amount: capture.amount != null ? moneyInput(capture.amount) : undefined,
              currency: capture.currency,
              date: capture.date ?? options.today,
              categoryId: previous?.categoryId,
              paymentMethodId: previous?.paymentMethodId,
            }}
          />
          <ActionButton
            action={discardCapture}
            fields={{ id: capture.id }}
            confirm="Tocá de nuevo para eliminar"
            pendingLabel="Eliminando…"
            className="btn mt-2 w-full text-bad"
          >
            <Trash2 size={16} /> Eliminar, no la hice
          </ActionButton>
          <details className="mt-3 text-xs text-muted">
            <summary className="cursor-pointer">Texto del comprobante</summary>
            <pre className="mt-2 whitespace-pre-wrap rounded-lg bg-surface-2 p-3 font-sans">{capture.rawText}</pre>
          </details>
        </div>
      )}
    </li>
  );
}

/**
 * Campanita con las compras que mandó el atajo del iPhone. Al tocarla se abre un panel
 * para guardar cada una como gasto o eliminarla; el panel queda abierto entre una y otra.
 */
export function CaptureBell({
  captures,
  options,
  variant,
  className = "",
}: {
  captures: PendingCapture[];
  options: ExpenseOptions;
  /** Hay una campanita para el celular y otra para la compu: se abre sola solo la visible. */
  variant: "mobile" | "desktop";
  className?: string;
}) {
  const count = captures.length;
  // Al tocar el aviso de una compra guardada se llega con ?compras=1: el panel se abre solo.
  const [autoOpen, setAutoOpen] = useState(false);
  useEffect(() => {
    const url = new URL(window.location.href);
    if (url.searchParams.get("compras") !== "1") return;
    if (window.matchMedia("(min-width: 768px)").matches !== (variant === "desktop")) return;
    setAutoOpen(true);
    url.searchParams.delete("compras");
    window.history.replaceState(window.history.state, "", url.pathname + url.search + url.hash);
  }, [variant]);
  return (
    <Sheet
      autoOpen={autoOpen}
      title="Compras por confirmar"
      triggerLabel={count ? `Compras por confirmar: ${count}` : "Compras por confirmar"}
      triggerClassName={`flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center rounded-full text-muted hover:text-ink ${className}`}
      trigger={
        // El número se ubica respecto del ícono: el botón puede venir posicionado desde afuera.
        <span className="relative flex">
          <Bell size={20} className={count ? "text-ink" : undefined} />
          {count > 0 && (
            <span className="num absolute -top-2 -right-2.5 flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-primary px-1 text-[11px] font-semibold text-white">
              {count > 99 ? "99+" : count}
            </span>
          )}
        </span>
      }
    >
      {count === 0 ? (
        <p className="py-6 text-center text-sm text-muted">
          No hay compras por confirmar. Las que guardes con el atajo del iPhone se acumulan acá.{" "}
          {/* Navegación completa: con un Link el panel quedaría abierto encima de Ajustes. */}
          <a href="/ajustes#atajo" className="underline">
            Configurar el atajo
          </a>
        </p>
      ) : (
        <KeepSheetOpen>
          <p className="mb-1 text-sm text-muted">Tocá una para revisarla y guardarla en tus gastos.</p>
          <ul>
            {captures.map((capture) => (
              <CaptureItem key={capture.id} capture={capture} options={options} />
            ))}
          </ul>
        </KeepSheetOpen>
      )}
    </Sheet>
  );
}
