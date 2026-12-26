import { Link } from 'react-router-dom';
import type { LucideIcon } from 'lucide-react';

// Tarjeta de métrica, compartida por el resumen del recomendador, el dashboard del admin y las estadísticas de
// equipo. Con `href` es un enlace; con `icon` lleva el ícono en un botón con borde arriba a la derecha.
export default function StatCard({ label, value, sub, icon: Icon, href, alwaysSub = false }: Readonly<{
  label: string; value: string; sub?: string; icon?: LucideIcon; href?: string;
  /** El subtítulo se oculta en el celular salvo que se pida (Resumen y Mi cuenta del recomendador). */
  alwaysSub?: boolean;
}>) {
  const body = (
    <>
      <div className="flex items-start justify-between gap-2">
        <p className="text-[10px] md:text-[11px] font-medium uppercase tracking-wider text-cream/55 leading-tight">{label}</p>
        {Icon && (
          <span className="flex h-7 w-7 md:h-8 md:w-8 shrink-0 items-center justify-center rounded-xl border border-gold/30 bg-gold/10 text-gold">
            <Icon className="h-3.5 w-3.5 md:h-4 md:w-4" strokeWidth={1.8} aria-hidden />
          </span>
        )}
      </div>
      <p className="mt-1.5 md:mt-2 font-display text-2xl md:text-3xl text-gold leading-tight break-words">{value}</p>
      {sub && <p className={`mt-0.5 text-xs text-cream/45 ${alwaysSub ? '' : 'hidden sm:block'}`}>{sub}</p>}
    </>
  );
  const cls = 'block rounded-2xl border border-gold/15 bg-gradient-to-b from-ink-soft/70 to-ink-soft/30 p-3.5 md:p-5 transition duration-200';
  return href
    ? <Link to={href} className={`${cls} hover:border-gold/40 hover:-translate-y-0.5`}>{body}</Link>
    : <div className={cls}>{body}</div>;
}
