// Lógica pura (sin DB ni config) de los interruptores globales de medios de pago, para poder
// testearla con `npm --workspace api test`. El efectivo NO está acá: es un permiso por
// vendedor (sellers.is_permanent), no un interruptor global.

export type OnlineMethod = 'mercadopago' | 'pix' | 'payway';
export const ONLINE_METHODS: readonly OnlineMethod[] = ['mercadopago', 'pix', 'payway'];

export type PaymentSwitches = Record<OnlineMethod, boolean>;
export type ConfiguredMap = Record<OnlineMethod, boolean>;

/** Sin configuración guardada el sitio se comporta como antes de existir los interruptores. */
export const DEFAULT_SWITCHES: PaymentSwitches = { mercadopago: true, pix: true, payway: false };

export function normalizeSwitches(raw: unknown): PaymentSwitches {
  const src = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
  const out = { ...DEFAULT_SWITCHES };
  for (const m of ONLINE_METHODS) {
    if (typeof src[m] === 'boolean') out[m] = src[m] as boolean;
  }
  return out;
}

/**
 * Lo que de verdad se puede usar: prendido Y con credenciales. Un medio prendido sin credenciales
 * (cambio de entorno, clave borrada) se le mostraba igual al cliente y fallaba al pagar.
 */
export function effectiveSwitches(sw: PaymentSwitches, configured: ConfiguredMap): PaymentSwitches {
  return {
    mercadopago: sw.mercadopago && configured.mercadopago,
    pix: sw.pix && configured.pix,
    payway: sw.payway && configured.payway,
  };
}

export const METHOD_LABELS: Record<OnlineMethod, string> = {
  mercadopago: 'Mercado Pago',
  pix: 'PIX',
  payway: 'Payway',
};

/**
 * Valida un cambio de interruptores. Devuelve un mensaje en español o null si es válido.
 * - Tiene que quedar al menos un medio online prendido (las cuentas sin efectivo se
 *   quedarían sin forma de pagar).
 * - Solo se puede PRENDER un medio que tenga credenciales en el servidor; no se bloquea
 *   guardar otros cambios si uno ya prendido perdió las credenciales (ej. entorno local).
 */
export function validateSwitchChange(
  prev: PaymentSwitches,
  next: PaymentSwitches,
  configured: ConfiguredMap,
): string | null {
  if (!ONLINE_METHODS.some((m) => next[m] && configured[m])) {
    return 'Tiene que quedar al menos un medio de pago online prendido (Mercado Pago, PIX o Payway).';
  }
  for (const m of ONLINE_METHODS) {
    if (next[m] && !prev[m] && !configured[m]) {
      return `No se puede prender ${METHOD_LABELS[m]}: faltan sus credenciales en el servidor.`;
    }
  }
  return null;
}

export interface CardRouting {
  /** Proveedor que se intenta primero para "Tarjeta"; null si no hay ninguno prendido. */
  primary: 'mercadopago' | 'payway' | null;
  /** Proveedor al que se pasa si el primero falla; null si no hay segundo. */
  fallback: 'payway' | null;
}

/** Con Mercado Pago y Payway prendidos: primero Mercado Pago, y Payway de respaldo. */
export function cardRouting(sw: PaymentSwitches): CardRouting {
  if (sw.mercadopago) return { primary: 'mercadopago', fallback: sw.payway ? 'payway' : null };
  if (sw.payway) return { primary: 'payway', fallback: null };
  return { primary: null, fallback: null };
}

export interface PublicPaymentMethods {
  /** Hay al menos un proveedor de tarjeta prendido (se muestra como un solo botón "Tarjeta"). */
  card: boolean;
  pix: boolean;
  card_primary: CardRouting['primary'];
  card_fallback: CardRouting['fallback'];
}

export function toPublicView(sw: PaymentSwitches): PublicPaymentMethods {
  const routing = cardRouting(sw);
  return {
    card: routing.primary !== null,
    pix: sw.pix,
    card_primary: routing.primary,
    card_fallback: routing.fallback,
  };
}

/** ¿Se puede iniciar un cobro nuevo con este método ('mercadopago' = tarjeta, vía Mercado Pago)? */
export function isMethodEnabled(sw: PaymentSwitches, method: OnlineMethod): boolean {
  return sw[method];
}

/** ¿Se puede iniciar un checkout con tarjeta? Alcanza con que haya algún proveedor de tarjeta prendido. */
export function isCardCheckoutEnabled(sw: PaymentSwitches): boolean {
  return sw.mercadopago || sw.payway;
}

/**
 * ¿Ofrecer "probá con otra vía" a un cliente cuyo pago con Mercado Pago falló? Solo si Payway está
 * prendido y el intento en curso fue con Mercado Pago (si ya falló Payway no hay otro proveedor).
 */
export function canOfferCardFallback(
  sw: PaymentSwitches,
  hold: { payment_method: string; card_provider: string | null; payway_link?: string | null },
): boolean {
  // Con un link de Payway ya emitido se puede volver a él (reintentar tras cancelar o rechazar).
  return sw.payway && hold.payment_method === 'mercadopago'
    && (hold.card_provider === 'mercadopago' || Boolean(hold.payway_link));
}
