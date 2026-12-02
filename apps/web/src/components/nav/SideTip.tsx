import { useCallback, useState, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

// Tooltip para el sidebar colapsado: muestra el nombre de la sección a la derecha del botón. Se dibuja en un
// portal con posición fija porque el menú lateral tiene scroll/overflow y un tooltip normal quedaría recortado.
// Uso: const tip = useSideTip(collapsed); <a {...tip.bind('Órdenes')}> … </a>  y al final {tip.node}
export function useSideTip(enabled: boolean) {
  const [tip, setTip] = useState<{ label: string; top: number; left: number } | null>(null);

  const show = useCallback((label: string, el: HTMLElement) => {
    const r = el.getBoundingClientRect();
    setTip({ label, top: r.top + r.height / 2, left: r.right + 10 });
  }, []);
  const hide = useCallback(() => setTip(null), []);

  const bind = (label: string) =>
    enabled
      ? {
          onMouseEnter: (e: React.MouseEvent<HTMLElement>) => show(label, e.currentTarget),
          onMouseLeave: hide,
          onFocus: (e: React.FocusEvent<HTMLElement>) => show(label, e.currentTarget),
          onBlur: hide,
          'aria-label': label,
        }
      : {};

  const node: ReactNode = enabled && tip
    ? createPortal(
        <div
          role="tooltip"
          className="pointer-events-none fixed z-[70] -translate-y-1/2 whitespace-nowrap rounded-lg border border-gold/30 bg-ink-soft/95 px-2.5 py-1.5 text-xs font-medium text-cream shadow-xl shadow-black/50 ring-1 ring-inset ring-gold/10 backdrop-blur-xl animate-modal-backdrop"
          style={{ top: tip.top, left: tip.left }}
        >
          {tip.label}
          <span aria-hidden className="absolute right-full top-1/2 -mt-1 h-2 w-2 translate-x-1 rotate-45 border-b border-l border-gold/30 bg-ink-soft" />
        </div>,
        document.body,
      )
    : null;

  return { bind, node };
}
