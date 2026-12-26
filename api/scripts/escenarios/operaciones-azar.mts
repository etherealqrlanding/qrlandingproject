// OPERACIONES AL AZAR (2026-12-26): crea reservas y les aplica secuencias al azar (cobrar, ampliar, reducir, reprogramar,
// cancelar, reactivar, archivar, reintegrar, liquidar, rendir), a veces dos a la vez o con Mercado Pago caído, y después de
// cada paso comprueba las reglas que nunca se pueden romper: cupo, total, incentivo, neto, plata en la pasarela y listas.
// La semilla sale en el resultado: SEMILLA=123 SEGUNDOS=45 la repite (las operaciones simultáneas pueden variar).
//
// Desde api/: `npx tsx scripts/escenarios/operaciones-azar.mts` · base LOCAL, pasarelas imitadas, red bloqueada.
// Crea su casa y recomendador de prueba y los borra.
import { createHmac, randomUUID } from 'node:crypto';
import { readdirSync, readFileSync, existsSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';

import { instalarPasarelas, mp, usuarios, NAUTT_URL, SUPABASE_URL, PAYWAY_SITE } from '../banco/pasarelas.ts';
const PUERTO = 4986;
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
// morgan escribe directo a stdout: se silencia para que la salida sea solo el resultado.
const escribir = process.stdout.write.bind(process.stdout);
process.stdout.write = ((t: string | Uint8Array, ...r: any[]) => (/(GET|POST|PATCH) \/api/.test(String(t)) ? true : escribir(t, ...r))) as typeof process.stdout.write;
let ok = 0, fallas = 0;
const check = (nombre: string, pasa: boolean, detalle = '') => {
  if (pasa) ok++; else fallas++;
  decir(`${pasa ? '✓' : '✗'} ${nombre}${detalle ? `  (${detalle})` : ''}`);
};
const dormir = (ms: number) => new Promise((r) => setTimeout(r, ms));
const dirEmails = join(process.cwd(), 'tmp-test-emails');
const emails = () => (existsSync(dirEmails) ? readdirSync(dirEmails) : []);
const previos = new Set(emails());

const { pool } = await import('../../src/db.ts');
await import('../../src/index.ts');
const settings = await import('../../src/services/settings.ts');
await dormir(1500);

const CODIGO = 'OPAZAR';
const SLUG = 'operaciones-azar';
const idAdmin = randomUUID(), idVend = randomUUID();
usuarios.set('t-admin', { id: idAdmin, email: 'azar-admin@ejemplo.com' });
usuarios.set('t-vendedor', { id: idVend, email: 'azar-vendedor@ejemplo.com' });
const ajustesPrevios = (await pool.query(`SELECT key, value FROM settings`)).rows;

async function limpiar() {
  await dormir(800);
  await pool.query(`DELETE FROM option_availability WHERE option_id IN (SELECT o.id FROM product_options o JOIN products p ON p.id=o.product_id WHERE p.slug=$1)`, [SLUG]);
  const ids = (await pool.query(`SELECT o.id FROM orders o JOIN order_items oi ON oi.order_id=o.id JOIN products p ON p.id=oi.product_id WHERE p.slug=$1`, [SLUG])).rows.map((r: any) => r.id);
  for (const t of ['payment_events', 'order_addons', 'order_attributions', 'order_items']) await pool.query(`DELETE FROM ${t} WHERE order_id = ANY($1)`, [ids]).catch(() => {});
  await pool.query(`DELETE FROM orders WHERE id = ANY($1)`, [ids]);
  await pool.query(`DELETE FROM product_options WHERE product_id IN (SELECT id FROM products WHERE slug=$1)`, [SLUG]);
  await pool.query(`DELETE FROM products WHERE slug=$1`, [SLUG]);
  await pool.query(`DELETE FROM seller_notifications WHERE seller_id IN (SELECT id FROM sellers WHERE code=$1)`, [CODIGO]).catch(() => {});
  await pool.query(`DELETE FROM sellers WHERE code=$1`, [CODIGO]);
  // Borrar un recomendador retira su código (migración 079): los escenarios usan códigos fijos, así que lo liberan al limpiar.
  await pool.query(`DELETE FROM retired_seller_codes`).catch(() => {});
  await pool.query(`DELETE FROM admin_users WHERE email='azar-admin@ejemplo.com'`);
  await pool.query(`DELETE FROM auth.users WHERE id=$1`, [idVend]);
}

try {
  await limpiar();
  await settings.setBookingHorizonMonths(6);
  await settings.setModifyWindow(null);
  await pool.query(`DELETE FROM settings WHERE key='same_day_booking_cutoff'`);
  // Dólar oficial 1000 con 5 % de markup: se cobra a 1050, la comisión se convierte a 1000.
  await settings.setExchangeRateMode('auto');
  await settings.setExchangeRateFromAuto(1000);
  await settings.setExchangeRateMarkupPercent(5);

  await pool.query(`INSERT INTO auth.users (id) VALUES ($1)`, [idVend]);
  await pool.query(`INSERT INTO admin_users (id,email,role,is_active) VALUES ($1,'azar-admin@ejemplo.com','super_admin',TRUE)`, [idAdmin]);
  const sellerId = (await pool.query(
    `INSERT INTO sellers (code,name,contact_email,is_active,is_permanent,card_enabled,supabase_user_id) VALUES ($1,'Hotel Interno - Habitaciones','azar-vendedor@ejemplo.com',TRUE,TRUE,TRUE,$2) RETURNING id`, [CODIGO, idVend])).rows[0].id;
  const prod = (await pool.query(
    `INSERT INTO products (slug,category_id,name,venue_name,is_active,available_days) VALUES ($1,(SELECT id FROM categories ORDER BY id LIMIT 1),'Casa comisiones','Casa comisiones',TRUE,'{0,1,2,3,4,5,6,7}') RETURNING id`, [SLUG])).rows[0];
  // CON: adulto 100 (neto 60), menor 50 (neto 30).
  const tier = async (code: string, a: number, c: number | null, na: number | null, nc: number | null) => (await pool.query(
    `INSERT INTO product_options (product_id,code,name_es,name_en,price_adult_usd,price_child_usd,transfer_mode,net_price_currency,net_price_adult_usd,net_price_child_usd,available_days,default_capacity_per_day,is_active)
     VALUES ($1,$2,$2,$2,$3,$4,'none','USD',$5,$6,'{0,1,2,3,4,5,6,7}',200,TRUE) RETURNING id`, [prod.id, code, a, c, na, nc])).rows[0].id;
  const CON = await tier('CON', 100, 50, 60, 30);

  let ip = 0;
  const api = async (metodo: string, ruta: string, cuerpo?: unknown, quien: 'admin' | 'vendedor' = 'admin') => {
    ip++;
    const r = await fetch(`http://localhost:${PUERTO}/api${ruta}`, {
      method: metodo,
      headers: { 'content-type': 'application/json', 'cf-connecting-ip': `100.${64 + ((ip >> 16) & 63)}.${(ip >> 8) & 255}.${ip & 255}`, authorization: `Bearer ${quien === 'admin' ? 't-admin' : 't-vendedor'}` },
      body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo),
    });
    let json: any = {};
    try { json = await r.json(); } catch { /* sin cuerpo */ }
    return { status: r.status, json, data: json.data };
  };
  const dia = new Date(Date.now() - 3 * 3600_000 + 20 * 86_400_000).toISOString().slice(0, 10);
  const cliente = { name: 'Cliente Comisiones', email: 'cliente-banco@ejemplo.com', nationality: 'Brasil', phone: '5491100000000' };
  const nueva = async (opt: number, metodo = 'cash', adults = 1, children = 0) => {
    const r = await api('POST', '/admin/orders', { option_id: opt, service_date: dia, adults, children, infants: 0, customer: cliente, seller_id: sellerId, payment_method: metodo });
    const id = r.data?.public_id ?? r.data?.order_public_id;
    if (!id) throw new Error(`no se creó (${r.status}) ${JSON.stringify(r.json).slice(0, 300)}`);
    return id as string;
  };
  const foto = async (id: string) => (await pool.query(
    `SELECT o.id, o.status::text status, o.total_usd::float total, o.total_ars::float ars, x.net_total_usd_snapshot::float neto,
            x.commission_amount_usd::float com, x.commission_amount_ars::float com_ars, x.commission_percent_snapshot::float pct,
            x.net_settled_at rendida, x.paid_to_seller_at liquidada
       FROM orders o JOIN order_attributions x ON x.order_id=o.id WHERE o.public_id=$1`, [id])).rows[0];
  const montosDeEmails = async (desde: Set<string>) => {
    await dormir(1200);
    return emails().filter((f) => !desde.has(f)).map((f) => {
      const html = readFileSync(join(dirEmails, f), 'utf-8');
      const m = html.match(/Neto a rendir<\/span><strong[^>]*>([^<]+)</);
      return m ? `${f.split('__')[1]}: ${m[1].trim()}` : null;
    }).filter(Boolean);
  };

  const { HOTELS } = await import('../../src/services/hotelsList.ts');
  const hotel = HOTELS.find(([, z]: any) => z === 'centro')![0];
  const T = (await pool.query(
    `INSERT INTO product_options (product_id,code,name_es,name_en,price_adult_usd,price_child_usd,transfer_mode,transfer_price_usd,net_price_currency,net_price_adult_usd,net_price_child_usd,net_transfer_price_usd,available_days,default_capacity_per_day,is_active)
     VALUES ($1,'PAX','PAX','PAX',100,50,'optional',10,'USD',60,30,8,'{0,1,2,3,4,5,6,7}',60,TRUE) RETURNING id`, [prod.id])).rows[0].id;
  const fecha = (n: number) => new Date(Date.now() - 3 * 3600_000 + n * 86_400_000).toISOString().slice(0, 10);

  const { expireStaleCashOrders } = await import('../../src/services/expireOrders.ts');
  const mail = await import('../../src/services/email.ts');
  const marca = () => new Set(emails());
  const nuevos = async (desde: Set<string>) => { await dormir(1500); return emails().filter((f) => !desde.has(f)).map((f) => { const h = readFileSync(join(dirEmails, f), 'utf-8'); return { aud: f.split('__')[1], t: h.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ') }; }); };
  const de = (ms: { aud: string; t: string }[], aud: string) => ms.filter((x) => x.aud === aud).map((x) => x.t).join(' ');
  const estado = async (id: string) => (await pool.query(`SELECT id, status::text s, total_usd::float t, cash_collected_at c FROM orders WHERE public_id=$1`, [id])).rows[0];
  const V = 'vendedor' as const;
  const sinMontos = (t: string) => !/ARS\s?\d/.test(t);

  // ── Azar con semilla: la misma semilla repite la misma secuencia de operaciones.
  const SEMILLA = Number(process.env.SEMILLA ?? 20261226), SEGUNDOS = Number(process.env.SEGUNDOS ?? 45);
  let s = SEMILLA >>> 0;
  const rnd = () => { s = (s + 0x6D2B79F5) >>> 0; let t = Math.imul(s ^ (s >>> 15), 1 | s); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
  const ent = (a: number, b: number) => a + Math.floor(rnd() * (b - a + 1));
  const uno = <X,>(xs: X[]): X => xs[Math.floor(rnd() * xs.length)];
  const cent = (n: number) => Math.round(n * 100) / 100;
  const casi = (a: number, b: number, tol = 0.011) => Math.abs(a - b) <= tol;
  const q = async (sql: string, a: unknown[] = []) => (await pool.query(sql, a)).rows as any[];
  const CUPO = 14, FECHAS = [fecha(20), fecha(21), fecha(22)];
  await q(`UPDATE product_options SET default_capacity_per_day=$2, transfer_price_usd_palermo=15, net_transfer_price_usd_palermo=12 WHERE id=$1`, [T, CUPO]);
  const palermo = HOTELS.find(([, z]: any) => z === 'palermo')![0] as string;
  const exp = await import('../../src/services/expireOrders.ts');

  const LEER = `SELECT o.id, o.public_id, o.status::text status, o.payment_method metodo, o.total_usd::float total, o.total_ars::float ars, o.exchange_rate_used::float dolar,
      o.refunded_amount_usd::float dev_usd, o.refunded_amount_ars::float dev_ars, o.internal_notes notas, o.archived_at archivada, o.cancelled_at, o.cash_collected_at cobrada, o.mp_payment_id,
      i.adults a, i.children c, i.infants inf, i.transfer_qty tq, i.transfer_hotel hotel, i.infant_transfer_usd::float inf_tr, i.subtotal_usd::float sub, i.unit_price_adult_usd::float pa, i.unit_price_child_usd::float pc,
      i.net_adult_usd_snapshot::float na, i.net_child_usd_snapshot::float nc, i.net_transfer_usd_snapshot::float nt, to_char(i.service_date,'YYYY-MM-DD') dia,
      x.commission_amount_usd::float com, x.commission_amount_ars::float com_ars, x.commission_percent_snapshot::float pct, x.net_total_usd_snapshot::float neto, x.net_settled_at rendida, x.paid_to_seller_at liquidada,
      (SELECT json_agg(json_build_object('id', d.id, 'pid', d.public_id, 's', d.status, 'usd', d.charge_usd, 'mpid', d.mp_payment_id, 'ars', d.charge_ars, 'm', d.payment_method, 'pax', d.extra_adults + d.extra_children) ORDER BY d.id) FROM order_addons d WHERE d.order_id=o.id) ads
    FROM orders o JOIN order_items i ON i.order_id=o.id LEFT JOIN order_attributions x ON x.order_id=o.id`;
  const leer = async (id: string) => (await q(`${LEER} WHERE o.public_id=$1`, [id]))[0];
  const congelado = new Map<string, any>(), sinReintegro = new Set<string>(), parcial = new Set<string>();
  const historia = new Map<string, string[]>();
  const hallazgos = new Map<string, { n: number; det: string; hist: string[] }>();
  const falla = (regla: string, id: string, det: string) => { const h = hallazgos.get(regla); if (h) h.n++; else hallazgos.set(regla, { n: 1, det, hist: (historia.get(id) ?? []).slice(-30) }); };
  const conteo: Record<string, [number, number]> = {};
  const ids: string[] = [], huerfanos = new Map<string, string>();

  // El aviso firmado de Mercado Pago, como llega de verdad (uno por intento de pago).
  const aReintentar: string[] = [];
  const aviso = async (pago: string) => {
    const pedido = randomUUID(), ts = String(Date.now()), firma = createHmac('sha256', 'secreto-de-auditoria').update(`id:${pago};request-id:${pedido};ts:${ts};`).digest('hex');
    const r = await fetch(`http://localhost:${PUERTO}/api/checkout/webhook?data.id=${pago}&type=payment`, { method: 'POST', body: JSON.stringify({ type: 'payment', data: { id: pago } }),
      headers: { 'content-type': 'application/json', 'cf-connecting-ip': `100.127.${ent(0, 255)}.${ent(0, 255)}`, 'x-request-id': pedido, 'x-signature': `ts=${ts},v1=${firma}` } });
    if (r.status >= 500) aReintentar.push(pago); // Mercado Pago lo vuelve a mandar
    await dormir(40);
    return { status: r.status, json: await r.json().catch(() => ({})) as any };
  };
  type Op = [string, (o: any) => Promise<{ status: number; json: any }>];
  const pax = (o: any) => ({ adults: ent(1, 5), children: ent(0, 2), infants: rnd() < 0.3 ? ent(0, 2) : o.inf });
  const quien = () => (rnd() < 0.5 ? 'vendedor' : 'admin') as 'admin' | 'vendedor';
  const orden = (o: any, w: string, r: string) => (w === 'admin' ? `/admin/orders/${o.public_id}/${r}` : `/seller/me/orders/${o.public_id}/${r}`);
  const pend = (o: any) => (o.ads ?? []).find((d: any) => d.s === 'pending') ?? { pid: '00000000-0000-4000-8000-000000000000' };
  const ampliar = (o: any) => ({ adults: o.a + ent(0, 2), children: o.c + ent(0, 1), infants: o.inf + (rnd() < 0.2 ? 1 : 0), ...(rnd() < 0.4 ? { add_transfer: true, transfer_hotel: uno([hotel, palermo]) } : {}) });
  const reducir = (o: any) => ({ adults: Math.max(1, o.a - ent(0, 2)), children: Math.max(0, o.c - ent(0, 1)), infants: Math.max(0, o.inf - ent(0, 1)), transfer_qty: 0 });
  const conTraslado = (o: any, b: any) => ({ ...b, transfer_qty: o.tq > 0 && rnd() < 0.8 ? b.adults + b.children : 0 });
  const OPS: Op[] = [
    ['cobrar', (o) => { const w = quien(); return api('POST', orden(o, w, w === 'admin' ? 'collect-cash' : 'collect'), { currency: uno(['ARS', 'USD']), ...(w === 'vendedor' && rnd() < 0.5 ? { collect_addons: true } : {}) }, w); }],
    ['cobrar', (o) => api('POST', orden(o, 'vendedor', 'collect'), { currency: 'ARS' }, 'vendedor')],
    ['ampliar efectivo', (o) => { const w = quien(); return api('POST', orden(o, w, 'increase-cash'), ampliar(o), w); }],
    ['ampliar tarjeta', (o) => { const w = quien(); return api('POST', orden(o, w, 'add-mp'), ampliar(o), w); }],
    ['cobrar ampliación', (o) => { const w = quien(); return api('POST', w === 'admin' ? `/admin/orders/addons/${pend(o).pid}/collect` : `/seller/me/addons/${pend(o).pid}/collect`, {}, w); }],
    ['anular ampliación', (o) => { const w = quien(); return api('POST', w === 'admin' ? `/admin/orders/addons/${pend(o).pid}/cancel` : `/seller/me/addons/${pend(o).pid}/cancel`, {}, w); }],
    ['reducir efectivo', (o) => { const w = quien(); return api('POST', orden(o, w, 'reduce-cash'), conTraslado(o, reducir(o)), w); }],
    ['reducir tarjeta', (o) => api('POST', orden(o, 'admin', 'modify'), conTraslado(o, { ...reducir(o), ...(rnd() < 0.2 ? { new_date: uno(FECHAS) } : {}) }))],
    ['reprogramar', (o) => { const w = quien(); return api('POST', orden(o, w, 'reschedule'), { new_date: uno(FECHAS) }, w); }],
    ['cancelar (recomendador)', (o) => api('POST', orden(o, 'vendedor', 'cancel'), { reason: 'azar' }, 'vendedor')],
    ['cambiar estado', async (o) => { const b: any = { status: uno(['pending', 'paid', 'failed', 'cancelled']), note: 'nota al azar', ...(rnd() < 0.3 ? { without_refund: true } : {}), ...(rnd() < 0.3 ? { confirm_settled: true } : {}) }; const r = await api('PATCH', orden(o, 'admin', 'status'), b); if (r.status === 200 && b.without_refund) sinReintegro.add(o.public_id); return r; }],
    ['reintegro total', (o) => api('POST', orden(o, 'admin', 'refund'), { reason: 'azar' })],
    ['reintegro parcial', async (o) => { const r = await api('POST', orden(o, 'admin', 'refund'), { amount_usd: ent(1, 60) + uno([0, 0.5]) }); if (r.status === 200) parcial.add(o.public_id); return r; }],
    ['pagar tarjeta', async (o) => { if (o.metodo !== 'mercadopago') return { status: 400, json: {} }; return aviso(mp.pagar(o.public_id, uno(['approved', 'approved', 'rejected']))); }],
    ['pagar ampliación', async (o) => { const d = pend(o); if (d.m !== 'mercadopago') return { status: 400, json: {} }; return aviso(mp.pagar(d.pid, uno(['approved', 'approved', 'rejected']))); }],
    ['archivar', (o) => { const w = quien(); return api('POST', orden(o, w, 'archive'), {}, w); }],
    ['restaurar', (o) => (rnd() < 0.5 ? api('POST', `/admin/orders/archive/restore`, { public_ids: [o.public_id] }) : api('POST', orden(o, 'vendedor', 'restore'), {}, 'vendedor'))],
    ['cambiar hotel', (o) => { const w = quien(); return api('POST', orden(o, w, 'transfer-hotel'), { hotel: uno([hotel, palermo]), confirm_price_difference: rnd() < 0.5 }, w); }],
    ['liquidar', (o) => api('POST', `/admin/sellers/${sellerId}/commissions/mark-paid`, { order_ids: [o.id] })],
    ['rendir', (o) => api('POST', `/admin/sellers/${sellerId}/net-settlements/mark-settled`, { order_ids: [o.id] })],
  ];
  // Tres de cada cuatro veces, una operación que tenga sentido para el estado de la reserva; el resto, cualquiera (tiene que rechazarla bien).
  const sirven = (o: any): string[] => {
    const ef = o.metodo === 'cash', cerrar = rnd() < 0.25 ? ['cambiar estado'] : [];
    if ((o.ads ?? []).some((d: any) => d.s === 'pending') && rnd() < 0.7) return ef ? ['cobrar', 'cobrar ampliación', 'cobrar ampliación', 'anular ampliación'] : ['pagar ampliación', 'pagar ampliación', 'anular ampliación'];
    if (o.status === 'pending') return ef ? ['cobrar', 'cobrar', 'ampliar efectivo', 'reducir efectivo', 'reprogramar', 'cambiar hotel', ...(rnd() < 0.3 ? ['cancelar (recomendador)'] : []), ...cerrar] : ['pagar tarjeta', 'pagar tarjeta', ...cerrar];
    if (o.status === 'paid') return [...(ef ? ['ampliar efectivo', 'ampliar efectivo', 'reducir efectivo', 'reducir efectivo'] : ['ampliar tarjeta', 'ampliar tarjeta', 'reducir tarjeta', 'reducir tarjeta', 'reintegro parcial']), 'reprogramar', 'cambiar hotel',
      ...(rnd() < 0.15 ? [ef ? 'rendir' : 'liquidar', ef ? 'cancelar (recomendador)' : 'reintegro total'] : []), ...cerrar];
    return ['archivar', 'restaurar', 'cambiar estado', 'pagar tarjeta'];
  };
  const elegir = (o: any): Op => { if (rnd() < 0.25) return uno(OPS); const n = uno(sirven(o)); return uno(OPS.filter(([x]) => x === n)); };
  const crear = async () => {
    const w = quien(), tr = rnd() < 0.5, a = ent(1, 4), c = ent(0, 2), h = uno([hotel, palermo]);
    const metodo = uno(['cash', 'cash', 'mercadopago', 'mercadopago', 'pix']);
    const b = { option_id: T, service_date: uno(FECHAS), adults: a, children: c, infants: rnd() < 0.3 ? ent(1, 2) : 0, customer: cliente, payment_method: metodo, ...(tr ? { transfer_qty: a + c, transfer_hotel: h } : {}) };
    const r = w === 'admin' ? await api('POST', '/admin/orders', { ...b, seller_id: sellerId }) : await api('POST', '/seller/me/checkout', b, 'vendedor');
    const id = r.data?.public_id ?? r.data?.order_public_id;
    if (r.status >= 500) falla('error 500 al crear', '', JSON.stringify(r.json));
    if (id) { ids.push(id); historia.set(id, [`crear ${metodo} ${a}+${c}+${b.infants} ${tr ? h : 'sin traslado'} (${w})`]); }
  };
  // Lo que un rechazo no puede tocar.
  const huella = (o: any) => JSON.stringify({ ...o, archivada: !!o.archivada, ads: (o.ads ?? []).filter((d: any) => d.s !== 'cancelled') });

  const plata = (o: any) => [...mp.pagos].filter(([, p]) => [o.public_id, ...(o.ads ?? []).map((d: any) => d.pid)].includes(p.external_reference)).map(([n, p]) => `pago ${n} ${p.status} ${p.transaction_amount} devuelto ${mp.devuelto(n)}`).join(' | ');
  const revisar = async (id: string) => {
    let o = await leer(id); if (!o) return falla('la reserva desapareció', id, id);
    // La anulación de la ampliación corre enseguida después de responder: se le da un instante.
    if (!['paid', 'pending'].includes(o.status) && (o.ads ?? []).some((d: any) => d.s === 'pending')) { await dormir(200); o = await leer(id); }
    const viva = o.status === 'paid' || o.status === 'pending', ads = o.ads ?? [], ref = JSON.stringify({ ...o, notas: undefined, ads: ads.map((d: any) => `${d.s}/${d.m}/${d.usd}`) });
    if (!viva && ads.some((d: any) => d.s === 'pending')) falla('reserva cerrada con ampliación viva', id, ref);
    if (o.total < -0.001 || o.ars < -0.001 || o.com < -0.001 || o.a < 1 || o.c < 0 || o.inf < 0) falla('valores negativos', id, ref);
    if (o.tq !== 0 && o.tq !== o.a + o.c) falla('traslado parcial', id, ref);
    if (o.tq > 0 && !o.hotel) falla('traslado sin hotel', id, ref);
    if (!casi(o.ars, o.total * o.dolar, 3)) falla('pesos ≠ dólares × dólar de la orden', id, ref);
    if (viva && o.cancelled_at) falla('vigente con fecha de cancelación', id, ref);
    const servicio = cent(o.a * o.pa + o.c * (o.pc ?? 0));
    if (o.metodo === 'cash') {
      if (!o.rendida && o.neto != null && !casi(o.com, Math.max(0, o.total - o.neto), 0.02)) falla('efectivo: ganancia ≠ total − neto', id, ref);
      const neto = cent(o.a * o.na + o.c * o.nc + (o.tq > 0 ? (o.tq + o.inf) * o.nt : 0));
      if (!o.rendida && o.neto != null && !casi(o.neto, neto, 0.02) ) falla('efectivo: neto ≠ neto por persona', id, `${neto} ${ref}`);
    } else {
      if (!parcial.has(id) && !o.liquidada && !casi(o.com, servicio * o.pct / 100, 0.03)) falla('online: incentivo ≠ % × servicio', id, `${servicio * o.pct / 100} ${ref}`);
      if (o.com > servicio * o.pct / 100 + 0.03 && !o.liquidada) falla('online: incentivo mayor que % × servicio', id, ref);
    }
    if (!parcial.has(id) && viva && o.tq === 0 && !casi(o.total, servicio)) falla('total ≠ entradas', id, `${servicio} ${ref}`);
    // La plata: lo que entró menos lo que se devolvió tiene que ser lo que dice la orden.
    if (o.metodo === 'mercadopago') {
      const refs = [id, ...ads.map((d: any) => d.pid)], asignados = [o.mp_payment_id, ...ads.filter((d: any) => d.s === 'paid').map((d: any) => d.mpid)];
      let neto = 0;
      for (const [pid, p] of mp.pagos) {
        if (!refs.includes(p.external_reference) || !p.date_approved) continue;
        if (asignados.includes(String(pid))) neto += p.transaction_amount - mp.devuelto(pid);
        // Pagó algo que ya no tenía lugar en la reserva (cerrada, doble cobro): no se aplica solo, pero el admin se tiene que enterar.
        else if (mp.devuelto(pid) === 0 && !sinReintegro.has(id)) huerfanos.set(String(pid), p.external_reference);
      }
      const aMano = !o.mp_payment_id;
      if (o.status === 'paid' && !sinReintegro.has(id) && !aMano && !casi(neto, o.ars, 2)) falla('plata en Mercado Pago ≠ total de la orden', id, `neto en MP ${neto} ${ref}`);
      if (o.status === 'refunded' && !sinReintegro.has(id) && !aMano && !casi(neto, 0, 2)) falla('reintegrada pero quedó plata sin devolver', id, `neto en MP ${neto} ${ref}`);
      if (!viva && o.status !== 'refunded' && !sinReintegro.has(id) && !aMano && neto > 2) falla('cerrada con plata cobrada', id, `neto en MP ${neto} ${ref}`);
    }
    const f = congelado.get(id) ?? {};
    if (o.liquidada) { if (f.com != null && f.com !== o.com) falla('cambió un incentivo ya liquidado', id, `${f.com} → ${ref}`); f.com = o.com; }
    if (o.rendida) { if (f.neto !== undefined && f.neto !== o.neto) falla('cambió un neto ya rendido', id, `${f.neto} → ${ref}`); f.neto = o.neto; if (f.total != null && f.total !== o.total) falla('cambió el total de una venta rendida', id, ref); f.total = o.total; }
    if (f.notas && !(o.notas ?? '').startsWith(f.notas)) falla('se perdieron notas internas', id, ref); f.notas = o.notas;
    congelado.set(id, f);
    for (const d of FECHAS) { const [{ n }] = await q(`SELECT option_booked_pax($1,$2::date) n`, [T, d]); if (n > CUPO) falla('SOBREVENTA', id, `${d}: ${n} de ${CUPO}`); }
  };
  const revisarListas = async () => {
    const todas = await q(`${LEER} WHERE x.seller_id=$1`, [sellerId]);
    const porSaldar = todas.filter((o) => o.status === 'paid' && (o.metodo === 'cash' ? !o.rendida : !o.liquidada));
    const lista = (await api('GET', `/admin/sellers/${sellerId}/orders?settlement=pending`)).data as any[];
    if (lista.length !== porSaldar.length) falla('lista de pendientes incompleta', '', `${lista.length} de ${porSaldar.length}`);
    const vend = ((await api('GET', '/admin/sellers')).data as any[]).find((v) => v.id === sellerId);
    const aRendir = porSaldar.filter((o) => o.metodo === 'cash').reduce((t, o) => t + (o.neto ?? o.total - o.com), 0), aCobrar = porSaldar.filter((o) => o.metodo !== 'cash').reduce((t, o) => t + o.com, 0);
    if (!casi(Number(vend.net_pending_settlement_usd ?? 0), aRendir, 0.05)) falla('panel: total a rendir', '', `${vend.net_pending_settlement_usd} vs ${aRendir}`);
    const cta = (await api('GET', '/seller/me/account', undefined, 'vendedor')).data;
    if (!casi(Number(cta.pending.total_usd), aCobrar, 0.05)) falla('Mi cuenta: a cobrar', '', `${cta.pending.total_usd} vs ${aCobrar}`);
    const act = ((await api('GET', `/admin/orders?ref=${CODIGO}&limit=100`)).data as any[]).length, esp = Math.min(100, todas.filter((o) => !o.archivada).length);
    if (act !== esp) falla('lista de Órdenes incompleta', '', `${act} de ${esp}`);
    for (const id of ids.slice(-4)) for (const [w, r] of [['admin', `/admin/orders/${id}`], ['admin', `/admin/orders/${id}/events`], ['vendedor', `/seller/me/orders/${id}/events`]] as const) { const x = await api('GET', r, undefined, w); if (x.status !== 200) falla('no abre el detalle o el historial', id, `${x.status} ${r}`); }
  };

  // Casos fijos: lo que encontró el azar, paso a paso, para que no vuelva.
  const historial = async (o: any) => (await q(`SELECT event_type e FROM payment_events WHERE order_id=$1 ORDER BY id`, [o.id])).map((x) => x.e as string);
  const alta = async (d: string, adults: number) => (await api('POST', '/admin/orders', { option_id: T, service_date: d, adults, children: 0, infants: 0, customer: cliente, seller_id: sellerId, payment_method: 'mercadopago' })).data?.order_public_id as string;
  const cobrada = async (d: string, adults: number) => { const id = await alta(d, adults); await aviso(mp.pagar(id)); return id; };
  const sumar = async (id: string, adults: number) => { const r = await api('POST', `/admin/orders/${id}/add-mp`, { adults, children: 0, infants: 0 }); if (r.status >= 300) decir('  (ampliar)', r.status, JSON.stringify(r.json)); return r.data?.addon_public_id as string; };
  {
    const id = await alta(fecha(30), 4);
    await api('PATCH', `/admin/orders/${id}/status`, { status: 'failed' });
    await api('POST', `/admin/orders/${id}/archive`, {});
    await alta(fecha(30), CUPO); // el lugar liberado se vendió
    await aviso(mp.pagar(id)); await dormir(200);
    const o = await leer(id), [{ n }] = await q(`SELECT option_booked_pax($1,$2::date) n`, [T, fecha(30)]);
    check('un pago que llega sobre una "Fallida" sin lugar no la reabre ni sobrevende', n <= CUPO && o.status === 'failed', `${n} de ${CUPO}, ${o.status}`);
    check('y el admin recibe la alerta para devolverlo', (await q(`SELECT 1 FROM payment_events WHERE event_type='critical_payment_alert' AND mp_resource_id LIKE $1`, [`${id}:%`])).length === 1);
    const con = await alta(fecha(34), 2);
    await api('PATCH', `/admin/orders/${con}/status`, { status: 'cancelled' }); await api('PATCH', `/admin/orders/${con}/status`, { status: 'failed' });
    await api('POST', `/admin/orders/${con}/archive`, {}); await aviso(mp.pagar(con)); await dormir(150);
    const c = await leer(con);
    check('si hay lugar se confirma, y sale del Archivo sin datos de la cancelación', c.status === 'paid' && !c.archivada && !c.cancelled_at, `${c.status} ${c.archivada} ${c.cancelled_at}`);
  }
  {
    const id = await cobrada(fecha(31), 2), ad = await sumar(id, 4);
    await aviso(mp.pagar(ad)); await dormir(150);
    const r = await api('POST', `/admin/orders/${id}/modify`, { adults: 2, children: 0, infants: 0, transfer_qty: 0 });
    const o1 = await leer(id);
    check('sumar 2 y quitar 2 deja la reserva pagada por los 2', r.status === 200 && o1.status === 'paid' && o1.total === 200, `${r.status} ${o1.status} ${o1.total} · ${plata(o1)}`);
    await aviso(o1.mp_payment_id); await dormir(200);
    const o2 = await leer(id);
    check('el aviso de MP por esa devolución no anula la reserva, que sigue pagada', o2.status === 'paid', o2.status);
    const t = await api('POST', `/admin/orders/${id}/refund`, { reason: 'prueba' }), o3 = await leer(id);
    check('y después se puede reintegrar el total (sale de la ampliación)', t.status === 200 && o3.status === 'refunded' && [...mp.pagos].filter(([, p]) => [id, ad].includes(p.external_reference)).every(([k, p]) => mp.devuelto(k) === p.transaction_amount), `${t.status} ${t.json.error ?? ''} · ${plata(o3)}`);
  }
  {
    const id = await cobrada(fecha(32), 1); await sumar(id, 2);
    check('crear el link de una ampliación queda en el historial', (await historial(await leer(id))).some((e) => /addon/.test(e)), (await historial(await leer(id))).join(', '));
    const m = await alta(fecha(32), 1);
    await api('PATCH', `/admin/orders/${m}/status`, { status: 'paid' });
    await aviso(mp.pagar(m)); await dormir(150);
    const o = await leer(m);
    check('si estaba marcada pagada a mano, el pago real que llega queda en el historial', !!o.mp_payment_id && (await q(`SELECT 1 FROM payment_events WHERE order_id=$1 AND mp_resource_id=$2`, [o.id, o.mp_payment_id])).length > 0, (await historial(o)).join(', '));
  }
  {
    const id = await cobrada(fecha(33), 1), ad = await sumar(id, 2);
    await aviso(mp.pagar(ad)); const segundo = mp.pagar(ad); await aviso(segundo); await dormir(150);
    check('si el cliente paga dos veces una ampliación, el admin recibe la alerta', (await q(`SELECT 1 FROM payment_events WHERE event_type='critical_payment_alert' AND mp_resource_id=$1`, [`${ad}:${segundo}`])).length > 0);
  }
  

  {
    const incentivos: number[] = [], colgadas: string[] = [];
    for (let i = 0; i < 6; i++) {
      const d = fecha(40 + i), id = await cobrada(d, 4);
      await Promise.all([api('POST', `/admin/orders/${id}/modify`, { adults: 2, children: 0, infants: 0, transfer_qty: 0 }), api('POST', `/admin/orders/${id}/refund`, { amount_usd: 20 })]);
      incentivos.push((await leer(id)).com);
      const e = (await api('POST', '/admin/orders', { option_id: T, service_date: d, adults: 2, children: 0, infants: 0, customer: cliente, seller_id: sellerId, payment_method: 'cash' })).data?.order_public_id;
      const [x, y] = await Promise.all([api('POST', `/seller/me/orders/${e}/cancel`, { reason: 'azar' }, 'vendedor'), api('POST', `/seller/me/orders/${e}/increase-cash`, { adults: 3, children: 0 }, 'vendedor')]);
      await dormir(150); const c = await leer(e);
      if (x.status !== 200 || c.status !== 'cancelled' || y.status >= 500 || (c.ads ?? []).some((z: any) => z.s === 'pending')) colgadas.push(`${x.status}/${y.status} ${c.status}`);
    }
    // 4 pasajeros (40) → 2 (20) y se devuelven 20 de los 200 que quedan: 18, en cualquier orden.
    check('reducir y reintegrar a la vez deja el incentivo correcto', incentivos.every((n) => n === 18), incentivos.join(', '));
    check('ampliar mientras se cancela no deja una ampliación colgada', colgadas.length === 0, colgadas.join(', '));
  }

  const fin = Date.now() + SEGUNDOS * 1000;
  let pasos = 0, simultaneas = 0;
  while (Date.now() < fin) {
    if (ids.length === 0 || rnd() < 0.12) { await crear(); continue; }
    const id = rnd() < 0.8 ? uno(ids.slice(-5)) : uno(ids);
    const antes = await leer(id);
    const correr = async ([nombre, f]: Op) => {
      const dev = mp.reintegros.length, r = await f(antes); pasos++;
      for (const p of new Set(mp.reintegros.slice(dev).map((x) => x.pago))) await aviso(p);
      const c = (conteo[nombre] ??= [0, 0]); c[r.status < 300 ? 0 : 1]++;
      historia.get(id)!.push(`${nombre} → ${r.status}${r.status >= 300 ? ` ${String(r.json?.error ?? '').slice(0, 60)}` : ''}`);
      if (r.status < 300) { const x = await leer(id); historia.get(id)!.push(`    = ${x.status} ${x.a}+${x.c}+${x.inf} tr${x.tq} total ${x.total} inc ${x.com} neto ${x.neto}${x.liquidada ? ' liquidada' : ''}${x.rendida ? ' rendida' : ''}`); }
      if (r.status >= 500 && !mp.caido) falla(`error ${r.status} en "${nombre}"`, id, `${JSON.stringify(r.json).slice(0, 200)} ${plata(antes)} ANTES ${JSON.stringify(antes)}`);
      if (r.status === 429) falla('límite de pedidos (problema del probador)', id, nombre);
      return { r, nombre };
    };
    if (rnd() < 0.2) { simultaneas++; await Promise.all([correr(elegir(antes)), correr(elegir(antes))]); }
    else {
      mp.caido = rnd() < 0.04;
      const op = elegir(antes); const [{ n: ev }] = await q(`SELECT count(*)::int n FROM payment_events WHERE order_id=$1`, [antes.id]); const { r, nombre } = await correr(op); mp.caido = false;
      const desp = await leer(id);
      for (const p of aReintentar.splice(0)) await aviso(p);
      if (r.status >= 300 && huella(antes) !== huella(desp)) falla(`"${nombre}" dio error pero cambió la reserva`, id, `${r.status} ${JSON.stringify(r.json).slice(0, 150)} ANTES ${huella(antes)} DESPUÉS ${huella(desp)}`);
      const [{ n }] = await q(`SELECT count(*)::int n FROM payment_events WHERE order_id=$1 AND event_type NOT LIKE 'email%'`, [antes.id]);
      const sinEmail = { ...antes, notas: 0, archivada: 0 }, d2 = { ...desp, notas: 0, archivada: 0 };
      if (r.status < 300 && JSON.stringify(sinEmail) !== JSON.stringify(d2) && n <= ev && !['liquidar', 'rendir'].includes(nombre)) { const [{ n: t }] = await q(`SELECT count(*)::int n FROM payment_events WHERE order_id=$1`, [antes.id]); if (t <= ev) falla(`"${nombre}" no quedó en el historial`, id, ''); }
    }
    await revisar(id);
    if (pasos % 60 === 0) await revisarListas();
    if (pasos % 150 === 0) { await exp.expireStaleCashOrders(); await exp.expireStaleMpAddons(); }
  }
  await revisarListas();
  await dormir(300);
  for (const [pid, ref] of huerfanos) { const n = (await q(`SELECT 1 FROM payment_events WHERE event_type='critical_payment_alert' AND mp_resource_id LIKE $1`, [`${ref}:%`])).length; if (!n) falla('pago sin reserva y sin alerta al admin', ref, pid); }
  decir(`${huerfanos.size} pagos llegaron tarde o de más: tienen que haber avisado al admin`);
  decir(`semilla ${SEMILLA}: ${pasos} operaciones (${simultaneas} pares simultáneos) sobre ${ids.length} reservas`);
  decir(Object.entries(conteo).map(([k, [a, b]]) => `${k} ${a}✓/${b}✗`).join(' · '));
  check('operaciones suficientes para que la prueba valga', pasos > 300 && Object.values(conteo).filter(([a]) => a > 0).length >= 15, String(pasos));
  for (const [regla, h] of hallazgos) check(regla, false, `${h.n} veces\n     ${h.det.slice(0, 900)}\n     ${h.hist.join('\n     ')}`);
  check('ninguna regla se rompió', hallazgos.size === 0, `${hallazgos.size} reglas`);

} catch (e) {
  fallas++;
  decir('✗ se cortó:', (e as Error).stack);
} finally {
  await limpiar().catch((e) => decir('no se pudo limpiar:', (e as Error).message));
  for (const a of ajustesPrevios) await pool.query(`INSERT INTO settings (key,value) VALUES ($1,$2::jsonb) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value`, [a.key, JSON.stringify(a.value)]).catch((e) => decir('ajuste no restaurado', a.key, e.message));
  for (const f of emails()) if (!previos.has(f)) unlinkSync(join(dirEmails, f));
  decir(`\n${ok} OK, ${fallas} fallas`);
  await pool.end().catch(() => {});
  process.exit(fallas ? 1 : 0);
}
