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
 * Subtítulo de pantalla que va rotando consejos de la sección. Interactivo: con el mouse encima (o tocándolo)
 * se pausa, un clic pasa al siguiente y los puntitos permiten elegir uno. Una barrita fina muestra cuánto falta
 * para el próximo cambio. Todas las frases ocupan la misma celda de la grilla, así el alto no salta al cambiar.
 */
export default function RotatingSubtitle({ lines, intervalMs = 10000, className = '' }: Readonly<Props>) {
  const [i, setI] = useState(0);
  const [paused, setPaused] = useState(false);
  // Cambia con cada paso (automático o manual) para reiniciar la barra de progreso.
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
  if (total === 1) return <p className={`mt-0.5 text-xs md:text-sm text-cream/50 ${className}`}>{lines[0]}</p>;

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
        className="group flex w-full items-start gap-2 rounded-lg text-left"
      >
        <span
          className={`mt-[1px] flex h-5 w-5 shrink-0 items-center justify-center rounded-full border transition-colors ${
            i === 0 ? 'border-cream/15 text-cream/40' : 'border-gold/50 bg-gold/15 text-gold'
          }`}
          aria-hidden
        >
          <Lightbulb className="h-3 w-3" strokeWidth={2} />
        </span>
        <span className="grid min-w-0 flex-1" aria-live="polite">
          {lines.map((line, n) => (
            <span
              key={line}
              aria-hidden={n !== i}
              className={`col-start-1 row-start-1 text-xs md:text-sm transition-all duration-500 ease-out motion-reduce:transition-none ${
                n === i
                  ? `translate-y-0 opacity-100 ${i === 0 ? 'text-cream/50' : 'text-cream/80'}`
                  : 'pointer-events-none translate-y-1.5 opacity-0'
              }`}
            >
              {line}
            </span>
          ))}
        </span>
      </button>

      <div className="mt-1.5 flex items-center gap-2 pl-7">
        <div className="flex items-center gap-1">
          {lines.map((line, n) => (
            <button
              key={line}
              type="button"
              onClick={() => go(n)}
              aria-label={`Consejo ${n + 1} de ${total}`}
              className="flex h-4 w-4 items-center justify-center"
            >
              <span className={`block rounded-full transition-all ${n === i ? 'h-1.5 w-4 bg-gold' : 'h-1.5 w-1.5 bg-cream/25 hover:bg-cream/50'}`} />
            </button>
          ))}
        </div>
        <div className="h-px flex-1 max-w-24 overflow-hidden rounded-full bg-cream/10" aria-hidden>
          <div
            key={`${i}-${tick}`}
            className="h-full origin-left bg-gold/60 motion-reduce:hidden"
            style={{ animation: `tip-progress ${intervalMs}ms linear forwards`, animationPlayState: paused ? 'paused' : 'running' }}
          />
        </div>
      </div>
    </div>
  );
}
