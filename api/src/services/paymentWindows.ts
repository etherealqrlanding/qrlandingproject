// Plazos de pago compartidos entre quien crea el cobro y quien caduca la reserva: si no coinciden,
// el cliente puede pagar un link de una reserva que ya se dio por perdida.

/** Vida de un link de tarjeta del portal o del panel, y de la reserva pendiente que lo espera. */
export const ORDER_LINK_EXPIRY_HOURS = 3;
/** Cuánto se conserva, como máximo, una reserva temporal vencida con un pago todavía en revisión. */
export const IN_REVIEW_HOLD_MAX_HOURS = 72;

/** Cuánto espera una reserva (o ampliación) en EFECTIVO a que se confirme el cobro antes de caducar (desde el 19/12/2026). */
export const CASH_ORDER_EXPIRY_HOURS = 12;
/** El plazo anterior: lo conservan las reservas que ya estaban pendientes cuando se cambió a 12 h (migración 084). */
export const CASH_ORDER_LEGACY_EXPIRY_HOURS = 24;
/** A cuántas horas de caducar se le avisa al recomendador que le queda poco tiempo para cobrar. */
export const CASH_ORDER_REMINDER_BEFORE_HOURS = 3;

/**
 * Plazo que le toca a una reserva en efectivo: 12 h si se creó (o se reactivó) desde `since`, 24 h si ya estaba
 * pendiente antes del cambio. Sin `since` (no debería pasar) rige el plazo nuevo. La caducidad en SQL
 * (expireOrders.ts) repite esta misma regla.
 */
export function cashExpiryHours(refAt: Date, since: Date | null): number {
  return since != null && refAt.getTime() < since.getTime() ? CASH_ORDER_LEGACY_EXPIRY_HOURS : CASH_ORDER_EXPIRY_HOURS;
}
