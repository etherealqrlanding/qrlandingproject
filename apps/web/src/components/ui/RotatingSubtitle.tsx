import { useCallback, useEffect, useRef, useState } from 'react';
import { Lightbulb } from 'lucide-react';

interface Props {
  /** La primera es el subtítulo de siempre; las demás son consejos útiles de la sección. */
  lines: string[];
  /** Cada cuánto cambia (ms). */
  intervalMs?: number;
  className?: string;
}

/**
 * Subtítulo de pantalla que va rotando consejos de la sección. Interactivo: con el mouse encima se pausa y un
 * clic (o toque) pasa al siguiente. Todas las frases ocupan la misma celda de la grilla, así el alto no salta al cambiar.
 */
export default function RotatingSubtitle({ lines, intervalMs = 7000, className = '' }: Readonly<Props>) {
  const [i, setI] = useState(0);
  const [paused, setPaused] = useState(false);
  // Cambia con cada paso (automático o manual) para reiniciar el temporizador.
  const [tick, setTick] = useState(0);
  const total = lines.length;
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const go = useCallback((n: number) => { setI(((n % total) + total) % total); setTick((t) => t + 1); }, [total]);

  useEffect(() => {
    if (total < 2 || paused) return undefined;
    timer.current = setTimeout(() => go(i + 1), intervalMs);
    return () => { if (timer.current) clearTimeout(timer.current); };
  }, [i, tick, paused, total, intervalMs, go]);

  // Con la pestaña en segundo plano no tiene sentido seguir rotando.
  useEffect(() => {
    const onVis = () => setPaused(document.hidden);
    document.addEventListener('visibilitychange', onVis);
    return () => document.removeEventListener('visibilitychange', onVis);
  }, []);

  if (total === 0) return null;
  if (total === 1) return <p className={`mt-0.5 text-[13px] leading-snug md:text-sm text-cream/50 ${className}`}>{lines[0]}</p>;

  return (
    <div
      className={`mt-1 max-w-xl ${className}`}
      onMouseEnter={() => setPaused(true)}
      onMouseLeave={() => setPaused(false)}
    >
      <button
        type="button"
        onClick={() => go(i + 1)}
        aria-label="Ver otro consejo"
        className="group flex w-full items-start gap-1.5 rounded-lg text-left"
      >
        <span
          className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-full border transition-colors ${
            i === 0 ? 'border-cream/15 text-cream/40' : 'border-gold/50 bg-gold/15 text-gold'
          }`}
          aria-hidden
        >
          <Lightbulb className="h-2.5 w-2.5" strokeWidth={2} />
        </span>
        <span className="grid min-w-0 flex-1" aria-live="polite">
          {lines.map((line, n) => (
            <span
              key={line}
              aria-hidden={n !== i}
              className={`col-start-1 row-start-1 text-[13px] leading-snug md:text-sm transition-all duration-500 ease-out motion-reduce:transition-none ${
                n === i
                  ? `translate-y-0 opacity-100 ${i === 0 ? 'text-cream/50' : 'text-cream/80'}`
                  : 'pointer-events-none translate-y-1 opacity-0'
              }`}
            >
              {line}
            </span>
          ))}
        </span>
      </button>
    </div>
  );
}
