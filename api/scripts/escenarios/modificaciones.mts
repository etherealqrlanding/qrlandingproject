// Escenario de integración contra la base LOCAL (se niega si DATABASE_URL no es localhost).
// Lo corre el índice de solidez (`npm run solidez`) o a mano: `npx tsx scripts/escenarios/modificaciones.mts`
// desde api/. Crea sus propios datos de prueba con las funciones reales y los borra al final.
// Última línea: "N OK, M fallas" (el índice la lee). Sale con 1 si algo falla.
import { config } from '../../src/config.ts';
import { pool } from '../../src/db.ts';
import { createPendingOrder } from '../../src/repos/orders.ts';
import { createCashAddonForOrder } from '../../src/services/orderAddon.ts';
import { applyAddonPayment, assertNoPendingAddon, createOrderAddon, expireAddon, PendingAddonError } from '../../src/repos/addons.ts';

if (!/localhost|127\.0\.0\.1/.test(config.DATABASE_URL)) throw new Error('solo local');

const opt = (await pool.query(`SELECT o.id, o.product_id, o.default_capacity_per_day, o.name_es, p.name FROM product_options o JOIN products p ON p.id = o.product_id WHERE o.is_active AND o.transfer_mode <> 'included' ORDER BY o.id LIMIT 1`)).rows[0];
const seller = (await pool.query(`SELECT code FROM sellers WHERE is_active ORDER BY id LIMIT 1`)).rows[0];
const serviceDate = new Date(Date.now() + 25 * 86_400_000).toISOString().slice(0, 10);
const created = await createPendingOrder({
  customer: { name: 'Prueba Modificaciones', email: 'prueba@ejemplo.com', nationality: 'AR' },
  item: {
    product_id: opt.product_id, option_id: opt.id, product_name_snapshot: opt.name, option_name_snapshot: opt.name_es,
    service_date: serviceDate, adults: 2, children: 0, unit_price_adult_usd: 100, unit_price_child_usd: null, subtotal_usd: 200,
    transfer_qty: 0, transfer_hotel: null, transfer_room: null, infants: 0, infant_transfer_usd: 0, net_total_usd: 140,
  },
  total_usd: 200, total_ars: 200000, exchange_rate_used: 1000, commission_exchange_rate_used: 1000,
  ref_code: seller.code, payment_method: 'cash', default_capacity_per_day: opt.default_capacity_per_day,
} as Parameters<typeof createPendingOrder>[0]);
const orderId = created.id;
const pub = (await pool.query(`SELECT public_id FROM orders WHERE id = $1`, [orderId])).rows[0].public_id;
await pool.query(`UPDATE orders SET status = 'paid' WHERE id = $1`, [orderId]);

let ok = 0, bad = 0;
const check = (nombre: string, pasa: boolean, detalle = '') => { pasa ? ok++ : bad++; console.log(`${pasa ? '✓' : '✗'} ${nombre}${detalle ? `  (${detalle})` : ''}`); };
const state = async () => (await pool.query(
  `SELECT o.total_usd::float AS total_usd, o.total_ars::float AS total_ars, oi.adults, oi.subtotal_usd::float AS subtotal,
          a.net_total_usd_snapshot::float AS net, a.commission_amount_usd::float AS com
     FROM orders o JOIN order_items oi ON oi.order_id = o.id LEFT JOIN order_attributions a ON a.order_id = o.id
    WHERE o.id = $1`, [orderId])).rows[0];

try {
  const a1 = await createCashAddonForOrder({ orderPublicId: pub, adults: 3, children: 0 });
  check('1. ampliación en efectivo +1 adulto queda pendiente', a1.ok && !a1.appliedImmediately, a1.ok && !a1.appliedImmediately ? `cargo USD ${a1.data.charge_usd}` : JSON.stringify(a1));

  const a2 = await createCashAddonForOrder({ orderPublicId: pub, adults: 4, children: 0 });
  check('2. 🔴 segunda ampliación con una pendiente → 409', !a2.ok && a2.httpStatus === 409, !a2.ok ? a2.error : 'se creó');

  let blocked = false;
  try { await assertNoPendingAddon(orderId); } catch (e) { blocked = e instanceof PendingAddonError; }
  check('3. 🔴 reducir con ampliación pendiente → bloqueado', blocked);

  if (a1.ok && !a1.appliedImmediately) {
    const r = await applyAddonPayment(a1.data.addon_public_id, null);
    const s = await state();
    check('4. cobrar la ampliación suma pax y total por el cargo exacto', r.applied && s.adults === 3 && s.total_usd === 300 && s.total_ars === 300000, JSON.stringify(s));
    check('5. neto en efectivo escala proporcional y comisión = total − neto', s.net === 210 && s.com === 90, `neto ${s.net}, comisión ${s.com}`);
  }

  // Simula un descuento previo (total cobrado menor que la composición).
  await pool.query(`UPDATE orders SET total_usd = 250, total_ars = 250000 WHERE id = $1`, [orderId]);
  const a3 = await createCashAddonForOrder({ orderPublicId: pub, adults: 4, children: 0 });
  if (a3.ok && !a3.appliedImmediately) {
    await applyAddonPayment(a3.data.addon_public_id, null);
    const s = await state();
    check('6. 🔴 con descuento previo, el total sube SOLO lo cobrado (no se pisa con el subtotal)', s.total_usd === 350 && s.subtotal === 400, JSON.stringify(s));
  } else check('6. ampliación tras descuento', false, JSON.stringify(a3));

  // Link de MP cobrado después de caducar.
  const mp = await createOrderAddon({
    orderId, optionId: opt.id, serviceDate, defaultCapacityPerDay: opt.default_capacity_per_day,
    extraAdults: 1, extraChildren: 0, extraInfants: 0, chargeUsd: 100, chargeArs: 100000,
    newSubtotalUsd: 500, newTotalArs: 500000, exchangeRateUsed: 1000, paymentMethod: 'mercadopago',
  });
  await expireAddon(mp.id);
  const late = await applyAddonPayment(mp.public_id, 'PAGO-TARDE');
  const s = await state();
  check('7. 🔴 link de ampliación pagado después de caducar → aviso, sin sumar pax', !!late.needsReview && s.adults === 4, late.needsReview ?? 'sin aviso');
} catch (e) {
  // Sin esto, el process.exit del final escondía el error y el escenario daba verde.
  bad++;
  console.log('✗ el escenario terminó sin errores', (e as Error).message);
} finally {
  for (const t of ['order_addons', 'payment_events', 'order_attributions', 'order_items']) {
    await pool.query(`DELETE FROM ${t} WHERE order_id = $1`, [orderId]).catch((e) => console.error(t, e.message));
  }
  await pool.query(`DELETE FROM orders WHERE id = $1`, [orderId]);
  console.log(`\n${ok} OK, ${bad} fallas · orden de prueba borrada`);
  await pool.end();
  process.exit(bad ? 1 : 0);
}
