import { useEffect, useRef, useState } from 'react';
import type { PushApi, PushCategoryInfo, PushPreferences } from '../lib/push';

// Qué avisos recibe esta persona y su horario de "no molestar". Se guarda solo, al tocar cada cosa.
export default function PushPreferencesPanel({ api, audience }: Readonly<{ api: PushApi; audience: 'seller' | 'admin' }>) {
  const [categorias, setCategorias] = useState<PushCategoryInfo[]>([]);
  const [prefs, setPrefs] = useState<PushPreferences | null>(null);
  const [estado, setEstado] = useState<'idle' | 'saving' | 'saved' | 'error'>('idle');
  const temporizador = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    let vivo = true;
    api.preferences.get().then((r) => { if (vivo) { setCategorias(r.categories); setPrefs(r.preferences); } }).catch(() => {});
    return () => { vivo = false; if (temporizador.current) clearTimeout(temporizador.current); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (!prefs) return null;

  const guardar = (nuevo: PushPreferences) => {
    setPrefs(nuevo);
    setEstado('saving');
    if (temporizador.current) clearTimeout(temporizador.current);
    // Pequeña espera: si cambia los dos horarios seguidos, se guarda una sola vez.
    temporizador.current = setTimeout(() => {
      api.preferences.save(nuevo).then(() => setEstado('saved')).catch(() => setEstado('error'));
    }, 400);
  };

  const activa = (k: string) => prefs.categories[k] !== false;
  const alternar = (k: string) => guardar({ ...prefs, categories: { ...prefs.categories, [k]: !activa(k) } });
  const quiet = prefs.quiet;

  return (
    <div className="mt-4 border-t border-gold/15 pt-4">
      <div className="flex items-center justify-between gap-3">
        <p className="text-sm font-medium text-cream">Qué avisos querés recibir</p>
        <p aria-live="polite" className={`text-xs ${estado === 'error' ? 'text-bordeaux-light' : 'text-cream/45'}`}>
          {estado === 'saving' ? 'Guardando…' : estado === 'saved' ? 'Guardado ✓' : estado === 'error' ? 'No se pudo guardar' : ''}
        </p>
      </div>
      <ul className="mt-2 divide-y divide-gold/10">
        {categorias.map((c) => (
          <li key={c.key} className="flex items-center justify-between gap-3 py-2">
            <div className="min-w-0">
              <p className="text-sm text-cream/90">{c.label}</p>
              <p className="text-xs text-cream/55">{c.description}</p>
            </div>
            <Interruptor activo={activa(c.key)} onChange={() => alternar(c.key)} etiqueta={c.label} />
          </li>
        ))}
      </ul>

      <div className="mt-3 rounded-xl border border-gold/15 bg-ink/40 p-3">
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-sm text-cream/90">No molestar</p>
            <p className="text-xs text-cream/55">
              En este horario no suenan avisos en tu celular (siguen en tu campanita).
              {audience === 'admin' ? ' Las alertas urgentes de pago sí suenan siempre.' : ''}
            </p>
          </div>
          <Interruptor activo={quiet.enabled} onChange={() => guardar({ ...prefs, quiet: { ...quiet, enabled: !quiet.enabled } })} etiqueta="No molestar" />
        </div>
        {quiet.enabled && (
          <div className="mt-3 flex flex-wrap items-center gap-2 text-sm text-cream/80">
            <label className="flex items-center gap-2">
              Desde
              <input type="time" value={quiet.from} onChange={(e) => e.target.value && guardar({ ...prefs, quiet: { ...quiet, from: e.target.value } })}
                className="input !w-auto !py-1.5 text-base" />
            </label>
            <label className="flex items-center gap-2">
              hasta
              <input type="time" value={quiet.to} onChange={(e) => e.target.value && guardar({ ...prefs, quiet: { ...quiet, to: e.target.value } })}
                className="input !w-auto !py-1.5 text-base" />
            </label>
            <span className="text-xs text-cream/45">Hora de Buenos Aires</span>
          </div>
        )}
      </div>
    </div>
  );
}

function Interruptor({ activo, onChange, etiqueta }: Readonly<{ activo: boolean; onChange: () => void; etiqueta: string }>) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={activo}
      aria-label={etiqueta}
      onClick={onChange}
      className={`relative h-6 w-11 shrink-0 rounded-full border transition ${activo ? 'border-gold bg-gold/80' : 'border-cream/20 bg-ink'}`}
    >
      <span className={`absolute top-0.5 h-4.5 w-4.5 rounded-full bg-cream shadow transition-all ${activo ? 'left-[22px]' : 'left-0.5'}`} style={{ height: 18, width: 18 }} />
    </button>
  );
}
