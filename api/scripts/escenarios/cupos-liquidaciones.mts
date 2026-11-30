// Escenario de integración contra la base LOCAL (se niega si DATABASE_URL no es localhost).
// Lo corre el índice de solidez (`npm run solidez`) o a mano: `npx tsx scripts/escenarios/cupos-liquidaciones.mts`
// desde api/. Crea sus propios datos de prueba con las funciones reales y los borra al final.
// Última línea: "N OK, M fallas" (el índice la lee). Sale con 1 si algo falla.
import { config } from '../../src/config.ts';
import { pool } from '../../src/db.ts';
import { createPendingOrder, updateAttributionCommission } from '../../src/repos/orders.ts';
import { createCheckoutHold, reserveExpiredHold } from '../../src/repos/checkoutHolds.ts';
import { AvailabilityError } from '../../src/repos/availability.ts';
import { markCommissionsPaid, markNetSettled, listSellersWithStats } from '../../src/repos/sellers.ts';
import { getSellerPeriodStats } from '../../src/repos/sellerMembers.ts';
import { createOrderAddon } from '../../src/repos/addons.ts';
import { expireStaleCashOrders } from '../../src/services/expireOrders.ts';
import { notifySellerOrderChangedByAdmin } from '../../src/repos/notifications.ts';

if (!/localhost|127\.0\.0\.1/.test(config.DATABASE_URL)) throw new Error('solo local');

const opt = (await pool.query(`SELECT o.id, o.product_id, o.default_capacity_per_day, o.name_es, p.name FROM product_options o JOIN products p ON p.id = o.product_id WHERE o.is_active ORDER BY o.id LIMIT 1`)).rows[0];
const seller = (await pool.query(`SELECT id, code FROM sellers WHERE is_active AND NOT is_house ORDER BY id LIMIT 1`)).rows[0];
const date = new Date(Date.now() + 40 * 86_400_000).toISOString().slice(0, 10);
const orderIds: number[] = [];
const holdIds: string[] = [];

const mkOrder = async (pm: 'cash' | 'pix', adults = 2) => {
  const o = await createPendingOrder({
    customer: { name: 'Prueba Cupos', email: 'prueba@ejemplo.com', nationality: 'AR' },
    item: {
      product_id: opt.product_id, option_id: opt.id, product_name_snapshot: opt.name, option_name_snapshot: opt.name_es,
      service_date: date, adults, children: 0, unit_price_adult_usd: 100, unit_price_child_usd: null, subtotal_usd: 100 * adults,
      transfer_qty: 0, transfer_hotel: null, transfer_room: null, infants: 0, infant_transfer_usd: 0, net_total_usd: pm === 'cash' ? 70 * adults : null,
    },
    total_usd: 100 * adults, total_ars: 100000 * adults, exchange_rate_used: 1000, commission_exchange_rate_used: 1000,
    ref_code: seller.code, payment_method: pm, default_capacity_per_day: opt.default_capacity_per_day,
  } as Parameters<typeof createPendingOrder>[0]);
  orderIds.push(o.id);
  return o.id as number;
};

let ok = 0, bad = 0;
const check = (n: string, pasa: boolean, d = '') => { pasa ? ok++ : bad++; console.log(`${pasa ? '✓' : '✗'} ${n}${d ? `  (${d})` : ''}`); };

try {
  // ── Liquidaciones ──
  const pix = await mkOrder('pix');
  await pool.query(`UPDATE orders SET status = 'paid' WHERE id = $1`, [pix]);
  const com = (await pool.query(`SELECT commission_amount_usd::float AS u FROM order_attributions WHERE order_id = $1`, [pix])).rows[0].u;
  const r1 = await markCommissionsPaid(seller.id, [pix]);
  check('1. 🔴 la comisión de PIX se puede liquidar', r1.count === 1 && r1.totalUsd === com, JSON.stringify(r1));
  const r2 = await markCommissionsPaid(seller.id, [pix]);
  check('2. 🔴 re-liquidar la misma orden no suma de nuevo en el email', r2.count === 0 && r2.totalUsd === 0);

  const frozen = await updateAttributionCommission(pool, pix, { commissionUsd: com / 2, commissionArs: com * 500 });
  const after = (await pool.query(`SELECT commission_amount_usd::float AS u FROM order_attributions WHERE order_id = $1`, [pix])).rows[0].u;
  const ev = (await pool.query(`SELECT payload FROM payment_events WHERE order_id = $1 AND event_type = 'commission_frozen_after_payout'`, [pix])).rows[0];
  check('3. 🔴 comisión ya liquidada no se recalcula y queda la diferencia registrada', frozen === false && after === com && !!ev, ev ? `diferencia USD ${ev.payload.diferencia_usd}` : 'sin evento');

  const cash = await mkOrder('cash');
  await pool.query(`UPDATE orders SET status = 'paid' WHERE id = $1`, [cash]);
  const n1 = await markNetSettled(seller.id, [cash]);
  check('4. rendición de efectivo devuelve el neto de lo marcado', n1.count === 1 && n1.totalUsd === 140 && n1.totalArs === 140000, JSON.stringify(n1));

  const stats = (await listSellersWithStats()).find((s) => s.id === seller.id);
  const period = await getSellerPeriodStats(seller.id, {});
  check('5. los totales de vendedores corren (PIX liquidado cuenta como pagado)', !!stats && period.commission_paid_usd >= com, `pagado USD ${period.commission_paid_usd}`);

  // ── Avisos al vendedor ──
  await notifySellerOrderChangedByAdmin(pix, 'prueba de aviso.');
  const notif = (await pool.query(`SELECT 1 FROM seller_notifications WHERE seller_id = $1 AND type = 'order_changed_by_admin' AND metadata->>'order_id' = $2`, [seller.id, String(pix)])).rows.length;
  check('6. aviso in-app al vendedor por un cambio del admin', notif === 1);

  // ── Caducidad libera ampliaciones ──
  const pend = await mkOrder('cash', 1);
  const ad = await createOrderAddon({
    orderId: pend, optionId: opt.id, serviceDate: date, defaultCapacityPerDay: opt.default_capacity_per_day,
    extraAdults: 1, extraChildren: 0, extraInfants: 0, chargeUsd: 100, chargeArs: 100000,
    newSubtotalUsd: 200, newTotalArs: 200000, exchangeRateUsed: 1000, paymentMethod: 'cash',
  });
  await pool.query(`UPDATE orders SET created_at = NOW() - INTERVAL '25 hours' WHERE id = $1`, [pend]);
  await expireStaleCashOrders();
  const adSt = (await pool.query(`SELECT status FROM order_addons WHERE id = $1`, [ad.id])).rows[0].status;
  check('7. 🔴 al caducar la orden, su ampliación pendiente libera el cupo', adSt === 'cancelled', adSt);

  // ── Hold vencido: revivirlo con lock ──
  const booked = (await pool.query(`SELECT option_booked_pax($1, $2::date) AS b`, [opt.id, date])).rows[0].b;
  await pool.query(`INSERT INTO option_availability (option_id, date, capacity_override, is_closed) VALUES ($1, $2, $3, FALSE)`, [opt.id, date, booked + 2]);
  const payload = { default_capacity_per_day: opt.default_capacity_per_day } as never;
  const A = await createCheckoutHold({ paymentMethod: 'mercadopago', optionId: opt.id, serviceDate: date, pax: 2, ttlMinutes: 30, defaultCapacityPerDay: opt.default_capacity_per_day, payload });
  holdIds.push(A.id);
  await pool.query(`UPDATE checkout_holds SET expires_at = NOW() - INTERVAL '1 minute' WHERE id = $1`, [A.id]);
  const B = await createCheckoutHold({ paymentMethod: 'mercadopago', optionId: opt.id, serviceDate: date, pax: 2, ttlMinutes: 30, defaultCapacityPerDay: opt.default_capacity_per_day, payload });
  holdIds.push(B.id);
  let blocked = false;
  try { await reserveExpiredHold(A.id, 30, opt.default_capacity_per_day); } catch (e) { blocked = e instanceof AvailabilityError; }
  check('8. 🔴 revivir un hold vencido cuyo lugar ya se tomó → sin cupo', blocked);
  await pool.query(`DELETE FROM checkout_holds WHERE id = $1`, [B.id]);
  await reserveExpiredHold(A.id, 30, opt.default_capacity_per_day);
  const alive = (await pool.query(`SELECT expires_at > NOW() AS v FROM checkout_holds WHERE id = $1`, [A.id])).rows[0].v;
  check('9. con lugar libre, el hold vencido se vuelve a reservar', alive === true);
} catch (e) {
  // Sin esto, el process.exit del final escondía el error y el escenario daba verde.
  bad++;
  console.log('✗ el escenario terminó sin errores', (e as Error).message);
} finally {
  await pool.query(`DELETE FROM option_availability WHERE option_id = $1 AND date = $2`, [opt.id, date]).catch(() => {});
  for (const h of holdIds) await pool.query(`DELETE FROM checkout_holds WHERE id = $1`, [h]).catch(() => {});
  for (const id of orderIds) {
    for (const t of ['order_addons', 'payment_events', 'order_attributions', 'order_items']) {
      await pool.query(`DELETE FROM ${t} WHERE order_id = $1`, [id]).catch((e) => console.error(t, e.message));
    }
    await pool.query(`DELETE FROM seller_notifications WHERE metadata->>'order_id' = $1`, [String(id)]).catch(() => {});
    await pool.query(`DELETE FROM orders WHERE id = $1`, [id]);
  }
  console.log(`\n${ok} OK, ${bad} fallas · datos de prueba borrados`);
  await pool.end();
  process.exit(bad ? 1 : 0);
}
