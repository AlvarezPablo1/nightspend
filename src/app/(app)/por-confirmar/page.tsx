import { ChevronRight, MapPin, Trash2 } from "lucide-react";
import Link from "next/link";
import { discardCapture } from "@/app/actions";
import { ActionButton } from "@/components/forms";
import { Empty, PageTitle } from "@/components/ui";
import { currentUserId } from "@/lib/auth";
import { money, shortDate } from "@/lib/format";
import { pendingCaptures } from "@/lib/queries";

export default async function PendingCapturesPage() {
  const captures = await pendingCaptures(await currentUserId());
  return (
    <>
      <PageTitle title="Por confirmar" />
      {captures.length === 0 ? (
        <Empty>
          No hay compras por confirmar. Las que mandes con el atajo del iPhone aparecen acá.{" "}
          <Link href="/ajustes#atajo" className="underline">
            Configurar el atajo
          </Link>
        </Empty>
      ) : (
        <section className="card py-1">
          {captures.map((c) => (
            <div key={c.id} className="row">
              <Link href={`/por-confirmar/${c.id}`} className="flex min-w-0 flex-1 items-center gap-3">
                <div className="min-w-0 flex-1">
                  <p className="truncate">{c.description ?? "Sin destinatario"}</p>
                  <p className="flex items-center gap-1 truncate text-xs text-muted">
                    {c.date ? shortDate(c.date) : "Sin fecha"}
                    {c.place && (
                      <>
                        {" · "}
                        <MapPin size={12} className="shrink-0" /> <span className="truncate">{c.place}</span>
                      </>
                    )}
                  </p>
                </div>
                <span className="num shrink-0">{c.amount != null ? money(c.amount, c.currency) : "Sin monto"}</span>
                <ChevronRight size={16} className="shrink-0 text-muted" />
              </Link>
              <ActionButton
                action={discardCapture}
                fields={{ id: c.id }}
                confirm="Tocá de nuevo para descartar"
                label={`Descartar ${c.description ?? "compra"}`}
                className="ml-1 flex h-11 w-11 shrink-0 cursor-pointer items-center justify-center text-muted"
              >
                <Trash2 size={16} />
              </ActionButton>
            </div>
          ))}
        </section>
      )}
    </>
  );
}
