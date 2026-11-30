import { Download } from "lucide-react";

/**
 * Abre el archivo del atajo en Safari, donde se toca "Abrir en Atajos" para instalarlo.
 * Con un link común, la app instalada en la pantalla de inicio muestra el archivo a pantalla
 * completa y no hay forma de volver; y el enlace shortcuts://import-shortcut solo acepta
 * links de iCloud, no un archivo propio.
 */
export function InstallShortcut() {
  return (
    <>
      <a href="/atajo-nightspend.shortcut" target="_blank" rel="noopener" className="btn w-full">
        <Download size={16} /> Instalar atajo
      </a>
      <p className="mt-2 text-xs text-muted">
        Se abre en Safari: tocá <span className="text-ink">Abrir en &quot;Atajos&quot;</span> y después{" "}
        <span className="text-ink">Agregar atajo</span>. Para volver, cerrá Safari.
      </p>
    </>
  );
}
