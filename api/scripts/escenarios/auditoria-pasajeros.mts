// PASAJEROS Y FECHAS (auditoría del 2026-12-01): cupos al sumar, quitar y reprogramar; que fecha y
// pasajeros se guarden juntos o no se guarden; y que los avisos y el historial no se salteen infantes.
//
// Desde api/: `npx tsx scripts/escenarios/auditoria-pasajeros.mts` · base LOCAL, pasarelas imitadas,
// red bloqueada. Crea su casa y recomendador de prueba y los borra.
import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync, existsSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';

import { instalarPasarelas, mp, usuarios, NAUTT_URL, SUPABASE_URL, PAYWAY_SITE } from '../banco/pasarelas.ts';
const PUERTO = 4993;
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

const CODIGO = 'AUDITPAX';
const SLUG = 'auditoria-pasajeros';
const idAdmin = randomUUID(), idVend = randomUUID();
usuarios.set('t-admin', { id: idAdmin, email: 'pax-admin@ejemplo.com' });
usuarios.set('t-vendedor', { id: idVend, email: 'pax-vendedor@ejemplo.com' });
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
  await pool.query(`DELETE FROM admin_users WHERE email='pax-admin@ejemplo.com'`);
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
  await pool.query(`INSERT INTO admin_users (id,email,role,is_active) VALUES ($1,'pax-admin@ejemplo.com','super_admin',TRUE)`, [idAdmin]);
  const sellerId = (await pool.query(
    `INSERT INTO sellers (code,name,contact_email,is_active,is_permanent,card_enabled,supabase_user_id) VALUES ($1,'Auditoría comisiones','pax-vendedor@ejemplo.com',TRUE,TRUE,TRUE,$2) RETURNING id`, [CODIGO, idVend])).rows[0].id;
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
      headers: { 'content-type': 'application/json', 'x-forwarded-for': `10.9.0.${ip & 255}`, authorization: `Bearer ${quien === 'admin' ? 't-admin' : 't-vendedor'}` },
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
  const ocupado = async (d: string) => (await pool.query(`SELECT option_booked_pax($1,$2::date) n`, [T, d])).rows[0].n as number;
  const { getAvailabilityForProductRange } = await import('../../src/repos/availability.ts');
  const calendario = async (d: string) => (await getAvailabilityForProductRange(prod.id, d, d)).find((x: any) => x.option_id === T)!.booked;
  const cupoDe = (d: string, n: number) => pool.query(`INSERT INTO option_availability (option_id,date,capacity_override) VALUES ($1,$2,$3) ON CONFLICT (option_id,date) DO UPDATE SET capacity_override=$3`, [T, d, n]);
  const crear = async (d: string, adults = 2, children = 1, infants = 1, traslado = true, metodo = 'cash') => {
    const r = await api('POST', '/admin/orders', { option_id: T, service_date: d, adults, children, infants, customer: cliente, seller_id: sellerId, payment_method: metodo,
      transfer_qty: traslado ? adults + children : 0, ...(traslado ? { transfer_hotel: hotel } : {}) });
    const id = r.data?.public_id ?? r.data?.order_public_id;
    if (!id) throw new Error(`alta ${r.status} ${JSON.stringify(r.json)}`);
    return id as string;
  };
  const oid = async (p: string) => (await pool.query(`SELECT id FROM orders WHERE public_id=$1`, [p])).rows[0].id;
  const item = async (p: string) => (await pool.query(`SELECT oi.adults a, oi.children c, oi.infants i, to_char(oi.service_date,'YYYY-MM-DD') f, o.total_usd::float total FROM order_items oi JOIN orders o ON o.id=oi.order_id WHERE o.public_id=$1`, [p])).rows[0];
  const eventos = async (p: string, tipo: string) => (await pool.query(`SELECT 1 FROM payment_events WHERE order_id=$1 AND event_type=$2`, [await oid(p), tipo])).rows.length;
  const marca = async () => (await pool.query(`SELECT COALESCE(MAX(id),0) m FROM seller_notifications`)).rows[0].m as number;
  const avisos = async (desde: number) => (await pool.query(`SELECT body FROM seller_notifications WHERE seller_id=$1 AND id>$2 ORDER BY id`, [sellerId, desde])).rows.map((r: any) => r.body as string);
  // Los emails salen en segundo plano: se espera a que terminen los del paso anterior antes de contar.
  const desdeAhora = async () => { await dormir(1500); return new Set(emails()); };
  const nuevos = async (desde: Set<string>) => { await dormir(1500); return emails().filter((f) => !desde.has(f)); };
  const para = (l: string[], quien: string) => l.filter((f) => f.split('__')[1] === quien);
  const leer = (l: string[]) => l.map((f) => readFileSync(join(dirEmails, f), 'utf-8').replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ')).join(' || ');

  decir('\n── 1. Cupos al sumar, quitar y reprogramar (el infante no ocupa)');
  const d1 = fecha(20), d2 = fecha(21);
  const o = await crear(d1);
  const paso = async (nombre: string, uno: number, dos = 0) => {
    const [a, b, c, e] = [await ocupado(d1), await ocupado(d2), await calendario(d1), await calendario(d2)];
    check(nombre, a === uno && b === dos && c === a && e === b, `${a}/${b}`);
  };
  await paso('alta', 3);
  let amp = await api('POST', `/admin/orders/${o}/increase-cash`, { adults: 3, children: 1, infants: 1 });
  await paso('ampliación pendiente', 4);
  await api('POST', `/admin/orders/addons/${amp.data.addon_public_id}/cancel`, {});
  await paso('ampliación cancelada', 3);
  amp = await api('POST', `/admin/orders/${o}/increase-cash`, { adults: 3, children: 2, infants: 1 });
  await api('POST', `/admin/orders/${o}/reschedule`, { new_date: d2 });
  await paso('reprogramada con ampliación pendiente', 0, 5);
  await api('POST', `/admin/orders/${o}/collect-cash`, { currency: 'ARS' }); // la ampliación se cobra con la reserva ya cobrada
  await api('POST', `/admin/orders/addons/${amp.data.addon_public_id}/collect`, {});
  await api('POST', `/admin/orders/${o}/reduce-cash`, { adults: 1, children: 0, transfer_qty: 1, infants: 0, new_date: d1 });
  await paso('reducida y vuelta al día 1 en un paso', 1);
  await api('PATCH', `/admin/orders/${o}/status`, { status: 'cancelled' });
  await paso('cancelada', 0);

  decir('\n── 2. Fecha y pasajeros: todo o nada');
  const h = await crear(d1, 2, 0, 0, false);
  await settings.setModifyWindow(72);
  let antes = await desdeAhora();
  const junto = await api('POST', `/admin/orders/${h}/reduce-cash`, { adults: 1, children: 0, transfer_qty: 0, infants: 0, new_date: fecha(1) });
  let f = await item(h);
  check('reducir pasando a una fecha cercana: se hace todo (la anticipación se mide sobre la fecha actual)', junto.status === 200 && f.a === 1 && f.f === fecha(1), `${junto.status} ${junto.json.error ?? ''}`);
  let mails = await nuevos(antes);
  check('un solo email al cliente, con las dos cosas', para(mails, 'CLIENTE').length === 1 && leer(para(mails, 'CLIENTE')).includes('reprogramamos'), `${para(mails, 'CLIENTE').length}`);
  check('queda en el historial', (await eventos(h, 'order_rescheduled')) === 1 && (await eventos(h, 'order_modified')) === 1);
  await settings.setModifyWindow(null);

  const llena = fecha(25);
  await cupoDe(llena, 2);
  const k = await crear(d1, 2, 0, 0, false);
  antes = await desdeAhora();
  const sinLugar = await api('POST', `/admin/orders/${k}/increase-cash`, { adults: 3, children: 0, new_date: llena });
  f = await item(k);
  check('sumar sin lugar en la fecha nueva: no cambia nada', sinLugar.status === 409 && f.f === d1 && f.a === 2 && (await ocupado(llena)) === 0, `${sinLugar.status} ${f.f}`);
  check('y no sale ningún email', (await nuevos(antes)).length === 0);
  await api('POST', `/admin/orders/${k}/increase-cash`, { adults: 3, children: 0 }); // deja una ampliación pendiente
  const trabada = await api('POST', `/admin/orders/${k}/reduce-cash`, { adults: 1, children: 0, transfer_qty: 0, infants: 0, new_date: d2 });
  check('reducir con una ampliación pendiente: no mueve la fecha', trabada.status === 409 && (await item(k)).f === d1);
  const porVend = await crear(d1, 2, 0, 0, false);
  const v = await api('POST', `/seller/me/orders/${porVend}/increase-cash`, { adults: 3, children: 0, new_date: d2 }, 'vendedor');
  check('recomendador: ampliar y reprogramar juntos', v.status === 200 && (await item(porVend)).f === d2 && (await ocupado(d2)) >= 3, `${v.status} ${v.json.error ?? ''}`);
  const gratis = await crear(d1, 2, 0, 0, false);
  const g = await api('POST', `/admin/orders/${gratis}/increase-cash`, { adults: 2, children: 0, infants: 1, new_date: d2 });
  check('infante sin cargo + fecha, juntos', g.status === 200 && (await item(gratis)).f === d2 && (await item(gratis)).i === 1, `${g.status}`);
  check('el infante gratis queda en el historial', (await eventos(gratis, 'order_increased_free')) === 1);

  decir('\n── 3. Tarjeta: si la fecha no se puede, no se devuelve plata');
  const t = await crear(d1, 3, 0, 0, false, 'mercadopago');
  await pool.query(`UPDATE orders SET status='paid', paid_at=NOW(), mp_payment_id='777001', card_provider='mercadopago' WHERE public_id=$1`, [t]);
  mp.pagos.set('777001', { id: 777001, status: 'approved', external_reference: t, payment_method_id: 'visa', transaction_amount: 315000, date_approved: new Date().toISOString() });
  await cupoDe(llena, 1);
  const reint = mp.reintegros.length;
  const no = await api('POST', `/admin/orders/${t}/modify`, { adults: 2, children: 0, transfer_qty: 0, infants: 0, new_date: llena });
  check('sin lugar: 409, sin reintegro y sin cambios', no.status === 409 && mp.reintegros.length === reint && (await item(t)).a === 3 && (await item(t)).f === d1, `${no.status} ${no.json.error ?? ''}`);
  const si = await api('POST', `/admin/orders/${t}/modify`, { adults: 2, children: 0, transfer_qty: 0, infants: 0, new_date: d2 });
  check('con lugar: reintegra una vez y mueve la fecha', si.status === 200 && mp.reintegros.length === reint + 1 && (await item(t)).f === d2 && (await item(t)).a === 2, `${si.status} ${si.json.error ?? ''}`);
  const mpAmp = await api('POST', `/admin/orders/${t}/add-mp`, { adults: 3, children: 0, new_date: d1 });
  check('tarjeta: link por la diferencia y fecha nueva en el mismo paso', mpAmp.status === 200 && (await item(t)).f === d1, `${mpAmp.status} ${mpAmp.json.error ?? ''}`);

  decir('\n── 4. Ampliaciones: avisos, casilla de notificar e infantes');
  const b = await crear(d1, 2, 0, 0);
  let n0 = await marca();
  const ampI = await api('POST', `/admin/orders/${b}/increase-cash`, { adults: 2, children: 0, infants: 1 });
  await dormir(1500);
  check('el aviso al recomendador nombra al infante (no "0 pax")', (await avisos(n0)).some((x) => x.includes('Sumamos 1 infante')), (await avisos(n0)).join(' | '));
  check('la lista de pendientes trae los infantes', (await api('GET', `/admin/orders/${b}/addons`)).data[0].extra_infants === 1);
  antes = await desdeAhora(); n0 = await marca();
  await api('POST', `/admin/orders/addons/${ampI.data.addon_public_id}/cancel`, {});
  mails = await nuevos(antes);
  check('al cancelarla se le avisa al cliente y al admin', para(mails, 'CLIENTE').length === 1 && para(mails, 'ADMIN').length === 1 && leer(para(mails, 'CLIENTE')).includes('quedó sin efecto'), mails.map((x) => x.split('__')[1]).join(','));
  check('y al recomendador', (await avisos(n0)).some((x) => x.includes('No la cobres')));

  antes = await desdeAhora();
  const callada = await api('POST', `/admin/orders/${b}/increase-cash`, { adults: 3, children: 0, notify_customer: false });
  check('"no notificar": al cliente no le llega', para(await nuevos(antes), 'CLIENTE').length === 0);
  antes = await desdeAhora();
  await api('POST', `/admin/orders/addons/${callada.data.addon_public_id}/cancel`, {});
  check('tampoco el aviso de que se anuló', para(await nuevos(antes), 'CLIENTE').length === 0);

  const vieja = await api('POST', `/admin/orders/${b}/increase-cash`, { adults: 3, children: 0 });
  await pool.query(`UPDATE order_addons SET created_at = NOW() - INTERVAL '30 hours' WHERE public_id=$1`, [vieja.data.addon_public_id]);
  antes = await desdeAhora(); n0 = await marca();
  const { expireStaleCashAddonsJob } = await import('../../src/services/expireOrders.ts');
  await expireStaleCashAddonsJob();
  check('al caducar sola avisa al cliente y al recomendador', para(await nuevos(antes), 'CLIENTE').length === 1 && (await avisos(n0)).some((x) => x.includes('venció')));

  const fx = await crear(d1, 1, 0, 1);
  const ampF = await api('POST', `/admin/orders/${fx}/increase-cash`, { adults: 2, children: 0, infants: 2 });
  antes = await desdeAhora();
  await api('POST', `/admin/orders/${fx}/collect-cash`, { currency: 'ARS' });
  await api('POST', `/admin/orders/addons/${ampF.data.addon_public_id}/collect`, {});
  mails = await nuevos(antes);
  check('emails de ampliación cobrada: admin y recomendador ven los infantes',
    leer(para(mails, 'ADMIN')).includes('2 inf') && leer(para(mails, 'VENDEDOR')).includes('2 inf'));
  antes = await desdeAhora();
  await api('POST', `/admin/orders/${fx}/reduce-cash`, { adults: 2, children: 0, transfer_qty: 2, infants: 1 });
  check('email de reducción: el recomendador ve el infante', leer(para(await nuevos(antes), 'VENDEDOR')).includes('1 inf'));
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
