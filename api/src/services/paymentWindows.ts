// Plazos de pago compartidos entre quien crea el cobro y quien caduca la reserva: si no coinciden,
// el cliente puede pagar un link de una reserva que ya se dio por perdida.

/** Vida de un link de tarjeta del portal o del panel, y de la reserva pendiente que lo espera. */
export const ORDER_LINK_EXPIRY_HOURS = 3;
/** Cuánto se conserva, como máximo, una reserva temporal vencida con un pago todavía en revisión. */
export const IN_REVIEW_HOLD_MAX_HOURS = 72;

/** Cuánto espera una reserva (o ampliación) en EFECTIVO a que se confirme el cobro antes de caducar. */
export const CASH_ORDER_EXPIRY_HOURS = 24;
