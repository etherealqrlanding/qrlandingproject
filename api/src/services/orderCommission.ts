// Recalcula el neto y la comisión de una venta en EFECTIVO cuando cambia la composición.
//
// Modelo efectivo (ver migración 016): el vendedor cobra el total y nos rinde el neto;
// su comisión = total − neto. Usa solo datos congelados, nunca el precio actual de la opción.
// Sirve tanto para aumentos como para reducciones.
//  - Con neto por tipo de pasajero guardado (ventas desde la migración 076): se suma o resta
//    exactamente lo que vale lo que cambia, así da igual que una reserva nueva.
//  - Ventas anteriores o sin neto cargado: el neto se escala en proporción al subtotal.

const round2 = (n: number): number => Math.round(n * 100) / 100;

export interface NetUnits {
  adultUsd: number;
  childUsd: number;
  transferUsd: number; // por persona con traslado; 0 si el traslado no tiene neto
}

export interface NetComposition {
  adults: number;
  children: number;
  transferQty: number;
  infants: number;
}

/** Misma cuenta que al reservar: el traslado alcanza a los infantes solo si el grupo lo tiene. */
export function netValue(u: NetUnits, c: NetComposition): number {
  const withTransfer = c.transferQty > 0 ? c.transferQty + c.infants : 0;
  return c.adults * u.adultUsd + c.children * u.childUsd + withTransfer * u.transferUsd;
}

/** Las columnas de la venta; null si no se guardaron (venta vieja o sin neto). */
export function netUnitsFromRow(
  adult: number | null | undefined, child: number | null | undefined, transfer: number | null | undefined,
): NetUnits | null {
  return adult == null ? null : { adultUsd: adult, childUsd: child ?? adult, transferUsd: transfer ?? 0 };
}

export interface CashRecomputeResult {
  newNetTotalUsd: number | null;   // null si la opción no tenía neto configurado
  newCommissionUsd: number;        // total − neto (o 0 si no hay neto)
}

export function recomputeCashCommission(
  netSnapshotUsd: number | null,
  origSubtotalUsd: number,
  newSubtotalUsd: number,
  change?: { units: NetUnits | null; before: NetComposition; after: NetComposition },
): CashRecomputeResult {
  if (netSnapshotUsd == null || origSubtotalUsd <= 0) {
    return { newNetTotalUsd: null, newCommissionUsd: 0 };
  }
  // Por diferencia sobre el neto guardado: sumar y quitar lo mismo deja la orden como estaba.
  const newNetTotalUsd = change?.units
    ? Math.max(0, round2(netSnapshotUsd + netValue(change.units, change.after) - netValue(change.units, change.before)))
    : round2(netSnapshotUsd * (newSubtotalUsd / origSubtotalUsd));
  const newCommissionUsd = Math.max(0, round2(newSubtotalUsd - newNetTotalUsd));
  return { newNetTotalUsd, newCommissionUsd };
}

// Alias explícito para el aumento (misma lógica; nombre que documenta la intención).
export const cashIncreaseCommission = recomputeCashCommission;
