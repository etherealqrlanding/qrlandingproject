// Base de la comisión ONLINE (tarjeta y PIX): solo el servicio, sin el traslado (pedido del 14/12).
// Pura: sin base ni config. Las ventas anteriores a esa fecha siguen con la regla vieja (% × total cobrado;
// `order_attributions.commission_service_only = FALSE`) y nunca se recalculan.
//
// Con la regla nueva la comisión se guarda al crear la venta y después se MUEVE POR DELTA, igual que el
// total de la orden: sumar y quitar los mismos pasajeros la deja como estaba.

const round2 = (n: number): number => Math.round(n * 100) / 100;

/** Lo que vale el servicio: adultos × precio adulto + menores × precio menor (sin traslado ni infantes). */
export function serviceUsd(adults: number, children: number, unitAdultUsd: number, unitChildUsd: number | null): number {
  return round2(adults * unitAdultUsd + children * (unitChildUsd ?? 0));
}

/** Comisión de una venta online nueva: % × servicio (nunca más que lo cobrado). */
export function onlineCommissionOnService(percent: number, serviceBaseUsd: number, totalUsd: number): number {
  const base = Math.min(Math.max(serviceBaseUsd, 0), Math.max(totalUsd, 0));
  return Math.max(0, round2(base * percent / 100));
}

/** Ampliación (+) o reducción (−) del servicio: la comisión se mueve en % × lo que cambia. */
export function commissionAfterServiceChange(currentUsd: number, percent: number, serviceDeltaUsd: number): number {
  return Math.max(0, round2(currentUsd + serviceDeltaUsd * percent / 100));
}

/**
 * Reintegro parcial manual: se descuenta un monto libre del total (puede ser del servicio o del traslado),
 * así que la comisión baja en la misma proporción que lo cobrado.
 */
export function commissionAfterPartialRefund(currentUsd: number, oldTotalUsd: number, newTotalUsd: number): number {
  if (oldTotalUsd <= 0) return 0;
  return Math.max(0, round2(currentUsd * Math.max(newTotalUsd, 0) / oldTotalUsd));
}
