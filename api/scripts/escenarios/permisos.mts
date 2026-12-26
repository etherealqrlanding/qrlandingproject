// PERMISOS (2026-12-26): cada ruta del panel y del portal probada con el usuario equivocado (sin sesión, recomendador en el
// panel, admin en el portal, Operador, cuentas desactivadas) y un recomendador intentando todo sobre las ventas de otro. Las
// rutas se leen del código: una ruta nueva queda cubierta sola.
//
// Desde api/: `npx tsx scripts/escenarios/permisos.mts` · base LOCAL, pasarelas imitadas, red bloqueada. Crea y borra sus datos.
import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync, existsSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';

import { instalarPasarelas, usuarios, NAUTT_URL, SUPABASE_URL, PAYWAY_SITE } from '../banco/pasarelas.ts';
const PUERTO = 4985;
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
process.stdout.write = ((t: string | Uint8Array, ...r: any[]) => (/(GET|POST|PATCH|PUT|DELETE) \/api/.test(String(t)) ? true : escribir(t, ...r))) as typeof process.stdout.write;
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
await dormir(1500);


// ── Las rutas salen del código: una ruta nueva queda cubierta sola.
type Ruta = { area: 'admin' | 'seller'; metodo: string; ruta: string };
function rutasDe(area: 'admin' | 'seller'): Ruta[] {
  const dir = join(process.cwd(), 'src/routes', area), montaje = new Map<string, string>([[area === 'admin' ? 'adminRouter' : 'sellerRouter', '']]);
  const textos = [...readdirSync(dir).map((f) => readFileSync(join(dir, f), 'utf8')), readFileSync(join(process.cwd(), 'src/routes/push.ts'), 'utf8')];
  for (const t of textos) for (const m of t.matchAll(/Router\.use\('([^']+)',.*?(\w+Router)\)/g)) montaje.set(m[2], m[1]);
  const out: Ruta[] = [];
  for (const t of textos) for (const m of t.matchAll(/^(\w+Router)\.(get|post|put|patch|delete)\('([^']+)'/gm)) if (montaje.has(m[1])) out.push({ area, metodo: m[2].toUpperCase(), ruta: (montaje.get(m[1])! + m[3]).replace(/\/$/, '') });
  // Los avisos al celular comparten un armador (`router.post(...)` en push.ts) para el panel y el portal.
  const base = area === 'admin' ? montaje.get('adminPushRouter') : montaje.get('sellerPushRouter');
  for (const m of textos.at(-1)!.matchAll(/\b(?:r|router)\.(get|post|put|patch|delete)\('([^']+)'/g)) out.push({ area, metodo: m[1].toUpperCase(), ruta: base + m[2] });
  return out;
}
const CERO = '00000000-0000-4000-8000-000000000000';
const concreta = (r: string) => r.replace(/:(publicId|addonPublicId|token|ticketId)/g, CERO).replace(/:date/g, '2027-01-01').replace(/:sellerKind/g, 'recepcion').replace(/\/conversations\/:id/, '/conversations/' + CERO).replace(/:\w+/g, '999999999');
const PUBLICAS = /forgot-password$|reset-pin\/:token$|auth\//;

const COD = ['PERMAA', 'PERMBB', 'PERMCC', 'PERMDD', 'PERMEE'], SLUG = 'permisos-prueba';
const gente: Record<string, { id: string; email: string }> = {};
for (const n of ['super', 'admin', 'operador', 'admin-inactivo', 'a', 'b', 'c', 'd', 'inactivo', 'nadie']) { gente[n] = { id: randomUUID(), email: `permisos-${n}@ejemplo.com` }; usuarios.set('t-' + n, gente[n]); }
const q = async (sql: string, a: unknown[] = []) => (await pool.query(sql, a)).rows as any[];
let ip = 0;
const api = async (metodo: string, ruta: string, cuerpo?: unknown, quien: string | null = 'super') => {
  ip++;
  const r = await fetch(`http://localhost:${PUERTO}/api${ruta}`, {
    method: metodo, signal: AbortSignal.timeout(15_000),
    headers: { 'content-type': 'application/json', 'cf-connecting-ip': `100.${64 + ((ip >> 16) & 63)}.${(ip >> 8) & 255}.${ip & 255}`, ...(quien ? { authorization: 'Bearer t-' + quien } : {}) },
    body: metodo === 'GET' || cuerpo === undefined ? undefined : JSON.stringify(cuerpo),
  });
  const texto = await r.text();
  let json: any = {};
  try { json = JSON.parse(texto); } catch { /* no es json */ }
  return { status: r.status, json, data: json.data, texto };
};

async function limpiar() {
  await dormir(800);
  const ids = (await q('SELECT oi.order_id id FROM order_items oi JOIN products p ON p.id=oi.product_id WHERE p.slug=$1', [SLUG])).map((r) => r.id);
  for (const t of ['payment_events', 'order_attribution_requests', 'order_addons', 'order_attributions', 'order_items']) await q('DELETE FROM ' + t + ' WHERE order_id = ANY($1)', [ids]).catch(() => {});
  await q('DELETE FROM orders WHERE id = ANY($1)', [ids]);
  await q('DELETE FROM product_options WHERE product_id IN (SELECT id FROM products WHERE slug=$1)', [SLUG]);
  await q('DELETE FROM products WHERE slug=$1', [SLUG]);
  await q('DELETE FROM sellers WHERE code = ANY($1)', [COD]);
  await q('DELETE FROM retired_seller_codes WHERE code = ANY($1)', [COD]).catch(() => {});
  await q("DELETE FROM admin_users WHERE email LIKE 'permisos-%@ejemplo.com'");
  await q('DELETE FROM auth.users WHERE id = ANY($1)', [Object.values(gente).map((g) => g.id)]);
}

try {
  await limpiar();
  for (const [n, rol, activo] of [['super', 'super_admin', true], ['admin', 'admin', true], ['operador', 'operator', true], ['admin-inactivo', 'super_admin', false]] as const)
    await q('INSERT INTO admin_users (id,email,role,is_active) VALUES ($1,$2,$3,$4)', [gente[n].id, gente[n].email, rol, activo]);
  const { hashPin } = await import('../../src/services/pin.ts');
  const pin = await hashPin('1111'), sid: Record<string, number> = {};
  for (const [i, n, activo, todo] of [[0, 'a', true, 'todo'], [1, 'b', true, 'todo'], [2, 'c', true, 'tarjeta'], [3, 'd', true, 'efectivo'], [4, 'inactivo', false, 'todo']] as const) {
    await q('INSERT INTO auth.users (id) VALUES ($1)', [gente[n].id]);
    sid[n] = (await q('INSERT INTO sellers (code,name,contact_email,is_active,is_permanent,card_enabled,team_enabled,team_pin_required,admin_pin_hash,supabase_user_id) VALUES ($1,$2,$3,$4,$5,$6,$7,FALSE,$8,$9) RETURNING id', [COD[i], 'Permisos ' + n, gente[n].email, activo, todo !== 'tarjeta', todo !== 'efectivo', todo === 'todo', pin, gente[n].id]))[0].id;
  }
  const miembro: Record<string, number> = {};
  for (const n of ['a', 'b']) miembro[n] = (await q("INSERT INTO seller_members (seller_id,name,pin_hash,email) VALUES ($1,'Persona',$2,$3) RETURNING id", [sid[n], pin, 'persona-' + n + '@ejemplo.com']))[0].id;
  const prod = (await q("INSERT INTO products (slug,category_id,name,venue_name,is_active,available_days) VALUES ($1,(SELECT id FROM categories ORDER BY id LIMIT 1),'Casa permisos','Casa permisos',TRUE,'{0,1,2,3,4,5,6,7}') RETURNING id", [SLUG]))[0].id;
  const T = (await q("INSERT INTO product_options (product_id,code,name_es,name_en,price_adult_usd,price_child_usd,transfer_mode,transfer_price_usd,net_price_currency,net_price_adult_usd,net_price_child_usd,available_days,default_capacity_per_day,is_active) VALUES ($1,'P','P','P',100,50,'optional',10,'USD',60,30,'{0,1,2,3,4,5,6,7}',200,TRUE) RETURNING id", [prod]))[0].id;
  const dia = new Date(Date.now() - 3 * 3600_000 + 20 * 86_400_000).toISOString().slice(0, 10), otroDia = new Date(Date.now() - 3 * 3600_000 + 22 * 86_400_000).toISOString().slice(0, 10);
  const cliente = { name: 'Cliente Secreto', email: 'cliente-secreto@ejemplo.com', nationality: 'Brasil', phone: '5491100000000' };
  const reserva = (metodo: string, extra: object = {}) => ({ option_id: T, service_date: dia, adults: 2, children: 1, infants: 0, customer: cliente, payment_method: metodo, ...extra });

  // 1 · Puerta de entrada, ruta por ruta.
  const admin = rutasDe('admin'), seller = rutasDe('seller');
  check('se encontraron las rutas del panel y del portal', admin.length > 100 && seller.length > 45, admin.length + ' y ' + seller.length);
  const puerta = async (nombre: string, rutas: Ruta[], quien: string | null, espera: (r: Ruta, s: number) => boolean) => {
    const mal: string[] = [];
    for (let i = 0; i < rutas.length; i += 6) await Promise.all(rutas.slice(i, i + 6).map(async (r) => {
      const s = await api(r.metodo, '/' + r.area + concreta(r.ruta), {}, quien).then((x) => x.status, (e) => (e.name === 'TimeoutError' ? 599 : 598));
      if (!espera(r, s)) mal.push(r.metodo + ' /' + r.area + r.ruta + ' → ' + s);
    }));
    check(nombre + ' (' + rutas.length + ' rutas)', mal.length === 0, mal.join(' · '));
  };
  const cerradas = [...admin, ...seller].filter((r) => !PUBLICAS.test(r.ruta)), deAdmin = cerradas.filter((r) => r.area === 'admin'), dePortal = cerradas.filter((r) => r.area === 'seller');
  const rechaza = (_: Ruta, s: number) => s === 401 || s === 403;
  await puerta('sin sesión no se entra a nada', cerradas, null, rechaza);
  await puerta('una sesión inventada tampoco', cerradas, 'inventado', rechaza);
  await puerta('un usuario sin cuenta en la plataforma tampoco', cerradas, 'nadie', rechaza);
  await puerta('un recomendador no entra al panel', deAdmin, 'a', rechaza);
  await puerta('un admin no entra al portal con su sesión', dePortal, 'super', rechaza);
  await puerta('un admin desactivado no entra', deAdmin, 'admin-inactivo', rechaza);
  await puerta('un recomendador desactivado no entra', dePortal, 'inactivo', rechaza);
  const PERMITIDAS = /^PATCH \/orders\/:publicId\/status$|^POST \/orders\/(:publicId\/(collect-cash|sync-mp|archive)|bulk-archive|archive\/restore)$|^POST \/push\/(subscribe|unsubscribe|test)$|^PUT \/push\/preferences$/;
  const escribe = deAdmin.filter((r) => r.metodo !== 'GET');
  await puerta('el Operador no puede cambiar nada fuera de su lista', escribe.filter((r) => !PERMITIDAS.test(r.metodo + ' ' + r.ruta)), 'operador', (_, s) => s === 403);
  await puerta('el Operador sí puede lo de su lista', escribe.filter((r) => PERMITIDAS.test(r.metodo + ' ' + r.ruta)), 'operador', (_, s) => s !== 403 && s !== 401 && (s < 500 || s === 503));
  const soloSuper = deAdmin.filter((r) => /^\/admins|admin-pin$|reset-pin$/.test(r.ruta));
  await puerta('administrar admins y blanquear PINs es solo del super admin', soloSuper, 'admin', (_, s) => s === 403);
  await puerta('ni el Operador ve la lista de admins ni el asistente', deAdmin.filter((r) => /^\/admins|^\/assistant/.test(r.ruta)), 'operador', (_, s) => s === 403);

  // 2 · Datos de A: una reserva de cada tipo, con ampliación, equipo, aviso y reclamo.
  const crear = async (metodo: string, extra: object = {}, n = 'a') => { const r = await api('POST', '/seller/me/checkout', reserva(metodo, extra), n); const id = r.data?.public_id ?? r.data?.order_public_id; if (!id) decir('  (alta)', metodo, r.status, r.texto.slice(0, 300)); return id as string; };
  const { HOTELS } = await import('../../src/services/hotelsList.ts');
  const hotel = HOTELS[0][0] as string, tr = { transfer_qty: 3, transfer_hotel: hotel };
  const pendiente = await crear('cash', tr), cobrada = await crear('cash', tr), tarjeta = await crear('mercadopago'), archivada = await crear('cash');
  await api('POST', '/seller/me/orders/' + cobrada + '/collect', { currency: 'ARS' }, 'a');
  await api('POST', '/seller/me/orders/' + archivada + '/cancel', { reason: 'prueba' }, 'a');
  await api('POST', '/seller/me/orders/' + archivada + '/archive', {}, 'a');
  const amp = await api('POST', '/seller/me/orders/' + cobrada + '/increase-cash', { adults: 3, children: 1 }, 'a');
  const ampliacion = (await q('SELECT d.public_id p FROM order_addons d JOIN orders o ON o.id=d.order_id WHERE o.public_id=$1', [cobrada]))[0]?.p as string;
  check('datos de prueba armados', !!(pendiente && cobrada && tarjeta && archivada && ampliacion), amp.status + ' ' + amp.texto.slice(0, 120));
  await dormir(700);
  const aviso = (await q("INSERT INTO seller_notifications (seller_id,type,title,body) VALUES ($1,'prueba','Privado','Privado') RETURNING id", [sid.a]))[0].id;
  const idTarjeta = (await q('SELECT id FROM orders WHERE public_id=$1', [tarjeta]))[0].id;
  await q('UPDATE order_attributions SET seller_member_id=NULL WHERE order_id=$1', [idTarjeta]);
  const reclamo = (await q('INSERT INTO order_attribution_requests (order_id,seller_member_id) VALUES ($1,$2) RETURNING id', [idTarjeta, miembro.a]))[0].id;
  const foto = async () => JSON.stringify([
    await q('SELECT o.*, x.*, i.* FROM orders o JOIN order_attributions x ON x.order_id=o.id JOIN order_items i ON i.order_id=o.id WHERE x.seller_id=$1 ORDER BY o.id', [sid.a]),
    await q('SELECT d.* FROM order_addons d JOIN order_attributions x ON x.order_id=d.order_id WHERE x.seller_id=$1 ORDER BY d.id', [sid.a]),
    await q('SELECT * FROM seller_members WHERE seller_id=$1', [sid.a]), await q('SELECT * FROM seller_notifications WHERE seller_id=$1 ORDER BY id', [sid.a]),
    await q('SELECT * FROM order_attribution_requests WHERE order_id=$1', [idTarjeta]),
    await q('SELECT name,contact_email,is_active,is_permanent,card_enabled,team_enabled,team_pin_required,admin_pin_hash,admin_pin_email FROM sellers WHERE id=$1', [sid.a]),
  ]);

  // 3 · B intenta todo sobre lo de A, con datos válidos.
  const firma = { seller_member_id: miembro.b, seller_member_pin: '1111', admin_pin: '1111' };
  const cuerpos: Record<string, object> = {
    collect: { currency: 'ARS', collect_addons: true, ...firma }, attribution: { seller_member_id: miembro.b, admin_pin: '1111' }, 'attribution-request': firma,
    'increase-cash': { adults: 4, children: 1, ...firma }, 'transfer-hotel': { hotel, ...firma }, 'reduce-cash': { adults: 1, children: 0, transfer_qty: 0, ...firma },
    'add-mp': { adults: 4, children: 1 }, cancel: { reason: 'ajena', ...firma }, reschedule: { new_date: otroDia, ...firma }, restore: {}, archive: {},
  };
  const antes = await foto(), mal: string[] = [];
  let intentos = 0;
  const probar = async (metodo: string, ruta: string, cuerpo?: object) => { intentos++; const r = await api(metodo, '/seller' + ruta, cuerpo, 'b'); if ((r.status < 400 && !(metodo === 'GET' && r.texto === '{"data":[]}')) || r.status >= 500) mal.push(metodo + ' ' + ruta.replace(/[0-9a-f-]{36}/, '…') + ' → ' + r.status + ' ' + r.texto.slice(0, 80)); };
  const deReserva = dePortal.filter((r) => r.ruta.startsWith('/me/orders/:publicId/'));
  const sinCuerpo = deReserva.filter((r) => r.metodo !== 'GET' && !cuerpos[r.ruta.split('/').pop()!]).map((r) => r.ruta);
  check('toda acción sobre una reserva está cubierta por la prueba', sinCuerpo.length === 0, sinCuerpo.join(', '));
  for (const id of [pendiente, cobrada, tarjeta, archivada]) for (const r of deReserva) await probar(r.metodo, r.ruta.replace(':publicId', id), cuerpos[r.ruta.split('/').pop()!]);
  await probar('POST', '/me/addons/' + ampliacion + '/collect', firma); await probar('POST', '/me/addons/' + ampliacion + '/cancel', firma);
  await probar('PATCH', '/me/members/' + miembro.a, { name: 'Robada', pin: '9999', admin_pin: '1111' });
  await probar('POST', '/me/members/' + miembro.a + '/forgot-pin', { email: 'persona-a@ejemplo.com' });
  await probar('PATCH', '/me/attribution-requests/' + reclamo, { decision: 'approve', admin_pin: '1111' });
  await probar('POST', '/me/verify-member-pin', { seller_member_id: miembro.a, seller_member_pin: '1111' });
  // Borrar lo que no es propio puede responder "listo": lo que importa es que no borre nada (lo dice la foto).
  await api('DELETE', '/seller/me/members/' + miembro.a, { admin_pin: '1111' }, 'b'); await api('DELETE', '/seller/me/notifications/' + aviso, undefined, 'b'); await api('PATCH', '/seller/me/notifications/read-all', {}, 'b');
  await dormir(500);
  check('un recomendador no puede tocar ni leer nada de otro (' + intentos + ' intentos)', mal.length === 0, mal.join(' · '));
  check('y no cambió ni un dato del otro', antes === (await foto()));
  const propia = await crear('cash', {}, 'b');
  const m1 = await api('POST', '/seller/me/orders/' + propia + '/collect', { currency: 'ARS', seller_member_id: miembro.a, seller_member_pin: '1111' }, 'b');
  const m2 = await api('POST', '/seller/me/checkout', reserva('cash', { seller_member_id: miembro.a, seller_member_pin: '1111' }), 'b');
  const m3 = await api('PATCH', '/seller/me/orders/' + propia + '/attribution', { seller_member_id: miembro.a, admin_pin: '1111' }, 'b');
  const cruzadas = await q('SELECT 1 FROM order_attributions WHERE seller_id=$1 AND seller_member_id=$2', [sid.b, miembro.a]);
  check('ni firmar una venta con una persona de otro equipo', cruzadas.length === 0, [m1.status, m2.status, m3.status].join('/'));
  const fugas: string[] = [];
  for (const r of dePortal.filter((x) => x.metodo === 'GET' && !x.ruta.includes(':') && !/stream|\/qr$/.test(x.ruta))) { const t = (await api('GET', '/seller' + r.ruta + (r.ruta.endsWith('account/orders') ? '?concept=incentivo' : ''), undefined, 'b')).texto; for (const x of [pendiente, cobrada, tarjeta, archivada, 'Cliente Secreto', 'persona-a@']) if (t.includes(x) && !(x === 'Cliente Secreto' && t.includes(propia))) fugas.push(r.ruta + ' muestra ' + x); }
  check('los listados de un recomendador no muestran nada de otro', fugas.length === 0, fugas.join(' · '));

  // 4 · Funciones que la cuenta no tiene habilitadas.
  const sin = [await api('POST', '/seller/me/checkout', reserva('cash'), 'c'), await api('POST', '/seller/me/checkout', reserva('mercadopago'), 'd'), await api('POST', '/seller/me/checkout', reserva('pix'), 'd'), await api('GET', '/seller/me/members', undefined, 'c')];
  check('sin permiso no carga efectivo, tarjeta ni PIX, ni abre Mi equipo', sin.every((r) => r.status === 403 || r.status === 400), sin.map((r) => r.status).join('/'));
  check('y no quedó ninguna reserva creada', (await q('SELECT 1 FROM order_attributions WHERE seller_id = ANY($1)', [[sid.c, sid.d]])).length === 0);
  const pub = await api('POST', '/checkout/cash', { ...reserva('cash'), ref_code: COD[2], terms_accepted: true }, null);
  check('la web pública no toma efectivo con un recomendador sin ese permiso', pub.status >= 400 && pub.status < 500 && !/Invalid input/.test(pub.texto) && (await q('SELECT 1 FROM order_attributions WHERE seller_id=$1', [sid.c])).length === 0, pub.status + ' ' + pub.texto.slice(0, 100));

  // 5 · Operador: lo que se puede escribir pero no con cualquier dato.
  const opA = await api('PATCH', '/admin/orders/' + cobrada + '/status', { status: 'cancelled', note: 'motivo largo', confirm_settled: true, without_refund: true }, 'operador');
  check('el Operador no puede cerrar una venta sin reintegro ni una ya saldada', opA.status === 403, String(opA.status));

  // 6 · Secretos en las respuestas y acceso con el número de reserva.
  const secretos: string[] = [], nro = (await q('SELECT order_number n FROM orders WHERE public_id=$1', [cobrada]))[0].n;
  const claves = /"(\w*(?:pin_hash|password|secret|token|api_key|private)\w*)"\s*:\s*(?!null|false|true|"")/i;
  const lecturas: [string, string, string | null][] = [
    ...deAdmin.filter((r) => r.metodo === 'GET' && !/stream|assistant|download|\/qr$/.test(r.ruta)).map((r) => ['super', '/admin' + concreta(r.ruta.replace(':productId', String(prod)).replace(':optionId', String(T)).replace(':publicId', cobrada).replace(/^\/sellers\/:id/, '/sellers/' + sid.a).replace(/^\/products\/:id/, '/products/' + prod)), 'super'] as [string, string, string]),
    ...dePortal.filter((r) => r.metodo === 'GET' && !/stream|\/qr$/.test(r.ruta)).map((r) => ['a', '/seller' + concreta(r.ruta.replace(':publicId', cobrada)), 'a'] as [string, string, string]),
    ['publico', '/checkout/orders/' + cobrada, null], ['publico', '/checkout/orders/' + cobrada + '/verify', null], ['publico', '/checkout/seller-info?ref=' + COD[0], null], ['publico', '/products', null],
  ];
  for (const [, ruta, quien] of lecturas) { const r = await api('GET', ruta, undefined, quien); const m = claves.exec(r.texto); if (m) secretos.push(ruta.replace(/[0-9a-f-]{36}/, '…') + ' devuelve ' + m[1]); if (r.status >= 500) secretos.push(ruta + ' → ' + r.status); }
  check('ninguna respuesta trae PINs, claves ni tokens (' + lecturas.length + ' lecturas)', secretos.length === 0, secretos.join(' · '));
  const porNumero: string[] = [];
  for (const r of ['', '/verify', '/voucher.pdf']) for (const v of [nro, '%23' + nro]) { const x = await api('GET', '/checkout/orders/' + v + r, undefined, null); if (x.status < 400 && !/"valid":false/.test(x.texto)) porNumero.push(v + r + ' → ' + x.status); }
  check('con el número de reserva no se abre nada', porNumero.length === 0, porNumero.join(' · '));
} catch (e) {
  fallas++;
  decir('✗ se cortó:', (e as Error).stack ?? e);
} finally {
  await limpiar().catch((e) => { fallas++; decir('✗ no se pudo limpiar:', e.message); });
  for (const f of emails()) if (!previos.has(f)) unlinkSync(join(dirEmails, f));
  decir('\n' + ok + ' OK, ' + fallas + ' fallas');
  process.exit(fallas ? 1 : 0);
}
