// Escenario de integración contra la base LOCAL (se niega si DATABASE_URL no es localhost).
// Lo corre el índice de solidez (`npm run solidez`) o a mano: `npx tsx scripts/escenarios/modificaciones.mts`
// desde api/. Crea sus propios datos de prueba con las funciones reales y los borra al final.
// Última línea: "N OK, M fallas" (el índice la lee). Sale con 1 si algo falla.
import { config } from '../../src/config.ts';
import { pool } from '../../src/db.ts';
import { applyOrderReduction, createPendingOrder, logPaymentEvent } from '../../src/repos/orders.ts';
import { createCashAddonForOrder } from '../../src/services/orderAddon.ts';
import { attachBreakdowns } from '../../src/services/eventBreakdown.ts';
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
// El primer paso del histórico (el que muestra la compra original).
await logPaymentEvent(orderId, 'cash_order_created', null, {});

let ok = 0, bad = 0;
let orderId2: number | null = null;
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
    // El histórico explica el cobro: cada línea sale del precio congelado y todas suman lo cobrado.
    const evs = await attachBreakdowns(orderId, (await pool.query(`SELECT id, event_type, payload FROM payment_events WHERE order_id = $1 ORDER BY id`, [orderId])).rows);
    const cobro = evs.find((e) => e.event_type === 'addon_cash_collected');
    const bd = (cobro?.payload as { breakdown?: { lines: { key: string; qty: number; total_usd: number }[]; total_usd: number } } | null)?.breakdown;
    const suma = bd ? Math.round(bd.lines.reduce((t, l) => t + l.total_usd, 0) * 100) / 100 : -1;
    const orig = (evs.find((e) => e.event_type === 'cash_order_created')?.payload as { breakdown?: { kind: string; lines: { key: string; qty: number; unit_usd: number }[]; total_usd: number } } | null)?.breakdown;
    check('5c. la compra original sale en el primer paso: 2 adultos × 100 = 200', orig?.kind === 'original' && orig.lines[0]?.key === 'adults' && orig.lines[0].qty === 2 && orig.lines[0].unit_usd === 100 && orig.total_usd === 200, JSON.stringify(orig));
    const pl = cobro?.payload as { before?: { adults: number; subtotal_usd: number }; after?: { adults: number; subtotal_usd: number } } | null;
    check('5d. el cobro guarda cómo estaba la reserva antes (2 ad, USD 200) y cómo quedó (3 ad, USD 300)', pl?.before?.adults === 2 && pl.before.subtotal_usd === 200 && pl.after?.adults === 3 && pl.after.subtotal_usd === 300, JSON.stringify({ b: pl?.before, a: pl?.after }));
    check('5b. el histórico de la ampliación trae el desglose (1 adulto × 100) y suma lo cobrado', !!bd && bd.lines[0]?.key === 'adults' && bd.lines[0].qty === 1 && suma === bd.total_usd && bd.total_usd === 100, JSON.stringify(bd));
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

  // Reducción: el evento guarda el antes y el después y el histórico explica lo devuelto.
  const itemId = (await pool.query(`SELECT id FROM order_items WHERE order_id = $1`, [orderId])).rows[0].id;
  await applyOrderReduction({
    orderId, itemId, origAdults: 4, origChildren: 0, origInfants: 0, newAdults: 3, newChildren: 0, newTransferQty: 0,
    newInfants: 0, newInfantTransferUsd: 0, newTransferHotel: null, newSubtotalUsd: 300, newTotalUsd: 250, newTotalArs: 250000,
    refundUsd: 100, refundArs: 100000, newCommissionUsd: null, newCommissionArs: null, newNetTotalUsd: null, noteLine: 'prueba',
  });
  const evs2 = await attachBreakdowns(orderId, (await pool.query(`SELECT id, event_type, payload FROM payment_events WHERE order_id = $1 ORDER BY id`, [orderId])).rows);
  const red = evs2.find((e) => e.event_type === 'order_modified')?.payload as { before?: { adults: number }; after?: { adults: number }; breakdown?: { kind: string; lines: { key: string; qty: number; total_usd: number }[]; total_usd: number } } | null;
  // Reserva CON traslado: la ampliación extiende el traslado a los pasajeros nuevos y el histórico dice cuántos y a qué precio.
  const created2 = await createPendingOrder({
    customer: { name: 'Prueba Modificaciones 2', email: 'prueba2@ejemplo.com', nationality: 'AR' },
    item: {
      product_id: opt.product_id, option_id: opt.id, product_name_snapshot: opt.name, option_name_snapshot: opt.name_es,
      service_date: serviceDate, adults: 2, children: 0, unit_price_adult_usd: 100, unit_price_child_usd: null, subtotal_usd: 224,
      transfer_qty: 2, transfer_hotel: 'Hotel de prueba', transfer_room: null, infants: 0, infant_transfer_usd: 0, net_total_usd: 160,
    },
    total_usd: 224, total_ars: 224000, exchange_rate_used: 1000, commission_exchange_rate_used: 1000,
    ref_code: seller.code, payment_method: 'cash', default_capacity_per_day: opt.default_capacity_per_day,
  } as Parameters<typeof createPendingOrder>[0]);
  orderId2 = created2.id;
  const pub2 = (await pool.query(`SELECT public_id FROM orders WHERE id = $1`, [orderId2])).rows[0].public_id;
  await pool.query(`UPDATE orders SET status = 'paid' WHERE id = $1`, [orderId2]);
  await logPaymentEvent(orderId2, 'cash_order_created', null, {});
  const t1 = await createCashAddonForOrder({ orderPublicId: pub2, adults: 3, children: 0 });
  if (t1.ok && !t1.appliedImmediately) await applyAddonPayment(t1.data.addon_public_id, null);
  const evs3 = await attachBreakdowns(orderId2, (await pool.query(`SELECT id, event_type, payload FROM payment_events WHERE order_id = $1 ORDER BY id`, [orderId2])).rows);
  type Bd = { kind: string; lines: { key: string; qty: number | null; unit_usd: number | null; total_usd: number }[]; total_usd: number };
  const o2 = (evs3.find((e) => e.event_type === 'cash_order_created')?.payload as { breakdown?: Bd } | null)?.breakdown;
  const c2 = (evs3.find((e) => e.event_type === 'addon_cash_collected')?.payload as { breakdown?: Bd } | null)?.breakdown;
  const tr0 = o2?.lines.find((l) => l.key === 'transfer');
  const tr1 = c2?.lines.find((l) => l.key === 'transfer');
  check('9. compra original con traslado: 2 adultos USD 200 + traslado 2 pax × 12 = USD 24 (total 224)', o2?.total_usd === 224 && tr0?.qty === 2 && tr0.unit_usd === 12 && tr0.total_usd === 24, JSON.stringify(o2));
  check('10. ampliación que extiende el traslado: 1 adulto USD 100 + traslado 1 pax × 12 (total 112)', c2?.total_usd === 112 && tr1?.qty === 1 && tr1.unit_usd === 12 && tr1.total_usd === 12 && c2.lines[0]?.total_usd === 100, JSON.stringify(c2));

  check('8. la reducción guarda antes (4 ad) y después (3 ad) y el histórico muestra 1 adulto = USD 100 devueltos',
    red?.before?.adults === 4 && red.after?.adults === 3 && red.breakdown?.kind === 'refund' && red.breakdown.lines[0]?.key === 'adults' && red.breakdown.lines[0].qty === 1 && red.breakdown.total_usd === 100, JSON.stringify(red));
} catch (e) {
  // Sin esto, el process.exit del final escondía el error y el escenario daba verde.
  bad++;
  console.log('✗ el escenario terminó sin errores', (e as Error).message);
} finally {
  for (const id of [orderId, orderId2].filter((x): x is number => x != null)) {
    for (const t of ['order_addons', 'payment_events', 'order_attributions', 'order_items']) {
      await pool.query(`DELETE FROM ${t} WHERE order_id = $1`, [id]).catch((e) => console.error(t, e.message));
    }
    await pool.query(`DELETE FROM orders WHERE id = $1`, [id]);
  }
  console.log(`\n${ok} OK, ${bad} fallas · orden de prueba borrada`);
  await pool.end();
  process.exit(bad ? 1 : 0);
}
