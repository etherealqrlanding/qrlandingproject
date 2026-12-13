import { useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ArrowRight, CheckCircle2, Info, X } from 'lucide-react';
import { registerToastHost, toastDuration, type ToastItem } from '../lib/toast';

// Dibuja los cartelitos de confirmación (ver lib/toast.ts). Montado una vez en main.tsx. Arriba al centro: no choca
// con la barra inferior del celular, el asistente ni los avisos del portal (abajo a la derecha), y queda por encima
// de cualquier ventana abierta. Con el mouse encima (o el dedo apoyado) no se va, para poder leerlo tranquilo.
export default function ToastHost() {
  const [items, setItems] = useState<ToastItem[]>([]);
  const timers = useRef(new Map<number, ReturnType<typeof setTimeout>>());
  const navigate = useNavigate();

  const remove = (id: number) => {
    clearTimeout(timers.current.get(id));
    timers.current.delete(id);
    setItems((xs) => xs.filter((x) => x.id !== id));
  };
  const schedule = (t: ToastItem) => {
    clearTimeout(timers.current.get(t.id));
    timers.current.set(t.id, setTimeout(() => remove(t.id), toastDuration(t.message, t.detail, !!t.action)));
  };
  const pause = (id: number) => { clearTimeout(timers.current.get(id)); };

  useEffect(() => registerToastHost((t) => {
    setItems((xs) => [...xs.filter((x) => x.message !== t.message), t].slice(-3));
    schedule(t);
  }), []); // eslint-disable-line react-hooks/exhaustive-deps

  if (items.length === 0) return null;
  return (
    <div className="pointer-events-none fixed inset-x-0 top-[calc(0.75rem+env(safe-area-inset-top,0px))] z-[80] flex flex-col items-center gap-2 px-4">
      {items.map((t) => (
        <div
          key={t.id}
          role="status"
          aria-live="polite"
          onMouseEnter={() => pause(t.id)}
          onMouseLeave={() => schedule(t)}
          onTouchStart={() => pause(t.id)}
          className={`pointer-events-auto flex w-full max-w-md items-start gap-3 rounded-xl border px-4 py-3 shadow-xl shadow-black/40 animate-toast-in ${
            t.tone === 'success' ? 'border-emerald-400/40 bg-[#10241c]' : 'border-gold/40 bg-ink-soft'
          }`}
        >
          {t.tone === 'success'
            ? <CheckCircle2 className="mt-0.5 h-5 w-5 shrink-0 text-emerald-400" strokeWidth={2} aria-hidden />
            : <Info className="mt-0.5 h-5 w-5 shrink-0 text-gold" strokeWidth={2} aria-hidden />}
          <div className="min-w-0 flex-1">
            <p className="whitespace-pre-line text-sm font-medium text-cream">{t.message}</p>
            {t.detail && <p className="mt-0.5 whitespace-pre-line text-xs leading-relaxed text-cream/70">{t.detail}</p>}
            {t.action && (
              <button
                type="button"
                onClick={() => { remove(t.id); navigate(t.action!.to); }}
                className="mt-2 inline-flex items-center gap-1 rounded-lg border border-emerald-400/40 px-2.5 py-1 text-xs font-medium text-emerald-300 hover:bg-emerald-400/10"
              >
                {t.action.label} <ArrowRight className="h-3.5 w-3.5" strokeWidth={2} aria-hidden />
              </button>
            )}
          </div>
          <button type="button" onClick={() => remove(t.id)} aria-label="Cerrar aviso" className="shrink-0 rounded-md p-0.5 text-cream/50 hover:text-cream">
            <X className="h-4 w-4" strokeWidth={2} aria-hidden />
          </button>
        </div>
      ))}
    </div>
  );
}
