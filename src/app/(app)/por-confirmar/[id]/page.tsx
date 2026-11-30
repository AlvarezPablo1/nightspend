import { and, eq } from "drizzle-orm";
import { ChevronLeft, MapPin, Trash2 } from "lucide-react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { confirmCapture, discardCapture } from "@/app/actions";
import { ExpenseForm } from "@/components/expense-form";
import { ActionButton } from "@/components/forms";
import { db } from "@/db";
import * as s from "@/db/schema";
import { currentUserId } from "@/lib/auth";
import { moneyInput, today } from "@/lib/format";
import { activeCategories, activeMethods, expenseSuggestions } from "@/lib/queries";

export default async function CapturePage({ params }: { params: Promise<{ id: string }> }) {
  const id = Number((await params).id);
  if (!Number.isInteger(id)) notFound();
  const userId = await currentUserId();
  const [[capture], categories, methods, suggestions] = await Promise.all([
    db
      .select()
      .from(s.capturedExpenses)
      .where(and(eq(s.capturedExpenses.id, id), eq(s.capturedExpenses.userId, userId))),
    activeCategories(userId),
    activeMethods(userId),
    expenseSuggestions(userId),
  ]);
  if (!capture) notFound();

  const back = (
    <Link href="/por-confirmar" className="mb-3 inline-flex min-h-11 items-center gap-1 text-sm text-muted">
      <ChevronLeft size={18} /> Por confirmar
    </Link>
  );

  if (capture.status !== "pendiente") {
    return (
      <>
        {back}
        <p className="card text-sm">
          {capture.status === "confirmada" ? "Esta compra ya está en tus gastos." : "Esta compra se descartó."}{" "}
          {capture.expenseId && (
            <Link href={`/gastos/${capture.expenseId}`} className="underline">
              Ver el gasto
            </Link>
          )}
        </p>
      </>
    );
  }

  // Si ya cargaste algo con la misma descripción, se proponen su categoría y su medio de pago.
  const previous = capture.description
    ? suggestions.find((x) => x.description.toLowerCase() === capture.description!.toLowerCase())
    : undefined;

  return (
    <>
      {back}
      <h1 className="mb-1 text-2xl font-semibold tracking-tight">¿Hiciste esta compra?</h1>
      <p className="mb-5 text-sm text-muted">Revisá lo que leí del comprobante, elegí la categoría y confirmala.</p>
      {capture.place && (
        <p className="mb-3 flex items-center gap-1.5 text-sm text-muted">
          <MapPin size={14} className="shrink-0" /> {capture.place}
        </p>
      )}
      <div className="card">
        <ExpenseForm
          action={confirmCapture}
          hiddenId={capture.id}
          submitLabel="Confirmar compra"
          options={{ categories, methods, suggestions, today: today() }}
          initial={{
            description: capture.description ?? "",
            amount: capture.amount != null ? moneyInput(capture.amount) : undefined,
            currency: capture.currency,
            date: capture.date ?? today(),
            categoryId: previous?.categoryId,
            paymentMethodId: previous?.paymentMethodId,
          }}
        />
      </div>
      <ActionButton
        action={discardCapture}
        fields={{ id: capture.id }}
        confirm="Tocá de nuevo para descartar"
        className="btn mt-3 w-full text-bad"
      >
        <Trash2 size={16} /> No la hice, descartar
      </ActionButton>
      <details className="mt-6 text-sm text-muted">
        <summary className="cursor-pointer">Texto del comprobante</summary>
        <pre className="mt-2 whitespace-pre-wrap rounded-lg bg-surface-2 p-3 font-sans text-xs">{capture.rawText}</pre>
      </details>
    </>
  );
}
