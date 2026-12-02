import type { LucideIcon } from 'lucide-react';

// Piezas visuales compartidas por las barras de navegación inferiores (público, recomendador y admin) y por
// el panel "Más": el ícono va dentro de un botón de esquinas redondeadas con borde. El estado activo se
// marca con borde y fondo dorados. Todo el estilo vive acá para que cambiarlo sea tocar un solo archivo.

/** Botón con borde y el ícono en el medio. */
export function NavIconBox({ icon: Icon, active, badge, size = 'tab' }: Readonly<{
  icon: LucideIcon; active: boolean; badge?: number; size?: 'tab' | 'tile' | 'side';
}>) {
  const dims = size === 'tab' ? 'h-9 w-12 rounded-xl' : size === 'side' ? 'h-8 w-8 rounded-xl' : 'h-11 w-11 rounded-2xl';
  return (
    <span
      className={`relative flex items-center justify-center border transition-all duration-150 ${dims} ${
        active
          ? 'border-gold/70 bg-gold/15 text-gold shadow-[0_0_14px_-4px_rgba(200,168,90,0.55)]'
          : 'border-cream/15 bg-cream/[0.03] text-cream/60 group-active:scale-95 group-active:border-gold/40'
      }`}
    >
      <Icon className={size === 'tab' ? 'h-[19px] w-[19px]' : size === 'side' ? 'h-4 w-4' : 'h-5 w-5'} strokeWidth={active ? 2.1 : 1.75} aria-hidden />
      {badge != null && badge > 0 && (
        <span className="absolute -top-1.5 -right-1.5 flex h-4 min-w-4 items-center justify-center rounded-full bg-bordeaux-light px-1 text-[9px] font-bold leading-none text-white ring-2 ring-ink">
          {badge > 99 ? '99+' : badge}
        </span>
      )}
    </span>
  );
}

/** Clases del contenedor de una pestaña de la barra inferior (`active` solo cambia el color de la etiqueta). */
export const tabClass = (active: boolean) =>
  `group flex flex-1 min-w-0 flex-col items-center justify-center gap-1 py-1.5 transition-colors ${
    active ? 'text-gold' : 'text-cream/50'
  }`;

export const tabLabelClass = 'w-full truncate px-0.5 text-center text-[10px] font-medium leading-none';

/** Clases de una baldosa del panel "Más". */
export const tileClass = (active: boolean) =>
  `group flex flex-col items-center justify-center gap-2 rounded-2xl py-3 transition-colors ${
    active ? 'text-gold' : 'text-cream/75 active:bg-gold/5'
  }`;

export const tileLabelClass = 'px-1 text-center text-[11px] font-medium leading-tight';

// ── Desplegables (selectores, buscador de recomendadores, calendario, menú del navbar) ──
/** Panel flotante: redondeado, translúcido, con sombra profunda y animación de escala desde arriba. */
export const dropdownPanel =
  'rounded-2xl border border-gold/25 bg-ink-soft/95 backdrop-blur-xl p-1.5 shadow-2xl shadow-black/60 ring-1 ring-inset ring-gold/10 focus:outline-none origin-top transition duration-150 ease-out data-[closed]:opacity-0 data-[closed]:scale-95 data-[closed]:-translate-y-1';
/** Opción de una lista desplegable. */
export const dropdownOption =
  'cursor-pointer select-none rounded-xl transition-colors data-[focus]:bg-gold/10 data-[selected]:text-gold';
