import { useEffect, useState } from 'react';

interface Props {
  urls: string[];
  /** Foto con la que arranca: cada tarjeta empieza en una distinta para que no pasen todas iguales. */
  startAt?: number;
  /** Cada cuánto cambia. Se desfasa un poco por tarjeta (ver `startAt`) para que no cambien a la vez. */
  intervalMs?: number;
  className?: string;
}

/**
 * Fotos de la casa que van pasando solas en la tarjeta de cada servicio (fundido + un acercamiento
 * suave), para darle movimiento a la página. Sin controles: es decorativo, el carrusel grande de
 * arriba es el que se maneja a mano. Solo baja una foto cuando le toca (o la siguiente, para que el
 * fundido no muestre un hueco), así una casa con muchas fotos no carga todo de entrada en el celular.
 * Con "reducir movimiento" activado en el dispositivo, queda quieta en la primera.
 */
export default function CardSlideshow({ urls, startAt = 0, intervalMs = 4000, className = '' }: Props) {
  const total = urls.length;
  const [index, setIndex] = useState(total > 0 ? startAt % total : 0);
  const [seen, setSeen] = useState<Set<number>>(() => new Set([total > 0 ? startAt % total : 0]));

  useEffect(() => {
    if (total <= 1) return;
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;
    // Primer cambio desfasado según la tarjeta, después a ritmo fijo.
    let interval: number | undefined;
    const first = window.setTimeout(() => {
      setIndex((i) => (i + 1) % total);
      interval = window.setInterval(() => setIndex((i) => (i + 1) % total), intervalMs);
    }, intervalMs + (startAt % 4) * 700);
    return () => { window.clearTimeout(first); if (interval) window.clearInterval(interval); };
  }, [total, intervalMs, startAt]);

  useEffect(() => {
    setSeen((prev) => {
      const nextIdx = (index + 1) % Math.max(total, 1);
      if (prev.has(index) && prev.has(nextIdx)) return prev;
      return new Set([...prev, index, nextIdx]);
    });
  }, [index, total]);

  if (total === 0) return null;

  return (
    <div className={`relative overflow-hidden ${className}`} aria-hidden>
      {urls.map((url, i) => (seen.has(i) ? (
        <img
          key={url + i}
          src={url}
          alt=""
          loading="lazy"
          className={`absolute inset-0 h-full w-full object-cover transition-[opacity,transform] ease-out motion-reduce:transition-none ${
            i === index ? 'opacity-100 scale-105 duration-[1200ms,5000ms]' : 'opacity-0 scale-100 duration-[1200ms,0ms]'
          }`}
        />
      ) : null))}
      {total > 1 && (
        <div className="absolute bottom-1.5 left-0 right-0 flex justify-center gap-1">
          {urls.map((_, i) => (
            <span key={i} className={`h-1 rounded-full transition-all duration-500 ${i === index ? 'w-3 bg-gold' : 'w-1 bg-cream/50'}`} />
          ))}
        </div>
      )}
    </div>
  );
}
