// Consultas de SOLO LECTURA del Resumen y de "Mi cuenta" del portal del recomendador.
import { pool } from '../db.js';
import { listSellerOrders } from './sellers.js';
import { summarizeMonth, type MonthSaleRow, type MonthSummary } from '../services/sellerAccountLogic.js';

const BA = `AT TIME ZONE 'America/Argentina/Buenos_Aires'`;
const ONLINE = `o.payment_method IN ('mercadopago', 'pix')`;
// Misma fórmula que "Neto a rendir" en el resto de los paneles (ver settlementLogic.ts).
const NET_USD = `COALESCE(a.net_total_usd_snapshot, o.total_usd - a.commission_amount_usd)`;
const NET_ARS = `COALESCE(a.net_total_usd_snapshot * o.exchange_rate_used, o.total_ars - a.commission_amount_ars)`;

/**
 * Cómo le va este mes y cómo le fue el anterior. Cuenta las ventas pagadas (online) o cobradas (efectivo) y el
 * mes es el del pago, en hora de Buenos Aires. Canceladas, caducadas y reintegradas quedan afuera.
 */
export async function getSellerMonthSummary(sellerId: number): Promise<{
  month: string; current: MonthSummary; previous_month: string; previous: MonthSummary;
}> {
  const { rows } = await pool.query<{ month: string; previous_month: string; sales: Array<MonthSaleRow & { month: string }> }>(
    `WITH m AS (SELECT date_trunc('month', NOW() ${BA}) AS cur)
     SELECT to_char(m.cur, 'YYYY-MM') AS month,
            to_char(m.cur - INTERVAL '1 month', 'YYYY-MM') AS previous_month,
            COALESCE((
              SELECT json_agg(json_build_object(
                'month', to_char(o.paid_at ${BA}, 'YYYY-MM'),
                'payment_method', o.payment_method,
                'total_ars', o.total_ars::float,
                'exchange_rate_used', o.exchange_rate_used::float,
                'net_total_usd', a.net_total_usd_snapshot::float,
                'commission_ars', a.commission_amount_ars::float,
                'people', (SELECT COALESCE(SUM(oi.adults + oi.children + COALESCE(oi.infants, 0)), 0)::int
                             FROM order_items oi WHERE oi.order_id = o.id)))
                FROM order_attributions a
                JOIN orders o ON o.id = a.order_id
               WHERE a.seller_id = $1 AND o.status = 'paid'
                 AND o.paid_at >= (m.cur - INTERVAL '1 month') ${BA}
                 AND o.paid_at <  (m.cur + INTERVAL '1 month') ${BA}
            ), '[]'::json) AS sales
       FROM m`,
    [sellerId],
  );
  const { month, previous_month, sales } = rows[0];
  return {
    month, current: summarizeMonth(sales.filter((s) => s.month === month)),
    previous_month, previous: summarizeMonth(sales.filter((s) => s.month === previous_month)),
  };
}

export interface AccountEntry {
  date: string;                          // día de Buenos Aires en que se liquidó o se rindió
  concept: 'incentivo' | 'rendicion';
  orders_count: number;
  total_usd: number;
  total_ars: number;
  from_date: string | null;              // primera y última fecha de pago de las reservas incluidas
  to_date: string | null;
}

/** "Mi cuenta": lo que falta liquidarle, lo ya liquidado (mes y total) y el historial con las rendiciones. */
export async function getSellerAccount(sellerId: number): Promise<{
  pending: Omit<AccountEntry, 'date' | 'concept'>;
  paid_month_ars: number;
  paid_total_ars: number;
  entries: AccountEntry[];
}> {
  const FROM_TO = `to_char(MIN(o.paid_at) ${BA}, 'YYYY-MM-DD') AS from_date, to_char(MAX(o.paid_at) ${BA}, 'YYYY-MM-DD') AS to_date`;
  const [pending, paid, entries] = await Promise.all([
    pool.query(
      `SELECT COUNT(*)::int AS orders_count, COALESCE(SUM(a.commission_amount_usd), 0)::float AS total_usd,
              COALESCE(SUM(a.commission_amount_ars), 0)::float AS total_ars, ${FROM_TO}
         FROM order_attributions a JOIN orders o ON o.id = a.order_id
        WHERE a.seller_id = $1 AND o.status = 'paid' AND ${ONLINE} AND a.paid_to_seller_at IS NULL`, [sellerId]),
    pool.query<{ month: number; total: number }>(
      `SELECT COALESCE(SUM(a.commission_amount_ars) FILTER (
                WHERE date_trunc('month', a.paid_to_seller_at ${BA}) = date_trunc('month', NOW() ${BA})), 0)::float AS month,
              COALESCE(SUM(a.commission_amount_ars), 0)::float AS total
         FROM order_attributions a
        WHERE a.seller_id = $1 AND a.paid_to_seller_at IS NOT NULL`, [sellerId]),
    // Lo liquidado o rendido se ve aunque la orden se haya reintegrado después: es plata que ya se movió.
    pool.query<AccountEntry>(
      `SELECT to_char(a.paid_to_seller_at ${BA}, 'YYYY-MM-DD') AS date, 'incentivo' AS concept, COUNT(*)::int AS orders_count,
              SUM(a.commission_amount_usd)::float AS total_usd, SUM(a.commission_amount_ars)::float AS total_ars, ${FROM_TO}
         FROM order_attributions a JOIN orders o ON o.id = a.order_id
        WHERE a.seller_id = $1 AND a.paid_to_seller_at IS NOT NULL
        GROUP BY 1
       UNION ALL
       SELECT to_char(a.net_settled_at ${BA}, 'YYYY-MM-DD'), 'rendicion', COUNT(*)::int,
              SUM(${NET_USD})::float, SUM(${NET_ARS})::float, ${FROM_TO}
         FROM order_attributions a JOIN orders o ON o.id = a.order_id
        WHERE a.seller_id = $1 AND o.payment_method = 'cash' AND a.net_settled_at IS NOT NULL
        GROUP BY 1
        ORDER BY date DESC, concept`, [sellerId]),
  ]);
  return { pending: pending.rows[0], paid_month_ars: paid.rows[0].month, paid_total_ars: paid.rows[0].total, entries: entries.rows };
}

/** Reservas de una fila del historial. `date` null = las que están a cobrar. `amount_ars` es lo que suma esa fila.
 * `archived` dice en qué pantalla está la orden (Archivo u Órdenes): se le pregunta a la misma consulta que arma
 * Órdenes, así el enlace nunca lleva a una lista donde no figura. */
export async function getSellerAccountOrders(sellerId: number, concept: AccountEntry['concept'], date: string | null) {
  const filtro = concept === 'rendicion'
    ? `o.payment_method = 'cash' AND (a.net_settled_at ${BA})::date = $2::date`
    : date == null
      ? `o.status = 'paid' AND ${ONLINE} AND a.paid_to_seller_at IS NULL AND $2::date IS NULL`
      : `(a.paid_to_seller_at ${BA})::date = $2::date`;
  const { rows } = await pool.query<{ public_id: string }>(
    `SELECT o.public_id, o.order_number, o.status::text AS status, o.created_at, o.paid_at, oi.product_name_snapshot AS product_name, oi.option_name_snapshot AS option_name,
            to_char(oi.service_date, 'YYYY-MM-DD') AS service_date, oi.adults, oi.children, oi.infants,
            o.customer_name, o.customer_nationality, o.customer_phone, m.name AS seller_member_name,
            oi.transfer_qty, oi.transfer_hotel, oi.transfer_room, o.payment_method, o.total_ars::float AS total_ars,
            (${concept === 'rendicion' ? NET_ARS : 'a.commission_amount_ars'})::float AS amount_ars
       FROM order_attributions a
       JOIN orders o       ON o.id = a.order_id
       JOIN order_items oi ON oi.order_id = o.id
       LEFT JOIN seller_members m ON m.id = a.seller_member_id
      WHERE a.seller_id = $1 AND ${filtro}
      ORDER BY o.paid_at DESC, o.id DESC`,
    [sellerId, date],
  );
  if (rows.length === 0) return [];
  const enOrdenes = new Set((await listSellerOrders(sellerId, { hideAutoArchived: true })).map((o) => o.public_id));
  return rows.map((r) => ({ ...r, archived: !enOrdenes.has(r.public_id) }));
}
