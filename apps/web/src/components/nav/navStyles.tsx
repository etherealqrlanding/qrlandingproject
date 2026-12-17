import type { LucideIcon } from 'lucide-react';

// Piezas visuales compartidas por las barras de navegación inferiores (público, recomendador y admin) y por
// el panel "Más": el ícono va dentro de un botón de esquinas redondeadas con borde. El estado activo se
// marca con borde y fondo dorados. Todo el estilo vive acá para que cambiarlo sea tocar un solo archivo.

// Colores de las baldosas del panel "Más": cada opción lleva el suyo (por posición) para que el menú no sea
// una grilla gris. Son tonos apagados que conviven con el dorado y el fondo oscuro de la marca.
export const TILE_TONES = [
  { box: 'border-gold/45 bg-gold/20 text-gold-soft', card: 'border-gold/25 from-gold/[0.12]' },
  { box: 'border-rose-400/40 bg-rose-400/15 text-rose-300', card: 'border-rose-400/20 from-rose-400/[0.10]' },
  { box: 'border-sky-400/40 bg-sky-400/15 text-sky-300', card: 'border-sky-400/20 from-sky-400/[0.10]' },
  { box: 'border-emerald-400/40 bg-emerald-400/15 text-emerald-300', card: 'border-emerald-400/20 from-emerald-400/[0.10]' },
  { box: 'border-violet-400/40 bg-violet-400/15 text-violet-300', card: 'border-violet-400/20 from-violet-400/[0.10]' },
  { box: 'border-orange-400/40 bg-orange-400/15 text-orange-300', card: 'border-orange-400/20 from-orange-400/[0.10]' },
] as const;
const toneOf = (i: number) => TILE_TONES[((i % TILE_TONES.length) + TILE_TONES.length) % TILE_TONES.length];

/** Botón con borde y el ícono en el medio. */
export function NavIconBox({ icon: Icon, active, badge, size = 'tab', tone = 0 }: Readonly<{
  icon: LucideIcon; active: boolean; badge?: number; size?: 'tab' | 'tile' | 'side'; tone?: number;
}>) {
  const dims = size === 'tab' ? 'h-8 w-11 rounded-xl' : size === 'side' ? 'h-8 w-8 rounded-xl' : 'h-12 w-12 rounded-2xl';
  return (
    <span
      className={`relative flex items-center justify-center border transition-all duration-150 ${dims} ${
        active
          ? 'border-gold/70 bg-gold/15 text-gold shadow-[0_0_14px_-4px_rgba(200,168,90,0.55)]'
          : size === 'tile'
            ? 'border-gold/30 bg-gold/[0.07] text-gold-soft/90 group-active:scale-95'
            : size === 'side'
            ? `${toneOf(tone).box} group-active:scale-95`
            : 'border-cream/15 bg-cream/[0.03] text-cream/60 group-active:scale-95 group-active:border-gold/40'
      }`}
    >
      <Icon className={size === 'tab' ? 'h-[19px] w-[19px]' : size === 'side' ? 'h-4 w-4' : 'h-[22px] w-[22px]'} strokeWidth={active ? 2.1 : 1.75} aria-hidden />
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
  `group flex flex-1 min-w-0 flex-col items-center justify-center gap-0.5 py-1 transition-colors ${
    active ? 'text-gold' : 'text-cream/50'
  }`;

export const tabLabelClass = 'w-full truncate px-0.5 text-center text-[10px] font-medium leading-none';

/** Clases de una baldosa del panel "Más": tarjeta con degradé del color de su opción; la activa va en dorado. */
export const tileClass = (active: boolean, _tone = 0) =>
  `group flex min-h-[96px] flex-col items-center justify-center gap-2 rounded-2xl border px-1 py-3 transition-all active:scale-[0.97] ${
    active ? 'border-gold/50 bg-gold/10 text-gold' : 'border-cream/10 bg-cream/[0.03] text-cream/80'
  }`;

export const tileLabelClass = 'px-1 text-center text-[12.5px] font-medium leading-tight';

// ── Desplegables (selectores, buscador de recomendadores, calendario, menú del navbar) ──
/** Panel flotante: redondeado, translúcido, con sombra profunda y animación de escala desde arriba. */
export const dropdownPanel =
  'rounded-2xl border border-gold/25 bg-ink-soft/95 backdrop-blur-xl p-1.5 shadow-2xl shadow-black/60 ring-1 ring-inset ring-gold/10 focus:outline-none origin-top transition duration-150 ease-out data-[closed]:opacity-0 data-[closed]:scale-95 data-[closed]:-translate-y-1';
/** Opción de una lista desplegable. */
export const dropdownOption =
  'cursor-pointer select-none rounded-xl transition-colors data-[focus]:bg-gold/10 data-[selected]:text-gold';
