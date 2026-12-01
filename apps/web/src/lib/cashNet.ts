// Neto que el recomendador rinde en una venta en efectivo. Copia de la regla del servidor
// (api/src/services/settlementLogic.ts): neto congelado × dólar de la orden o, si la venta no
// tiene neto, total − comisión. Las pantallas mostraban 0 o el total cuando faltaba el neto.
export function cashNetArs(o: {
  net_total_usd: number | null | undefined;
  exchange_rate_used: number | string;
  total_ars: number | string;
  commission_amount_ars?: number | null;
}): number {
  const ars = o.net_total_usd != null
    ? o.net_total_usd * Number(o.exchange_rate_used)
    : Number(o.total_ars) - (o.commission_amount_ars ?? 0);
  return Math.max(0, Math.round(ars));
}

export function cashNetUsd(o: {
  net_total_usd: number | null | undefined;
  total_usd: number | string;
  commission_amount_usd?: number | null;
}): number {
  return Math.max(0, Math.round((o.net_total_usd ?? Number(o.total_usd) - (o.commission_amount_usd ?? 0)) * 100) / 100);
}
