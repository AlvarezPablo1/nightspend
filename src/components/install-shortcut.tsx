"use client";

import { Download } from "lucide-react";
import { useEffect, useState } from "react";

const FILE = "/atajo-nightspend.shortcut";

/**
 * Abre la app Atajos con el atajo listo para importar. Con un link común, la app instalada
 * en la pantalla de inicio muestra el archivo a pantalla completa y no hay forma de volver.
 * Por si Atajos no responde al enlace, queda un link que abre el archivo en Safari.
 */
export function InstallShortcut() {
  const [origin, setOrigin] = useState("");
  useEffect(() => setOrigin(window.location.origin), []);
  const importUrl = origin
    ? `shortcuts://import-shortcut?url=${encodeURIComponent(origin + FILE)}&name=Nightspend`
    : undefined;

  return (
    <>
      <a href={importUrl} aria-disabled={!importUrl} className="btn w-full">
        <Download size={16} /> Instalar atajo
      </a>
      <a href={FILE} target="_blank" rel="noopener" className="mt-1 inline-flex min-h-11 items-center text-xs text-muted underline">
        ¿No se abre Atajos? Abrí el archivo en Safari
      </a>
    </>
  );
}
