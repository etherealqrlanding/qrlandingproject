// Presencia del recomendador (última conexión). Regla pura, sin base: cada cuánto se escribe last_seen_at.
//
// Por qué un freno: requireSeller corre en CADA pedido del portal (listar, recargar, sondear avisos). Escribir en la
// base en cada uno sería un UPDATE por clic sin ganar nada: al admin le alcanza con precisión de un minuto.

export const LAST_SEEN_THROTTLE_MS = 60_000;

/** ¿Hay que guardar ahora la última conexión? `force` (abrir o cerrar el portal) la guarda siempre. */
export function shouldTouchLastSeen(lastWrittenMs: number | undefined, nowMs: number, force = false): boolean {
  if (force || lastWrittenMs === undefined) return true;
  return nowMs - lastWrittenMs >= LAST_SEEN_THROTTLE_MS;
}
