// BORRADO DEFINITIVO DE UNA ORDEN (solo admin): se lleva ítems, atribución, ampliaciones y los avisos del recomendador, deja un
// evento `order_deleted_by_admin` sin datos del cliente, exige motivo, pide reintegro si hay dinero online y confirmación si la venta ya
// está saldada; el Operador no puede. Después de borrar, el recomendador sin ventas se puede borrar.
//
// Desde api/: `npx tsx scripts/escenarios/orden-borrada.mts` · base LOCAL, red bloqueada. Borra lo que crea.
import { randomUUID } from 'node:crypto';

import { instalarPasarelas, usuarios, NAUTT_URL, SUPABASE_URL, PAYWAY_SITE } from '../banco/pasarelas.ts';
const PUERTO = 4995;
Object.assign(process.env, {
  NODE_ENV: 'test', PORT: String(PUERTO),
  WEB_ORIGIN: 'https://tangoqr-dev.onrender.com', API_PUBLIC_URL: `http://localhost:${PUERTO}`,
  WEBHOOK_PUBLIC_URL: 'https://ethereal-api-develop.onrender.com',
  MP_ACCESS_TOKEN: 'TEST-auditoria', MP_WEBHOOK_SECRET: 'secreto-de-auditoria',
  NAUTT_API_KEY: 'ntt_auditoria', NAUTT_BASE_URL: NAUTT_URL, NAUTT_WEBHOOK_TOKEN: 'token-del-banco',
  NAUTT_WEBHOOK_SECRET: 'whsec_YmFuY28tZGUtcHJ1ZWJhcw==',
  PAYWAY_MODE: 'off', PAYWAY_SITE_ID: PAYWAY_SITE,
  SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY: 'clave-de-servicio-de-la-auditoria',
  RESEND_API_KEY: 're_auditoria', TEST_EMAIL_OVERRIDE: 'banco@ejemplo.com', TEST_EMAIL_DRY_RUN: 'true',
  ADMIN_NOTIFICATION_EMAIL: 'admin-banco@ejemplo.com',
});
instalarPasarelas();

const { config } = await import('../../src/config.ts');
if (!/localhost|127\.0\.0\.1/.test(config.DATABASE_URL)) throw new Error('solo local');
const decir = console.log.bind(console);
for (const k of ['log', 'info', 'warn', 'error'] as const) console[k] = () => {};
const escribir = process.stdout.write.bind(process.stdout);
process.stdout.write = ((t: string | Uint8Array, ...r: any[]) => (/(GET|POST|PATCH) \/api/.test(String(t)) ? true : escribir(t, ...r))) as typeof process.stdout.write;
let ok = 0, fallas = 0;
const check = (nombre: string, pasa: boolean, detalle = '') => {
  if (pasa) ok++; else fallas++;
  decir(`${pasa ? '✓' : '✗'} ${nombre}${detalle ? `  (${detalle})` : ''}`);
};
const dormir = (ms: number) => new Promise((r) => setTimeout(r, ms));

const { pool } = await import('../../src/db.ts');
const { createPendingOrder } = await import('../../src/repos/orders.ts');
await import('../../src/index.ts');
await dormir(1500);

const idAdmin = randomUUID();
const idOp = randomUUID();
usuarios.set('t-admin', { id: idAdmin, email: 'del-admin@ejemplo.com' });
usuarios.set('t-op', { id: idOp, email: 'del-op@ejemplo.com' });
const opt = (await pool.query(`SELECT o.id, o.product_id, o.default_capacity_per_day, o.name_es, p.name FROM product_options o JOIN products p ON p.id = o.product_id WHERE o.is_active ORDER BY o.id LIMIT 1`)).rows[0];
const seller = (await pool.query(`SELECT code FROM sellers WHERE is_active AND NOT is_house ORDER BY id LIMIT 1`)).rows[0];
const fecha = new Date(Date.now() + 60 * 86_400_000).toISOString().slice(0, 10);
const ids: number[] = [];

// El código de un recomendador borrado queda retirado para siempre (QR impresos): cada corrida usa uno nuevo.
const CODIGO_PRUEBA = 'DEL' + Date.now().toString(36).toUpperCase();
let ip = 0;
const borrar = async (publicId: string, body: object, quien = 't-admin') => {
  ip++;
  const r = await fetch(`http://localhost:${PUERTO}/api/admin/orders/${publicId}/delete`, {
    method: 'POST', headers: { authorization: `Bearer ${quien}`, 'content-type': 'application/json', 'x-forwarded-for': `10.8.0.${ip & 255}` },
    body: JSON.stringify(body),
  });
  let json: any = {};
  try { json = await r.json(); } catch { /* sin cuerpo */ }
  return { status: r.status, json };
};
const borrarVarias = async (public_ids: string[], body: object, quien = 't-admin') => {
  ip++;
  const r = await fetch(`http://localhost:${PUERTO}/api/admin/orders/bulk-delete`, {
    method: 'POST', headers: { authorization: `Bearer ${quien}`, 'content-type': 'application/json', 'x-forwarded-for': `10.8.0.${ip & 255}` },
    body: JSON.stringify({ public_ids, ...body }),
  });
  let json: any = {};
  try { json = await r.json(); } catch { /* sin cuerpo */ }
  return { status: r.status, json };
};
const existe = async (id: number) => (await pool.query(`SELECT 1 FROM orders WHERE id = $1`, [id])).rowCount === 1;
const nueva = async (nombre: string, metodo: 'cash' | 'mercadopago' = 'cash', refCode = seller.code) => {
  const o = await createPendingOrder({
    customer: { name: nombre, email: 'borrar@ejemplo.com', nationality: 'AR' },
    item: {
      product_id: opt.product_id, option_id: opt.id, product_name_snapshot: opt.name, option_name_snapshot: opt.name_es,
      service_date: fecha, adults: 1, children: 0, unit_price_adult_usd: 100, unit_price_child_usd: null, subtotal_usd: 100,
      transfer_qty: 0, transfer_hotel: null, transfer_room: null, infants: 0, infant_transfer_usd: 0, net_total_usd: 70,
    },
    total_usd: 100, total_ars: 100000, exchange_rate_used: 1000, commission_exchange_rate_used: 1000,
    ref_code: refCode, payment_method: metodo, default_capacity_per_day: opt.default_capacity_per_day,
  } as Parameters<typeof createPendingOrder>[0]);
  ids.push(o.id);
  return o;
};

try {
  await pool.query(`INSERT INTO admin_users (id,email,role,is_active) VALUES ($1,'del-admin@ejemplo.com','super_admin',TRUE), ($2,'del-op@ejemplo.com','operator',TRUE)`, [idAdmin, idOp]);

  // 1) Orden de prueba en efectivo
  const a = await nueva('Cliente Borrar Uno');
  const { rows: [sellerId] } = await pool.query(`SELECT seller_id FROM order_attributions WHERE order_id = $1`, [a.id]);
  await pool.query(`INSERT INTO seller_notifications (seller_id, type, title, body, metadata) VALUES ($1,'order_paid','t','b',$2::jsonb)`, [sellerId.seller_id, JSON.stringify({ order_public_id: a.public_id })]);
  const antes = (await pool.query(`SELECT COUNT(*)::int n FROM payment_events WHERE event_type='order_deleted_by_admin'`)).rows[0].n;

  const op = await borrar(a.public_id, { note: 'orden de prueba' }, 't-op');
  check('el Operador no puede borrar', op.status === 403 && await existe(a.id), `${op.status}`);
  const sinMotivo = await borrar(a.public_id, { note: 'ab' });
  check('sin motivo no se borra', sinMotivo.status === 400 && await existe(a.id), `${sinMotivo.status}`);
  const noExiste = await borrar(randomUUID(), { note: 'orden de prueba' });
  check('una orden inexistente da 404', noExiste.status === 404, `${noExiste.status}`);

  const ok1 = await borrar(a.public_id, { note: 'orden de prueba del cliente' });
  check('el admin la borra', ok1.status === 200 && !(await existe(a.id)), `${ok1.status}`);
  const resto = (await pool.query(`SELECT (SELECT COUNT(*) FROM order_items WHERE order_id=$1)::int it, (SELECT COUNT(*) FROM order_attributions WHERE order_id=$1)::int at`, [a.id])).rows[0];
  check('se fueron sus ítems y su atribución', resto.it === 0 && resto.at === 0, JSON.stringify(resto));
  const avisos = (await pool.query(`SELECT COUNT(*)::int n FROM seller_notifications WHERE metadata->>'order_public_id' = $1`, [a.public_id])).rows[0].n;
  check('se fueron los avisos del recomendador sobre esa orden', avisos === 0);
  const ev = (await pool.query(`SELECT payload FROM payment_events WHERE event_type='order_deleted_by_admin' AND mp_resource_id = $1`, [a.public_id])).rows;
  check('queda un evento del borrado', ev.length === 1 && (await pool.query(`SELECT COUNT(*)::int n FROM payment_events WHERE event_type='order_deleted_by_admin'`)).rows[0].n === antes + 1);
  const p = ev[0]?.payload ?? {};
  check('el evento dice quién y por qué, sin datos del cliente', p.admin_email === 'del-admin@ejemplo.com' && p.note === 'orden de prueba del cliente' && !JSON.stringify(p).includes('borrar@ejemplo.com') && !JSON.stringify(p).includes('Cliente Borrar'));
  const otra = await borrar(a.public_id, { note: 'orden de prueba' });
  check('borrarla de nuevo da 404', otra.status === 404);

  // 2) Pagada con tarjeta: pide reintegro, o confirmar que ya se devolvió
  const b = await nueva('Cliente Borrar Dos', 'mercadopago');
  await pool.query(`UPDATE orders SET status = 'paid' WHERE id = $1`, [b.id]);
  const r1 = await borrar(b.public_id, { note: 'orden de prueba' });
  check('🔴 pagada con tarjeta: pide reintegrar y no se borra', r1.status === 409 && r1.json.code === 'REFUND_REQUIRED' && await existe(b.id), `${r1.status} ${r1.json.code}`);
  const r2 = await borrar(b.public_id, { note: 'se devolvió por fuera', without_refund: true });
  check('confirmando que ya se devolvió, se borra', r2.status === 200 && !(await existe(b.id)), `${r2.status}`);

  // 3) Efectivo ya rendido: pide confirmar
  const c = await nueva('Cliente Borrar Tres');
  await pool.query(`UPDATE orders SET status = 'paid' WHERE id = $1`, [c.id]);
  await pool.query(`UPDATE order_attributions SET net_settled_at = NOW() WHERE order_id = $1`, [c.id]);
  const s1 = await borrar(c.public_id, { note: 'orden de prueba' });
  check('🔴 venta ya rendida: pide confirmar y no se borra', s1.status === 409 && s1.json.code === 'SETTLED_CONFIRM_REQUIRED' && await existe(c.id), `${s1.status} ${s1.json.code}`);
  const s2 = await borrar(c.public_id, { note: 'orden de prueba', confirm_settled: true });
  check('confirmado, se borra', s2.status === 200 && !(await existe(c.id)), `${s2.status}`);

  // 4) El recomendador con una venta de prueba no se podía borrar; sin la venta, sí
  const { deleteSeller, createSeller } = await import('../../src/repos/sellers.ts');
  const sid = await createSeller({ code: CODIGO_PRUEBA, name: 'Borrable', contact_email: 'del-seller@ejemplo.com', kind: 'freelance', commission_percent: 10, is_active: true } as Parameters<typeof createSeller>[0]);
  const d = await nueva('Cliente Borrar Cuatro', 'cash', CODIGO_PRUEBA);
  const bloqueado = await deleteSeller(sid).then(() => 'borrado', (e: any) => e.code);
  check('con una venta, el recomendador no se puede borrar', bloqueado === 'HAS_ORDERS', String(bloqueado));
  const r4 = await borrar(d.public_id, { note: 'orden de prueba' });
  check('se borra la venta de prueba', r4.status === 200, `${r4.status}`);
  const libre = await deleteSeller(sid);
  check('sin ventas, el recomendador se puede borrar', libre.deleted === true);

  // 5) Varias a la vez: todo o nada
  const e1 = await nueva('Cliente Lote Uno');
  const e2 = await nueva('Cliente Lote Dos', 'mercadopago');
  await pool.query(`UPDATE orders SET status = 'paid' WHERE id = $1`, [e2.id]);
  const lOp = await borrarVarias([e1.public_id, e2.public_id], { note: 'limpieza de pruebas' }, 't-op');
  check('el Operador no puede borrar en lote', lOp.status === 403 && await existe(e1.id), `${lOp.status}`);
  const l1 = await borrarVarias([e1.public_id, e2.public_id], { note: 'limpieza de pruebas' });
  check('🔴 si una del lote tiene dinero online, no se borra ninguna', l1.status === 409 && l1.json.code === 'REFUND_REQUIRED' && await existe(e1.id) && await existe(e2.id), `${l1.status} ${l1.json.code}`);
  const l2 = await borrarVarias([e1.public_id, e2.public_id], { note: 'limpieza de pruebas', without_refund: true });
  check('confirmado, se borran todas', l2.status === 200 && l2.json.data?.deleted === 2 && !(await existe(e1.id)) && !(await existe(e2.id)), `${l2.status}`);
  const l3 = await borrarVarias([e1.public_id], { note: 'limpieza de pruebas' });
  check('una que ya no existe da 404', l3.status === 404, `${l3.status}`);

  // 6) La ficha del recomendador ve también sus archivadas (solo con ref); la lista general no
  const f1 = await nueva('Cliente Archivada Uno');
  await pool.query(`UPDATE orders SET archived_at = NOW() WHERE id = $1`, [f1.id]);
  const listar = async (qs: string) => {
    ip++;
    const r = await fetch(`http://localhost:${PUERTO}/api/admin/orders?${qs}`, { headers: { authorization: 'Bearer t-admin', 'x-forwarded-for': `10.8.1.${ip & 255}` } });
    const j: any = await r.json();
    return (j.data ?? []).map((o: any) => o.public_id) as string[];
  };
  check('la lista normal no trae la archivada', !(await listar(`ref=${seller.code}`)).includes(f1.public_id));
  check('con include_archived y ref (ficha) sí la trae', (await listar(`ref=${seller.code}&include_archived=true`)).includes(f1.public_id));
  check('🔴 include_archived sin ref no destapa el archivo', !(await listar('include_archived=true')).includes(f1.public_id));
  const bf = await borrarVarias([f1.public_id], { note: 'limpieza de pruebas' });
  check('la archivada se puede borrar', bf.status === 200 && !(await existe(f1.id)), `${bf.status}`);
} finally {
  for (const t of ['order_addons', 'order_attributions', 'order_items']) {
    await pool.query(`DELETE FROM ${t} WHERE order_id = ANY($1)`, [ids]).catch(() => {});
  }
  await pool.query(`DELETE FROM payment_events WHERE event_type='order_deleted_by_admin' AND payload->>'admin_email' = 'del-admin@ejemplo.com'`).catch(() => {});
  await pool.query(`DELETE FROM payment_events WHERE order_id = ANY($1)`, [ids]).catch(() => {});
  await pool.query(`DELETE FROM orders WHERE id = ANY($1)`, [ids]);
  await pool.query(`DELETE FROM sellers WHERE code = '${CODIGO_PRUEBA}'`).catch(() => {});
  await pool.query(`DELETE FROM retired_seller_codes WHERE code = '${CODIGO_PRUEBA}'`).catch(() => {});
  await pool.query(`DELETE FROM admin_users WHERE email IN ('del-admin@ejemplo.com','del-op@ejemplo.com')`);
  await pool.end().catch(() => {});
}
decir(`\n${ok} OK, ${fallas} fallas`);
process.exit(fallas ? 1 : 0);
