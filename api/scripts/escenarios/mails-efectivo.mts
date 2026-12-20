// MAILS Y COBROS EN EFECTIVO (relevamiento del 2026-12-01): una reserva sin cobrar no recibe "entrada";
// ninguna comunicación al cliente muestra importes en efectivo; el recomendador sabe qué hacer; las
// ampliaciones se cargan sin cobrar la reserva pero se cobran aparte; la caducidad avisa a las tres partes.
//
// Desde api/: `npx tsx scripts/escenarios/mails-efectivo.mts` · base LOCAL, pasarelas imitadas,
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

const CODIGO = 'MAILEFEC';
const SLUG = 'mails-efectivo';
const idAdmin = randomUUID(), idVend = randomUUID();
usuarios.set('t-admin', { id: idAdmin, email: 'mef-admin@ejemplo.com' });
usuarios.set('t-vendedor', { id: idVend, email: 'mef-vendedor@ejemplo.com' });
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
  await pool.query(`DELETE FROM admin_users WHERE email='mef-admin@ejemplo.com'`);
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
  await pool.query(`INSERT INTO admin_users (id,email,role,is_active) VALUES ($1,'mef-admin@ejemplo.com','super_admin',TRUE)`, [idAdmin]);
  const sellerId = (await pool.query(
    `INSERT INTO sellers (code,name,contact_email,is_active,is_permanent,card_enabled,supabase_user_id) VALUES ($1,'Auditoría comisiones','mef-vendedor@ejemplo.com',TRUE,TRUE,TRUE,$2) RETURNING id`, [CODIGO, idVend])).rows[0].id;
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

  const { expireStaleCashOrders } = await import('../../src/services/expireOrders.ts');
  const mail = await import('../../src/services/email.ts');
  const marca = () => new Set(emails());
  const nuevos = async (desde: Set<string>) => { await dormir(1500); return emails().filter((f) => !desde.has(f)).map((f) => { const h = readFileSync(join(dirEmails, f), 'utf-8'); return { aud: f.split('__')[1], t: h.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ') }; }); };
  const de = (ms: { aud: string; t: string }[], aud: string) => ms.filter((x) => x.aud === aud).map((x) => x.t).join(' ');
  const estado = async (id: string) => (await pool.query(`SELECT id, status::text s, total_usd::float t, cash_collected_at c FROM orders WHERE public_id=$1`, [id])).rows[0];
  const V = 'vendedor' as const;
  const sinMontos = (t: string) => !/ARS\s?\d/.test(t);

  // 1) Ampliación cargada ANTES de cobrar la reserva: dos cobros separados, cada uno con su estado.
  let id = await nueva(T);
  let r = await api('POST', `/seller/me/orders/${id}/increase-cash`, { adults: 2, children: 0 }, V);
  check('se puede ampliar una reserva sin cobrar', r.status === 200 && !!r.data?.addon_public_id, String(r.status));
  const addonId = r.data?.addon_public_id;
  let c = await api('POST', `/seller/me/addons/${addonId}/collect`, {}, V);
  check('la ampliación no se cobra antes que la reserva original', c.status === 409 && /Primero confirmá el cobro de la reserva original/.test(c.json.error ?? ''), `${c.status} ${c.json.error ?? ''}`);
  let e = await estado(id);
  check('la reserva sigue pendiente y con su importe original', e.s === 'pending' && e.t === 100, JSON.stringify(e));
  await dormir(1300); let m = marca();
  await api('POST', `/seller/me/orders/${id}/collect`, { currency: 'ARS' }, V);
  let ms = await nuevos(m);
  check('al cobrar la reserva, el cliente ve la ampliación pendiente aparte y sin importes', /Queda pendiente la ampliación/.test(de(ms, 'CLIENTE')) && sinMontos(de(ms, 'CLIENTE')));
  check('al cobrar la reserva, el recomendador ve que falta cobrar la ampliación', /Falta cobrar la ampliación/.test(de(ms, 'VENDEDOR')));
  await dormir(1300); m = marca();
  c = await api('POST', `/seller/me/addons/${addonId}/collect`, {}, V);
  ms = await nuevos(m);
  e = await estado(id);
  check('cobrada la reserva, se cobra la ampliación', c.status === 200 && e.s === 'paid' && e.t === 200, `${c.status} ${JSON.stringify(e)}`);
  check('mail de ampliación cobrada: el cliente no ve importes y el recomendador ve su neto', sinMontos(de(ms, 'CLIENTE')) && /Neto a rendir ahora/.test(de(ms, 'VENDEDOR')));
  const det = await api('GET', `/admin/orders/${id}`);
  check('el detalle del admin separa reserva original y ampliación',
    det.data?.base_total_usd === 100 && det.data?.addons_history?.length === 1 && det.data.addons_history[0].status === 'paid' && det.data.addons_history[0].charge_usd === 100,
    JSON.stringify({ base: det.data?.base_total_usd, ad: det.data?.addons_history }));

  // 1b) Cobro conjunto (19/12): reserva sin cobrar + ampliación pendiente → UN solo cobro para todo.
  await dormir(1300); m = marca();
  id = await nueva(T);
  ms = await nuevos(m);
  const cliCreada = de(ms, 'CLIENTE');
  check('al tomar la reserva, el cliente recibe el mail con los 3 pasos (entregar el pago, que lo marquen pagado, ticket) y sin importes',
    /Qué tenés que hacer ahora/.test(cliCreada) && /marca tu reserva como pagada/.test(cliCreada) && /reserva confirmada y tu ticket/.test(cliCreada) && /12 horas/.test(cliCreada) && sinMontos(cliCreada), cliCreada.slice(0, 80));
  r = await api('POST', `/seller/me/orders/${id}/increase-cash`, { adults: 2, children: 0 }, V);
  const addonJunto = r.data?.addon_public_id;
  await dormir(1300); m = marca();
  c = await api('POST', `/seller/me/orders/${id}/collect`, { currency: 'ARS', collect_addons: true }, V);
  ms = await nuevos(m);
  e = await estado(id);
  const adJunto = (await pool.query(`SELECT status::text s FROM order_addons WHERE public_id=$1`, [addonJunto])).rows[0];
  check('cobro conjunto: una sola acción cobra la reserva y la ampliación', c.status === 200 && c.data?.addons_collected === 1 && !c.data?.addon_warning && e.s === 'paid' && e.t === 200 && adJunto.s === 'paid', `${c.status} ${JSON.stringify(c.data)} ${JSON.stringify(e)} ${adJunto.s}`);
  check('cobro conjunto: un solo juego de mails (uno por parte), el cliente sin importes', ms.length === 3 && sinMontos(de(ms, 'CLIENTE')), `${ms.length} mails`);
  const evJunto = (await pool.query(`SELECT event_type FROM payment_events WHERE order_id=$1 AND event_type IN ('cash_collected_by_seller','addon_cash_collected') ORDER BY id`, [e.id])).rows.map((x: any) => x.event_type);
  check('cobro conjunto: el histórico anota el cobro de la reserva y el de la ampliación, en ese orden', evJunto.join(',') === 'cash_collected_by_seller,addon_cash_collected', evJunto.join(','));
  // Sin ampliación pendiente, collect_addons no hace nada de más.
  id = await nueva(T);
  c = await api('POST', `/seller/me/orders/${id}/collect`, { currency: 'ARS', collect_addons: true }, V);
  check('cobro conjunto sin ampliación pendiente: cobra solo la reserva', c.status === 200 && c.data?.addons_collected === 0 && (await estado(id)).s === 'paid', `${c.status} ${JSON.stringify(c.data)}`);

  // 2) Reserva sin cobrar que se modifica: no recibe "entrada" ni importes.
  id = await nueva(T, 'cash', 2);
  await dormir(1300); m = marca();
  r = await api('POST', `/seller/me/orders/${id}/reschedule`, { new_date: fecha(25) }, V);
  ms = await nuevos(m);
  let cli = de(ms, 'CLIENTE');
  check('reprogramar sin cobrar: el cliente NO recibe "es tu entrada"', r.status === 200 && !/es tu entrada/.test(cli) && /NO es una entrada/.test(cli), cli.slice(0, 80));
  await dormir(1300); m = marca();
  r = await api('POST', `/seller/me/orders/${id}/reduce-cash`, { adults: 1, children: 0, transfer_qty: 0, infants: 0 }, V);
  ms = await nuevos(m);
  cli = de(ms, 'CLIENTE');
  check('reducir sin cobrar: sin entrada, sin importes y sin hablar de devolución', r.status === 200 && !/es tu entrada/.test(cli) && sinMontos(cli) && /no hay nada que devolver/.test(cli));

  // 3) Reserva cobrada que se reduce: el recomendador sabe qué hacer.
  id = await nueva(T, 'cash', 3);
  await api('POST', `/seller/me/orders/${id}/collect`, { currency: 'ARS' }, V);
  await dormir(1300); m = marca();
  r = await api('POST', `/seller/me/orders/${id}/reduce-cash`, { adults: 2, children: 0, transfer_qty: 0, infants: 0 }, V);
  ms = await nuevos(m);
  check('reducir cobrada: el recomendador lee "devolvele" y su neto a rendir', /Devolvele al pasajero/.test(de(ms, 'VENDEDOR')) && /Neto a rendir ahora/.test(de(ms, 'VENDEDOR')));
  check('reducir cobrada: el cliente sabe que se la devuelve el recomendador, sin importes', /te devuelva en efectivo la diferencia/.test(de(ms, 'CLIENTE')) && sinMontos(de(ms, 'CLIENTE')));

  // 4) "No avisar al cliente" no deja a nadie más sin mail.
  await dormir(1300); m = marca();
  r = await api('POST', `/seller/me/orders/${id}/reduce-cash`, { adults: 1, children: 0, transfer_qty: 0, infants: 0, notify_customer: false }, V);
  ms = await nuevos(m);
  check('sin avisar al cliente, el admin y el recomendador igual reciben su mail', r.status === 200 && de(ms, 'ADMIN') !== '' && de(ms, 'VENDEDOR') !== '' && de(ms, 'CLIENTE') === '');
  await dormir(1300); m = marca();
  r = await api('POST', `/admin/orders/${id}/reschedule`, { new_date: fecha(27), notify_customer: false });
  ms = await nuevos(m);
  check('reprogramar sin avisar al cliente: admin y recomendador reciben mail', r.status === 200 && de(ms, 'ADMIN') !== '' && de(ms, 'VENDEDOR') !== '' && de(ms, 'CLIENTE') === '');

  // 5) El admin crea una ampliación en efectivo: el recomendador recibe mail (antes solo un aviso en el portal).
  await dormir(1300); m = marca();
  r = await api('POST', `/admin/orders/${id}/increase-cash`, { adults: 2, children: 0 });
  ms = await nuevos(m);
  check('ampliación creada por el admin: mail al recomendador, y al cliente sin importes y con el plazo de 12 h',
    /Tenés una ampliación para cobrar/.test(de(ms, 'VENDEDOR')) && sinMontos(de(ms, 'CLIENTE')) && /12 horas/.test(de(ms, 'CLIENTE')));
  await dormir(1300); m = marca();
  await api('POST', `/seller/me/orders/${id}/increase-cash`, { adults: 3, children: 0 }, V); // frena por ampliación pendiente
  ms = await nuevos(m);
  // 6) Estado manual "Pagada" en efectivo.
  id = await nueva(T);
  r = await api('PATCH', `/admin/orders/${id}/status`, { status: 'paid' });
  check('"Pagada" a mano en efectivo se rechaza y manda a "Confirmar cobro"', r.status === 409 && /Confirmar cobro/.test(r.json.error ?? ''), `${r.status}`);
  r = await api('POST', `/admin/orders/${id}/collect-cash`, { currency: 'USD' });
  e = await estado(id);
  check('"Confirmar cobro" deja la marca de cobro', r.status === 200 && e.s === 'paid' && e.c != null);
  await dormir(1300); m = marca();
  await api('PATCH', `/admin/orders/${id}/status`, { status: 'cancelled' });
  ms = await nuevos(m);
  check('cancelar una venta cobrada: el cliente ya no lee "no se había realizado ningún cobro"', !/no se había realizado ningún cobro/.test(de(ms, 'CLIENTE')));
  await dormir(1300); m = marca();
  r = await api('PATCH', `/admin/orders/${id}/status`, { status: 'paid' });
  ms = await nuevos(m);
  check('reactivar una cobrada: los mails son de efectivo, no de tarjeta', r.status === 200 && !/pagaste online/.test(de(ms, 'CLIENTE')) && /efectivo/.test(de(ms, 'CLIENTE')));

  // 7) Caducidad: avisa a las tres partes y una reactivación tiene 12 h nuevas.
  id = await nueva(T);
  await pool.query(`UPDATE orders SET created_at = NOW() - INTERVAL '25 hours' WHERE public_id=$1`, [id]);
  await dormir(1300); m = marca();
  await expireStaleCashOrders();
  ms = await nuevos(m);
  check('caducidad: mail al cliente, al recomendador y al admin', (await estado(id)).s === 'expired' && de(ms, 'CLIENTE') !== '' && de(ms, 'VENDEDOR') !== '' && de(ms, 'ADMIN') !== '');
  check('caducidad: el cliente lee que no es una entrada', /NO es una entrada|no es una entrada/i.test(de(ms, 'CLIENTE')));
  r = await api('PATCH', `/admin/orders/${id}/status`, { status: 'pending' });
  await expireStaleCashOrders();
  check('una reserva reactivada no vuelve a caducar en el siguiente barrido', r.status === 200 && (await estado(id)).s === 'pending');
  id = await nueva(T);
  await dormir(1300); m = marca();
  r = await api('POST', `/seller/me/orders/${id}/reschedule`, { new_date: fecha(26) }, V); // para comparar con un alta nueva
  const alta = await nuevos(marca());
  void alta;

  // 7b) Registro de mails en la orden: queda cada envío, sin direcciones, y el recomendador no lo ve.
  const idr = await nueva(T);
  await dormir(1500);
  const reg = (await pool.query(`SELECT event_type, payload FROM payment_events WHERE order_id=(SELECT id FROM orders WHERE public_id=$1) AND event_type LIKE 'email\\_%'`, [idr])).rows;
  check('cada mail enviado queda anotado en la orden (cliente, recomendador y admin)',
    ['CLIENTE', 'VENDEDOR', 'ADMIN'].every((a) => reg.some((x: any) => x.event_type === 'email_sent' && x.payload.audience === a)), JSON.stringify(reg.map((x: any) => x.payload.audience)));
  check('el registro no guarda direcciones de mail', !JSON.stringify(reg).includes('@'));
  const evAdmin = await api('GET', `/admin/orders/${idr}/events`);
  const evSeller = await api('GET', `/seller/me/orders/${idr}/events`, undefined, V);
  check('el admin ve el registro de mails y el recomendador no', evAdmin.data.some((x: any) => x.event_type === 'email_sent') && !evSeller.data.some((x: any) => /^email_/.test(x.event_type)));
  // Un mail que no puede salir (cliente sin dirección) queda anotado como fallido, con el motivo.
  await pool.query(`UPDATE orders SET customer_email='' WHERE public_id=$1`, [idr]);
  await api('POST', `/seller/me/orders/${idr}/collect`, { currency: 'ARS' }, V);
  await dormir(1500);
  const falla = (await pool.query(`SELECT payload FROM payment_events WHERE order_id=(SELECT id FROM orders WHERE public_id=$1) AND event_type='email_failed'`, [idr])).rows;
  check('un mail que no sale queda anotado como fallido, con el motivo', falla.length === 1 && falla[0].payload.audience === 'CLIENTE' && /destinatario/i.test(falla[0].payload.error), JSON.stringify(falla));

  // 7c) Rendición y liquidación: el monto se informa en dólares y en pesos.
  const idn = await nueva(T);
  await api('POST', `/seller/me/orders/${idn}/collect`, { currency: 'USD' }, V);
  const oid = (await estado(idn)).id;
  await dormir(1300); m = marca();
  r = await api('POST', `/admin/sellers/${sellerId}/net-settlements/mark-settled`, { order_ids: [oid] });
  ms = await nuevos(m);
  const rendido = de(ms, 'VENDEDOR');
  check('la rendición se informa en dólares y en pesos (mail al recomendador)', r.status === 200 && /USD 60(?!\d)(?!,)/.test(rendido) && /ARS 63\.000/.test(rendido), rendido.slice(0, 160));
  check('la rendición se informa en las dos monedas también al admin', /USD 60(?!\d)(?!,)/.test(de(ms, 'ADMIN')) && /ARS 63\.000/.test(de(ms, 'ADMIN')));
  const aviso = (await pool.query(`SELECT body FROM seller_notifications WHERE seller_id=$1 AND type='net_settled' ORDER BY id DESC LIMIT 1`, [sellerId])).rows[0];
  check('el aviso del portal también trae las dos monedas', /USD 60(?!\d)(?!,)/.test(aviso?.body ?? '') && /ARS 63\.000/.test(aviso?.body ?? ''), aviso?.body);

  // 8) Mail de reintegro parcial por tarjeta.
  for (const [devuelto, queda, ars] of [[30, 70, '31.500'], [60, 40, '63.000']] as const) {
    const idp = await nueva(T);
    const o = await estado(idp);
    await pool.query(`UPDATE orders SET payment_method='mercadopago', status='paid', total_usd=$2, total_ars=$3 WHERE id=$1`, [o.id, queda, queda * 1050]);
    m = marca();
    await mail.sendOrderRefundedNotifications(o.id, null, devuelto, { isPartial: true, refundedArs: devuelto * 1050 });
    ms = await nuevos(m);
    const t = de(ms, 'CLIENTE');
    check(`reintegro parcial de ${devuelto} de 100: dice que la reserva sigue vigente y el monto devuelto (${ars})`, /sigue vigente/.test(t) && !/no pudimos confirmar/.test(t) && t.includes(`ARS ${ars}`), t.slice(0, 120));
  }

  // Los mails nombran al recomendador por su ALIAS (foco.toro), no por el código viejo.
  const aliasVend = (await pool.query(`SELECT alias FROM sellers WHERE id=$1`, [sellerId])).rows[0].alias as string;
  await dormir(1300); m = marca();
  await nueva(CON, 'cash');
  ms = await nuevos(m);
  const mailAdmin = de(ms, 'ADMIN');
  const todos = ['CLIENTE', 'VENDEDOR', 'ADMIN'].map((a) => de(ms, a)).join(' ');
  const numeroOrden = (await pool.query(`SELECT order_number FROM orders ORDER BY id DESC LIMIT 1`)).rows[0].order_number as number;
  check('los mails muestran el número de reserva corto y no el código largo (UUID)', todos.includes(`#${numeroOrden}`) && !/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i.test(todos), `#${numeroOrden}`);
  check('el mail de venta al admin muestra el alias del recomendador y no su código viejo', new RegExp(`Alias\\s*${aliasVend.replace('.', '\\.')}`).test(mailAdmin) && !mailAdmin.includes(CODIGO), `${aliasVend} | ${(mailAdmin.match(/Alias.{0,40}/) ?? ['sin fila Alias'])[0]}`);

  // 10) Nombres en TODOS los mails de una reserva: el recomendador y el admin ven el nombre del CLIENTE; el admin, además, el
  // del RECOMENDADOR. Antes faltaba, por ejemplo, en "Tenés una reserva para cobrar" y en el mail de reintegro del admin.
  {
    const idn = await nueva(T);
    const on = await estado(idn);
    await api('POST', `/seller/me/orders/${idn}/collect`, { currency: 'ARS' }, V);
    await pool.query(`UPDATE orders SET cash_collected_at = COALESCE(cash_collected_at, NOW()) WHERE id=$1`, [on.id]);
    const NOMBRE_CLIENTE = 'Cliente Comisiones';
    const NOMBRE_RECO = 'Auditoría comisiones';
    const envios: Array<[string, () => Promise<unknown>]> = [
      ['reserva en efectivo', () => mail.sendCashOrderNotifications(on.id)],
      ['cobro en efectivo', () => mail.sendCashCollectedNotifications(on.id)],
      ['pago online', () => mail.sendOrderPaidNotifications(on.id)],
      ['modificación', () => mail.sendOrderModifiedNotifications(on.id, 0, 0, 'motivo')],
      ['ampliación cobrada', () => mail.sendOrderIncreasedNotifications(on.id, 10, 10500, 'motivo')],
      ['ampliación en efectivo', () => mail.sendCashAddonPendingNotifications(on.id, 1, 0, 0, 105000, 0)],
      ['ampliación anulada', () => mail.sendAddonClosedNotifications(on.id, { extras: '1 adulto', chargeArs: 105000, expired: false, toCustomer: true })],
      ['sin costo', () => mail.sendFreeOrderUpdateNotifications(on.id, true)],
      ['reprogramación', () => mail.sendOrderRescheduledNotifications(on.id, fecha(10), fecha(11), 'motivo', 'admin')],
      ['cancelación del recomendador', () => mail.sendSellerCancelledNotifications(on.id, 'motivo')],
      ['cancelación del admin', () => mail.sendAdminCancelledNotifications(on.id, 'motivo')],
      ['reintegro', () => mail.sendOrderRefundedNotifications(on.id, null, 30, 'motivo', { isPartial: true, refundedArs: 31500 })],
      ['caducada', () => mail.sendCashOrderExpiredNotifications(on.id)],
    ];
    for (const [nombre, enviar] of envios) {
      m = marca();
      await enviar();
      ms = await nuevos(m);
      const delRec = ms.filter((x) => x.aud === 'VENDEDOR');
      const delAdmin = ms.filter((x) => x.aud === 'ADMIN');
      check(`${nombre}: el mail del admin trae el cliente y el recomendador`, delAdmin.length > 0 && delAdmin.every((x) => x.t.includes(NOMBRE_CLIENTE) && x.t.includes(NOMBRE_RECO)), `${delAdmin.length} mail(s)`);
      if (delRec.length) check(`${nombre}: el mail del recomendador trae el nombre del cliente`, delRec.every((x) => x.t.includes(NOMBRE_CLIENTE)), `${delRec.length} mail(s)`);
    }
    // Alertas al admin: dicen quién es el cliente y el recomendador de la reserva.
    const ref = (await pool.query(`SELECT public_id FROM orders WHERE id=$1`, [on.id])).rows[0].public_id as string;
    m = marca();
    await mail.sendCriticalPaymentAlert({ gateway: 'mercadopago', reference: ref, paymentId: '123', reason: 'prueba' });
    await mail.sendEmailDeliveryAlert({ kind: 'bounced', audience: 'CLIENTE', subject: 'Asunto', reason: 'rebote', orderPublicId: ref });
    ms = await nuevos(m);
    const al = ms.filter((x) => x.aud === 'ADMIN');
    check('las alertas del admin (pago a reconciliar y mail que no llegó) nombran al cliente y al recomendador', al.length === 2 && al.every((x) => x.t.includes(NOMBRE_CLIENTE) && x.t.includes(NOMBRE_RECO)), `${al.length} alerta(s)`);
  }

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
