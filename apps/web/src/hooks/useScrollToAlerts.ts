import { useEffect } from 'react';
import { avisoVisible, primerAviso } from '../lib/alertScroll';

/**
 * Cada vez que aparece (o cambia) un aviso de error en la app (elemento con role="alert"), si no se ve en pantalla
 * lleva la vista hasta él. Uno solo, montado en App: vale para el panel, el portal y la web pública, y para todo
 * formulario o modal nuevo que marque sus errores con role="alert".
 */
export function useScrollToAlerts(): void {
  useEffect(() => {
    if (typeof MutationObserver === 'undefined') return;
    const reduceMotion = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

    const alertOf = (n: Node | null): HTMLElement | null => {
      const el = n instanceof HTMLElement ? n : n?.parentElement ?? null;
      return el?.closest<HTMLElement>('[role="alert"]') ?? null;
    };

    const observer = new MutationObserver((mutations) => {
      const nuevos = new Set<HTMLElement>();
      for (const m of mutations) {
        if (m.type === 'characterData') {
          const a = alertOf(m.target);
          if (a) nuevos.add(a);
          continue;
        }
        for (const n of Array.from(m.addedNodes)) {
          const a = alertOf(n);
          if (a) nuevos.add(a);
          if (n instanceof HTMLElement) n.querySelectorAll<HTMLElement>('[role="alert"]').forEach((x) => nuevos.add(x));
        }
      }
      if (nuevos.size === 0) return;
      // Después de que React termine de pintar (y de cerrar un diálogo de confirmación, si lo había).
      requestAnimationFrame(() => {
        const visibles = Array.from(nuevos)
          .filter((el) => el.isConnected && el.getClientRects().length > 0)
          .map((el) => ({ el, box: el.getBoundingClientRect() }));
        const primero = primerAviso(visibles);
        if (!primero || avisoVisible(primero.box, window.innerHeight)) return;
        primero.el.scrollIntoView({ block: 'center', behavior: reduceMotion ? 'auto' : 'smooth' });
      });
    });

    observer.observe(document.body, { childList: true, subtree: true, characterData: true });
    return () => observer.disconnect();
  }, []);
}
