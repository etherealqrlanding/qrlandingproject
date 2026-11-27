// Lógica pura de reintegros (sin DB ni config) para poder testearla.

/**
 * Clave de idempotencia para el refund en Mercado Pago.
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
