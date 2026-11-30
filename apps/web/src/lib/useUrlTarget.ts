// Para que un enlace (por ejemplo, del asistente) abra una pantalla ya ubicada.
import { useEffect } from 'react';
import { useLocation, useSearchParams } from 'react-router-dom';

/**
 * Baja hasta la sección del #ancla. Las pantallas cargan sus datos después de montarse, así que se
 * reintenta unos segundos hasta que el elemento exista.
 */
export function useScrollToHash() {
  const { hash, key } = useLocation();
  useEffect(() => {
    if (!hash) return;
    let intentos = 0;
    let timer: ReturnType<typeof setTimeout>;
    const ir = () => {
      const el = document.getElementById(hash.slice(1));
      if (el) {
        el.scrollIntoView({ behavior: 'smooth', block: 'start' });
        // Un segundo ajuste por si algo que carga más arriba la corrió de lugar.
        timer = setTimeout(() => el.scrollIntoView({ behavior: 'smooth', block: 'start' }), 700);
      } else if (intentos++ < 30) timer = setTimeout(ir, 150);
    };
    ir();
    return () => clearTimeout(timer);
  }, [hash, key]);
}

/** Abre la pestaña de ?tab=… cada vez que se llega con un enlace (aunque ya se esté en la pantalla). */
export function useTabFromUrl<T extends string>(pestanas: readonly T[], setTab: (t: T) => void) {
  const [params] = useSearchParams();
  const { key } = useLocation();
  const pedida = params.get('tab');
  useEffect(() => {
    if (pedida && (pestanas as readonly string[]).includes(pedida)) setTab(pedida as T);
    // Solo al navegar: cambiar de pestaña a mano no tiene que volver a la del enlace.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);
}
