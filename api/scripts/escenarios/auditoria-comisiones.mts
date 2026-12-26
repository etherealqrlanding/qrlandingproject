// COMISIONES Y LIQUIDACIONES (auditoría del 2026-12-01): que el neto sea el mismo en emails, portal y
// admin, que no se pueda perder plata al rendir y que cerrar una venta saldada quede confirmado y anotado.
//
// Desde api/: `npx tsx scripts/escenarios/auditoria-comisiones.mts` · base LOCAL, pasarelas imitadas,
// red bloqueada. Crea su casa y recomendador de prueba y los borra.
import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync, existsSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';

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

const CODIGO = 'AUDITCOM';
const SLUG = 'auditoria-comisiones';
const idAdmin = randomUUID(), idVend = randomUUID();
usuarios.set('t-admin', { id: idAdmin, email: 'com-admin@ejemplo.com' });
usuarios.set('t-vendedor', { id: idVend, email: 'com-vendedor@ejemplo.com' });
const ajustesPrevios = (await pool.query(`SELECT key, value FROM settings`)).rows;

async function limpiar() {
  await dormir(800);
  const ids = (await pool.query(`SELECT o.id FROM orders o JOIN order_items oi ON oi.order_id=o.id JOIN products p ON p.id=oi.product_id WHERE p.slug=$1`, [SLUG])).rows.map((r: any) => r.id);
  for (const t of ['payment_events', 'order_addons', 'order_attributions', 'order_items']) await pool.query(`DELETE FROM ${t} WHERE order_id = ANY($1)`, [ids]).catch(() => {});
  await pool.query(`DELETE FROM orders WHERE id = ANY($1)`, [ids]);
  await pool.query(`DELETE FROM product_options WHERE product_id IN (SELECT id FROM products WHERE slug=$1)`, [SLUG]);
  await pool.query(`DELETE FROM products WHERE slug=$1`, [SLUG]);
  await pool.query(`DELETE FROM seller_notifications WHERE seller_id IN (SELECT id FROM sellers WHERE code=$1)`, [CODIGO]).catch(() => {});
  await pool.query(`DELETE FROM sellers WHERE code=$1`, [CODIGO]);
  // Borrar un recomendador retira su código (migración 079): los escenarios usan códigos fijos, así que lo liberan al limpiar.
  await pool.query(`DELETE FROM retired_seller_codes`).catch(() => {});
  await pool.query(`DELETE FROM admin_users WHERE email='com-admin@ejemplo.com'`);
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
  await pool.query(`INSERT INTO admin_users (id,email,role,is_active) VALUES ($1,'com-admin@ejemplo.com','super_admin',TRUE)`, [idAdmin]);
  const sellerId = (await pool.query(
    `INSERT INTO sellers (code,name,contact_email,is_active,is_permanent,card_enabled,supabase_user_id) VALUES ($1,'Auditoría comisiones','com-vendedor@ejemplo.com',TRUE,TRUE,TRUE,$2) RETURNING id`, [CODIGO, idVend])).rows[0].id;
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

  const comisionPendiente = async () => (await api('GET', '/seller/me', undefined, 'vendedor')).data;
  const listaAdmin = async () => (await api('GET', '/admin/sellers')).data.find((x: any) => x.code === CODIGO);
  const eventos = async (orderId: number, tipo: string) => (await pool.query(`SELECT 1 FROM payment_events WHERE order_id=$1 AND event_type=$2`, [orderId, tipo])).rows.length;
  const rendir = (ids: number[]) => api('POST', `/admin/sellers/${sellerId}/net-settlements/mark-settled`, { order_ids: ids });

  decir('\n── 1. Neto a rendir: el mismo número en todos lados (dólar 1050, oficial 1000)');
  let antes = new Set(emails());
  const o1 = await nueva(CON);
  const alCrear = await montosDeEmails(antes);
  check('emails al crear: neto 60 × 1050', alCrear.length > 0 && alCrear.every((m) => m!.endsWith('ARS 63.000')), alCrear.join(' | '));
  antes = new Set(emails());
  await api('POST', `/admin/orders/${o1}/collect-cash`, { currency: 'ARS' });
  const alCobrar = await montosDeEmails(antes);
  check('emails al cobrar: igual', alCobrar.length > 0 && alCobrar.every((m) => m!.endsWith('ARS 63.000')), alCobrar.join(' | '));
  const me = await comisionPendiente();
  const st = (await api('GET', '/seller/me/stats', undefined, 'vendedor')).data;
  check('portal, admin y "Mi equipo" muestran lo mismo',
    [me.net_pending_settlement_ars, (await listaAdmin()).net_pending_settlement_ars, st.net_pending_settlement_ars].every((n) => n === 63000));

  decir('\n── 2. No se rinde con una ampliación sin cobrar');
  const amp = await api('POST', `/admin/orders/${o1}/increase-cash`, { adults: 2, children: 0, infants: 0 });
  const addonId = amp.data.addon_public_id;
  const idNum = (await foto(o1)).id;
  const bloqueada = await rendir([idNum]);
  check('rechaza la rendición y lo explica', bloqueada.status === 409 && /ampliaciones sin cobrar/.test(bloqueada.json.error ?? ''), `${bloqueada.status}`);
  check('y no marca nada', !(await foto(o1)).rendida);
  await api('POST', `/seller/me/addons/${addonId}/collect`, {}, 'vendedor');
  check('cobrada la ampliación, se rinde por el neto completo', (await rendir([idNum])).data?.updated === 1 && (await foto(o1)).neto === 120);

  // Datos que ya hubieran quedado así antes del arreglo: la venta rendida con la ampliación pendiente.
  const o2 = await nueva(CON);
  await api('POST', `/admin/orders/${o2}/collect-cash`, { currency: 'ARS' });
  const amp2 = await api('POST', `/admin/orders/${o2}/increase-cash`, { adults: 2, children: 0, infants: 0 });
  await pool.query(`UPDATE order_attributions SET net_settled_at=NOW() WHERE order_id=$1`, [(await foto(o2)).id]);
  const tarde = await api('POST', `/admin/orders/addons/${amp2.data.addon_public_id}/collect`, {});
  check('una ampliación sobre una venta ya rendida no se puede cobrar', tarde.status === 409 && (await foto(o2)).neto === 60, `${tarde.status}`);

  decir('\n── 3. Cerrar una venta ya saldada pide confirmación y queda anotado');
  const estado = (id: string, extra: object) => api('PATCH', `/admin/orders/${id}/status`, { status: 'cancelled', ...extra });
  const sin = await estado(o1, {});
  check('efectivo rendido: sin confirmar, no deja', sin.status === 409 && sin.json.code === 'SETTLED_CONFIRM_REQUIRED');
  check('y sin motivo tampoco', (await estado(o1, { confirm_settled: true })).status === 400);
  check('confirmado y con motivo, cancela', (await estado(o1, { confirm_settled: true, note: 'el show se suspendió' })).status === 200);
  check('queda el evento para ajustar a mano', (await eventos(idNum, 'closed_after_net_settlement')) === 1);

  const o4 = await nueva(CON, 'mercadopago');
  await pool.query(`UPDATE orders SET status='paid', paid_at=NOW() WHERE public_id=$1`, [o4]);
  const f4 = await foto(o4);
  await api('POST', `/admin/sellers/${sellerId}/commissions/mark-paid`, { order_ids: [f4.id] });
  const online = await estado(o4, { without_refund: true, note: 'devuelto por fuera' });
  check('online con comisión pagada: pide la segunda confirmación', online.status === 409 && online.json.code === 'SETTLED_CONFIRM_REQUIRED');
  check('confirmada, cancela', (await estado(o4, { without_refund: true, confirm_settled: true, note: 'devuelto por fuera' })).status === 200);
  check('queda el aviso de descontar la comisión', (await eventos(f4.id, 'commission_frozen_after_payout')) === 1);
  check('lo ya liquidado no cambia', (await foto(o4)).com === f4.com);

  decir('\n── 4. Liquidaciones por día de Buenos Aires');
  await pool.query(`UPDATE order_attributions SET paid_to_seller_at='2026-11-10T23:30:00-03:00' WHERE order_id=$1`, [f4.id]);
  const hist = (await api('GET', '/seller/me/commissions', undefined, 'vendedor')).data;
  check('lo liquidado a las 23:30 figura ese día', hist.some((h: any) => h.paid_date === '2026-11-10'), hist.map((h: any) => h.paid_date).join(','));
  const det = (await api('GET', '/seller/me/commissions/2026-11-10/orders', undefined, 'vendedor')).data;
  check('y el detalle de ese día la incluye', det.length === 1);
  await pool.query(`UPDATE orders SET status='paid', paid_at='2026-11-10T23:30:00-03:00' WHERE public_id=$1`, [o4]);
  const dia10 = (await api('GET', '/seller/me/stats?from=2026-11-10&to=2026-11-10', undefined, 'vendedor')).data;
  const dia11 = (await api('GET', '/seller/me/stats?from=2026-11-11&to=2026-11-11', undefined, 'vendedor')).data;
  check('las estadísticas por período cortan en el mismo día', dia10.orders_paid === 1 && dia11.orders_paid === 0, `${dia10.orders_paid}/${dia11.orders_paid}`);

  decir('\n── 5. Márgenes distintos: modificar da lo mismo que reservar de nuevo (efectivo)');
  // Adulto 100 (neto 80), menor 50 (neto 20), traslado 10 (neto 8).
  const nuevoTier = async (code: string, moneda: 'USD' | 'ARS', a: number, c: number, t: number) => (await pool.query(
    `INSERT INTO product_options (product_id,code,name_es,name_en,price_adult_usd,price_child_usd,transfer_mode,transfer_price_usd,net_price_currency,
        net_price_adult_${moneda.toLowerCase()},net_price_child_${moneda.toLowerCase()},net_transfer_price_${moneda.toLowerCase()},available_days,default_capacity_per_day,is_active)
     VALUES ($1,$2,$2,$2,100,50,'optional',10,$3,$4,$5,$6,'{0,1,2,3,4,5,6,7}',200,TRUE) RETURNING id`, [prod.id, code, moneda, a, c, t])).rows[0].id;
  const DES = await nuevoTier('DES', 'USD', 80, 20, 8);
  const PESOS = await nuevoTier('PESOS', 'ARS', 84000, 21000, 8400); // a 1050: los mismos 80 / 20 / 8
  const { HOTELS } = await import('../../src/services/hotelsList.ts');
  const hotel = HOTELS.find(([, z]) => z === 'centro')![0];
  const con = async (opt: number, adults: number, children: number, traslado: boolean, infants = 0) => {
    const r = await api('POST', '/admin/orders', { option_id: opt, service_date: dia, adults, children, infants, customer: cliente, seller_id: sellerId, payment_method: 'cash',
      transfer_qty: traslado ? adults + children : 0, ...(traslado ? { transfer_hotel: hotel } : {}) });
    const id = r.data?.public_id ?? r.data?.order_public_id;
    if (!id) throw new Error(`alta ${r.status} ${JSON.stringify(r.json).slice(0, 300)}`);
    return id as string;
  };
  const neto = async (id: string) => (await foto(id)).neto;
  const reducir = (id: string, adults: number, children: number, transfer_qty: number, infants = 0) =>
    api('POST', `/admin/orders/${id}/reduce-cash`, { adults, children, transfer_qty, infants });
  const sumar = async (id: string, extra: object) => {
    const r = await api('POST', `/admin/orders/${id}/increase-cash`, extra);
    if (!r.data?.addon_public_id) throw new Error(`ampliación ${r.status} ${JSON.stringify(r.json)}`);
    // La ampliación se cobra recién con la reserva original ya cobrada (si ya lo está, esto no hace nada).
    await api('POST', `/admin/orders/${id}/collect-cash`, { currency: 'ARS' });
    await api('POST', `/admin/orders/addons/${r.data.addon_public_id}/collect`, {});
  };
  for (const [nombre, opt] of [['en dólares', DES], ['en pesos', PESOS]] as const) {
    const uno = await neto(await con(opt, 1, 0, false));
    const dos = await neto(await con(opt, 1, 1, false));
    const q = await con(opt, 1, 1, false);
    await reducir(q, 1, 0, 0);
    check(`neto ${nombre}: quitar un menor`, Math.abs((await neto(q)) - uno) < 0.011, `${await neto(q)} vs ${uno}`);
    await sumar(q, { adults: 1, children: 1, infants: 0 });
    check(`neto ${nombre}: volver a sumarlo`, Math.abs((await neto(q)) - dos) < 0.011, `${await neto(q)} vs ${dos}`);
  }
  const completa = await neto(await con(DES, 2, 0, true, 1));
  const t = await con(DES, 2, 0, false, 1);
  await sumar(t, { adults: 2, children: 0, infants: 1, add_transfer: true, transfer_hotel: hotel });
  check('activar el traslado después suma su neto (con infante)', (await neto(t)) === completa, `${await neto(t)} vs ${completa}`);
  await reducir(t, 2, 0, 0, 1);
  check('y quitarlo lo resta', (await neto(t)) === 160, String(await neto(t)));

  const vieja = await con(DES, 1, 1, false);
  await pool.query(`UPDATE order_items SET net_adult_usd_snapshot=NULL, net_child_usd_snapshot=NULL, net_transfer_usd_snapshot=NULL WHERE order_id=$1`, [(await foto(vieja)).id]);
  await reducir(vieja, 1, 0, 0);
  check('una venta anterior sigue en proporción', (await neto(vieja)) === 66.67, String(await neto(vieja)));
  const cambiado = await con(DES, 1, 1, false);
  await pool.query(`UPDATE product_options SET net_price_child_usd=45 WHERE id=$1`, [DES]);
  await reducir(cambiado, 1, 0, 0);
  check('cambiar el neto del catálogo no afecta ventas hechas', (await neto(cambiado)) === 80, String(await neto(cambiado)));

  decir('\n── 6. Comisión online: solo sobre el servicio, sin el traslado (14/12)');
  // Tier DES: adulto 100, traslado opcional 10 por persona. Comisión base del perfil: 10 %.
  const nuevaOnline = async (adults: number, traslado: boolean) => {
    const r = await api('POST', '/admin/orders', { option_id: DES, service_date: dia, adults, children: 0, infants: 0, customer: cliente, seller_id: sellerId, payment_method: 'mercadopago',
      transfer_qty: traslado ? adults : 0, ...(traslado ? { transfer_hotel: hotel } : {}) });
    const id = r.data?.public_id ?? r.data?.order_public_id;
    if (!id) throw new Error(`alta online ${r.status} ${JSON.stringify(r.json).slice(0, 300)}`);
    return id as string;
  };
  const marca = async (id: string) => (await pool.query(
    `SELECT x.commission_service_only s FROM order_attributions x JOIN orders o ON o.id=x.order_id WHERE o.public_id=$1`, [id])).rows[0].s as boolean;
  const conTraslado = await nuevaOnline(2, true);
  const f6 = await foto(conTraslado);
  check('con traslado: el total lo incluye (2 × 100 + 2 × 10)', f6.total === 220, String(f6.total));
  check('la comisión va solo sobre el servicio (10 % de 200, no de 220)', f6.com === 20, `${f6.com}`);
  check('y la venta queda marcada con la regla nueva', (await marca(conTraslado)) === true);
  const sinTraslado = await nuevaOnline(2, false);
  check('sin traslado da lo mismo que antes (10 % de 200)', (await foto(sinTraslado)).com === 20, `${(await foto(sinTraslado)).com}`);
  check('en efectivo no cambia y no se marca', (await marca(await con(DES, 2, 0, true))) === false);

  decir('\n── 7. Resumen del mes y Mi cuenta (25/12)');
  // Se parte de cero: las ventas anteriores del escenario salen del cálculo.
  await pool.query(`UPDATE orders SET status='cancelled' WHERE id IN (SELECT order_id FROM order_attributions WHERE seller_id=$1)`, [sellerId]);
  await pool.query(`UPDATE order_attributions SET paid_to_seller_at=NULL, net_settled_at=NULL WHERE seller_id=$1`, [sellerId]);
  const resumen = async () => (await api('GET', '/seller/me/month-summary', undefined, 'vendedor')).data;
  const cuenta = async () => (await api('GET', '/seller/me/account', undefined, 'vendedor')).data;
  const detalle = async (q: string) => (await api('GET', `/seller/me/account/orders?${q}`, undefined, 'vendedor'));
  const suma = (xs: any[], k: string) => Math.round(xs.reduce((s, x) => s + x[k], 0));
  const vacio = await resumen();
  check('sin ventas confirmadas: todo en cero (canceladas afuera)', vacio.current.gain_ars === 0 && vacio.current.confirmed_orders === 0 && vacio.previous.gain_ars === 0);

  const e1 = await nueva(CON, 'cash', 2, 1), e2 = await nueva(CON, 'cash', 1, 0);
  check('una reserva en efectivo sin cobrar no cuenta', (await resumen()).current.confirmed_orders === 0);
  for (const id of [e1, e2]) await api('POST', `/admin/orders/${id}/collect-cash`, { currency: 'ARS' });
  // e1: 250 − neto 150; e2: 100 − neto 60; a 1050 → 105.000 + 42.000.
  const soloEfectivo = (await resumen()).current;
  check('2 en efectivo y ninguna online: la ganancia NO es cero', soloEfectivo.gain_ars === 147000 && soloEfectivo.assisted_orders === 2, String(soloEfectivo.gain_ars));
  check('cuenta pasajeros, no reservas', soloEfectivo.people === 4, String(soloEfectivo.people));

  const t1 = await nuevaOnline(2, false), t2 = await nuevaOnline(1, false), t3 = await nuevaOnline(1, false);
  const pagar = (id: string, cuando: string) => pool.query(`UPDATE orders SET status='paid', paid_at=${cuando} WHERE public_id=$1`, [id]);
  const MES = `date_trunc('month', NOW() AT TIME ZONE 'America/Argentina/Buenos_Aires')`;
  await pagar(t1, 'NOW()');
  // Bordes del mes en hora de Buenos Aires: el último segundo del anterior y el primero de este.
  await pagar(t2, `(${MES} - INTERVAL '1 second') AT TIME ZONE 'America/Argentina/Buenos_Aires'`);
  await pagar(t3, `${MES} AT TIME ZONE 'America/Argentina/Buenos_Aires'`);
  const [c1, c2, c3] = [await foto(t1), await foto(t2), await foto(t3)];
  const mes = await resumen();
  check('ganancia = incentivos + ganancia estimada', mes.current.incentives_ars === c1.com_ars + c3.com_ars && mes.current.gain_ars === mes.current.incentives_ars + 147000, JSON.stringify(mes.current));
  check('el corte de mes es el de Buenos Aires', mes.current.online_orders === 2 && mes.previous.online_orders === 1 && mes.previous.gain_ars === c2.com_ars, JSON.stringify(mes.previous));

  const yo = await comisionPendiente();
  const c0 = await cuenta();
  check('"A cobrar" es el mismo pendiente de siempre', c0.pending.total_ars === yo.commission_pending_ars && c0.pending.orders_count === 3 && c0.entries.length === 0, String(c0.pending.total_ars));
  check('"A rendir" + ganancia estimada = precio sugerido', yo.net_pending_settlement_ars + 147000 === (await foto(e1)).ars + (await foto(e2)).ars, String(yo.net_pending_settlement_ars));
  check('el detalle de "A cobrar" suma lo mismo', suma((await detalle('concept=incentivo')).data, 'amount_ars') === Math.round(c0.pending.total_ars));

  await api('POST', `/admin/sellers/${sellerId}/commissions/mark-paid`, { order_ids: [c1.id, c2.id] });
  await pool.query(`UPDATE order_attributions SET paid_to_seller_at='2026-10-10T23:30:00-03:00' WHERE order_id=$1`, [c2.id]);
  await rendir([(await foto(e1)).id]);
  const cu = await cuenta();
  const inc = cu.entries.filter((x: any) => x.concept === 'incentivo'), ren = cu.entries.filter((x: any) => x.concept === 'rendicion');
  check('el historial junta incentivos y rendiciones', inc.length === 2 && ren.length === 1 && ren[0].total_ars === 157500, JSON.stringify(cu.entries));
  check('"Cobrado" separa el mes del total, y el total coincide con el historial', cu.paid_month_ars === c1.com_ars && cu.paid_total_ars === suma(inc, 'total_ars'), `${cu.paid_month_ars}/${cu.paid_total_ars}`);
  check('lo liquidado a las 23:30 figura ese día', inc.some((x: any) => x.date === '2026-10-10'));
  check('A cobrar + Cobrado = todos los incentivos', cu.pending.total_ars + cu.paid_total_ars === c1.com_ars + c2.com_ars + c3.com_ars);
  check('"A rendir" baja lo rendido', (await comisionPendiente()).net_pending_settlement_ars === 63000);
  const dRen = (await detalle(`concept=rendicion&date=${ren[0].date}`)).data;
  check('el detalle de la rendición suma su monto', dRen.length === 1 && suma(dRen, 'amount_ars') === 157500);
  // El enlace "Ver la orden" tiene que llevar a la pantalla donde la orden está de verdad.
  const enOrdenes = async (id: string) => (await api('GET', '/seller/me/orders', undefined, 'vendedor')).data.some((o: any) => o.public_id === id);
  const enArchivo = async (id: string) => (await api('GET', `/seller/me/orders/archive?order=${id}`, undefined, 'vendedor')).data.orders.map((o: any) => o.public_id);
  check('rendida recién: el enlace va a Órdenes', dRen[0].archived === false && await enOrdenes(e1));
  await pool.query(`UPDATE orders SET archived_at = NOW() WHERE public_id = $1`, [e1]);
  const dArch = (await detalle(`concept=rendicion&date=${ren[0].date}`)).data[0];
  const soloEsa = await enArchivo(e1);
  check('archivada: el enlace va al Archivo y trae solo esa', dArch.archived === true && !(await enOrdenes(e1)) && soloEsa.length === 1 && soloEsa[0] === e1, JSON.stringify(soloEsa));
  check('una orden que no está en el Archivo no aparece ahí', (await enArchivo(t1)).length === 0);
  check('un identificador inválido se rechaza', (await api('GET', '/seller/me/orders/archive?order=1042', undefined, 'vendedor')).status === 400);
  check('el detalle trae los datos para reconocerla', dArch.status === 'paid' && !!dArch.created_at && !!dArch.paid_at && dArch.total_ars > dArch.amount_ars);
  check('pedir una rendición sin fecha se rechaza', (await detalle('concept=rendicion')).status === 400);
  await pool.query(`UPDATE orders SET status='refunded' WHERE id=$1`, [c1.id]);
  const trasReintegro = await cuenta();
  check('reintegrada después de liquidarse: sigue en Mi cuenta y sale del Resumen',
    trasReintegro.paid_total_ars === cu.paid_total_ars && (await resumen()).current.online_orders === 1);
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
