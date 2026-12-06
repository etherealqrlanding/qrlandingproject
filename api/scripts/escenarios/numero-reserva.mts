// NÚMERO DE RESERVA (#1042): cada orden nueva recibe solo un número correlativo (desde 1000), único; la API lo devuelve en
// el listado y el detalle del admin, la búsqueda lo encuentra con "#1042" o "1042", las rutas públicas lo muestran y los
// mails/voucher lo traen. El UUID (public_id) sigue siendo la referencia y NINGUNA ruta pública acepta el número como acceso.
//
// Desde api/: `npx tsx scripts/escenarios/numero-reserva.mts` · base LOCAL, red bloqueada. Borra lo que crea.
import { randomUUID } from 'node:crypto';

import { instalarPasarelas, usuarios, NAUTT_URL, SUPABASE_URL, PAYWAY_SITE } from '../banco/pasarelas.ts';
const PUERTO = 4996;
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
const { createPendingOrder, getOrderVerificationInfo, findOrderByPublicId } = await import('../../src/repos/orders.ts');
const { ORDER_EMAIL_SELECT } = await import('../../src/services/email.ts');
await import('../../src/index.ts');
await dormir(1500);

const idAdmin = randomUUID();
usuarios.set('t-admin', { id: idAdmin, email: 'num-admin@ejemplo.com' });
const opt = (await pool.query(`SELECT o.id, o.product_id, o.default_capacity_per_day, o.name_es, p.name FROM product_options o JOIN products p ON p.id = o.product_id WHERE o.is_active ORDER BY o.id LIMIT 1`)).rows[0];
const seller = (await pool.query(`SELECT code FROM sellers WHERE is_active AND NOT is_house ORDER BY id LIMIT 1`)).rows[0];
const fecha = new Date(Date.now() + 60 * 86_400_000).toISOString().slice(0, 10);
const ids: number[] = [];

let ip = 0;
const api = async (ruta: string, quien: 'admin' | 'nadie' = 'admin') => {
  ip++;
  const headers: Record<string, string> = { 'x-forwarded-for': `10.7.0.${ip & 255}` };
  if (quien === 'admin') headers.authorization = 'Bearer t-admin';
  const r = await fetch(`http://localhost:${PUERTO}/api${ruta}`, { headers });
  let json: any = {};
  try { json = await r.json(); } catch { /* sin cuerpo */ }
  return { status: r.status, json, data: json.data };
};
const nueva = async (nombre: string) => {
  const o = await createPendingOrder({
    customer: { name: nombre, email: 'numero@ejemplo.com', nationality: 'AR' },
    item: {
      product_id: opt.product_id, option_id: opt.id, product_name_snapshot: opt.name, option_name_snapshot: opt.name_es,
      service_date: fecha, adults: 1, children: 0, unit_price_adult_usd: 100, unit_price_child_usd: null, subtotal_usd: 100,
      transfer_qty: 0, transfer_hotel: null, transfer_room: null, infants: 0, infant_transfer_usd: 0, net_total_usd: 70,
    },
    total_usd: 100, total_ars: 100000, exchange_rate_used: 1000, commission_exchange_rate_used: 1000,
    ref_code: seller.code, payment_method: 'cash', default_capacity_per_day: opt.default_capacity_per_day,
  } as Parameters<typeof createPendingOrder>[0]);
  ids.push(o.id);
  return o;
};

try {
  await pool.query(`INSERT INTO admin_users (id,email,role,is_active) VALUES ($1,'num-admin@ejemplo.com','super_admin',TRUE)`, [idAdmin]);

  // 1) Numeración
  const max0 = (await pool.query(`SELECT COALESCE(MAX(order_number), 999) AS m FROM orders`)).rows[0].m as number;
  const a = await nueva('Cliente Numero Uno');
  const b = await nueva('Cliente Numero Dos');
  const c = await nueva('Cliente Numero Tres');
  check('la orden nueva recibe su número solo', Number.isInteger(a.order_number) && a.order_number >= 1000, `${a.order_number}`);
  check('los números son correlativos y crecientes', b.order_number > a.order_number && c.order_number > b.order_number, `${a.order_number} ${b.order_number} ${c.order_number}`);
  check('el número sigue al mayor ya usado', a.order_number > max0, `${max0} → ${a.order_number}`);
  const { rows: [dup] } = await pool.query(`SELECT COUNT(*)::int n, COUNT(DISTINCT order_number)::int d FROM orders`);
  check('en toda la tabla los números son únicos', dup.n === dup.d, `${dup.n}/${dup.d}`);

  // 2) Admin: listado, búsqueda y detalle
  const lista = await api(`/admin/orders?search=${encodeURIComponent('Numero Dos')}`);
  const fila = (lista.data ?? lista.json.orders ?? []).find?.((o: any) => o.public_id === b.public_id);
  check('el listado del admin trae el número', fila?.order_number === b.order_number, `${lista.status}`);
  const porHash = await api(`/admin/orders?search=${encodeURIComponent('#' + c.order_number)}`);
  const porNum = await api(`/admin/orders?search=${c.order_number}`);
  const tiene = (r: any, o: typeof c) => (r.data ?? r.json.orders ?? []).some?.((x: any) => x.public_id === o.public_id);
  check('buscar "#N" encuentra la reserva', tiene(porHash, c), `${porHash.status}`);
  check('buscar "N" también', tiene(porNum, c), `${porNum.status}`);
  check('buscar el número de una no trae a las otras', !tiene(porHash, a) && !tiene(porHash, b));
  const det = await api(`/admin/orders/${a.public_id}`);
  check('el detalle del admin trae el número', (det.data?.order ?? det.data)?.order_number === a.order_number, `${det.status}`);

  // 3) Públicas: estado, verificación y que el número NO sirve de acceso
  const estado = await api(`/checkout/orders/${a.public_id}`, 'nadie');
  check('el estado público de la orden trae el número', estado.status === 200 && estado.data?.order_number === a.order_number, `${estado.status}`);
  const ver = await getOrderVerificationInfo(a.public_id);
  check('la verificación del voucher trae el número', ver?.order_number === a.order_number);
  const pub = await findOrderByPublicId(a.public_id);
  check('la orden pública (findOrderByPublicId) trae el número', pub?.order_number === a.order_number);
  const sinAcceso1 = await api(`/checkout/orders/${a.order_number}`, 'nadie');
  const sinAcceso2 = await api(`/checkout/orders/${a.order_number}/verify`, 'nadie');
  check('🔴 el número NO da acceso a ninguna ruta pública', sinAcceso1.status >= 400 && sinAcceso2.status >= 400, `${sinAcceso1.status}/${sinAcceso2.status}`);

  // 4) Mails y voucher: el cargador compartido lo trae
  const { rows: [mail] } = await pool.query(`SELECT ${ORDER_EMAIL_SELECT}`, [a.id]);
  check('los datos de mail/voucher traen el número', mail?.order_number === a.order_number);
} finally {
  for (const t of ['order_addons', 'payment_events', 'order_attributions', 'order_items']) {
    await pool.query(`DELETE FROM ${t} WHERE order_id = ANY($1)`, [ids]).catch(() => {});
  }
  await pool.query(`DELETE FROM seller_notifications WHERE metadata->>'order_id' = ANY($1)`, [ids.map(String)]).catch(() => {});
  await pool.query(`DELETE FROM orders WHERE id = ANY($1)`, [ids]);
  await pool.query(`DELETE FROM admin_users WHERE email='num-admin@ejemplo.com'`);
  await pool.end().catch(() => {});
}
decir(`\n${ok} OK, ${fallas} fallas`);
process.exit(fallas ? 1 : 0);
