import { useEffect, useState } from 'react';
import { adminApi, AdminApiError, type AdminPaymentMethods, type PaymentMethodKey, type PaymentSwitches } from '../../../lib/adminApi';
import ConfirmDialog from '../../../components/ConfirmDialog';
import FormErrorBanner from '../../../components/admin/FormErrorBanner';

const METHODS: { key: PaymentMethodKey; title: string; subtitle: string }[] = [
  { key: 'mercadopago', title: 'Tarjeta · Mercado Pago', subtitle: 'Tarjetas de crédito y débito, cobro en pesos (ARS).' },
  { key: 'payway', title: 'Tarjeta · Payway', subtitle: 'Respaldo para tarjetas internacionales que Mercado Pago rechaza. Comisión más alta.' },
  { key: 'pix', title: 'PIX · Nautt', subtitle: 'Cobro en reales (BRL) con QR o clave PIX.' },
];

/** Qué ve el cliente con la configuración actual, en una frase. */
function describeCustomerView(pm: AdminPaymentMethods): string {
  const { card, pix, card_primary, card_fallback } = pm.public;
  const parts: string[] = [];
  if (card) {
    const first = card_primary === 'payway' ? 'Payway' : 'Mercado Pago';
    parts.push(card_fallback ? `un botón «Tarjeta» (primero ${first}; si falla, prueba con Payway)` : `un botón «Tarjeta» (${first})`);
  }
  if (pix) parts.push('un botón «PIX»');
  return parts.length > 0 ? `El cliente ve ${parts.join(' y ')}. El efectivo sigue siendo un permiso de cada vendedor.` : '';
}

export default function PaymentMethodsSection() {
  const [data, setData] = useState<AdminPaymentMethods | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [saving, setSaving] = useState<PaymentMethodKey | null>(null);
  const [errors, setErrors] = useState<string[] | null>(null);
  const [confirmOff, setConfirmOff] = useState<PaymentMethodKey | null>(null);
  const [savedMsg, setSavedMsg] = useState<string | null>(null);

  useEffect(() => {
    adminApi.settings.getPaymentMethods().then(setData).catch((e) => setLoadError((e as Error).message));
  }, []);

  const apply = async (key: PaymentMethodKey, value: boolean) => {
    if (!data) return;
    const next: PaymentSwitches = { ...data.switches, [key]: value };
    setSaving(key);
    setErrors(null);
    setSavedMsg(null);
    try {
      setData(await adminApi.settings.setPaymentMethods(next));
      setSavedMsg('✓ Guardado. Se aplica de inmediato en todo el sitio.');
      setTimeout(() => setSavedMsg(null), 6000);
    } catch (err) {
      setErrors([(err as AdminApiError).message]);
    } finally {
      setSaving(null);
      setConfirmOff(null);
    }
  };

  if (loadError) {
    return <p className="text-sm text-bordeaux-light">No se pudo cargar los medios de pago: {loadError}</p>;
  }
  if (!data) return <div className="h-40 max-w-2xl rounded-lg bg-ink-soft/60 animate-pulse" />;

  const onCount = METHODS.filter((m) => data.switches[m.key] && data.configured[m.key]).length;
  const confirming = METHODS.find((m) => m.key === confirmOff);

  return (
    <>
      <header>
        <p className="text-xs uppercase tracking-[0.3em] text-gold-soft">Cobros</p>
        <h2 className="mt-1 font-display text-2xl text-cream">Medios de pago</h2>
        <p className="mt-1 text-sm text-cream/50">
          Prendé o apagá los medios online para todo el sitio. Los botones y los textos que ve el cliente se adaptan solos.
          Si apagás un medio, los pagos que ya estaban en curso se siguen confirmando con normalidad.
        </p>
      </header>

      <section className="rounded-lg border border-gold/15 bg-ink-soft/50 p-6 max-w-2xl space-y-1">
        <FormErrorBanner messages={errors} onDismiss={() => setErrors(null)} />

        {METHODS.map((m) => {
          const on = data.switches[m.key];
          // Prendido pero sin credenciales: al cliente no se le muestra.
          const configured = data.configured[m.key];
          const isLastOn = on && data.configured[m.key] && onCount === 1;
          const cannotEnable = !on && !configured;
          const disabled = saving !== null || isLastOn || cannotEnable;
          const hint = isLastOn
            ? 'Tiene que quedar al menos un medio prendido'
            : cannotEnable ? 'Faltan las credenciales en el servidor' : undefined;
          return (
            <div key={m.key} className="flex items-center justify-between gap-6 py-3 border-b border-gold/10 last:border-0">
              <div className="min-w-0">
                <p className="text-sm font-medium text-cream/90">
                  {m.title}{' '}
                  <span className={`ml-1 align-middle rounded-full px-2 py-0.5 text-[10px] font-medium ${
                    configured ? 'bg-gold/15 text-gold' : 'bg-bordeaux-deep/40 text-bordeaux-light'
                  }`}>
                    {configured ? 'Credenciales cargadas' : 'Sin credenciales'}
                  </span>
                  {m.key === 'payway' && (data.payway_mode === 'sandbox' || data.payway_mode === 'mock') && (
                    <span className="ml-1 align-middle rounded-full border border-amber-400/50 px-2 py-0.5 text-[10px] font-medium text-amber-300">
                      Modo prueba: no cobra plata real
                    </span>
                  )}
                </p>
                <p className="mt-0.5 text-xs text-cream/50">{m.subtitle}</p>
                {on && !configured && (
                  <p className="mt-0.5 text-xs text-amber-300">Está prendido pero sin credenciales: el cliente no lo ve.</p>
                )}
              </div>
              <button
                type="button"
                disabled={disabled}
                title={hint}
                aria-pressed={on}
                aria-label={`${on ? 'Apagar' : 'Prender'} ${m.title}`}
                onClick={() => (on ? setConfirmOff(m.key) : apply(m.key, true))}
                className={`relative inline-flex h-7 w-12 shrink-0 rounded-full border-2 transition-colors duration-200 focus:outline-none disabled:cursor-not-allowed disabled:opacity-40 ${
                  on ? 'border-gold bg-gold' : 'border-gold/30 bg-ink-soft'
                }`}
              >
                <span className={`inline-block h-5 w-5 transform rounded-full bg-cream shadow transition-transform duration-200 mt-0.5 ${
                  on ? 'translate-x-5' : 'translate-x-0.5'
                }`} />
              </button>
            </div>
          );
        })}

        <p className="pt-3 text-xs text-cream/60">{describeCustomerView(data)}</p>
        {savedMsg && <p className="text-xs text-gold-soft">{savedMsg}</p>}
      </section>

      <ConfirmDialog
        open={confirming != null}
        danger={false}
        title={`Apagar ${confirming?.title ?? ''}`}
        message={
          <>
            <p>Los clientes dejarán de ver este medio de pago y no se podrán iniciar cobros nuevos con él.</p>
            <p className="text-cream/50">Los pagos que ya estaban en curso se seguirán confirmando. Podés volver a prenderlo cuando quieras.</p>
          </>
        }
        confirmLabel="Apagar"
        loading={saving !== null}
        onConfirm={() => confirmOff && apply(confirmOff, false)}
        onCancel={() => setConfirmOff(null)}
      />
    </>
  );
}
