// BANCO DE PRUEBAS DE PAGOS: levanta la API real contra la base LOCAL, con las pasarelas imitadas
// (scripts/banco/pasarelas.ts) y la red bloqueada, y recorre los casos como lo harían un cliente,
// un recomendador y un admin. Después mira qué pasó en la pasarela, la base, el cupo y los emails.
//
// Desde api/: `npx tsx scripts/escenarios/banco-pagos.mts` · no mueve plata ni manda emails.
// Crea sus propios datos y los borra. Última línea: "N OK, M fallas".
import { createHmac, randomUUID } from 'node:crypto';
import { readdirSync, existsSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { instalarPasarelas, mp, payway, nautt, usuarios, bloqueados, NAUTT_URL, SUPABASE_URL, PAYWAY_SITE } from '../banco/pasarelas.ts';

const PUERTO = 4999;
const SECRETO_MP = 'secreto-del-banco-de-pruebas';
// Todo lo externo es falso. dotenv no pisa lo que ya está definido, así que esto manda sobre .env.
Object.assign(process.env, {
  NODE_ENV: 'test', PORT: String(PUERTO),
  WEB_ORIGIN: 'https://tangoqr-dev.onrender.com', API_PUBLIC_URL: `http://localhost:${PUERTO}`,
  WEBHOOK_PUBLIC_URL: 'https://ethereal-api-develop.onrender.com',
  MP_ACCESS_TOKEN: 'TEST-banco-de-pruebas', MP_WEBHOOK_SECRET: SECRETO_MP,
  NAUTT_API_KEY: 'ntt_banco_de_pruebas', NAUTT_BASE_URL: NAUTT_URL, NAUTT_WEBHOOK_TOKEN: 'token-del-banco',
  NAUTT_WEBHOOK_SECRET: 'whsec_YmFuY28tZGUtcHJ1ZWJhcw==',
  PAYWAY_MODE: 'sandbox', PAYWAY_PUBLIC_KEY: 'publica-banco-000', PAYWAY_PRIVATE_KEY: 'privada-banco-000',
  PAYWAY_SITE_ID: PAYWAY_SITE, PAYWAY_TEMPLATE_ID: '1',
  SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY: 'clave-de-servicio-del-banco-de-pruebas',
  RESEND_API_KEY: 're_banco_de_pruebas', TEST_EMAIL_OVERRIDE: 'banco@ejemplo.com', TEST_EMAIL_DRY_RUN: 'true',
  ADMIN_NOTIFICATION_EMAIL: 'admin-banco@ejemplo.com',
});
instalarPasarelas();

const { config } = await import('../../src/config.ts');
if (!/localhost|127\.0\.0\.1/.test(config.DATABASE_URL)) throw new Error('solo local');
if (!config.MP_ACCESS_TOKEN.startsWith('TEST-') || config.PAYWAY_MODE === 'live') throw new Error('credenciales reales: el banco no corre');

// La API escribe mucho en consola: se guarda aparte para que el informe se lea.
const registro: string[] = [];
const decir = console.log.bind(console);
for (const k of ['log', 'info', 'warn', 'error'] as const) console[k] = (...a: unknown[]) => { registro.push(a.map(String).join(' ')); };

const { pool } = await import('../../src/db.ts');
const dirEmails = join(process.cwd(), 'tmp-test-emails');
const emailsPrevios = new Set(existsSync(dirEmails) ? readdirSync(dirEmails) : []);
// Fuera de producción la API ve todas las visitas como una sola IP y el límite anti-abuso cortaría
// la prueba: se le hace confiar en el X-Forwarded-For, como en producción.
const express = (await import('express')).default as any;
const iniciar = express.application.init;
express.application.init = function (this: any) { iniciar.call(this); this.set('trust proxy', 1); };
await import('../../src/index.ts');
const { syncExpiringHolds } = await import('../../src/services/expireHolds.ts');
const { expireStaleMpOrders, expireStaleCashOrders } = await import('../../src/services/expireOrders.ts');
const { syncLivePaywayLinks } = await import('../../src/routes/checkout.ts');

const inicio = new Date();
const dormir = (ms: number) => new Promise((r) => setTimeout(r, ms));
await dormir(1500); // arranque y barridos iniciales

// ─── Datos de prueba ─────────────────────────────────────
const CODIGO = 'BANCOTEST';
const idSuper = randomUUID(), idOper = randomUUID(), idVend = randomUUID();
usuarios.set('t-admin', { id: idSuper, email: 'super-banco@ejemplo.com' });
usuarios.set('t-operador', { id: idOper, email: 'operador-banco@ejemplo.com' });
usuarios.set('t-vendedor', { id: idVend, email: 'vendedor-banco@ejemplo.com' });
const llaveMedios = (await pool.query(`SELECT value FROM settings WHERE key = 'payment_methods'`)).rows[0]?.value;
// Restos de una corrida cortada (usuarios del banco): se limpian antes de empezar.
await pool.query(`DELETE FROM admin_users WHERE email LIKE '%-banco@ejemplo.com'`);
await pool.query(`UPDATE sellers SET supabase_user_id = NULL WHERE code = $1`, [CODIGO]);
// En local el login es simulado: los usuarios de auth son filas sueltas.
// Los casos usan fechas distintas: se amplía el horizonte de venta mientras corre la prueba.
const horizontePrevio = (await pool.query(`SELECT value FROM settings WHERE key = 'booking_horizon_months'`)).rows[0]?.value;
const { setBookingHorizonMonths } = await import('../../src/services/settings.ts');
await setBookingHorizonMonths(6);
await pool.query(`INSERT INTO auth.users (id) VALUES ($1)`, [idVend]);
await pool.query(`INSERT INTO admin_users (id, email, role, is_active) VALUES ($1,'super-banco@ejemplo.com','super_admin',TRUE), ($2,'operador-banco@ejemplo.com','operator',TRUE)`, [idSuper, idOper]);
const vendedor = (await pool.query(
  `INSERT INTO sellers (code, name, contact_email, is_active, is_permanent, card_enabled, supabase_user_id)
   VALUES ($1, 'Vendedor del banco', 'vendedor-banco@ejemplo.com', TRUE, TRUE, TRUE, $2)
   ON CONFLICT (code) DO UPDATE SET is_active = TRUE, supabase_user_id = $2 RETURNING id`, [CODIGO, idVend])).rows[0];
const opcion = (await pool.query(
  `SELECT o.id, o.price_adult_usd::float AS precio, o.default_capacity_per_day AS cupo
     FROM product_options o JOIN products p ON p.id = o.product_id
    WHERE o.is_active AND p.is_active AND cardinality(o.available_days) = 7 AND cardinality(p.available_days) = 7
      AND o.default_capacity_per_day >= 5 ORDER BY o.id LIMIT 1`)).rows[0];
const fechasConAjuste: string[] = [];

// ─── Herramientas ────────────────────────────────────────
type Quien = 'publico' | 'admin' | 'operador' | 'vendedor';
let ip = 0;
async function api(metodo: string, ruta: string, cuerpo?: unknown, quien: Quien = 'publico', extra: Record<string, string> = {}) {
  ip++;
  const token = { admin: 't-admin', operador: 't-operador', vendedor: 't-vendedor', publico: null }[quien];
  const r = await fetch(`http://localhost:${PUERTO}/api${ruta}`, {
    method: metodo,
    headers: {
      'content-type': 'application/json', 'x-forwarded-for': `10.9.${(ip >> 8) & 255}.${ip & 255}`,
      ...(token ? { authorization: `Bearer ${token}` } : {}), ...extra,
    },
    body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo),
  });
  const texto = await r.text();
  let json: any = {};
  try { json = JSON.parse(texto); } catch { /* binario (voucher) */ }
  return { status: r.status, json, data: json.data };
}
let dia = 15;
// Saltea los días que ya tienen reservas en la base local (por ejemplo, de cuentas de demostración): el banco cuenta
// lugares exactos y una reserva ajena en la misma fecha lo haría fallar sin que haya un error.
const ocupadas = new Set((await pool.query(
  `SELECT to_char(d, 'YYYY-MM-DD') AS f FROM generate_series(CURRENT_DATE, CURRENT_DATE + 200, '1 day') d WHERE option_booked_pax($1, d::date) > 0`, [opcion.id])).rows.map((r) => r.f));
const nuevaFecha = () => {
  let f: string;
  do f = new Date(Date.now() + (dia++) * 86_400_000).toISOString().slice(0, 10); while (ocupadas.has(f));
  return f;
};
const cliente = { name: 'Cliente del Banco', email: 'cliente-banco@ejemplo.com', nationality: 'Brasil', phone: '5491100000000' };
const reserva = (fecha: string, extra: object = {}) => ({
  option_id: opcion.id, service_date: fecha, adults: 2, children: 0, customer: cliente,
  ref_code: CODIGO, terms_accepted: true, ...extra,
});
const orden = async (id: string) => (await pool.query(
  `SELECT o.id, o.status::text AS status, o.total_usd::float AS usd, o.total_ars::float AS ars, o.card_provider, o.mp_payment_id,
          o.mp_payment_status, o.payment_method, COALESCE(o.refunded_amount_usd,0)::float AS devuelto_usd, oi.adults,
          a.commission_amount_usd::float AS comision, a.commission_percent_snapshot::float AS pct
     FROM orders o JOIN order_items oi ON oi.order_id = o.id LEFT JOIN order_attributions a ON a.order_id = o.id
    WHERE o.public_id = $1`, [id])).rows[0];
const hold = async (id: string) => (await pool.query(`SELECT * FROM checkout_holds WHERE id = $1`, [id])).rows[0];
const ocupado = async (fecha: string) => (await pool.query(`SELECT option_booked_pax($1, $2::date) AS b`, [opcion.id, fecha])).rows[0].b as number;
const eventos = async (id: string) => (await pool.query(
  `SELECT e.event_type FROM payment_events e JOIN orders o ON o.id = e.order_id WHERE o.public_id = $1`, [id])).rows.map((r) => r.event_type as string);

let marca = new Set<string>(emailsPrevios);
const emailsNuevos = async (): Promise<string[]> => {
  await dormir(450); // los envíos salen sin bloquear la respuesta
  const todos = existsSync(dirEmails) ? readdirSync(dirEmails) : [];
  const nuevos = todos.filter((f) => !marca.has(f));
  marca = new Set(todos);
  return nuevos;
};
const urgentes = (l: string[]) => l.filter((f) => /URGENTE/i.test(f)).length;

async function avisoMp(idPago: string, firmaBuena = true) {
  const pedido = randomUUID(), ts = String(Date.now());
  const firma = createHmac('sha256', firmaBuena ? SECRETO_MP : 'otra').update(`id:${idPago};request-id:${pedido};ts:${ts};`).digest('hex');
  return api('POST', `/checkout/webhook?data.id=${idPago}&type=payment`, { type: 'payment', data: { id: idPago } }, 'publico',
    { 'x-request-id': pedido, 'x-signature': `ts=${ts},v1=${firma}` });
}
const medios = (mercadopago: boolean, pw: boolean, pix = true, quien: Quien = 'admin') =>
  api('PUT', '/admin/settings/payment-methods', { mercadopago, payway: pw, pix }, quien);
const sync = (id: string) => api('POST', `/checkout/orders/${id}/sync`);
const vencerHold = (id: string, horas = 1) => pool.query(
  `UPDATE checkout_holds SET created_at = NOW() - make_interval(hours => $2) - INTERVAL '30 minutes', expires_at = NOW() - make_interval(hours => $2) WHERE id = $1`, [id, horas]);

/** Compra pública con tarjeta aprobada y confirmada por aviso. */
async function compraPagada(fecha = nuevaFecha(), extra: object = {}) {
  const r = await api('POST', '/checkout/preferences', reserva(fecha, extra));
  if (r.status !== 200) throw new Error(`checkout ${r.status}: ${JSON.stringify(r.json)}`);
  const id = r.data.order_public_id as string;
  const pago = mp.pagar(id);
  await avisoMp(pago);
  await emailsNuevos();
  return { id, pago, fecha, total: r.data.total_usd as number };
}

let ok = 0, mal = 0;
const fallas: string[] = [];
let seccion = '';
const titulo = (t: string) => { seccion = t; decir(`\n── ${t}`); };
const check = (nombre: string, pasa: boolean, detalle = '') => {
  if (pasa) ok++; else { mal++; fallas.push(`[${seccion}] ${nombre} ${detalle}`); }
  decir(`${pasa ? '✓' : '✗'} ${nombre}${!pasa && detalle ? `  → ${detalle}` : ''}`);
};
async function caso(nombre: string, fn: () => Promise<void>) {
  try { await fn(); } catch (e) { check(`${nombre}: terminó sin errores`, false, (e as Error).message); }
  await emailsNuevos();
}

try {
  // ═════ Interruptores ═════
  titulo('Interruptores de medios de pago');
  await caso('interruptores', async () => {
    await medios(true, false);
    let v = (await api('GET', '/settings/payment-methods')).data;
    check('con Mercado Pago y PIX el cliente ve Tarjeta y PIX', v.card && v.pix && v.card_primary === 'mercadopago', JSON.stringify(v));
    check('un operador no puede cambiar los medios', (await medios(false, true, true, 'operador')).status === 403);
    check('no se pueden apagar todos', (await medios(false, false, false)).status === 400);
    await medios(false, false, true);
    check('con la tarjeta apagada, el checkout con tarjeta se rechaza', (await api('POST', '/checkout/preferences', reserva(nuevaFecha()))).status === 403);
    v = (await api('GET', '/settings/payment-methods')).data;
    check('y el cliente solo ve PIX', !v.card && v.pix, JSON.stringify(v));
    await medios(true, false, false);
    check('con PIX apagado, pedir PIX se rechaza', (await api('POST', '/checkout/pix', reserva(nuevaFecha()))).status === 403);
    await medios(true, false, true);
  });

  // ═════ Compra con Mercado Pago ═════
  titulo('Compra con tarjeta (Mercado Pago)');
  await caso('compra aprobada', async () => {
    const fecha = nuevaFecha();
    const r = await api('POST', '/checkout/preferences', reserva(fecha));
    const id = r.data.order_public_id;
    check('al ir a pagar se guarda el cupo, sin crear la orden', (await ocupado(fecha)) === 2 && !(await orden(id)));
    const link = mp.preferencias.at(-1)!;
    check('el link de pago vence con la reserva (30 min)', !!link.vence && Date.parse(link.vence) - Date.now() < 31 * 60_000);
    const pago = mp.pagar(id);
    await avisoMp(pago);
    const o = await orden(id);
    check('el aviso confirma la reserva como pagada por Mercado Pago', o?.status === 'paid' && o.card_provider === 'mercadopago', JSON.stringify(o));
    check('el cupo sigue siendo 2 (no se cuenta doble)', (await ocupado(fecha)) === 2, String(await ocupado(fecha)));
    check('la comisión del recomendador es % × total', Math.abs(o.comision - o.usd * o.pct / 100) < 0.02, `${o.comision} / ${o.usd} al ${o.pct}%`);
    const e = await emailsNuevos();
    check('salen los emails y ninguna alerta', e.length >= 2 && urgentes(e) === 0, e.join(' | ') || 'ninguno');
    await avisoMp(pago); await sync(id);
    check('el aviso repetido no duplica emails', (await emailsNuevos()).length === 0);
    check('el voucher se puede descargar', (await api('GET', `/checkout/orders/${id}/voucher.pdf`)).status === 200);
  });

  await caso('rechazo y reintento', async () => {
    const fecha = nuevaFecha();
    const id = (await api('POST', '/checkout/preferences', reserva(fecha))).data.order_public_id;
    await avisoMp(mp.pagar(id, 'rejected'));
    check('un rechazo no crea la orden y conserva el cupo', !(await orden(id)) && (await ocupado(fecha)) === 2);
    await avisoMp(mp.pagar(id, 'approved'));
    check('el reintento aprobado confirma', (await orden(id))?.status === 'paid');
  });

  await caso('aviso perdido', async () => {
    const id = (await api('POST', '/checkout/preferences', reserva(nuevaFecha()))).data.order_public_id;
    mp.pagar(id);
    await sync(id);
    check('si el aviso no llega, la página de retorno confirma igual', (await orden(id))?.status === 'paid');
  });

  await caso('simultáneos', async () => {
    const id = (await api('POST', '/checkout/preferences', reserva(nuevaFecha()))).data.order_public_id;
    const pago = mp.pagar(id);
    await Promise.all([avisoMp(pago), sync(id), avisoMp(pago), sync(id)]);
    const n = (await pool.query(`SELECT COUNT(*)::int c FROM orders WHERE public_id = $1`, [id])).rows[0].c;
    const e = await emailsNuevos();
    check('aviso y retorno a la vez: una sola orden y sin alerta falsa', n === 1 && urgentes(e) === 0, `${n} orden(es), ${urgentes(e)} alerta(s)`);
  });

  await caso('doble cobro', async () => {
    const c = await compraPagada();
    await avisoMp(mp.pagar(c.id));
    const o = await orden(c.id);
    check('un segundo pago aprobado no pisa el primero', o.status === 'paid' && o.mp_payment_id === c.pago);
    check('y alerta al admin una vez', urgentes(await emailsNuevos()) === 1);
    await avisoMp(mp.pagar(c.id, 'rejected'));
    check('un rechazo tardío no cambia la reserva pagada', (await orden(c.id)).status === 'paid');
  });

  await caso('aviso falso', async () => {
    const id = (await api('POST', '/checkout/preferences', reserva(nuevaFecha()))).data.order_public_id;
    const r = await avisoMp(mp.pagar(id), false);
    check('un aviso con firma inválida se rechaza', r.status === 401 && !(await orden(id)), String(r.status));
  });

  await caso('aviso en formato viejo', async () => {
    const id = (await api('POST', '/checkout/preferences', reserva(nuevaFecha()))).data.order_public_id;
    const pago = mp.pagar(id);
    const antes = (await pool.query(`SELECT COUNT(*)::int c FROM payment_events WHERE event_type = 'webhook_invalid_signature'`)).rows[0].c;
    // Como lo manda MP de verdad: con cabecera de firma pero sin data.id.
    const firma = { 'x-signature': 'ts=1,v1=abc', 'x-request-id': randomUUID() };
    const a = await api('POST', `/checkout/webhook?id=${pago}&topic=payment`, { resource: pago, topic: 'payment' }, 'publico', firma);
    const b = await api('POST', '/checkout/webhook?id=123&topic=merchant_order', { topic: 'merchant_order' }, 'publico', firma);
    const despues = (await pool.query(`SELECT COUNT(*)::int c FROM payment_events WHERE event_type = 'webhook_invalid_signature'`)).rows[0].c;
    check('el formato viejo de Mercado Pago se acusa recibo, sin error ni basura en el historial', a.status === 200 && b.status === 200 && despues === antes, `${a.status}/${b.status}, ${despues - antes} registros`);
    check('y no confirma nada por sí solo', !(await orden(id)));
    await avisoMp(pago);
    check('el aviso firmado en el formato nuevo sí confirma', (await orden(id))?.status === 'paid');
  });

  await caso('en revisión', async () => {
    const id = (await api('POST', '/checkout/preferences', reserva(nuevaFecha()))).data.order_public_id;
    const pago = mp.pagar(id, 'in_process');
    await avisoMp(pago);
    await vencerHold(id, 5);
    await syncExpiringHolds();
    check('un pago en revisión 5 h conserva la reserva temporal', !!(await hold(id)));
    mp.cambiar(pago, 'approved');
    await avisoMp(pago);
    check('al aprobarse se crea la orden', (await orden(id))?.status === 'paid');
    check('y alerta porque se pagó fuera de plazo', urgentes(await emailsNuevos()) === 1);
  });

  await caso('abandono', async () => {
    const fecha = nuevaFecha();
    const id = (await api('POST', '/checkout/preferences', reserva(fecha))).data.order_public_id;
    await vencerHold(id, 4);
    await syncExpiringHolds();
    check('un carrito abandonado libera el cupo y se borra', !(await hold(id)) && (await ocupado(fecha)) === 0);
  });

  await caso('último lugar', async () => {
    const fecha = nuevaFecha();
    await pool.query(`INSERT INTO option_availability (option_id, date, capacity_override) VALUES ($1, $2::date, 2)`, [opcion.id, fecha]);
    fechasConAjuste.push(fecha);
    const [a, b] = await Promise.all([api('POST', '/checkout/preferences', reserva(fecha)), api('POST', '/checkout/preferences', reserva(fecha))]);
    check('dos compras a la vez por los últimos lugares: pasa una sola', [a.status, b.status].sort().join() === '200,409', `${a.status} y ${b.status}`);
  });

  // ═════ Payway ═════
  titulo('Payway como medio principal (Mercado Pago apagado)');
  await medios(false, true);
  await caso('compra Payway', async () => {
    const fecha = nuevaFecha();
    const r = await api('POST', '/checkout/preferences', reserva(fecha));
    check('el checkout genera el link de Payway', r.status === 200 && r.data.init_point.includes('payway'), `${r.status} ${JSON.stringify(r.json)} rechazos: ${payway.rechazosDeLink.join()}`);
    const id = r.data.order_public_id;
    payway.pagar(id);
    await syncExpiringHolds(); // Payway no avisa: la confirma el barrido
    const o = await orden(id);
    check('sin ningún aviso, el barrido confirma la reserva', o?.status === 'paid' && o.card_provider === 'payway', JSON.stringify(o));
    check('sin alerta de pago tardío', urgentes(await emailsNuevos()) === 0);
  });

  await caso('rechazo Payway', async () => {
    const id = (await api('POST', '/checkout/preferences', reserva(nuevaFecha()))).data.order_public_id;
    payway.pagar(id, 'rejected');
    await sync(id);
    check('un rechazo en Payway no crea la orden', !(await orden(id)));
    const pantalla = (await api('GET', `/checkout/orders/${id}`)).data;
    check('la pantalla de fallo no ofrece un link de Mercado Pago apagado y sí reintentar', pantalla.mp_refresh_available === false && pantalla.card_fallback_available === true, JSON.stringify(pantalla));
    payway.pagar(id);
    await sync(id);
    check('el reintento aprobado confirma', (await orden(id))?.status === 'paid');
  });

  await caso('monto distinto', async () => {
    const id = (await api('POST', '/checkout/preferences', reserva(nuevaFecha()))).data.order_public_id;
    payway.pagar(id, 'approved', { centavos: 100 });
    await sync(id);
    check('un aprobado por otro monto NO confirma', !(await orden(id)));
    check('y alerta al admin', urgentes(await emailsNuevos()) === 1);
  });

  await caso('Payway caído', async () => {
    payway.caido = true;
    const fecha = nuevaFecha();
    const r = await api('POST', '/checkout/preferences', reserva(fecha));
    payway.caido = false;
    check('con Payway caído se avisa y no queda cupo tomado', r.status >= 500 && (await ocupado(fecha)) === 0, String(r.status));
  });

  await caso('reintegros Payway', async () => {
    const fecha = nuevaFecha();
    const id = (await api('POST', '/checkout/preferences', reserva(fecha))).data.order_public_id;
    const pago = payway.pagar(id);
    await sync(id);
    await emailsNuevos();
    const antes = await orden(id);
    let r = await api('POST', `/admin/orders/${id}/refund`, { amount_usd: 10 }, 'admin');
    let o = await orden(id);
    check('reintegro parcial: sigue pagada con el total reducido', r.status === 200 && o.status === 'paid' && Math.abs(o.usd - (antes.usd - 10)) < 0.01, `${r.status} ${JSON.stringify(r.json)}`);
    r = await api('POST', `/admin/orders/${id}/refund`, { amount_usd: 10 }, 'admin');
    check('un segundo parcial del mismo monto también se devuelve', r.status === 200 && payway.reintegros.get(pago)?.length === 2, `${r.status}, ${payway.reintegros.get(pago)?.length} reintegro(s)`);
    await api('POST', '/checkout/pw?ref=' + id);
    check('consultar Payway después de un parcial no da alerta falsa', urgentes(await emailsNuevos()) === 0);
    r = await api('POST', `/admin/orders/${id}/refund`, {}, 'admin');
    o = await orden(id);
    check('reintegro total: reintegrada y se devolvió todo', r.status === 200 && o.status === 'refunded' && payway.devuelto(pago) === payway.pagos.get(pago)!.amount, `${r.status} ${JSON.stringify(r.json)} devuelto ${payway.devuelto(pago)}`);
    check('el detalle no sigue diciendo "approved"', o.mp_payment_status === 'annulled', o.mp_payment_status);
    check('se libera el cupo', (await ocupado(fecha)) === 0);
    r = await api('POST', `/admin/orders/${id}/refund`, {}, 'admin');
    check('reintegrar de nuevo se rechaza', r.status === 409, String(r.status));
  });

  // ═════ Respaldo ═════
  titulo('Respaldo: falla Mercado Pago y se prueba con Payway');
  await medios(true, true);
  await caso('respaldo', async () => {
    const id = (await api('POST', '/checkout/preferences', reserva(nuevaFecha()))).data.order_public_id;
    await avisoMp(mp.pagar(id, 'rejected'));
    const r = await api('POST', `/checkout/orders/${id}/card-fallback`);
    check('tras el rechazo se ofrece Payway para la misma reserva', r.status === 200 && r.data.init_point.includes('payway'), `${r.status} ${JSON.stringify(r.json)}`);
    payway.pagar(id);
    await sync(id);
    const o = await orden(id);
    check('paga por Payway y queda anotado Payway', o?.status === 'paid' && o.card_provider === 'payway', JSON.stringify(o));
  });
  await caso('respaldo con pago en curso', async () => {
    const id = (await api('POST', '/checkout/preferences', reserva(nuevaFecha()))).data.order_public_id;
    mp.pagar(id, 'in_process');
    const r = await api('POST', `/checkout/orders/${id}/card-fallback`);
    check('con un pago en revisión no se ofrece otro cobro', r.status === 409 && !payway.operacionDe(id), String(r.status));
  });
  await caso('respaldo y paga por MP', async () => {
    const c = nuevaFecha();
    const id = (await api('POST', '/checkout/preferences', reserva(c))).data.order_public_id;
    await avisoMp(mp.pagar(id, 'rejected'));
    await api('POST', `/checkout/orders/${id}/card-fallback`);
    const pago = mp.pagar(id);
    await avisoMp(pago);
    check('si vuelve y paga por Mercado Pago, queda anotado Mercado Pago', (await orden(id))?.card_provider === 'mercadopago');
    await emailsNuevos();
    payway.pagar(id);
    await syncLivePaywayLinks();
    check('si además paga el link de Payway: alerta de doble cobro', urgentes(await emailsNuevos()) === 1);
    for (let i = 0; i < 3; i++) await syncLivePaywayLinks();
    const repetidos = (await eventos(id)).filter((e) => e === 'webhook_ignored_pago_duplicado').length;
    check('las consultas siguientes no repiten la línea en el historial ni la alerta', repetidos === 1 && urgentes(await emailsNuevos()) === 0, `${repetidos} líneas`);
    const r = await api('POST', `/admin/orders/${id}/refund`, {}, 'admin');
    check('el reintegro se pide a quien cobró la reserva', r.status === 200 && mp.devuelto(pago) > 0, `${r.status} ${JSON.stringify(r.json)}`);
  });
  await medios(true, false);

  // ═════ PIX ═════
  titulo('PIX');
  const avisoPix = (uuid: string) => api('POST', '/checkout/nautt-webhook?token=token-del-banco', { event: 'order.updated', data: { uuid } });
  await caso('PIX público', async () => {
    const fecha = nuevaFecha();
    const r = await api('POST', '/checkout/pix', reserva(fecha));
    check('genera el QR y guarda el cupo', r.status === 200 && !!r.data.pix_qrcode && (await ocupado(fecha)) === 2, `${r.status} ${JSON.stringify(r.json)}`);
    nautt.pagar(r.data.nautt_order_uuid);
    await avisoPix(r.data.nautt_order_uuid);
    const o = await orden(r.data.order_public_id);
    check('el aviso confirma la reserva PIX', o?.status === 'paid' && o.payment_method === 'pix', JSON.stringify(o));
    const ref = await api('POST', `/admin/orders/${r.data.order_public_id}/refund`, {}, 'admin');
    check('el reintegro automático de PIX se rechaza con explicación', ref.status === 400 && /Nautt/.test(ref.json.error), String(ref.status));
  });
  await caso('PIX sin autenticar', async () => {
    const r = await api('POST', '/checkout/nautt-webhook', { data: { uuid: randomUUID() } });
    check('un aviso PIX sin token se rechaza', r.status === 401, String(r.status));
  });

  // ═════ Portal del recomendador y panel ═════
  titulo('Ventas del portal y del panel (link de pago)');
  const ventaPortal = (fecha: string, metodo: string) => api('POST', '/seller/me/checkout',
    { option_id: opcion.id, service_date: fecha, adults: 2, children: 0, customer: cliente, payment_method: metodo }, 'vendedor');
  await caso('venta con tarjeta del portal', async () => {
    const fecha = nuevaFecha();
    const r = await ventaPortal(fecha, 'mercadopago');
    check('crea la venta pendiente con su cupo', r.status === 200 && (await ocupado(fecha)) === 2, `${r.status} ${JSON.stringify(r.json)}`);
    const id = r.data.order_public_id;
    const link = mp.preferencias.at(-1)!;
    check('el link vence en 3 h, como la reserva', !!link.vence && Math.abs(Date.parse(link.vence) - Date.now() - 3 * 3_600_000) < 120_000, String(link.vence));
    await avisoMp(mp.pagar(id, 'rejected'));
    check('un rechazo la deja pendiente y con cupo', (await orden(id)).status === 'pending' && (await ocupado(fecha)) === 2);
    await avisoMp(mp.pagar(id));
    check('el reintento aprobado la confirma', (await orden(id)).status === 'paid');
  });
  await caso('link caducado', async () => {
    const fecha = nuevaFecha();
    const id = (await ventaPortal(fecha, 'mercadopago')).data.order_public_id;
    await pool.query(`UPDATE orders SET created_at = NOW() - INTERVAL '4 hours' WHERE public_id = $1`, [id]);
    await expireStaleMpOrders();
    check('sin pago a las 3 h caduca y libera el cupo', (await orden(id)).status === 'expired' && (await ocupado(fecha)) === 0);
    await emailsNuevos();
    await avisoMp(mp.pagar(id));
    check('si el pago entra igual: no se reabre sola y alerta', (await orden(id)).status === 'expired' && urgentes(await emailsNuevos()) === 1);
  });
  await caso('PIX del portal', async () => {
    const id = (await ventaPortal(nuevaFecha(), 'pix')).data.order_public_id;
    await pool.query(`UPDATE orders SET pix_expires_at = NOW() - INTERVAL '1 minute' WHERE public_id = $1`, [id]);
    const r = await api('POST', `/checkout/orders/${id}/pix-refresh`);
    check('el cliente puede generar un QR nuevo cuando vence', r.status === 200 && !!r.data?.pix_qrcode, `${r.status} ${JSON.stringify(r.json)}`);
    nautt.pagar(nautt.de(id)!);
    await avisoPix(nautt.de(id)!);
    check('pagar el QR nuevo confirma la venta', (await orden(id)).status === 'paid');
  });
  await caso('proveedor caído en el portal', async () => {
    const fecha = nuevaFecha();
    mp.caido = true;
    const r = await ventaPortal(fecha, 'mercadopago');
    mp.caido = false;
    check('si no se puede generar el link, no queda cupo tomado', r.status === 502 && (await ocupado(fecha)) === 0, String(r.status));
  });
  await caso('portal con Payway', async () => {
    await medios(false, true);
    const r = await ventaPortal(nuevaFecha(), 'mercadopago');
    check('con Mercado Pago apagado, el portal cobra por Payway', r.status === 200, `${r.status} ${JSON.stringify(r.json)}`);
    payway.pagar(r.data.order_public_id);
    await syncLivePaywayLinks();
    const o = await orden(r.data.order_public_id);
    check('y el barrido la confirma', o.status === 'paid' && o.card_provider === 'payway', JSON.stringify(o));
    await medios(true, false);
  });
  await caso('venta del panel', async () => {
    const r = await api('POST', '/admin/orders', { seller_id: vendedor.id, option_id: opcion.id, service_date: nuevaFecha(), adults: 2, children: 0, customer: cliente, payment_method: 'mercadopago' }, 'admin');
    check('el admin genera una venta con link', r.status === 201, `${r.status} ${JSON.stringify(r.json)}`);
    const id = r.data.order_public_id;
    const st = await api('PATCH', `/admin/orders/${id}/status`, { status: 'cancelled' }, 'admin');
    check('puede cancelarla si no se pagó', st.status === 200, `${st.status} ${JSON.stringify(st.json)}`);
    await emailsNuevos();
    await avisoMp(mp.pagar(id));
    check('pagar un link cancelado alerta al admin', urgentes(await emailsNuevos()) === 1);
  });

  // ═════ Después de pagar ═════
  titulo('Reintegros, cambios y devoluciones externas');
  await caso('reintegro total MP', async () => {
    const c = await compraPagada();
    const r = await api('POST', `/admin/orders/${c.id}/refund`, {}, 'admin');
    check('reintegra y marca reintegrada', r.status === 200 && (await orden(c.id)).status === 'refunded' && mp.devuelto(c.pago) > 0, `${r.status} ${JSON.stringify(r.json)}`);
    check('libera el cupo y quita el voucher', (await ocupado(c.fecha)) === 0 && (await api('GET', `/checkout/orders/${c.id}/voucher.pdf`)).status === 409);
    await emailsNuevos();
    await avisoMp(c.pago);
    check('el aviso del propio reintegro no dispara alerta', urgentes(await emailsNuevos()) === 0);
  });
  await caso('doble clic en reintegrar', async () => {
    const c = await compraPagada();
    const antes = mp.reintegros.length;
    await Promise.all([api('POST', `/admin/orders/${c.id}/refund`, {}, 'admin'), api('POST', `/admin/orders/${c.id}/refund`, {}, 'admin')]);
    check('dos clics a la vez devuelven una sola vez', mp.reintegros.length === antes + 1, String(mp.reintegros.length - antes));
  });
  await caso('pagada no se cancela', async () => {
    const c = await compraPagada();
    const r = await api('PATCH', `/admin/orders/${c.id}/status`, { status: 'cancelled' }, 'admin');
    check('una pagada online no se cancela sin reintegrar', r.status === 409 && (await orden(c.id)).status === 'paid', String(r.status));
  });
  await caso('contracargo', async () => {
    const c = await compraPagada();
    mp.cambiar(c.pago, 'charged_back');
    await avisoMp(c.pago);
    check('un contracargo anula la reserva y alerta', (await orden(c.id)).status === 'refunded' && urgentes(await emailsNuevos()) === 1);
  });
  await caso('reducción', async () => {
    const c = await compraPagada();
    const antes = await orden(c.id);
    const r = await api('POST', `/admin/orders/${c.id}/modify`, { adults: 1, children: 0, transfer_qty: 0, infants: 0 }, 'admin');
    const o = await orden(c.id);
    check('quitar un pasajero devuelve la diferencia y libera su lugar', r.status === 200 && o.adults === 1 && Math.abs(o.usd - antes.usd / 2) < 0.01 && (await ocupado(c.fecha)) === 1, `${r.status} ${JSON.stringify(r.json)}`);
    check('la comisión baja con el mismo %', Math.abs(o.comision - o.usd * o.pct / 100) < 0.02, `${o.comision}`);
  });
  await caso('ampliación', async () => {
    const c = await compraPagada();
    const antes = await orden(c.id);
    const r = await api('POST', `/admin/orders/${c.id}/add-mp`, { adults: 3, children: 0 }, 'admin');
    check('sumar un pasajero genera un link y reserva el lugar', r.status === 200 && (await ocupado(c.fecha)) === 3, `${r.status} ${JSON.stringify(r.json)}`);
    const addon = r.data.addon_public_id;
    const bloqueada = await api('POST', `/admin/orders/${c.id}/modify`, { adults: 1, children: 0, transfer_qty: 0, infants: 0 }, 'admin');
    check('con una ampliación pendiente no se puede modificar', bloqueada.status === 409, String(bloqueada.status));
    const pago = mp.pagar(addon);
    await avisoMp(pago);
    await avisoMp(pago);
    const o = await orden(c.id);
    check('al pagarla suma el pasajero una sola vez', o.adults === 3 && Math.abs(o.usd - antes.usd * 1.5) < 0.01, `${o.adults} pax, USD ${o.usd}`);
    const antesReint = mp.reintegros.length;
    const t = await api('POST', `/admin/orders/${c.id}/refund`, {}, 'admin');
    check('el reintegro total devuelve el pago original y el de la ampliación', t.status === 200 && mp.reintegros.length === antesReint + 2, `${t.status} ${mp.reintegros.length - antesReint}`);
  });

  // ═════ Efectivo ═════
  titulo('Efectivo');
  await caso('efectivo', async () => {
    const fecha = nuevaFecha();
    const id = (await ventaPortal(fecha, 'cash')).data.order_public_id;
    check('queda pendiente con su cupo', (await orden(id)).status === 'pending' && (await ocupado(fecha)) === 2);
    const r = await api('POST', `/seller/me/orders/${id}/collect`, { currency: 'ARS' }, 'vendedor');
    check('el recomendador confirma el cobro', r.status === 200 && (await orden(id)).status === 'paid', `${r.status} ${JSON.stringify(r.json)}`);
  });
  await caso('efectivo sin cobrar', async () => {
    const fecha = nuevaFecha();
    const id = (await ventaPortal(fecha, 'cash')).data.order_public_id;
    await pool.query(`UPDATE orders SET created_at = NOW() - INTERVAL '25 hours' WHERE public_id = $1`, [id]);
    await expireStaleCashOrders();
    check('a las 24 h sin cobrar caduca y libera el cupo', (await orden(id)).status === 'expired' && (await ocupado(fecha)) === 0);
  });

  titulo('Seguridad de la prueba');
  check('nada intentó salir de la computadora (salvo el dólar oficial)', bloqueados.every((b) => /dolarapi/.test(b)), bloqueados.join(' | '));
} catch (e) {
  check('el banco terminó sin errores', false, (e as Error).stack ?? String(e));
} finally {
  await dormir(800);
  const ids = (await pool.query(`SELECT id FROM orders WHERE ref_code = $1`, [CODIGO])).rows.map((r) => r.id);
  const borrar = (sql: string, p: unknown[]) => pool.query(sql, p).catch((e) => decir('  (limpieza)', e.message));
  for (const t of ['order_addons', 'payment_events', 'order_attributions', 'order_items']) await borrar(`DELETE FROM ${t} WHERE order_id = ANY($1)`, [ids]);
  await borrar(`DELETE FROM orders WHERE id = ANY($1)`, [ids]);
  await borrar(`DELETE FROM checkout_holds WHERE payload->>'ref_code' = $1`, [CODIGO]);
  await borrar(`DELETE FROM payment_events WHERE order_id IS NULL AND created_at >= $1`, [inicio]);
  await borrar(`DELETE FROM seller_notifications WHERE seller_id = $1`, [vendedor.id]);
  for (const f of fechasConAjuste) await borrar(`DELETE FROM option_availability WHERE option_id = $1 AND date = $2::date`, [opcion.id, f]);
  await borrar(`DELETE FROM sellers WHERE id = $1`, [vendedor.id]);
  // Borrar un recomendador retira su código (migración 079): los escenarios usan códigos fijos, así que lo liberan al limpiar.
  await borrar(`DELETE FROM retired_seller_codes`, []);
  await borrar(`DELETE FROM admin_users WHERE id = ANY($1)`, [[idSuper, idOper]]);
  await borrar(`DELETE FROM auth.users WHERE id = $1`, [idVend]);
  if (llaveMedios) await borrar(`UPDATE settings SET value = $1::jsonb WHERE key = 'payment_methods'`, [JSON.stringify(llaveMedios)]);
  else await borrar(`DELETE FROM settings WHERE key = 'payment_methods'`, []);
  if (horizontePrevio !== undefined) await borrar(`UPDATE settings SET value = $1::jsonb WHERE key = 'booking_horizon_months'`, [JSON.stringify(horizontePrevio)]);
  else await borrar(`DELETE FROM settings WHERE key = 'booking_horizon_months'`, []);
  if (existsSync(dirEmails)) for (const f of readdirSync(dirEmails)) if (!emailsPrevios.has(f)) unlinkSync(join(dirEmails, f));

  if (process.env.BANCO_REGISTRO) decir(registro.filter((l) => /error|CRITICAL|failed/i.test(l)).slice(-25).join('\n'));
  if (fallas.length) decir(`\nFallas:\n- ${fallas.join('\n- ')}`);
  decir(`\n${ok} OK, ${mal} fallas · datos de prueba borrados`);
  await pool.end();
  process.exit(mal ? 1 : 0);
}
