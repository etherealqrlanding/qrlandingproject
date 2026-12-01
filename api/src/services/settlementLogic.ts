// Reglas puras de liquidaciones y rendiciones (auditoría de comisiones del 2026-12-01).

/**
 * Neto en pesos que el recomendador nos rinde en una venta en EFECTIVO: neto congelado × dólar de
 * la orden (con markup) o, si la venta no tiene neto, total − comisión. Es la misma cuenta que las
 * consultas de totales (repos/sellers.ts). Los emails usaban total − comisión siempre y, como la
 * comisión se convierte SIN markup, informaban más de lo que mostraban el portal y la liquidación.
 */
export function cashNetArs(o: {
  netTotalUsd: number | null | undefined;
  exchangeRate: number;
  totalArs: number;
  commissionArs: number | null | undefined;
}): number {
  const ars = o.netTotalUsd != null ? o.netTotalUsd * o.exchangeRate : o.totalArs - (o.commissionArs ?? 0);
  return Math.max(0, Math.round(ars));
}

/** El mismo neto en dólares, para cuando el recomendador cobró en dólares. */
export function cashNetUsd(o: { netTotalUsd: number | null | undefined; totalUsd: number; commissionUsd: number | null | undefined }): number {
  return Math.max(0, Math.round((o.netTotalUsd ?? o.totalUsd - (o.commissionUsd ?? 0)) * 100) / 100);
}

/**
 * ¿Este cambio de estado cierra una venta cuya plata ya se saldó con el recomendador? 'cash' = ya
 * nos rindió el neto; 'online' = ya le pagamos la comisión. En los dos casos queda un ajuste a
 * mano, así que el admin tiene que confirmarlo y dejarlo anotado.
 */
export function closesSettledSale(o: {
  previousStatus: string;
  newStatus: string;
  netSettledAt: unknown;
  paidToSellerAt: unknown;
}): 'cash' | 'online' | null {
  if (o.previousStatus !== 'paid' || o.newStatus === 'paid') return null;
  if (o.netSettledAt) return 'cash';
  if (o.paidToSellerAt) return 'online';
  return null;
}
