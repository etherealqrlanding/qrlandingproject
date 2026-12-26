// Lógica pura de reintegros (sin DB ni config) para poder testearla.
import { usd } from './moneyFormat.js';

/** Clave de idempotencia del reintegro TOTAL de una ampliación (addon) pagada con su propio pago de MP. */
export function addonRefundIdempotencyKey(addonId: number): string {
  return `refund:addon:${addonId}:full`;
}

/**
 * Qué pagos de MP hay que reintegrar.
 *
 * Por qué: una ampliación pagada con link es OTRO pago de MP (order_addons.mp_payment_id) y su
 * monto se suma a orders.total_usd. Antes el reintegro "total" solo devolvía el pago original y
 * marcaba la orden como reintegrada por el total → la plata de las ampliaciones no se devolvía.
 * - Total: el pago original + cada ampliación pagada por MP.
 * - Parcial manual: solo puede salir del pago original, así que el tope es el total menos las
 *   ampliaciones (MP rechazaría un parcial mayor que lo que queda de ese pago).
 */
export type RefundPlan =
  | { kind: 'full'; addonIds: number[] }
  | { kind: 'partial'; amountUsd: number }
  | { kind: 'error'; message: string };

export function planRefund(input: {
  totalUsd: number;
  paidMpAddons: { id: number; chargeUsd: number }[];
  amountUsd?: number;
}): RefundPlan {
  const round2 = (n: number) => Math.round(n * 100) / 100;
  const addonsUsd = round2(input.paidMpAddons.reduce((s, a) => s + a.chargeUsd, 0));
  if (input.amountUsd == null || input.amountUsd >= input.totalUsd) {
    if (input.amountUsd != null && input.amountUsd > input.totalUsd) {
      return { kind: 'error', message: `El monto a reintegrar (${usd(input.amountUsd)}) supera el total de la orden (${usd(input.totalUsd)}).` };
    }
    return { kind: 'full', addonIds: input.paidMpAddons.map((a) => a.id) };
  }
  const maxPartial = round2(input.totalUsd - addonsUsd);
  if (input.paidMpAddons.length > 0 && input.amountUsd > maxPartial) {
    return {
      kind: 'error',
      message: `Esta reserva tiene ampliaciones cobradas con otro pago (${usd(addonsUsd)}). El reintegro parcial manual sale del pago original y puede ser de hasta ${usd(maxPartial)}. Para devolver también las ampliaciones, usá el reintegro total.`,
    };
  }
  return { kind: 'partial', amountUsd: input.amountUsd };
}

/**
 * ¿El pago ORIGINAL de la orden ya se devolvió entero? Pasa cuando se amplía con otro pago y después se reduce: la
 * reducción sale siempre del pago original y puede agotarlo, con la reserva vigente por la ampliación.
 * En pesos, que es lo que cobró la pasarela; se tolera menos de un peso de redondeo.
 */
export function originalPaymentReturned(input: { totalArs: number; refundedArs: number; paidMpAddonsArs: number }): boolean {
  return input.paidMpAddonsArs > 0 && input.refundedArs > 0 && input.totalArs - input.paidMpAddonsArs < 1;
}

/**
 * Clave de idempotencia para el refund en Mercado Pago (reintegro parcial o total, y el de
 * una modificación que reduce la reserva).
 *
 * Tiene que ser IGUAL al reintentar el MISMO reintegro (doble clic, timeout, o el refund salió en
 * MP pero falló el UPDATE local y se hizo ROLLBACK) → MP devuelve el mismo refund y no reintegra dos
 * veces. Y tiene que ser DISTINTA para un reintegro NUEVO.
 *
 * Antes era `refund:{orden}:{monto}`: dos reintegros parciales legítimos del mismo monto en la
 * misma orden chocaban → MP devolvía el refund anterior (no se reintegraba nada) pero la base
 * descontaba igual el total por segunda vez. Por eso entra lo ya reintegrado ANTES de este intento:
 * cambia solo cuando un reintegro anterior quedó persistido.
 */
export function refundIdempotencyKey(
  orderId: number,
  refundedArsBefore: number,
  amountArs?: number,
): string {
  const before = Math.round(refundedArsBefore * 100);
  return `refund:${orderId}:${before}:${amountArs == null ? 'full' : Math.round(amountArs * 100)}`;
}
