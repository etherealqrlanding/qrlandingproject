import { useEffect, useState } from 'react';
import { BellRing, BellOff } from 'lucide-react';
import { disablePush, enablePush, getPushState, type PushApi, type PushState } from '../lib/push';
import { toast } from '../lib/toast';
import PushPreferencesPanel from './PushPreferencesPanel';

const TEXTOS: Record<string, string> = {
  unsupported: 'Este navegador no permite avisos en el celular.',
  'ios-install': 'En iPhone, primero instalá la app: tocá Compartir y «Agregar a inicio», y abrila desde ese ícono. Ahí vas a poder activar los avisos.',
  denied: 'Bloqueaste los avisos en este dispositivo. Para recibirlos, habilitalos desde los ajustes del navegador o de la app.',
  off: 'Activá los avisos para enterarte al instante, con la app cerrada, de lo que pasa con tus reservas.',
  on: 'Avisos activados en este dispositivo. Te avisamos de reservas nuevas, cobros, cambios y cancelaciones.',
};

/** Tarjeta "Avisos en este celular": activa o desactiva las notificaciones push de la app instalada. */
export default function PushToggle({ api, audience }: Readonly<{ api: PushApi; audience: 'seller' | 'admin' }>) {
  const [state, setState] = useState<PushState>('loading');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let vivo = true;
    getPushState(api).then((s) => { if (vivo) setState(s); });
    return () => { vivo = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  if (state === 'loading' || state === 'hidden') return null;

  const activar = async () => {
    setBusy(true); setError(null);
    try {
      const s = await enablePush(api);
      setState(s);
      if (s === 'on') {
        toast('Avisos activados en este dispositivo', {
          detail: audience === 'seller' ? 'Te llegan reservas nuevas, cobros, cambios y cancelaciones de tus ventas.' : 'Te llegan ventas pagadas, reservas en efectivo, cancelaciones y alertas urgentes.',
        });
      }
    } catch {
      setError('No pudimos activar los avisos. Probá de nuevo en un momento.');
    } finally { setBusy(false); }
  };
  const probar = async () => {
    setBusy(true); setError(null);
    try {
      const { sent } = await api.test();
      if (sent > 0) toast('Aviso de prueba enviado', { detail: 'Tiene que llegarte en unos segundos, aunque cierres la app.' });
      else setError('Este dispositivo no figura como suscripto. Desactivá y volvé a activar los avisos.');
    } catch (e) {
      setError((e as Error).message || 'No pudimos mandar la prueba.');
    } finally { setBusy(false); }
  };
  const desactivar = async () => {
    setBusy(true); setError(null);
    try {
      setState(await disablePush(api));
      toast('Avisos desactivados en este dispositivo');
    } catch {
      setError('No pudimos desactivar los avisos. Probá de nuevo.');
    } finally { setBusy(false); }
  };

  return (
    <div className="mb-5 rounded-2xl border border-gold/20 bg-ink-soft/40 p-4">
    <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between">
      <div className="flex items-start gap-3 min-w-0">
        <span className={`mt-0.5 flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border ${state === 'on' ? 'border-emerald-400/40 bg-emerald-400/10 text-emerald-300' : 'border-gold/30 bg-gold/10 text-gold'}`}>
          {state === 'on' ? <BellRing className="h-4 w-4" strokeWidth={1.9} aria-hidden /> : <BellOff className="h-4 w-4" strokeWidth={1.9} aria-hidden />}
        </span>
        <div className="min-w-0">
          <p className="text-sm font-medium text-cream">Avisos en este celular</p>
          <p className="mt-0.5 text-xs md:text-[13px] text-cream/65">{TEXTOS[state]}</p>
          {error && <p role="alert" className="mt-1 text-xs text-bordeaux-light">⚠ {error}</p>}
        </div>
      </div>
      {state === 'off' && (
        <button type="button" onClick={activar} disabled={busy} className="btn-primary shrink-0 disabled:opacity-50">
          {busy ? 'Activando…' : 'Activar avisos'}
        </button>
      )}
      {state === 'on' && (
        <div className="flex shrink-0 gap-2">
          <button type="button" onClick={probar} disabled={busy} className="btn-ghost text-sm disabled:opacity-50">
            {busy ? '…' : 'Enviar aviso de prueba'}
          </button>
          <button type="button" onClick={desactivar} disabled={busy} className="btn-ghost text-sm disabled:opacity-50">
            Desactivar
          </button>
        </div>
      )}
    </div>
    {state === 'on' && <PushPreferencesPanel api={api} audience={audience} />}
    </div>
  );
}
