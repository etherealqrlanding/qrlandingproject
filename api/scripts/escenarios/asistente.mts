// Escenario de integración contra la base LOCAL (se niega si DATABASE_URL no es localhost).
// Lo corre el índice de solidez (`npm run solidez`) o a mano: `npx tsx scripts/escenarios/asistente.mts`
// desde api/. Crea sus propios datos de prueba con las funciones reales y los borra al final.
// Última línea: "N OK, M fallas" (el índice la lee). Sale con 1 si algo falla.
//
// Cubre las herramientas del asistente del admin: que cada una responda con datos reales y, sobre
// todo, que la transacción de solo lectura RECHACE cualquier escritura (la garantía no es el prompt).
// No llama a la API de Anthropic.
import { config } from '../../src/config.ts';
import { pool } from '../../src/db.ts';
import { createPendingOrder } from '../../src/repos/orders.ts';
import { withReadOnly } from '../../src/assistant/readOnly.ts';
import { toolsByName } from '../../src/assistant/tools.ts';

if (!/localhost|127\.0\.0\.1/.test(config.DATABASE_URL)) throw new Error('solo local');

const opt = (await pool.query(`SELECT o.id, o.product_id, o.default_capacity_per_day, o.name_es, p.name FROM product_options o JOIN products p ON p.id = o.product_id WHERE o.is_active AND p.is_active ORDER BY o.id LIMIT 1`)).rows[0];
const seller = (await pool.query(`SELECT code FROM sellers WHERE is_active AND NOT is_house ORDER BY id LIMIT 1`)).rows[0];
const date = new Date(Date.now() + 50 * 86_400_000).toISOString().slice(0, 10);
let orderId = 0;

let ok = 0, bad = 0;
const check = (n: string, pasa: boolean, d = '') => { pasa ? ok++ : bad++; console.log(`${pasa ? '✓' : '✗'} ${n}${d ? `  (${d})` : ''}`); };
const run = (name: string, input: unknown) => toolsByName.get(name)!.run(input) as Promise<Record<string, unknown>>;

try {
  // ── La garantía: solo lectura de verdad ──
  let rejected = false;
  try {
    await withReadOnly((db) => db.query(`UPDATE orders SET customer_name = customer_name WHERE id = -1`));
  } catch (e) { rejected = /read-only/i.test((e as Error).message); }
  check('1. 🔴 una escritura dentro de la transacción del asistente es rechazada por Postgres', rejected);
  let timedOut = false;
  try { await withReadOnly((db) => db.query(`SELECT pg_sleep(6)`)); } catch (e) { timedOut = /timeout|cancel/i.test((e as Error).message); }
  check('2. una consulta que se cuelga se corta sola (timeout de 5 s)', timedOut);

  // ── Datos de prueba ──
  const o = await createPendingOrder({
    customer: { name: 'Cliente Asistente', email: 'asistente@ejemplo.com', nationality: 'AR' },
    item: {
      product_id: opt.product_id, option_id: opt.id, product_name_snapshot: opt.name, option_name_snapshot: opt.name_es,
      service_date: date, adults: 2, children: 0, unit_price_adult_usd: 100, unit_price_child_usd: null, subtotal_usd: 200,
      transfer_qty: 0, transfer_hotel: null, transfer_room: null, infants: 0, infant_transfer_usd: 0, net_total_usd: 140,
    },
    total_usd: 200, total_ars: 200000, exchange_rate_used: 1000, commission_exchange_rate_used: 1000,
    ref_code: seller.code, payment_method: 'cash', default_capacity_per_day: opt.default_capacity_per_day,
  } as Parameters<typeof createPendingOrder>[0]);
  orderId = o.id;
  await pool.query(`INSERT INTO payment_events (order_id, event_type, payload) VALUES ($1, 'addon_apply_mismatch', $2::jsonb)`,
    [orderId, JSON.stringify({ access_token: 'secreto', motivo: 'prueba' })]);
  const codigo = String(o.public_id).slice(0, 8);

  // ── Herramientas ──
  const busq = await run('buscar_ordenes', { texto: 'cliente asistente' });
  check('3. buscar_ordenes encuentra por nombre del cliente', (busq.resultados as number) >= 1);
  const porCodigo = await run('buscar_ordenes', { texto: codigo });
  check('4. buscar_ordenes encuentra por código corto', (porCodigo.ordenes as Array<{ codigo: string }>).some((r) => r.codigo === codigo));

  const det = await run('detalle_orden', { codigo });
  const orden = det.orden as Record<string, unknown> | undefined;
  check('5. detalle_orden trae la orden con su recomendador y comisión', orden?.recomendador === seller.code && orden?.comision_usd != null, JSON.stringify(orden?.estado));
  const ev = (det.eventos as Array<{ tipo: string; payload: Record<string, unknown> }>).find((e) => e.tipo === 'addon_apply_mismatch');
  check('6. 🔴 los eventos llegan al modelo sin secretos', ev?.payload.access_token === '[oculto]' && ev?.payload.motivo === 'prueba');
  check('7. un código inválido devuelve un error claro, no una consulta', typeof (await run('detalle_orden', { codigo: "x'--" })).error === 'string');

  const disp = await run('disponibilidad', { fecha: date });
  const fila = (disp.servicios as Array<{ servicio: string; ocupado: number }>).find((s) => s.servicio === opt.name_es);
  check('8. disponibilidad cuenta la orden pendiente en el cupo ocupado', (fila?.ocupado ?? 0) >= 2, `ocupado ${fila?.ocupado}`);

  const rec = await run('recomendador', { texto: seller.code });
  check('9. recomendador trae su resumen y últimas ventas', rec.resumen != null && Array.isArray(rec.ultimas_ventas));

  const revisar = await run('eventos_a_revisar', { horas: 1 });
  check('10. eventos_a_revisar muestra el problema recién registrado', (revisar.eventos as Array<{ orden: string }>).some((e) => e.orden === codigo));

  const resumen = await run('resumen_negocio', {});
  check('11. resumen_negocio responde con el estado de hoy', Array.isArray(resumen.por_estado_y_medio) && resumen.ahora != null);

  const sist = await run('estado_sistema', {});
  check('12. estado_sistema responde (y lee el índice de solidez del repo)', sist.api_viva === true && sist.indice_de_solidez != null);
} finally {
  if (orderId) {
    for (const t of ['order_addons', 'payment_events', 'order_attributions', 'order_items']) {
      await pool.query(`DELETE FROM ${t} WHERE order_id = $1`, [orderId]).catch((e) => console.error(t, e.message));
    }
    await pool.query(`DELETE FROM seller_notifications WHERE metadata->>'order_id' = $1`, [String(orderId)]).catch(() => {});
    await pool.query(`DELETE FROM orders WHERE id = $1`, [orderId]);
  }
  console.log(`\n${ok} OK, ${bad} fallas · datos de prueba borrados`);
  await pool.end();
  process.exit(bad ? 1 : 0);
}
