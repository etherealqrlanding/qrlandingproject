// Reglas puras de Payway (sin red, sin DB ni config). Lo que se asume acá se verificó contra el
// entorno de pruebas el 2026-11-29: el link vive 24 h, no hay aviso confiable, el cobro se une a
// la reserva por el operation_id, el link se crea en PESOS y los pagos informan CENTAVOS.

/** Cuánto sigue pagable un link de Payway. Mientras tanto hay que vigilarlo. */
export const PAYWAY_LINK_HOURS = 24;
/** Margen para seguir consultando después de que el link venció. */
export const PAYWAY_WATCH_HOURS = PAYWAY_LINK_HOURS + 2;

/** Payway rechaza la descripción del producto si pasa de 50 caracteres ("param_required"). */
export const PAYWAY_DESCRIPTION_MAX = 50;

/** Tope de Payway para cancel_url y notifications_url. */
export const PAYWAY_URL_MAX = 100;

/** Si la dirección no entra, va sin parámetros: se pierde la referencia pero el cobro se crea. */
const fitUrl = (url: string): string => (url.length > PAYWAY_URL_MAX ? url.split('?')[0] : url);

export const toCents = (amountArs: number): number => Math.round(amountArs * 100);

export function buildCheckoutBody(input: {
  site: string; templateId: number; publicKey: string;
  totalArs: number; description: string;
  successUrl: string; cancelUrl: string; notificationsUrl: string;
}) {
  const total = Math.round(input.totalArs * 100) / 100;
  // products y payment_description son excluyentes, y success_url y redirect_url también.
  return {
    origin_platform: 'SDK-Node',
    currency: 'ARS',
    products: [{ id: 1, value: total, description: Array.from(input.description).slice(0, PAYWAY_DESCRIPTION_MAX).join('').trim(), quantity: 1 }],
    total_price: total,
    site: input.site,
    template_id: input.templateId,
    public_apikey: input.publicKey,
    installments: [1],
    plan_gobierno: false,
    success_url: input.successUrl,
    cancel_url: fitUrl(input.cancelUrl),
    notifications_url: fitUrl(input.notificationsUrl),
  };
}

export type PaywayStatus = 'pending' | 'paid' | 'failed' | 'refunded';

/** Estado de un pago de Payway (GET /payments/{id}) → estado interno. */
export function mapPaywayStatus(status: string | null | undefined): PaywayStatus {
  switch ((status ?? '').toLowerCase()) {
    case 'approved':
    case 'accredited':
    case 'approved_with_refund':
      return 'paid';
    case 'rejected':
      return 'failed';
    case 'annulled':
    case 'refunded':
    case 'refund_approved':
    case 'annulment_approved':
    case 'reversed':
      return 'refunded';
    default:
      return 'pending';
  }
}

/** Pago todavía sin resolver: puede aprobarse. */
export function isPaywayInReview(status: string | null | undefined): boolean {
  return ['review', 'pre_approved', 'challenge pending', 'fingerprint pending'].includes((status ?? '').toLowerCase());
}

export interface PaywayPayment { id: number | string; status?: string; amount?: number; currency?: string; site_id?: string; date?: string }

/** Payway informa la hora de Argentina pero la rotula como UTC ("…22:32Z" fue a las 01:32 UTC). */
export const paywayDate = (date: string | undefined): string | undefined => date?.replace(/Z$/, '-03:00');

/**
 * De los pagos hechos con un link, cuál manda: uno aprobado sobre cualquier otro; si no, uno en
 * revisión; si no, el último. Y si el aprobado no es por el monto de la reserva, no se confirma.
 */
export function pickPayment(
  payments: PaywayPayment[],
  expected: { totalArs: number; site: string },
): { payment: PaywayPayment | null; amountMismatch: boolean; inReview: boolean } {
  const approved = payments.find((p) => mapPaywayStatus(p.status) === 'paid');
  const review = payments.find((p) => isPaywayInReview(p.status));
  const payment = approved ?? review ?? payments[payments.length - 1] ?? null;
  const amountMismatch = approved != null && (
    approved.amount !== toCents(expected.totalArs)
    || (approved.currency ?? 'ars').toLowerCase() !== 'ars'
    || (approved.site_id != null && approved.site_id !== expected.site)
  );
  return { payment, amountMismatch, inReview: approved == null && review != null };
}

/** Id de pago de Payway tal como se guarda en orders.mp_payment_id (para no confundirlo con MP). */
export const paywayPaymentRef = (id: number | string): string => `payway:${id}`;
export function parsePaywayPaymentRef(ref: string | null | undefined): string | null {
  const m = /^payway:(\d+)$/.exec(ref ?? '');
  return m ? m[1] : null;
}

/**
 * Payway no tiene clave de idempotencia: repetir un reintegro PARCIAL devuelve la plata dos veces.
 * Antes de pedirlo se compara lo ya devuelto allá con lo que tenemos registrado.
 *  - lo mismo → pedir el reintegro;
 *  - allá hay de más exactamente este monto → ya salió (falló el guardado): no repetir;
 *  - cualquier otra diferencia → frenar y que lo mire una persona.
 */
export function planPaywayRefund(input: {
  refundedAtPaywayCents: number; recordedCents: number; amountCents?: number;
}): 'refund' | 'already_done' | 'mismatch' {
  // Total ({}): Payway devuelve solo el saldo y rechaza repetirlo, no hace falta comparar.
  if (input.amountCents == null) return 'refund';
  const extra = input.refundedAtPaywayCents - input.recordedCents;
  if (extra === 0) return 'refund';
  return extra === input.amountCents ? 'already_done' : 'mismatch';
}
