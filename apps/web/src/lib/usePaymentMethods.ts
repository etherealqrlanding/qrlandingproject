import { useCallback, useEffect, useState } from 'react';
import { api } from './api';

/** Medios de pago online prendidos en todo el sitio (panel admin → Medios de pago). */
export interface PaymentMethodsState {
  /** Hay un proveedor de tarjeta prendido (se muestra como un único botón "Tarjeta"). */
  card: boolean;
  pix: boolean;
  /** Quién cobra la tarjeta primero; define qué se promete en los textos. */
  cardPrimary?: string | null;
}

// Antes de que llegue la respuesta (o si falla) se asume el comportamiento histórico, para
// que el sitio nunca quede sin botones de pago; el servidor igual rechaza los medios apagados.
const FALLBACK: PaymentMethodsState = { card: true, pix: true };
const TTL_MS = 30_000;

let cached: { value: PaymentMethodsState; at: number } | null = null;
let inflight: Promise<PaymentMethodsState> | null = null;

function load(force = false): Promise<PaymentMethodsState> {
  if (!force && cached && Date.now() - cached.at < TTL_MS) return Promise.resolve(cached.value);
  if (!inflight) {
    inflight = api.settings.paymentMethods()
      .then((d) => {
        const value = { card: d.card, pix: d.pix, cardPrimary: d.card_primary };
        cached = { value, at: Date.now() };
        return value;
      })
      .catch(() => cached?.value ?? FALLBACK)
      .finally(() => { inflight = null; });
  }
  return inflight;
}

export function usePaymentMethods(): PaymentMethodsState & { loaded: boolean; refresh: () => void } {
  const [state, setState] = useState<PaymentMethodsState>(cached?.value ?? FALLBACK);
  const [loaded, setLoaded] = useState(cached !== null);

  useEffect(() => {
    let alive = true;
    load().then((v) => { if (alive) { setState(v); setLoaded(true); } });
    return () => { alive = false; };
  }, []);

  const refresh = useCallback(() => {
    load(true).then((v) => setState(v));
  }, []);

  return { ...state, loaded, refresh };
}

/**
 * Combina lo que permite la cuenta del vendedor (sellers.card_enabled: Mercado Pago/PIX juntos)
 * con lo que está prendido globalmente. `anyOnline` decide si se habla de pago online o solo de
 * pago manual en los textos.
 */
export function useOnlinePayments(sellerCardEnabled: boolean | undefined) {
  const pm = usePaymentMethods();
  const accountAllows = sellerCardEnabled !== false;
  const cardOn = accountAllows && pm.card;
  const pixOn = accountAllows && pm.pix;
  return { cardOn, pixOn, anyOnline: cardOn || pixOn, cardPrimary: pm.cardPrimary, refresh: pm.refresh };
}
