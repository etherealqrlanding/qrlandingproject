// Qué mostrar al volver de Mercado Pago (lógica pura, testeable).
//
// Por qué: al volver de MP la página consultaba una sola vez. Si MP tardaba unos segundos en
// registrar el pago (pasa seguido), la reserva seguía como "hold" y se le ofrecía al cliente
// "Generar nuevo link de pago" INCLUSO en la página de éxito → pagaba de nuevo → doble cobro.
// Ahora: en éxito/pendiente se re-consulta varias veces antes de decidir, y regenerar el link solo
// se ofrece si el pago FALLÓ o si el link realmente venció.

export type ReturnVariant = 'success' | 'failure' | 'pending';

export const RETURN_POLL_ATTEMPTS = 6;
export const RETURN_POLL_INTERVAL_MS = 3000;

export function shouldPollReturn(variant: ReturnVariant, isHold: boolean | undefined, attempt: number): boolean {
  return (variant === 'success' || variant === 'pending') && isHold === true && attempt < RETURN_POLL_ATTEMPTS;
}

export function shouldOfferMpRefresh(input: {
  variant: ReturnVariant;
  isHold: boolean | undefined;
  paymentMethod: string | undefined;
  holdExpiresAt: string | null | undefined;
  now: number;
  /** false cuando Mercado Pago está apagado o la reserva nunca tuvo link suyo. */
  mpAvailable?: boolean;
}): boolean {
  if (input.isHold !== true || input.paymentMethod !== 'mercadopago' || input.mpAvailable === false) return false;
  const expired = input.holdExpiresAt != null && new Date(input.holdExpiresAt).getTime() <= input.now;
  return input.variant === 'failure' || expired;
}

/** Éxito/pendiente pero MP todavía no confirmó: mostrar "estamos confirmando", nunca "pagá de nuevo". */
export function isConfirmingPayment(variant: ReturnVariant, isHold: boolean | undefined, offerRefresh: boolean): boolean {
  return (variant === 'success' || variant === 'pending') && isHold === true && !offerRefresh;
}

/**
 * Qué encabezado mostrar al volver de un pago. La dirección dice "success" aunque no se haya podido
 * comprobar nada: antes se leía "¡Reserva confirmada!" con el servidor caído. Un pago rechazado se
 * muestra como tal aunque no se pueda consultar (no promete nada).
 */
export function returnTitleVariant(i: {
  variant: 'success' | 'pending' | 'failure' | 'cash';
  loading: boolean;
  orderStatus?: string;
  hasOrderId: boolean;
}): 'success' | 'pending' | 'failure' | 'cash' | 'checking' | 'unverified' {
  if (i.variant === 'failure') return 'failure';
  if (!i.hasOrderId) return 'unverified';
  if (i.orderStatus === undefined) return i.loading ? 'checking' : 'unverified';
  if (['failed', 'cancelled', 'expired', 'refunded'].includes(i.orderStatus)) return 'failure';
  if (i.variant === 'success' && i.orderStatus !== 'paid') return 'pending';
  return i.variant;
}
