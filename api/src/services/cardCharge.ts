// Cobro y reintegro con tarjeta sin importar el proveedor (Mercado Pago o Payway), para las
// órdenes que ya existen: las que cargan el recomendador o el admin.
import { config } from '../config.js';
import { createPreference, refundPayment, type CreatePreferenceInput } from './mercadopago.js';
import { createPaywayCharge, refundPaywayPayment } from './payway.js';
import { parsePaywayPaymentRef } from './paywayLogic.js';
import { cardRouting } from './paymentMethodsLogic.js';
import { getActiveSwitches } from './settings.js';
import { setOrderPaywayCharge, setOrderPreferenceId } from '../repos/orders.js';

/** Genera el link de pago de una orden con el proveedor de tarjeta vigente y lo guarda. */
export async function createOrderCardLink(
  orderId: number, input: CreatePreferenceInput,
): Promise<{ url: string; reference: string; provider: 'mercadopago' | 'payway' }> {
  if (cardRouting(await getActiveSwitches()).primary === 'payway') {
    const charge = await createPaywayCharge({
      reference: input.orderPublicId, webOrigin: input.webOrigin, totalArs: input.totalArs, description: input.title,
    });
    await setOrderPaywayCharge(orderId, charge);
    return { url: charge.redirectUrl, reference: charge.operationId, provider: 'payway' };
  }
  const pref = await createPreference(input);
  await setOrderPreferenceId(orderId, pref.id, pref.init_point);
  return { url: pref.init_point, reference: pref.id, provider: 'mercadopago' };
}

/**
 * Reintegra (parte de) el pago original de una orden con quien lo haya cobrado, que se deduce del
 * id de pago guardado. `recordedArs` es lo ya reintegrado según nuestra base.
 */
export async function refundCardPayment(input: {
  paymentId: string; amountArs?: number; recordedArs: number; idempotencyKey: string;
}): Promise<{ id: string | number | null; amount: number | null }> {
  const paywayId = parsePaywayPaymentRef(input.paymentId);
  if (paywayId) {
    return refundPaywayPayment({ paymentId: paywayId, amountArs: input.amountArs, recordedArs: input.recordedArs });
  }
  // Cobro simulado de Payway (solo local): no hay a quién pedirle la devolución.
  if (input.paymentId.startsWith('mock-') && config.PAYWAY_MODE === 'mock') {
    return { id: 'mock-refund', amount: input.amountArs ?? null };
  }
  const r = await refundPayment(input.paymentId, input.amountArs, input.idempotencyKey);
  return { id: r?.id ?? null, amount: r?.amount ?? null };
}
