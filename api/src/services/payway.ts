import { config } from '../config.js';

export class PaywayError extends Error {
  constructor(message: string, public status = 502) {
    super(message);
    this.name = 'PaywayError';
  }
}

export interface PaywayCharge {
  /** URL a la que se manda al cliente para pagar (misma idea que el init_point de Mercado Pago). */
  redirectUrl: string;
  /** Id del pago en Payway. */
  paymentRef: string;
}

/**
 * Crea el cobro en Payway para un hold. Hoy SOLO existe el modo simulado (desarrollo local):
 * la integración real se escribe cuando se tenga la documentación y las credenciales de Payway.
 * Cualquier otro modo falla de forma explícita; nunca simula un cobro fuera de local.
 */
export async function createPaywayCharge(input: { holdId: string; webOrigin: string }): Promise<PaywayCharge> {
  if (config.PAYWAY_MODE === 'mock') {
    return {
      redirectUrl: `${input.webOrigin}/checkout/payway-sandbox?order=${encodeURIComponent(input.holdId)}`,
      paymentRef: `mock-${input.holdId}`,
    };
  }
  throw new PaywayError('El cobro con Payway todavía no está disponible.', 503);
}
