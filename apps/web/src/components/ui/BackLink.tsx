import { Link } from 'react-router-dom';
import { ChevronLeft } from 'lucide-react';

/** "Volver al listado": píldora con flecha, igual en todas las pantallas de detalle. */
export default function BackLink({ to, children }: Readonly<{ to: string; children: React.ReactNode }>) {
  return (
    <Link to={to} className="inline-flex items-center gap-1 rounded-full border border-cream/15 bg-cream/[0.03] py-1 pl-2 pr-3 text-xs text-gold-soft hover:text-gold hover:border-gold/40 active:scale-95 transition">
      <ChevronLeft className="h-3.5 w-3.5" strokeWidth={2} aria-hidden /> {children}
    </Link>
  );
}
