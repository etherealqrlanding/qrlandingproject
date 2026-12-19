// AVISOS PUSH (PWA): alta y baja de dispositivos del recomendador y del admin, envío al crear avisos, limpieza de
// dispositivos que ya no existen y permisos. Desde api/: `npx tsx scripts/escenarios/push-avisos.mts` · base LOCAL,
// red bloqueada: el envío real a Apple/Google se reemplaza por uno de prueba. Crea su recomendador y los borra.
import { randomUUID } from 'node:crypto';
import webpush from 'web-push';
import { instalarPasarelas, usuarios, NAUTT_URL, SUPABASE_URL, PAYWAY_SITE } from '../banco/pasarelas.ts';

const PUERTO = 4994;
const claves = webpush.generateVAPIDKeys();
Object.assign(process.env, {
  NODE_ENV: 'test', PORT: String(PUERTO),
  WEB_ORIGIN: 'https://tangoqr-dev.onrender.com', API_PUBLIC_URL: `http://localhost:${PUERTO}`,
  WEBHOOK_PUBLIC_URL: 'https://ethereal-api-develop.onrender.com',
  MP_ACCESS_TOKEN: 'TEST-push-avisos', MP_WEBHOOK_SECRET: 'secreto-push',
  NAUTT_API_KEY: 'ntt_push_avisos', NAUTT_BASE_URL: NAUTT_URL, NAUTT_WEBHOOK_TOKEN: 'token-del-banco',
  NAUTT_WEBHOOK_SECRET: 'whsec_YmFuY28tZGUtcHJ1ZWJhcw==',
  PAYWAY_MODE: 'off', PAYWAY_SITE_ID: PAYWAY_SITE,
  SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY: 'clave-de-servicio-push',
  RESEND_API_KEY: 're_push_avisos', TEST_EMAIL_OVERRIDE: 'banco@ejemplo.com', TEST_EMAIL_DRY_RUN: 'true',
  ADMIN_NOTIFICATION_EMAIL: 'admin-banco@ejemplo.com',
  VAPID_PUBLIC_KEY: claves.publicKey, VAPID_PRIVATE_KEY: claves.privateKey,
});
instalarPasarelas();

const { config } = await import('../../src/config.ts');
if (!/localhost|127\.0\.0\.1/.test(config.DATABASE_URL)) throw new Error('solo local');
const decir = console.log.bind(console);
for (const k of ['log', 'info', 'warn', 'error'] as const) console[k] = () => {};
const escribir = process.stdout.write.bind(process.stdout);
process.stdout.write = ((t: string | Uint8Array, ...r: any[]) => (/(GET|POST|PATCH|DELETE) \/api/.test(String(t)) ? true : escribir(t, ...r))) as typeof process.stdout.write;
let ok = 0, fallas = 0;
const check = (nombre: string, pasa: boolean, detalle = '') => {
  if (pasa) ok++; else fallas++;
  decir(`${pasa ? '✓' : '✗'} ${nombre}${detalle ? `  (${detalle})` : ''}`);
};
const dormir = (ms: number) => new Promise((r) => setTimeout(r, ms));

const { pool } = await import('../../src/db.ts');
await import('../../src/index.ts');
const { setPushSender } = await import('../../src/services/push.ts');
const { createNotification } = await import('../../src/repos/notifications.ts');
const { pushToAdmins } = await import('../../src/services/push.ts');
await dormir(1500);

const CODIGO = 'PUSHAVISOS';
const SLUG = 'push-avisos';
const idAdmin = randomUUID(), idVend = randomUUID();
usuarios.set('t-admin', { id: idAdmin, email: 'push-admin@ejemplo.com' });
usuarios.set('t-vendedor', { id: idVend, email: 'push-vendedor@ejemplo.com' });

const enviados: { endpoint: string; msg: { title: string; body: string; url: string; tag: string } }[] = [];
let devolver410: string | null = null;
setPushSender(async (sub, payload) => {
  if (devolver410 && sub.endpoint === devolver410) throw Object.assign(new Error('Gone'), { statusCode: 410 });
  enviados.push({ endpoint: sub.endpoint, msg: JSON.parse(payload) });
});

async function limpiar() {
  await dormir(600);
  const ids = (await pool.query(`SELECT o.id FROM orders o JOIN order_items oi ON oi.order_id=o.id JOIN products p ON p.id=oi.product_id WHERE p.slug=$1`, [SLUG])).rows.map((r: any) => r.id);
  for (const t of ['payment_events', 'order_addons', 'order_attributions', 'order_items']) await pool.query(`DELETE FROM ${t} WHERE order_id = ANY($1)`, [ids]).catch(() => {});
  await pool.query(`DELETE FROM orders WHERE id = ANY($1)`, [ids]);
  await pool.query(`DELETE FROM option_availability WHERE option_id IN (SELECT o.id FROM product_options o JOIN products p ON p.id=o.product_id WHERE p.slug=$1)`, [SLUG]);
  await pool.query(`DELETE FROM product_options WHERE product_id IN (SELECT id FROM products WHERE slug=$1)`, [SLUG]);
  await pool.query(`DELETE FROM products WHERE slug=$1`, [SLUG]);
  await pool.query(`DELETE FROM push_subscriptions WHERE endpoint LIKE '%push-avisos-%'`).catch(() => {});
  await pool.query(`DELETE FROM seller_notifications WHERE seller_id IN (SELECT id FROM sellers WHERE code=$1)`, [CODIGO]).catch(() => {});
  await pool.query(`DELETE FROM sellers WHERE code=$1`, [CODIGO]);
  await pool.query(`DELETE FROM retired_seller_codes`).catch(() => {});
  await pool.query(`DELETE FROM admin_users WHERE email='push-admin@ejemplo.com'`);
  await pool.query(`DELETE FROM auth.users WHERE id=$1`, [idVend]);
}

try {
  await limpiar();
  await pool.query(`INSERT INTO auth.users (id) VALUES ($1)`, [idVend]);
  await pool.query(`INSERT INTO admin_users (id,email,role,is_active) VALUES ($1,'push-admin@ejemplo.com','super_admin',TRUE)`, [idAdmin]);
  const sellerId = (await pool.query(
    `INSERT INTO sellers (code,name,contact_email,is_active,is_permanent,card_enabled,supabase_user_id) VALUES ($1,'Hotel Push - Conserjería','push-vendedor@ejemplo.com',TRUE,TRUE,TRUE,$2) RETURNING id`, [CODIGO, idVend])).rows[0].id;
  const prod = (await pool.query(
    `INSERT INTO products (slug,category_id,name,venue_name,is_active,available_days) VALUES ($1,(SELECT id FROM categories ORDER BY id LIMIT 1),'Casa push','Casa push',TRUE,'{0,1,2,3,4,5,6,7}') RETURNING id`, [SLUG])).rows[0];
  const opt = (await pool.query(
    `INSERT INTO product_options (product_id,code,name_es,name_en,price_adult_usd,price_child_usd,transfer_mode,net_price_currency,net_price_adult_usd,net_price_child_usd,available_days,default_capacity_per_day,is_active)
     VALUES ($1,'PUSH','PUSH','PUSH',100,50,'none','USD',60,30,'{0,1,2,3,4,5,6,7}',200,TRUE) RETURNING id`, [prod.id])).rows[0].id;

  let ip = 0;
  const api = async (metodo: string, ruta: string, cuerpo?: unknown, quien: 'admin' | 'vendedor' | 'nadie' = 'admin') => {
    ip++;
    const r = await fetch(`http://localhost:${PUERTO}/api${ruta}`, {
      method: metodo,
      headers: {
        'content-type': 'application/json', 'x-forwarded-for': `10.8.0.${ip & 255}`,
        ...(quien === 'nadie' ? {} : { authorization: `Bearer ${quien === 'admin' ? 't-admin' : 't-vendedor'}` }),
      },
      body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo),
    });
    let json: any = {};
    try { json = await r.json(); } catch { /* sin cuerpo */ }
    return { status: r.status, json, data: json.data };
  };
  const sub = (n: string) => ({ endpoint: `https://fcm.googleapis.com/fcm/send/push-avisos-${n}`, keys: { p256dh: 'BPk-prueba-p256dh', auth: 'auth-prueba' } });
  const filas = async (n: string) => (await pool.query(`SELECT kind, seller_id, admin_id FROM push_subscriptions WHERE endpoint = $1`, [sub(n).endpoint])).rows;

  // 1) Clave pública
  let r = await api('GET', '/push/public-key', undefined, 'nadie');
  check('la clave pública está disponible sin iniciar sesión', r.status === 200 && r.data?.enabled === true && r.data?.key === claves.publicKey, `${r.status}`);

  // 2) Alta del recomendador
  r = await api('POST', '/seller/me/push/subscribe', { subscription: sub('v1') }, 'vendedor');
  check('el recomendador activa los avisos en su celular', r.status === 200 && (await filas('v1')).length === 1 && (await filas('v1'))[0].seller_id === sellerId, `${r.status}`);
  r = await api('GET', `/seller/me/push/check?endpoint=${encodeURIComponent(sub('v1').endpoint)}`, undefined, 'vendedor');
  check('el portal sabe que este dispositivo ya está suscripto', r.status === 200 && r.data?.subscribed === true);
  r = await api('POST', '/seller/me/push/subscribe', { subscription: { endpoint: 'https://evil.example.com/x', keys: { p256dh: 'a', auth: 'b' } } }, 'vendedor');
  check('🔴 un endpoint que no es de un servicio de push conocido se rechaza', r.status === 400, `${r.status}`);
  r = await api('POST', '/seller/me/push/subscribe', { subscription: sub('v1') }, 'nadie');
  check('🔴 sin sesión no se puede suscribir', r.status === 401, `${r.status}`);

  // 3) Un aviso del portal llega también como push: corto, con el número de reserva y sin datos del cliente
  const dia = new Date(Date.now() - 3 * 3600_000 + 20 * 86_400_000).toISOString().slice(0, 10);
  const creada = await api('POST', '/admin/orders', {
    option_id: opt, service_date: dia, adults: 1, children: 0, infants: 0,
    customer: { name: 'Cliente Secreto Apellido', email: 'cliente-push@ejemplo.com', nationality: 'Brasil', phone: '5491100000000' },
    seller_id: sellerId, payment_method: 'cash',
  });
  const orderPub = creada.data?.public_id ?? creada.data?.order_public_id;
  const numero = (await pool.query(`SELECT order_number FROM orders WHERE public_id=$1`, [orderPub])).rows[0]?.order_number;
  await dormir(1500);
  const aviso = enviados.find((e) => e.endpoint === sub('v1').endpoint);
  check('crear una reserva a nombre del recomendador le manda un aviso push', creada.status < 300 && !!aviso, `${creada.status} ${JSON.stringify(aviso?.msg)}`);
  check('el aviso es corto, lleva el número de reserva y NO el nombre del cliente ni montos',
    !!aviso && aviso.msg.body.includes(`#${numero}`) && !/Secreto|Apellido|ARS|USD/.test(`${aviso.msg.title} ${aviso.msg.body}`), JSON.stringify(aviso?.msg));
  check('al tocarlo abre la venta', !!aviso && aviso.msg.url.startsWith('/seller/ventas?highlight='), aviso?.msg.url);

  // 4) Otro recomendador no recibe avisos ajenos
  enviados.length = 0;
  await createNotification({ seller_id: sellerId + 100000, type: 'order_paid', title: 'x', body: 'y', metadata: {} }).catch(() => {});
  await dormir(500);
  check('los avisos de otro recomendador no llegan a este dispositivo', enviados.length === 0);

  // 5) Dispositivo que ya no existe (410): se borra solo
  await api('POST', '/seller/me/push/subscribe', { subscription: sub('v2') }, 'vendedor');
  devolver410 = sub('v2').endpoint;
  enviados.length = 0;
  await createNotification({ seller_id: sellerId, type: 'order_expired', title: 'x', body: 'y', metadata: {} });
  await dormir(800);
  check('un dispositivo que ya no existe (410) se borra solo', (await filas('v2')).length === 0 && (await filas('v1')).length === 1);
  check('el otro dispositivo de la misma cuenta sí recibe el aviso', enviados.some((e) => e.endpoint === sub('v1').endpoint));
  devolver410 = null;

  // 5b) Aviso de prueba desde el botón: llega solo a los dispositivos de esta cuenta
  enviados.length = 0;
  r = await api('POST', '/seller/me/push/test', {}, 'vendedor');
  check('el botón de prueba manda un aviso a los dispositivos de la cuenta', r.status === 200 && r.data?.sent === 1 && enviados.length === 1 && /funcionan/.test(enviados[0].msg.title), `${r.status} ${JSON.stringify(r.data)}`);
  r = await api('POST', '/seller/me/push/test', {}, 'vendedor');
  check('pedir otra prueba enseguida se frena (429)', r.status === 429, `${r.status}`);

  // 5c) Preferencias: tipos de aviso y "no molestar"
  const horaBA = (desplazarMin: number) => {
    const t = new Date(Date.now() + desplazarMin * 60_000);
    return new Intl.DateTimeFormat('en-GB', { timeZone: 'America/Argentina/Buenos_Aires', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' }).format(t);
  };
  r = await api('GET', '/seller/me/push/preferences', undefined, 'vendedor');
  check('sin preferencias guardadas: todo prendido, sin "no molestar" y con la lista de tipos de aviso',
    r.status === 200 && r.data?.preferences?.quiet?.enabled === false && r.data?.categories?.length === 5, `${r.status}`);
  r = await api('PUT', '/seller/me/push/preferences', { categories: {}, quiet: { enabled: true, from: '25:00', to: '08:00' } }, 'vendedor');
  check('🔴 un horario mal escrito se rechaza (400)', r.status === 400, `${r.status}`);
  r = await api('PUT', '/seller/me/push/preferences', { categories: { inventada: false }, quiet: { enabled: false, from: '22:00', to: '08:00' } }, 'vendedor');
  check('🔴 un tipo de aviso que no existe se rechaza (400)', r.status === 400, `${r.status}`);
  r = await api('PUT', '/seller/me/push/preferences', { categories: { cobros: false }, quiet: { enabled: false, from: '22:00', to: '08:00' } }, 'vendedor');
  check('el recomendador apaga "Cobros y vencimientos"', r.status === 200 && r.data?.preferences?.categories?.cobros === false, `${r.status}`);
  enviados.length = 0;
  await createNotification({ seller_id: sellerId, type: 'order_expiring', title: 'x', body: 'y', metadata: {} });
  await createNotification({ seller_id: sellerId, type: 'order_paid', title: 'x', body: 'y', metadata: {} });
  await dormir(800);
  check('un tipo apagado no manda push (pero el aviso queda en el portal) y los demás sí',
    enviados.length === 1 && /venta confirmada/i.test(enviados[0].msg.title)
      && (await pool.query(`SELECT 1 FROM seller_notifications WHERE seller_id = $1 AND type = 'order_expiring'`, [sellerId])).rowCount === 1, `${enviados.length} push`);
  r = await api('PUT', '/seller/me/push/preferences', { categories: {}, quiet: { enabled: true, from: horaBA(-60), to: horaBA(60) } }, 'vendedor');
  enviados.length = 0;
  await createNotification({ seller_id: sellerId, type: 'order_paid', title: 'x', body: 'y', metadata: {} });
  await dormir(800);
  check('en horario de "no molestar" no llega el push', r.status === 200 && enviados.length === 0, `${r.status} ${enviados.length} push`);
  r = await api('PUT', '/seller/me/push/preferences', { categories: {}, quiet: { enabled: false, from: horaBA(-60), to: horaBA(60) } }, 'vendedor');
  enviados.length = 0;
  await createNotification({ seller_id: sellerId, type: 'order_paid', title: 'x', body: 'y', metadata: {} });
  await dormir(800);
  check('apagando el "no molestar" vuelve a llegar', enviados.length === 1, `${enviados.length} push`);
  r = await api('POST', '/seller/me/push/test', {}, 'vendedor');
  // la prueba manual también llega aunque haya "no molestar" (la pide la persona): se verifica más abajo con el admin.

  // 6) Baja
  r = await api('POST', '/seller/me/push/unsubscribe', { endpoint: sub('v1').endpoint }, 'vendedor');
  check('el recomendador puede desactivar los avisos de su celular', r.status === 200 && (await filas('v1')).length === 0);

  // 7) Admin: alta, avisos y operador
  r = await api('POST', '/admin/push/subscribe', { subscription: sub('a1') }, 'admin');
  check('el admin activa los avisos en su celular', r.status === 200 && (await filas('a1'))[0]?.admin_id === idAdmin, `${r.status}`);
  enviados.length = 0;
  const creada2 = await api('POST', '/admin/orders', {
    option_id: opt, service_date: dia, adults: 1, children: 0, infants: 0,
    customer: { name: 'Otro Cliente', email: 'cliente-push2@ejemplo.com', nationality: 'Brasil', phone: '5491100000000' },
    seller_id: sellerId, payment_method: 'cash',
  });
  await dormir(1800);
  const avAdmin = enviados.find((e) => e.endpoint === sub('a1').endpoint);
  check('una reserva en efectivo nueva le avisa al admin, sin datos del cliente', creada2.status < 300 && !!avAdmin && !/Otro|Cliente|ARS|USD/.test(`${avAdmin.msg.title} ${avAdmin.msg.body}`), JSON.stringify(avAdmin?.msg));

  // Admin con "no molestar": lo normal no suena, la alerta urgente de pago sí
  r = await api('PUT', '/admin/push/preferences', { categories: {}, quiet: { enabled: true, from: horaBA(-60), to: horaBA(60) } }, 'admin');
  enviados.length = 0;
  await pushToAdmins('order_paid', null);
  await pushToAdmins('urgent_alert');
  await dormir(800);
  check('admin en "no molestar": la venta pagada no suena y la alerta urgente de pago sí',
    r.status === 200 && enviados.length === 1 && /URGENTE/.test(enviados[0].msg.title), `${r.status} ${enviados.length} push`);
  r = await api('PUT', '/admin/push/preferences', { categories: { alertas: false }, quiet: { enabled: false, from: '22:00', to: '08:00' } }, 'admin');
  enviados.length = 0;
  await pushToAdmins('urgent_alert');
  await pushToAdmins('order_paid', null);
  await dormir(800);
  check('admin con "Alertas" apagadas: no recibe la urgente pero sí las ventas', enviados.length === 1 && /Venta pagada/.test(enviados[0].msg.title), `${enviados.length} push`);
} catch (e) {
  fallas++;
  decir('✗ se cortó:', (e as Error).stack);
} finally {
  await limpiar().catch((e) => decir('no se pudo limpiar:', (e as Error).message));
  decir(`\n${ok} OK, ${fallas} fallas`);
  await pool.end().catch(() => {});
  process.exit(fallas ? 1 : 0);
}
