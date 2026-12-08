import { logout } from "@/app/actions";
import { Suspense } from "react";
import { NavigationLoader } from "@/components/navigation-loader";
import { CaptureBell } from "@/components/capture-bell";
import { Nav } from "@/components/nav";
import { NoticeHost } from "@/components/notice";
import { currentUserId, requireSession } from "@/lib/auth";
import { today } from "@/lib/format";
import { activeCategories, activeMethods, debtPeople, expenseSuggestions, pendingCaptures } from "@/lib/queries";

export const dynamic = "force-dynamic";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const session = await requireSession();
  const userId = await currentUserId();
  const [categories, methods, suggestions, people, pending] = await Promise.all([
    activeCategories(userId),
    activeMethods(userId),
    expenseSuggestions(userId),
    debtPeople(userId),
    // El invitado no puede usar el atajo: no hay compras que mostrar ni campanita.
    session.role === "user" ? pendingCaptures(userId) : Promise.resolve(null),
  ]);
  const captures =
    pending?.map((c) => ({
      id: c.id,
      amount: c.amount,
      currency: c.currency,
      date: c.date,
      description: c.description,
      place: c.place,
      rawText: c.rawText,
    })) ?? null;
  const options = {
    categories: categories.map((c) => ({ id: c.id, name: c.name })),
    methods: methods.map((m) => ({ id: m.id, name: m.name, type: m.type })),
    suggestions,
    today: today(),
    people,
  };
  return (
    <>
      <Suspense>
        <NavigationLoader />
      </Suspense>
      <Nav options={options} captures={captures} />
      <NoticeHost />
      <main className="mx-auto w-full max-w-3xl px-4 pt-[calc(1.25rem+env(safe-area-inset-top))] pb-[calc(88px+env(safe-area-inset-bottom))] md:pb-12 md:pl-64 md:pr-8 md:max-w-none">
        <div className="relative mx-auto max-w-3xl">
          {/* En el celular no hay barra superior: la campanita va arriba a la derecha, a la altura del título. */}
          {captures && <CaptureBell captures={captures} options={options} variant="mobile" className="absolute top-0 -right-2 md:hidden" />}
          {session.role === "guest" && (
            <div role="status" className="mb-4 flex items-center justify-between gap-3 rounded-lg border border-line bg-surface px-3 py-2 text-sm">
              <p className="text-muted">
                <span className="font-medium text-ink">Modo invitado.</span> Datos ficticios, se borran a las 24 horas.
              </p>
              <form action={logout}>
                <button type="submit" className="min-h-9 shrink-0 cursor-pointer px-1 text-ink underline">
                  Salir
                </button>
              </form>
            </div>
          )}
          {children}
        </div>
      </main>
    </>
  );
}
