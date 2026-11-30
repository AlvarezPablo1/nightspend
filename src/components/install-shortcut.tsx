import { Download } from "lucide-react";

/**
 * Link directo al archivo del atajo: el iPhone lo muestra a pantalla completa con
 * "Abrir en Atajos". Desde la app instalada esa pantalla no tiene botón para volver.
 */
export function InstallShortcut() {
  return (
    <>
      <a href="/atajo-nightspend.shortcut" download="Nightspend.shortcut" className="btn w-full">
        <Download size={16} /> Instalar atajo
      </a>
      <p className="mt-2 text-xs text-muted">
        Tocá <span className="text-ink">Abrir en &quot;Atajos&quot;</span> y después{" "}
        <span className="text-ink">Agregar atajo</span>.
      </p>
    </>
  );
}
