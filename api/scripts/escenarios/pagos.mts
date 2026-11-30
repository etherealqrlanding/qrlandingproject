// Escenario de integración contra la base LOCAL (se niega si DATABASE_URL no es localhost).
// Lo corre el índice de solidez (`npm run solidez`) o a mano: `npx tsx scripts/escenarios/pagos.mts`
// desde api/. Crea sus propios datos de prueba con las funciones reales y los borra al final.
// Última línea: "N OK, M fallas" (el índice la lee). Sale con 1 si algo falla.
import { config } from '../../src/config.ts';
import { pool } from '../../src/db.ts';
import { updateOrderFromPayment, createPendingOrder } from '../../src/repos/orders.ts';

if (!/localhost|127\.0\.0\.1/.test(config.DATABASE_URL)) throw new Error('solo local');
// Orden de prueba creada con la misma función que usa la app (se borra al final).
const opt = (await pool.query(`SELECT o.id, o.product_id, o.default_capacity_per_day, o.name_es, p.name FROM product_options o JOIN products p ON p.id = o.product_id WHERE o.is_active ORDER BY o.id LIMIT 1`)).rows[0];
const seller = (await pool.query(`SELECT code FROM sellers WHERE is_active ORDER BY id LIMIT 1`)).rows[0];
const created = await createPendingOrder({
  customer: { name: 'Prueba Webhooks', email: 'prueba@ejemplo.com', nationality: 'AR' },
  item: {
    product_id: opt.product_id, option_id: opt.id, product_name_snapshot: opt.name, option_name_snapshot: opt.name_es,
    service_date: new Date(Date.now() + 20 * 86_400_000).toISOString().slice(0, 10),
    adults: 1, children: 0, unit_price_adult_usd: 100, unit_price_child_usd: null, subtotal_usd: 100,
    transfer_qty: 0, transfer_hotel: null, transfer_room: null, infants: 0, infant_transfer_usd: 0, net_total_usd: 70,
  },
  total_usd: 100, total_ars: 100000, exchange_rate_used: 1000, commission_exchange_rate_used: 1000,
  ref_code: seller.code, payment_method: 'mercadopago', default_capacity_per_day: opt.default_capacity_per_day,
} as Parameters<typeof createPendingOrder>[0]);
const o = (await pool.query(`SELECT id, public_id, status::text AS status, mp_payment_id, mp_payment_status, mp_payment_method, paid_at FROM orders WHERE id = $1`, [created.id])).rows[0];
const set = (status: string, pid: string | null) =>
  pool.query(`UPDATE orders SET status = $1::order_status, mp_payment_id = $2 WHERE id = $3`, [status, pid, o.id]);
const read = async () => (await pool.query(`SELECT status::text AS status, mp_payment_id FROM orders WHERE id = $1`, [o.id])).rows[0];
const ev = (status: 'pending' | 'paid' | 'failed' | 'cancelled' | 'refunded', pid: string) =>
  updateOrderFromPayment(o.public_id, { status, mp_payment_id: pid, mp_payment_status: status, mp_payment_method: 'visa' });

let ok = 0, bad = 0;
const check = async (nombre: string, esperado: { status: string; mp_payment_id: string | null }, accion?: string) => {
  const r = await read();
  const pasa = r.status === esperado.status && r.mp_payment_id === esperado.mp_payment_id;
  pasa ? ok++ : bad++;
  console.log(`${pasa ? '✓' : '✗'} ${nombre} → ${r.status} / ${r.mp_payment_id}${accion ? `  (${accion})` : ''}`);
};

try {
  await set('pending', null);
  await ev('failed', 'P1');
  await check('1. intento rechazado sobre pendiente', { status: 'failed', mp_payment_id: 'P1' });
  await ev('paid', 'P2');
  await check('2. después aprobado', { status: 'paid', mp_payment_id: 'P2' });
  let d = await ev('failed', 'P1');
  await check('3. 🔴 llega TARDE el rechazo P1', { status: 'paid', mp_payment_id: 'P2' }, d?.decision.action === 'ignore' ? d.decision.reason : 'apply');
  d = await ev('cancelled', 'CUPON');
  await check('4. 🔴 vence un cupón de otro intento', { status: 'paid', mp_payment_id: 'P2' }, d?.decision.action === 'ignore' ? d.decision.reason : 'apply');
  d = await ev('paid', 'P3');
  await check('5. 🔴 segundo pago aprobado (doble cobro)', { status: 'paid', mp_payment_id: 'P2' }, d?.decision.action === 'ignore' ? `${d.decision.reason}, alerta=${d.decision.alert}` : 'apply');
  await ev('refunded', 'P2');
  await check('6. reintegro del MISMO pago', { status: 'refunded', mp_payment_id: 'P2' });
  d = await ev('paid', 'P2');
  await check('7. aprobado repetido sobre reintegrada', { status: 'refunded', mp_payment_id: 'P2' }, d?.decision.action === 'ignore' ? `${d.decision.reason}, alerta=${d.decision.alert}` : 'apply');
} finally {
  for (const t of ['payment_events', 'order_attributions', 'order_items']) {
    await pool.query(`DELETE FROM ${t} WHERE order_id = $1`, [o.id]).catch(() => {});
  }
  await pool.query(`DELETE FROM orders WHERE id = $1`, [o.id]);
  console.log(`\n${ok} OK, ${bad} fallas · orden de prueba ${o.public_id.slice(0, 8)} borrada`);
  await pool.end();
  process.exit(bad ? 1 : 0);
}
