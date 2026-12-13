import { sellerPresence } from '../../lib/sellerPresence';

/** Punto verde "En línea" o gris con la última conexión del recomendador. */
export default function PresenceDot({ online, lastSeenAt, prefix = false, className = '' }: Readonly<{
  online?: boolean; lastSeenAt?: string | null; prefix?: boolean; className?: string;
}>) {
  const p = sellerPresence(online, lastSeenAt);
  const text = !p.online && prefix && p.label !== 'Sin conexiones' ? `Última conexión: ${p.label}` : p.label;
  return (
    <span title={p.title} className={`inline-flex items-center gap-1.5 whitespace-nowrap ${p.online ? 'text-emerald-300' : 'text-cream/45'} ${className}`}>
      <span className={`h-2 w-2 rounded-full shrink-0 ${p.online ? 'bg-emerald-400 shadow-[0_0_6px_rgba(52,211,153,0.8)]' : 'bg-cream/25'}`} aria-hidden="true" />
      {text}
    </span>
  );
}
