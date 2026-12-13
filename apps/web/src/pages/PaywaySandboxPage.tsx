import { useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { api } from '../lib/api';

/**
 * Página de pago SIMULADA de Payway. Solo existe en desarrollo local (PAYWAY_MODE=mock en la
 * API y `npm run dev` en la web): sirve para probar el flujo de respaldo sin credenciales.
 * No se registra en builds de producción ni la API acepta resolver pagos fuera del modo mock.
 */
export default function PaywaySandboxPage() {
  const [params] = useSearchParams();
  const orderId = params.get('order');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const resolve = async (outcome: 'approved' | 'rejected') => {
    if (!orderId) return;
    setBusy(true);
    setError(null);
    try {
      await api.checkout.resolvePaywaySandbox(orderId, outcome);
      globalThis.location.href = `/checkout/${outcome === 'approved' ? 'success' : 'failure'}?order=${encodeURIComponent(orderId)}`;
    } catch (err) {
      setError((err as Error).message);
      setBusy(false);
    }
  };

  return (
    <section className="container-narrow py-24">
      <div className="max-w-md mx-auto text-center rounded-xl border border-dashed border-gold/40 bg-ink-soft/70 p-8">
        <p className="text-xs uppercase tracking-[0.3em] text-gold-soft">Solo desarrollo</p>
        <h1 className="mt-2 font-display text-3xl text-cream">Payway (simulado)</h1>
        <p className="mt-3 text-sm text-cream/60">
          Esta pantalla reemplaza al pago real de Payway mientras no hay credenciales. Elegí cómo termina el cobro.
        </p>
        {error && <p role="alert" className="mt-3 text-sm text-bordeaux-light">{error}</p>}
        <div className="mt-6 flex gap-3 justify-center">
          <button type="button" disabled={busy || !orderId} onClick={() => resolve('approved')} className="btn-primary disabled:opacity-50">
            Aprobar pago
          </button>
          <button type="button" disabled={busy || !orderId} onClick={() => resolve('rejected')} className="btn-ghost disabled:opacity-50">
            Rechazar pago
          </button>
        </div>
      </div>
    </section>
  );
}
