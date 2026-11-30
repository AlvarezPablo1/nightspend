import type { Metadata } from "next";
import { AuthLink, AuthShell } from "@/components/auth-shell";

export const metadata: Metadata = { title: "Atajo del iPhone · Nightspend" };

const PROBLEMS = {
  token: {
    title: "El atajo no tiene una dirección válida",
    text: "Puede que hayas generado una dirección nueva o que se haya copiado incompleta. En Nightspend, entrá a Ajustes → Atajo del iPhone, generá una dirección y reemplazala en la acción “Obtener contenido de URL” del atajo.",
  },
  vacio: {
    title: "No llegó el texto del comprobante",
    text: "Revisá que el atajo tenga “Extraer texto” de la captura y que, en “Obtener contenido de URL”, el cuerpo sea “Archivo” con ese texto. Si el comprobante era una imagen sin texto legible, cargá la compra a mano.",
  },
  limite: {
    title: "Mandaste muchos comprobantes seguidos",
    text: "Por seguridad hay un límite por hora. Probá de nuevo en un rato.",
  },
} as const;

/** Lo que abre el atajo cuando algo sale mal. Se ve sin sesión: Safari puede no tenerla. */
export default async function ShortcutProblemPage({ searchParams }: { searchParams: Promise<{ problema?: string }> }) {
  const key = (await searchParams).problema;
  const problem = key && key in PROBLEMS ? PROBLEMS[key as keyof typeof PROBLEMS] : PROBLEMS.token;
  return (
    <AuthShell title={problem.title}>
      <p className="card text-sm">{problem.text}</p>
      <div className="mt-2">
        <AuthLink href="/ajustes#atajo">Ir a Ajustes</AuthLink>
      </div>
    </AuthShell>
  );
}
