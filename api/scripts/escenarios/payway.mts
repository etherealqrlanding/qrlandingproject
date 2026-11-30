// Escenario de integración contra la base LOCAL (se niega si DATABASE_URL no es localhost).
// Cubre lo que Payway guarda en la base: no llama a Payway ni manda emails. Crea sus propios datos
// y los borra. Última línea: "N OK, M fallas".
import { config } from '../../src/config.ts';
import { pool } from '../../src/db.ts';
import { confirmGatewayPayment, findOrderPaywayRef, listOrdersWithLivePaywayLink } from '../../src/repos/orders.ts';
import { createCheckoutHold, setHoldPaywayCharge, findHoldById, purgeStaleHolds, listExpiredHoldsForSync } from '../../src/repos/checkoutHolds.ts';

if (!/localhost|127\.0\.0\.1/.test(config.DATABASE_URL)) throw new Error('solo local');
const opt = (await pool.query(`SELECT o.id, o.product_id, o.default_capacity_per_day cap, o.name_es, p.name FROM product_options o JOIN products p ON p.id = o.product_id WHERE o.is_active ORDER BY o.id LIMIT 1`)).rows[0];
const seller = (await pool.query(`SELECT code FROM sellers WHERE is_active ORDER BY id LIMIT 1`)).rows[0];
const date = new Date(Date.now() + 35 * 86_400_000).toISOString().slice(0, 10);
const payload = {
  customer: { name: 'Prueba Payway', email: 'prueba@ejemplo.com', nationality: 'AR' },
  item: { product_id: opt.product_id, option_id: opt.id, product_name_snapshot: opt.name, option_name_snapshot: opt.name_es,
    service_date: date, adults: 1, children: 0, unit_price_adult_usd: 100, unit_price_child_usd: null, subtotal_usd: 100,
    transfer_qty: 0, transfer_hotel: null, transfer_room: null, infants: 0, infant_transfer_usd: 0, net_total_usd: 70 },
  total_usd: 100, total_ars: 123450, exchange_rate_used: 1234.5, commission_exchange_rate_used: 1234.5,
  ref_code: seller.code, payment_method: 'mercadopago', default_capacity_per_day: opt.cap,
} as never;
const ids: string[] = [];
const mk = async (op: string) => {
  const h = await createCheckoutHold({ paymentMethod: 'mercadopago', optionId: opt.id, serviceDate: date, pax: 1, ttlMinutes: 30, defaultCapacityPerDay: opt.cap, payload });
  ids.push(h.id);
  await setHoldPaywayCharge(h.id, { operationId: op, redirectUrl: 'https://ejemplo/link' });
  return h.id;
};
let ok = 0, bad = 0;
let closedDate = false;
const check = (n: string, pasa: boolean, d = '') => { pasa ? ok++ : bad++; console.log(`${pasa ? '✓' : '✗'} ${n}${d ? `  (${d})` : ''}`); };
const order = async (id: string) => (await pool.query(`SELECT status::text AS status, card_provider, payway_operation_id, mp_payment_id FROM orders WHERE public_id = $1`, [id])).rows[0];

try {
  const a = await mk('OP-A');
  const hold = await findHoldById(a);
  check('1. el hold guarda la referencia y el link de Payway', hold?.payway_operation_id === 'OP-A' && hold.payway_link === 'https://ejemplo/link' && hold.card_provider === 'payway');
  check('2. un hold de Payway se consulta aunque no haya vencido (no hay aviso confiable)', (await listExpiredHoldsForSync()).some((h) => h.id === a));

  // El cliente tenía el link de Payway pero terminó pagando por Mercado Pago.
  await confirmGatewayPayment(a, { status: 'paid', mp_payment_id: 'MP-9', mp_payment_status: 'approved', mp_payment_method: 'visa', card_provider: 'mercadopago' });
  const oa = await order(a);
  check('3. 🔴 queda anotado quién cobró de verdad, y se conserva el link de Payway para vigilarlo',
    oa.card_provider === 'mercadopago' && oa.payway_operation_id === 'OP-A', `${oa.card_provider}`);
  check('4. 🔴 una pagada por Mercado Pago con link de Payway vivo se sigue mirando (doble cobro)', (await listOrdersWithLivePaywayLink(26)).includes(a));
  const ref = await findOrderPaywayRef(a);
  check('5. la referencia para consultar trae el total en pesos y el pago ya confirmado', ref?.totalArs === 123450 && ref.paymentId === 'MP-9');

  const b = await mk('OP-B');
  await confirmGatewayPayment(b, { status: 'paid', mp_payment_id: 'payway:1', mp_payment_status: 'approved', mp_payment_method: 'payway', card_provider: 'payway' });
  check('6. pagada por Payway: ya no hace falta consultarla', (await order(b)).card_provider === 'payway' && !(await listOrdersWithLivePaywayLink(26)).includes(b));

  const c = await mk('OP-C');
  await pool.query(`UPDATE checkout_holds SET expires_at = NOW() - INTERVAL '5 hours', created_at = NOW() - INTERVAL '6 hours' WHERE id = $1`, [c]);
  const d = await mk('OP-D');
  await pool.query(`UPDATE checkout_holds SET expires_at = NOW() - INTERVAL '26 hours', created_at = NOW() - INTERVAL '27 hours' WHERE id = $1`, [d]);
  await purgeStaleHolds(3, 1);
  check('7. 🔴 mientras el link de Payway se puede pagar (24 h) no se borra la reserva; después sí',
    (await findHoldById(c)) != null && (await findHoldById(d)) == null);

  // Confirmación tardía (API dormida): el hold venció hace 2 h.
  const confirmarTarde = async (op: string, pagoHaceMin: number, enElMedio?: () => Promise<unknown>) => {
    const id = await mk(op);
    await pool.query(`UPDATE checkout_holds SET created_at = NOW() - INTERVAL '150 minutes', expires_at = NOW() - INTERVAL '2 hours' WHERE id = $1`, [id]);
    await enElMedio?.();
    const r = await confirmGatewayPayment(id, {
      status: 'paid', mp_payment_id: `payway:${op}`, mp_payment_status: 'approved', mp_payment_method: 'payway', card_provider: 'payway',
      provider_paid_at: new Date(Date.now() - pagoHaceMin * 60_000).toISOString(),
    });
    return r.kind === 'materialized' ? r.materialized : null;
  };
  const aTiempo = await confirmarTarde('OP-E', 140);
  check('8. 🔴 pagó a tiempo, se confirmó tarde y hay lugar: sin alerta', aTiempo?.holdExpiredBeforePayment === false && aTiempo.oversold === false);
  const tarde = await confirmarTarde('OP-F', 5);
  check('9. 🔴 pagó después de vencido el cupo: sigue alertando', tarde?.holdExpiredBeforePayment === true);
  // La fecha se llena (cupo 1) entre que el cliente pagó y que nos enteramos.
  const sinLugar = await confirmarTarde('OP-G', 140, async () => {
    await pool.query(
      `INSERT INTO option_availability (option_id, date, capacity_override) VALUES ($1, $2::date, 1)
       ON CONFLICT (option_id, date) DO UPDATE SET capacity_override = 1`, [opt.id, date]);
    closedDate = true;
  });
  check('10. 🔴 pagó a tiempo pero en el medio se llenó la fecha: alerta de sobreventa', sinLugar?.oversold === true);
} catch (e) {
  // Sin esto, el process.exit del final escondía el error y el escenario daba verde.
  check('el escenario terminó sin errores', false, (e as Error).message);
} finally {
  if (closedDate) await pool.query(`DELETE FROM option_availability WHERE option_id = $1 AND date = $2::date`, [opt.id, date]);
  for (const id of ids) {
    const o = (await pool.query(`SELECT id FROM orders WHERE public_id = $1`, [id])).rows[0];
    if (o) {
      for (const t of ['payment_events', 'order_attributions', 'order_items']) await pool.query(`DELETE FROM ${t} WHERE order_id = $1`, [o.id]);
      await pool.query(`DELETE FROM orders WHERE id = $1`, [o.id]);
    }
    await pool.query(`DELETE FROM checkout_holds WHERE id = $1`, [id]);
  }
  console.log(`\n${ok} OK, ${bad} fallas · datos de prueba borrados`);
  await pool.end();
  process.exit(bad ? 1 : 0);
}
