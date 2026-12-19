// Escenario de integración contra la base LOCAL (se niega si DATABASE_URL no es localhost).
// Lo corre el índice de solidez (`npm run solidez`) o a mano: `npx tsx scripts/escenarios/barridos.mts`
// desde api/. Crea sus propios datos de prueba con las funciones reales y los borra al final.
// Última línea: "N OK, M fallas" (el índice la lee). Sale con 1 si algo falla.
//
// Cubre los barridos que liberan cupo SIN consultar a un gateway: purga de holds vencidos (con su
// ventana de gracia por medio de pago), órdenes y ampliaciones en efectivo no cobradas. La
// caducidad online (MP/PIX) re-consulta al proveedor antes de caducar y no se prueba acá.
import { config } from '../../src/config.ts';
import { pool } from '../../src/db.ts';
import { createPendingOrder } from '../../src/repos/orders.ts';
import { createCheckoutHold, purgeStaleHolds, listExpiredHoldsForSync } from '../../src/repos/checkoutHolds.ts';
import { createOrderAddon, expireStaleCashAddons } from '../../src/repos/addons.ts';
import { expireStaleCashOrders, remindCashOrdersAboutToExpire } from '../../src/services/expireOrders.ts';

if (!/localhost|127\.0\.0\.1/.test(config.DATABASE_URL)) throw new Error('solo local');

const opt = (await pool.query(`SELECT o.id, o.product_id, o.default_capacity_per_day, o.name_es, p.name FROM product_options o JOIN products p ON p.id = o.product_id WHERE o.is_active ORDER BY o.id LIMIT 1`)).rows[0];
const seller = (await pool.query(`SELECT code FROM sellers WHERE is_active AND NOT is_house ORDER BY id LIMIT 1`)).rows[0];
const date = new Date(Date.now() + 45 * 86_400_000).toISOString().slice(0, 10);
const booked = async () => (await pool.query(`SELECT option_booked_pax($1, $2::date) AS b`, [opt.id, date])).rows[0].b as number;
const orderIds: number[] = [];
const holdIds: string[] = [];

let ok = 0, bad = 0;
const check = (n: string, pasa: boolean, d = '') => { pasa ? ok++ : bad++; console.log(`${pasa ? '✓' : '✗'} ${n}${d ? `  (${d})` : ''}`); };
const hold = async (pm: 'mercadopago' | 'pix', venceHaceMin: number) => {
  const h = await createCheckoutHold({
    paymentMethod: pm, optionId: opt.id, serviceDate: date, pax: 2, ttlMinutes: 30,
    defaultCapacityPerDay: opt.default_capacity_per_day, payload: {} as never,
  });
  holdIds.push(h.id);
  await pool.query(`UPDATE checkout_holds SET expires_at = NOW() - make_interval(mins => $2) WHERE id = $1`, [h.id, venceHaceMin]);
  return h.id;
};
const exists = async (id: string) => (await pool.query(`SELECT 1 FROM checkout_holds WHERE id = $1`, [id])).rows.length > 0;

try {
  const base = await booked();
  // ── Holds ──
  const vigente = await hold('mercadopago', -10); // vence en 10 min
  check('1. un hold vigente ocupa cupo', (await booked()) === base + 2);
  const mpReciente = await hold('mercadopago', 60);    // vencido hace 1 h (gracia MP: 3 h)
  const mpViejo = await hold('mercadopago', 200);      // vencido hace 3 h 20
  const pixReciente = await hold('pix', 30);           // vencido hace 30 min (gracia PIX: 1 h)
  const pixViejo = await hold('pix', 70);              // vencido hace 1 h 10
  check('2. un hold vencido deja de ocupar cupo al instante', (await booked()) === base + 2);
  const aSincronizar = (await listExpiredHoldsForSync()).map((h) => h.id);
  check('3. los vencidos quedan para re-consultar al gateway antes de purgarse',
    [mpReciente, mpViejo, pixReciente, pixViejo].every((id) => aSincronizar.includes(id)) && !aSincronizar.includes(vigente));
  const enRevision = await hold('mercadopago', 200);        // vencido, con un pago todavía en revisión
  const revisionEterna = await hold('mercadopago', 80 * 60); // lo mismo, pero hace más de 72 h
  await purgeStaleHolds(3, 1, [enRevision, revisionEterna]);
  check('🔴 un pago en revisión conserva su reserva temporal, con tope de 72 h',
    await exists(enRevision) && !(await exists(revisionEterna)));
  check('4. 🔴 la purga respeta la ventana de gracia de cada medio (un pago tardío todavía encuentra su reserva)',
    await exists(mpReciente) && await exists(pixReciente) && await exists(vigente));
  check('5. pasada la gracia, el hold se purga', !(await exists(mpViejo)) && !(await exists(pixViejo)));

  // ── Efectivo ──
  const mk = async (horas: number) => {
    const o = await createPendingOrder({
      customer: { name: 'Prueba Barridos', email: 'prueba@ejemplo.com', nationality: 'AR' },
      item: {
        product_id: opt.product_id, option_id: opt.id, product_name_snapshot: opt.name, option_name_snapshot: opt.name_es,
        service_date: date, adults: 1, children: 0, unit_price_adult_usd: 100, unit_price_child_usd: null, subtotal_usd: 100,
        transfer_qty: 0, transfer_hotel: null, transfer_room: null, infants: 0, infant_transfer_usd: 0, net_total_usd: 70,
      },
      total_usd: 100, total_ars: 100000, exchange_rate_used: 1000, commission_exchange_rate_used: 1000,
      ref_code: seller.code, payment_method: 'cash', default_capacity_per_day: opt.default_capacity_per_day,
    } as Parameters<typeof createPendingOrder>[0]);
    orderIds.push(o.id);
    await pool.query(`UPDATE orders SET created_at = NOW() - make_interval(hours => $2) WHERE id = $1`, [o.id, horas]);
    return o.id as number;
  };
  const fresca = await mk(2);
  const vieja = await mk(25);
  const cobrada = await mk(30);
  await pool.query(`UPDATE orders SET status = 'paid' WHERE id = $1`, [cobrada]);
  await expireStaleCashOrders();
  const st = async (id: number) => (await pool.query(`SELECT status::text AS s FROM orders WHERE id = $1`, [id])).rows[0].s;
  check('6. 🔴 una venta en efectivo no cobrada en 24 h caduca y libera el cupo', (await st(vieja)) === 'expired');
  check('7. una reciente o ya cobrada no se toca', (await st(fresca)) === 'pending' && (await st(cobrada)) === 'paid');

  const ad = await createOrderAddon({
    orderId: cobrada, optionId: opt.id, serviceDate: date, defaultCapacityPerDay: opt.default_capacity_per_day,
    extraAdults: 1, extraChildren: 0, extraInfants: 0, chargeUsd: 100, chargeArs: 100000,
    newSubtotalUsd: 200, newTotalArs: 200000, exchangeRateUsed: 1000, paymentMethod: 'cash',
  });
  await pool.query(`UPDATE order_addons SET created_at = NOW() - INTERVAL '25 hours' WHERE id = $1`, [ad.id]);
  const antes = await booked();
  await expireStaleCashAddons(24);
  const adSt = (await pool.query(`SELECT status FROM order_addons WHERE id = $1`, [ad.id])).rows[0].status;
  check('8. una ampliación en efectivo no cobrada en 24 h caduca y libera su cupo', adSt === 'expired' && (await booked()) === antes - 1);

  // ── Plazo de 12 h (desde el 19/12/2026) con transición: las pendientes de antes conservan sus 24 h ──
  const ajusteAntes = (await pool.query(`SELECT value FROM settings WHERE key = 'cash_expiry_12h_since'`)).rows[0]?.value ?? null;
  const fijarDesde = async (sqlMomento: string) => pool.query(
    `INSERT INTO settings (key, value, description) VALUES ('cash_expiry_12h_since', to_jsonb(to_char((${sqlMomento}) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"')), 'prueba')
     ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`);
  try {
    await fijarDesde(`NOW() - INTERVAL '40 hours'`);           // todo lo creado en las últimas 40 h rige con 12 h
    const n13 = await mk(13), n8 = await mk(8);
    await expireStaleCashOrders();
    check('9. 🔴 con el plazo nuevo, una reserva en efectivo sin cobrar a las 13 h caduca y una de 8 h no', (await st(n13)) === 'expired' && (await st(n8)) === 'pending');

    await fijarDesde(`NOW() + INTERVAL '1 hour'`);             // todo lo ya creado es "de antes del cambio": conserva 24 h
    const a14 = await mk(14), a26 = await mk(26);
    await expireStaleCashOrders();
    check('10. 🔴 una reserva pendiente de ANTES del cambio conserva sus 24 h (a las 14 h sigue) y a las 26 h caduca', (await st(a14)) === 'pending' && (await st(a26)) === 'expired');

    // Aviso "por caducar": a ≤ 3 h del vencimiento, una sola vez, al recomendador
    await fijarDesde(`NOW() - INTERVAL '40 hours'`);
    const r10 = await mk(10), r5 = await mk(5);
    const enviados1 = await remindCashOrdersAboutToExpire();
    const enviados2 = await remindCashOrdersAboutToExpire();
    const avisos = async (id: number) => (await pool.query(`SELECT COUNT(*)::int AS n FROM seller_notifications WHERE type = 'order_expiring' AND metadata->>'order_id' = $1`, [String(id)])).rows[0].n;
    const marcas = async (id: number) => (await pool.query(`SELECT COUNT(*)::int AS n FROM payment_events WHERE order_id = $1 AND event_type = 'cash_expiry_reminder_sent'`, [id])).rows[0].n;
    check('11. a 2 h de caducar (reserva de 10 h) el recomendador recibe UN aviso; a una de 5 h no se le avisa todavía', (await avisos(r10)) === 1 && (await marcas(r10)) === 1 && (await avisos(r5)) === 0, `${enviados1} / ${enviados2} nuevos`);
    check('12. el aviso no se repite en el siguiente barrido', enviados2 === 0 && (await avisos(r10)) === 1);
    await pool.query(`UPDATE orders SET status = 'paid' WHERE id IN ($1, $2)`, [r10, r5]);
  } finally {
    if (ajusteAntes != null) {
      await pool.query(`UPDATE settings SET value = $1::jsonb WHERE key = 'cash_expiry_12h_since'`, [JSON.stringify(ajusteAntes)]);
    } else {
      await pool.query(`DELETE FROM settings WHERE key = 'cash_expiry_12h_since'`);
    }
  }
} catch (e) {
  // Sin esto, el process.exit del final escondía el error y el escenario daba verde.
  bad++;
  console.log('✗ el escenario terminó sin errores', (e as Error).message);
} finally {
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
