// Reglas puras del Resumen del recomendador ("¿cómo me está yendo?"). Solo lee valores congelados de
// cada venta: no recalcula incentivos ni netos.
import { cashNetArs } from './settlementLogic.js';

export interface MonthSaleRow {
  payment_method: string;
  total_ars: number;
  exchange_rate_used: number;
  net_total_usd: number | null;
  commission_ars: number | null;
  people: number; // adultos + menores + infantes
}

export interface MonthSummary {
  gain_ars: number;             // incentives_ars + assisted_gain_ars
  incentives_ars: number;       // online (tarjeta y PIX)
  online_orders: number;
  assisted_gain_ars: number;    // efectivo: precio sugerido − neto a rendir
  assisted_orders: number;
  confirmed_orders: number;
  people: number;
}

/**
 * Ganancia ESTIMADA de una venta en efectivo: precio sugerido − neto a rendir. Es estimada porque el
 * recomendador puede cobrarle otro valor al pasajero. Usa el mismo neto que "A rendir" (con markup), no la
 * comisión guardada (sin markup): así precio sugerido = ganancia + neto y las dos pantallas cierran.
 */
export function assistedGainArs(o: { totalArs: number; netTotalUsd: number | null; exchangeRate: number; commissionArs: number | null }): number {
  return Math.max(0, Math.round(o.totalArs) - cashNetArs(o));
}

/** Totales de un mes a partir de sus ventas confirmadas (pagadas online o cobradas en efectivo). */
export function summarizeMonth(rows: MonthSaleRow[]): MonthSummary {
  const s: MonthSummary = { gain_ars: 0, incentives_ars: 0, online_orders: 0, assisted_gain_ars: 0, assisted_orders: 0, confirmed_orders: 0, people: 0 };
  let incentives = 0;
  for (const r of rows) {
    if (r.payment_method === 'cash') {
      s.assisted_orders++;
      s.assisted_gain_ars += assistedGainArs({ totalArs: r.total_ars, netTotalUsd: r.net_total_usd, exchangeRate: r.exchange_rate_used, commissionArs: r.commission_ars });
    } else {
      s.online_orders++;
      incentives += r.commission_ars ?? 0;
    }
    s.people += r.people;
  }
  // Se redondea acá para que la suma que se ve en pantalla cierre al peso.
  s.incentives_ars = Math.round(incentives);
  s.gain_ars = s.incentives_ars + s.assisted_gain_ars;
  s.confirmed_orders = s.online_orders + s.assisted_orders;
  return s;
}
