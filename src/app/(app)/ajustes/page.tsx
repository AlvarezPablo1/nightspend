import { asc, eq } from "drizzle-orm";
import { Download, Plus } from "lucide-react";
import Link from "next/link";
import { saveCategory, saveDollarType, saveMethod, toggleCategoryArchived, toggleMethodArchived } from "@/app/actions";
import { ActionButton, ActionForm, EditSheet, Field, Sheet } from "@/components/forms";
import { PageTitle, SectionTitle } from "@/components/ui";
import { db } from "@/db";
import { categories, paymentMethods, users } from "@/db/schema";
import { CaptureToken } from "@/components/capture-token";
import { currentUserId, requireSession } from "@/lib/auth";
import { DOLLAR_TYPES, getDollarType, todayRates } from "@/lib/dollar";
import { currentMonth, money, monthName } from "@/lib/format";
import { availableMonths } from "@/lib/queries";

const METHOD_TYPES = { efectivo: "Efectivo", debito: "Débito", transferencia: "Transferencia", credito: "Crédito" };

function CategoryFields({ category }: { category?: typeof categories.$inferSelect }) {
  return (
    <>
      {category && <input type="hidden" name="id" value={category.id} />}
      <Field label="Nombre">
        <input name="name" required defaultValue={category?.name} autoComplete="off" className="input" />
      </Field>
    </>
  );
}

function MethodFields({ method }: { method?: typeof paymentMethods.$inferSelect }) {
  return (
    <>
      {method && <input type="hidden" name="id" value={method.id} />}
      <Field label="Nombre">
        <input name="name" required defaultValue={method?.name} autoComplete="off" className="input" />
      </Field>
      <Field label="Tipo">
        <select name="type" defaultValue={method?.type ?? "credito"} className="input">
          {Object.entries(METHOD_TYPES).map(([value, label]) => (
            <option key={value} value={value}>
              {label}
            </option>
          ))}
        </select>
      </Field>
    </>
  );
}

export default async function SettingsPage() {
  const userId = await currentUserId();
  const session = await requireSession();
  const [cats, methods, dollarType, rates, months, [account]] = await Promise.all([
    db
      .select()
      .from(categories)
      .where(eq(categories.userId, userId))
      .orderBy(asc(categories.archived), asc(categories.sortOrder), asc(categories.name)),
    db
      .select()
      .from(paymentMethods)
      .where(eq(paymentMethods.userId, userId))
      .orderBy(asc(paymentMethods.archived), asc(paymentMethods.id)),
    getDollarType(userId),
    todayRates(),
    availableMonths(userId),
    session.role === "user"
      ? db.select({ captureTokenHash: users.captureTokenHash }).from(users).where(eq(users.id, userId))
      : Promise.resolve([]),
  ]);

  const edit = (title: string, children: React.ReactNode) => <EditSheet title={title}>{children}</EditSheet>;

  return (
    <>
      <PageTitle title="Ajustes" />

      <SectionTitle
        action={
          <Sheet title="Nueva categoría" triggerLabel="Agregar categoría" triggerClassName="flex h-8 w-8 cursor-pointer items-center justify-center text-muted" trigger={<Plus size={18} />}>
            <ActionForm action={saveCategory} resetOnSuccess>
              <CategoryFields />
            </ActionForm>
          </Sheet>
        }
      >
        Categorías
      </SectionTitle>
      <div className="card py-1">
        {cats.map((c) => (
          <div key={c.id} className={`row min-h-13 py-1! ${c.archived ? "opacity-50" : ""}`}>
            <div className="min-w-0 flex-1">
              <p className="truncate">{c.name}</p>
              {c.archived && <p className="text-xs text-muted">Archivada</p>}
            </div>
            {edit(
              `Editar ${c.name}`,
              <>
                <ActionForm action={saveCategory}>
                  <CategoryFields category={c} />
                </ActionForm>
                <ActionButton action={toggleCategoryArchived} fields={{ id: c.id }} className="btn mt-2 w-full">
                  {c.archived ? "Reactivar" : "Archivar"}
                </ActionButton>
              </>,
            )}
          </div>
        ))}
      </div>

      <SectionTitle
        action={
          <Sheet title="Nuevo medio de pago" triggerLabel="Agregar medio de pago" triggerClassName="flex h-8 w-8 cursor-pointer items-center justify-center text-muted" trigger={<Plus size={18} />}>
            <ActionForm action={saveMethod} resetOnSuccess>
              <MethodFields />
            </ActionForm>
          </Sheet>
        }
      >
        Medios de pago
      </SectionTitle>
      <div className="card py-1">
        {methods.map((m) => (
          <div key={m.id} className={`row py-1! ${m.archived ? "opacity-50" : ""}`}>
            <div className="min-w-0 flex-1">
              <p className="truncate">{m.name}</p>
              <p className="text-xs text-muted">{m.archived ? "Archivado" : METHOD_TYPES[m.type]}</p>
            </div>
            {edit(
              `Editar ${m.name}`,
              <>
                <ActionForm action={saveMethod}>
                  <MethodFields method={m} />
                </ActionForm>
                <ActionButton action={toggleMethodArchived} fields={{ id: m.id }} className="btn mt-2 w-full">
                  {m.archived ? "Reactivar" : "Archivar"}
                </ActionButton>
              </>,
            )}
          </div>
        ))}
      </div>

      <SectionTitle>Cotización del dólar</SectionTitle>
      <div className="card">
        <ActionForm action={saveDollarType} submitLabel="Guardar tipo de dólar" pendingLabel="Guardando…">
          <Field label="Tipo de dólar para convertir a pesos">
            <select name="dollarType" defaultValue={dollarType} className="input">
              {Object.entries(DOLLAR_TYPES).map(([value, label]) => {
                const rate = rates[value as keyof typeof DOLLAR_TYPES];
                return (
                  <option key={value} value={value}>
                    {label}
                    {rate ? ` · hoy ${money(Math.round(rate * 100))}` : ""}
                  </option>
                );
              })}
            </select>
          </Field>
          {Object.keys(rates).length === 0 && (
            <p role="status" className="text-xs text-warn">
              No pude obtener las cotizaciones de hoy. Si cargás algo en dólares, vas a poder escribir la cotización a mano.
            </p>
          )}
          <p className="text-xs text-muted">
            Se usa la cotización del día de cada movimiento: venta en los gastos y compra en los ingresos. Lo que ya está cargado conserva su cotización.
          </p>
        </ActionForm>
      </div>

      <div id="atajo" className="scroll-mt-4">
        <SectionTitle>Atajo del iPhone</SectionTitle>
      </div>
      {session.role === "guest" ? (
        <p className="card text-sm text-muted">El atajo para cargar comprobantes no está disponible en el modo invitado.</p>
      ) : (
        <div className="card space-y-4">
          <p className="text-sm">
            Con un comprobante en pantalla (un pago con QR, una transferencia), tocás dos veces la parte de atrás del iPhone y
            la compra llega a <Link href="/por-confirmar" className="underline">Por confirmar</Link>, con el monto, el
            destinatario y la fecha que se puedan leer.
          </p>
          <p className="text-xs text-muted">
            {account?.captureTokenHash ? "El atajo está configurado." : "Todavía no configuraste el atajo."}
          </p>
          <CaptureToken configured={!!account?.captureTokenHash} />
          <details className="text-sm">
            <summary className="cursor-pointer font-medium">Cómo armar el atajo</summary>
            <ol className="mt-3 list-decimal space-y-2 pl-5 text-muted">
              <li>Generá el token y dejá esta pantalla abierta para copiar los datos.</li>
              <li>
                En la app <span className="text-ink">Atajos</span>, creá un atajo nuevo llamado &quot;Nightspend&quot; y agregá
                estas acciones en orden:
                <ol className="mt-2 list-[lower-alpha] space-y-1.5 pl-5">
                  <li>
                    <span className="text-ink">Hacer captura de pantalla</span>.
                  </li>
                  <li>
                    <span className="text-ink">Extraer texto de la imagen</span>, con la captura.
                  </li>
                  <li>
                    <span className="text-ink">Obtener ubicación actual</span> (opcional, para guardar dónde fue la compra).
                  </li>
                  <li>
                    <span className="text-ink">Obtener contenido de URL</span>: pegá la dirección, elegí método{" "}
                    <span className="text-ink">POST</span>, agregá el encabezado{" "}
                    <span className="text-ink">Authorization</span> con el valor copiado, y en Cuerpo elegí{" "}
                    <span className="text-ink">JSON</span> con dos campos de texto: <span className="text-ink">texto</span>{" "}
                    = Texto extraído, y <span className="text-ink">lugar</span> = Ubicación actual.
                  </li>
                  <li>
                    <span className="text-ink">Obtener valor del diccionario</span>: la clave{" "}
                    <span className="text-ink">url</span> del contenido de la URL.
                  </li>
                  <li>
                    <span className="text-ink">Abrir URL</span> con ese valor: te lleva a confirmar la compra.
                  </li>
                </ol>
              </li>
              <li>
                En el iPhone: Ajustes → Accesibilidad → Tocar → <span className="text-ink">Toque atrás</span> → Doble toque →
                elegí el atajo &quot;Nightspend&quot;.
              </li>
              <li>
                La compra se abre en Safari: la primera vez vas a tener que iniciar sesión ahí también.
              </li>
            </ol>
          </details>
        </div>
      )}

      <SectionTitle>Backup</SectionTitle>
      <form method="get" action="/api/export/excel" className="card space-y-3">
        <Field label="¿Qué querés descargar?">
          <select name="mes" defaultValue={currentMonth()} className="input">
            {[...months].reverse().map((m) => (
              <option key={m} value={m}>
                {monthName(m).replace(/^./, (c) => c.toUpperCase())}
              </option>
            ))}
            <option value="todos">Todos los meses</option>
          </select>
        </Field>
        <div className="grid grid-cols-2 gap-2">
          <button type="submit" formAction="/api/export/excel" className="btn">
            <Download size={16} /> Excel
          </button>
          <button type="submit" formAction="/api/export/csv" className="btn">
            <Download size={16} /> CSV
          </button>
        </div>
        <p className="text-xs text-muted">
          El Excel de un mes trae gastos, ingresos y cuotas de ese mes. Con &quot;Todos los meses&quot; suma fijos, deudas y wishlist. El CSV trae solo gastos.
        </p>
      </form>
    </>
  );
}
