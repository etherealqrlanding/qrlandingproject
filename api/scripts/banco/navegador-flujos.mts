// Recorrido en NAVEGADOR de reservas y modificaciones (traslado, hotel, menores, infantes, fechas):
// como turista, recomendador y admin. TODO es imitado: no usa NINGUNA credencial real ni de prueba,
// la base es la local, la API no puede salir a internet y el navegador tampoco. No cobra nada.
//
// Desde api/: `npx tsx scripts/banco/navegador-flujos.mts` (capturas en BANCO_CAPTURAS o en /tmp).
import { readFileSync, existsSync, mkdirSync, rmSync, readdirSync, unlinkSync } from 'node:fs';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { homedir, tmpdir } from 'node:os';
import { join, resolve, extname } from 'node:path';
import { instalarPasarelas, mp, usuarios, bloqueados, SUPABASE_URL, NAUTT_URL } from './pasarelas.ts';

const RAIZ = resolve(import.meta.dirname, '..', '..', '..');
const SITIO = 'https://tangoqr.example.com'; // dirección ficticia: solo este navegador la conoce
const PUERTO = 4996;
const LOGIN = SUPABASE_URL.replace('http:', 'https:');
const CAPTURAS = process.env.BANCO_CAPTURAS ?? join(tmpdir(), 'tangoqr-flujos');

Object.assign(process.env, {
  NODE_ENV: 'test', PORT: String(PUERTO), WEB_ORIGIN: SITIO, API_PUBLIC_URL: SITIO, WEBHOOK_PUBLIC_URL: SITIO,
  MP_ACCESS_TOKEN: 'TEST-banco-de-pruebas', MP_WEBHOOK_SECRET: 'secreto-del-banco-de-pruebas',
  NAUTT_API_KEY: 'ntt_banco_de_pruebas', NAUTT_BASE_URL: NAUTT_URL, NAUTT_WEBHOOK_TOKEN: 'token-del-banco',
  PAYWAY_MODE: 'off', PAYWAY_PUBLIC_KEY: 'publica-falsa-000', PAYWAY_PRIVATE_KEY: 'privada-falsa-000', PAYWAY_SITE_ID: '11111111',
  SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY: 'clave-de-servicio-del-banco-de-pruebas',
  RESEND_API_KEY: 're_banco_de_pruebas', TEST_EMAIL_OVERRIDE: 'banco@ejemplo.com', TEST_EMAIL_DRY_RUN: 'true',
  ADMIN_NOTIFICATION_EMAIL: 'admin-banco@ejemplo.com',
});
instalarPasarelas(); // sin excepciones: ninguna salida a internet

const { config } = await import('../../src/config.ts');
if (!/localhost|127\.0\.0\.1/.test(config.DATABASE_URL)) throw new Error('solo local');
if (!config.MP_ACCESS_TOKEN.startsWith('TEST-') || config.PAYWAY_MODE !== 'off') throw new Error('credenciales reales: no corre');

// El asistente IA queda apagado aunque la compu tenga su clave: este banco no habla con ningún servicio.
Object.assign(config, { ANTHROPIC_API_KEY: undefined });

const decir = console.log.bind(console);
const registro: string[] = [];
for (const k of ['log', 'info', 'warn', 'error'] as const) console[k] = (...a: unknown[]) => { registro.push(a.map(String).join(' ')); };

rmSync(CAPTURAS, { recursive: true, force: true });
mkdirSync(CAPTURAS, { recursive: true });
const dist = join(tmpdir(), 'tangoqr-web-flujos');
decir('Compilando la web…');
execFileSync('npx', ['vite', 'build', '--outDir', dist, '--emptyOutDir', '--logLevel', 'error'], {
  cwd: join(RAIZ, 'apps', 'web'), stdio: 'pipe', shell: process.platform === 'win32', // en Windows npx es un .cmd
  env: { ...(process.platform === 'win32' ? process.env : {}), PATH: process.env.PATH!, HOME: homedir(), VITE_API_URL: SITIO, VITE_SUPABASE_URL: LOGIN, VITE_SUPABASE_ANON_KEY: 'clave-publica-del-banco' },
});

const express = (await import('express')).default as any;
const iniciar = express.application.init;
express.application.init = function (this: any) { iniciar.call(this); this.set('trust proxy', 1); };
const { pool } = await import('../../src/db.ts');
const dirEmails = join(process.cwd(), 'tmp-test-emails');
const emailsPrevios = new Set(existsSync(dirEmails) ? readdirSync(dirEmails) : []);
await import('../../src/index.ts');
const settings = await import('../../src/services/settings.ts');
const { chromium } = createRequire(join(RAIZ, 'e2e', 'package.json'))('playwright-core');
const dormir = (ms: number) => new Promise((r) => setTimeout(r, ms));
await dormir(1200);

// Los hoteles salen de la base, como en la app (los edita el admin): la lista del código es solo la semilla.
const hotelDe = async (zona: string) => (await pool.query(`SELECT name, address FROM hotels WHERE active AND zone = $1 ORDER BY name LIMIT 1`, [zona])).rows[0];
const PALERMO: string = (await hotelDe('Palermo')).name;
const hotelCentro = await hotelDe('Centro');
const CENTRO_LABEL = `${hotelCentro.name} – ${hotelCentro.address}`;
const CENTRO: string = hotelCentro.name;

// ─── Datos de prueba ─────────────────────────────────────
const CODIGO = 'FLUJOSNAV';
const idAdmin = randomUUID(), idVend = randomUUID();
const guardados = new Map((await pool.query(`SELECT key, value FROM settings WHERE key IN ('payment_methods','same_day_booking_cutoff','exchange_rate_usd_ars')`)).rows.map((r) => [r.key, r.value]));
const horizonte = await settings.getBookingHorizonMonths();
const ventana = await settings.getModifyWindow();

async function limpiar() {
  const ids = (await pool.query(`SELECT oi.order_id AS id FROM order_items oi JOIN products p ON p.id = oi.product_id WHERE p.slug LIKE 'flujos-%'`)).rows.map((r) => r.id);
  await dormir(600);
  for (const t of ['payment_events', 'order_addons', 'order_attributions', 'order_items', 'seller_notifications']) {
    await pool.query(`DELETE FROM ${t} WHERE order_id = ANY($1)`, [ids]).catch(() => {});
  }
  await pool.query(`DELETE FROM orders WHERE id = ANY($1)`, [ids]);
  await pool.query(`DELETE FROM checkout_holds WHERE option_id IN (SELECT o.id FROM product_options o JOIN products p ON p.id=o.product_id WHERE p.slug LIKE 'flujos-%')`).catch(() => {});
  await pool.query(`DELETE FROM product_options WHERE product_id IN (SELECT id FROM products WHERE slug LIKE 'flujos-%')`);
  await pool.query(`DELETE FROM products WHERE slug LIKE 'flujos-%'`);
  await pool.query(`DELETE FROM seller_notifications WHERE seller_id IN (SELECT id FROM sellers WHERE code = $1)`, [CODIGO]).catch(() => {});
  await pool.query(`DELETE FROM sellers WHERE code = $1`, [CODIGO]);
  // Desde la 079 el código de un recomendador borrado queda retirado (QR permanente): el de prueba se libera
  // para poder recrearlo en la próxima corrida. Solo en la base local, solo este código.
  await pool.query(`DELETE FROM retired_seller_codes WHERE code = $1`, [CODIGO]).catch(() => {});
  await pool.query(`DELETE FROM admin_users WHERE email IN ('admin-flujos@ejemplo.com','operador-flujos@ejemplo.com')`);
}
await limpiar();
await settings.setBookingHorizonMonths(6);
await settings.setModifyWindow(null);
await pool.query(`DELETE FROM settings WHERE key = 'same_day_booking_cutoff'`);
await pool.query(`INSERT INTO settings (key, value) VALUES ('payment_methods', '{"mercadopago":true,"payway":false,"pix":true}') ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`);
await pool.query(`INSERT INTO auth.users (id) VALUES ($1)`, [idVend]);
await pool.query(`INSERT INTO admin_users (id, email, role, is_active) VALUES ($1,'admin-flujos@ejemplo.com','super_admin',TRUE)`, [idAdmin]);
await pool.query(`INSERT INTO sellers (code, name, contact_email, is_active, is_permanent, card_enabled, supabase_user_id)
  VALUES ($1,'Vendedor de prueba','vendedor-flujos@ejemplo.com',TRUE,TRUE,TRUE,$2)`, [CODIGO, idVend]);

async function casa(slug: string, modo: 'optional' | 'included') {
  const p = (await pool.query(
    `INSERT INTO products (slug, category_id, name, venue_name, is_active, available_days)
     VALUES ($1, (SELECT id FROM categories ORDER BY id LIMIT 1), $2, $2, TRUE, '{1,2,3,4,5,6,7}') RETURNING id`,
    [slug, `Casa de prueba ${slug === 'flujos-varios' ? 'varios' : modo === 'optional' ? 'opcional' : 'incluido'}`])).rows[0];
  const o = (await pool.query(
    `INSERT INTO product_options (product_id, code, name_es, name_en, price_adult_usd, price_child_usd, transfer_mode, transfer_price_usd, transfer_price_usd_palermo,
       net_price_currency, net_price_adult_usd, net_price_child_usd, net_transfer_price_usd, net_transfer_price_usd_palermo, available_days, default_capacity_per_day, is_active)
     VALUES ($1,'UNICO','Cena de prueba','Test dinner',100,50,$2,$3,$4,'USD',60,30,8,12,'{1,2,3,4,5,6,7}',200,TRUE) RETURNING id`,
    [p.id, modo, modo === 'optional' ? 10 : 0, modo === 'optional' ? 15 : null])).rows[0];
  return o.id as number;
}
const opcional = await casa('flujos-opcional', 'optional');
await casa('flujos-incluido', 'included');
// Casa con cuatro servicios, para el acordeón (las otras dos tienen uno solo, que arranca abierto).
const varios = await casa('flujos-varios', 'optional');
for (const [i, nombre] of ['Servicio dos', 'Servicio tres', 'Servicio cuatro'].entries()) {
  await pool.query(
    `INSERT INTO product_options (product_id, code, name_es, name_en, price_adult_usd, price_child_usd, transfer_mode, available_days, default_capacity_per_day, is_active, includes_es)
     SELECT product_id, $2, $3, $3, $4, 40, 'none', available_days, 200, TRUE, ARRAY['Detalle de ' || $3::text] FROM product_options WHERE id = $1`,
    [varios, `VARIOS${i}`, nombre, 110 + i * 10]);
}
const idsVarios: number[] = (await pool.query('SELECT id FROM product_options WHERE product_id = (SELECT product_id FROM product_options WHERE id = $1) ORDER BY id', [varios])).rows.map((r: any) => Number(r.id));

// ─── Navegador (sin ventana y sin salida a internet) ─────
const TIPOS: Record<string, string> = { '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.json': 'application/json', '.woff2': 'font/woff2' };
const sesion = (id: string, email: string) => {
  const exp = Math.floor(Date.now() / 1000) + 3600;
  const b = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const token = `${b({ alg: 'HS256', typ: 'JWT' })}.${b({ sub: id, email, exp, role: 'authenticated', aud: 'authenticated' })}.banco`;
  usuarios.set(token, { id, email });
  return { access_token: token, token_type: 'bearer', expires_in: 3600, expires_at: exp, refresh_token: 'banco', user: { id, email, aud: 'authenticated', role: 'authenticated', app_metadata: {}, user_metadata: {}, created_at: new Date().toISOString() } };
};
let sinServidor = false; // para probar qué ve la gente cuando la API no responde
async function enrutar(route: any) {
  const req = route.request();
  const url = new URL(req.url());
  if (sinServidor && url.origin === SITIO && url.pathname.startsWith('/api/')) return route.abort('connectionrefused');
  if (url.origin === SITIO) {
    if (url.pathname.startsWith('/api/')) {
      if (url.pathname.includes('stream')) return route.fulfill({ status: 204 });
      const headers = { ...req.headers() };
      for (const h of ['host', 'content-length', 'accept-encoding']) delete headers[h];
      const r = await fetch(`http://localhost:${PUERTO}${url.pathname}${url.search}`, { method: req.method(), headers, body: req.postDataBuffer() ?? undefined, redirect: 'manual' });
      const h: Record<string, string> = {};
      r.headers.forEach((v, k) => { if (!['content-encoding', 'transfer-encoding', 'content-length'].includes(k)) h[k] = v; });
      return route.fulfill({ status: r.status, headers: h, body: Buffer.from(await r.arrayBuffer()) });
    }
    const archivo = join(dist, url.pathname);
    const sirve = extname(url.pathname) && existsSync(archivo) ? archivo : join(dist, 'index.html');
    return route.fulfill({ status: 200, contentType: TIPOS[extname(sirve)] ?? 'text/html; charset=utf-8', body: readFileSync(sirve) });
  }
  if (url.origin === new URL(LOGIN).origin) {
    const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    const quien = (email: string) => (email?.startsWith('admin') ? sesion(idAdmin, 'admin-flujos@ejemplo.com') : sesion(idVend, 'vendedor-flujos@ejemplo.com'));
    if (url.pathname.endsWith('/token')) return route.fulfill({ status: 200, headers: cors, contentType: 'application/json', body: JSON.stringify(quien(req.postDataJSON()?.email)) });
    const u = usuarios.get((req.headers().authorization ?? '').replace(/^Bearer /, ''));
    return route.fulfill({ status: u ? 200 : 204, headers: cors, contentType: 'application/json', body: u ? JSON.stringify({ ...u, aud: 'authenticated' }) : '' });
  }
  if (url.hostname === 'mp.banco.invalid') {
    const pref = mp.preferencias.find((p) => url.pathname.includes(p.id));
    if (url.searchParams.get('resultado') && pref) {
      mp.pagar(pref.ref, 'approved');
      return route.fulfill({ status: 200, contentType: 'text/html', body: `<script>location.href=${JSON.stringify(`${SITIO}/checkout/success?order=${pref.ref}`)}</script>` });
    }
    return route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: `<body style="font-family:sans-serif;text-align:center;padding:60px"><h2>PAGO IMITADO (no mueve dinero)</h2><p>ARS ${pref?.monto}</p><a href="?resultado=aprobar">Aprobar pago</a></body>` });
  }
  return route.abort(); // todo lo demás queda cortado
}

const navegador = await chromium.launch({ channel: 'chrome', headless: true });
let ok = 0, mal = 0, foto = 0;
const hallazgos: string[] = [];
const erroresPagina: string[] = [];
const check = (n: string, pasa: boolean, d = '') => { if (pasa) ok++; else { mal++; hallazgos.push(`${n} ${d}`); } decir(`${pasa ? '✓' : '✗'} ${n}${!pasa && d ? `  → ${d}` : ''}`); };
const captura = (page: any, nombre: string) => page.screenshot({ path: join(CAPTURAS, `${String(++foto).padStart(2, '0')}-${nombre}.png`), animations: 'disabled' }).catch(() => {});
const texto = async (page: any) => (await page.innerText('body')).replace(/\s+/g, ' ');

async function escenario(nombre: string, fn: (page: any) => Promise<void>, opts: { celular?: boolean; tactil?: boolean; tablet?: boolean; hora?: Date } = {}) {
  // SOLO=texto (o 'uno|otro') corre solo los escenarios cuyo nombre lo contiene (el recorrido completo tarda ~5 min).
  if (process.env.SOLO && !process.env.SOLO.toLowerCase().split('|').some((x) => nombre.toLowerCase().includes(x))) return;
  decir(`\n── ${nombre}`);
  const ctx = await navegador.newContext({ viewport: opts.celular ? { width: 390, height: 844 } : opts.tablet ? { width: 768, height: 1024 } : { width: 1280, height: 900 }, locale: 'es-AR', timezoneId: 'America/Argentina/Buenos_Aires', ...(opts.tactil ? { viewport: { width: 390, height: 664 }, hasTouch: true, isMobile: true } : {}) });
  await ctx.route('**/*', enrutar);
  const page = await ctx.newPage();
  if (opts.hora) await page.clock.setFixedTime(opts.hora);
  page.setDefaultTimeout(15_000);
  page.on('pageerror', (e: Error) => erroresPagina.push(e.message));
  try { await fn(page); }
  catch (e) {
    await captura(page, 'ERROR');
    check(`${nombre}: se pudo recorrer`, false, (e as Error).message.split('\n').slice(0, process.env.SOLO ? 40 : 4).join(' ').slice(0, process.env.SOLO ? 3000 : 300));
  } finally { await ctx.close(); }
}

const diaBA = (mas: number) => new Date(Date.now() - 3 * 3600_000 + mas * 86_400_000).toISOString().slice(0, 10);
const ordenPorCliente = async (nombre: string) => (await pool.query(
  `SELECT o.public_id, o.status::text AS status, o.total_usd::float AS total, o.refunded_amount_usd::float AS devuelto,
          oi.adults, oi.children, oi.infants, oi.transfer_qty AS qty, oi.transfer_hotel AS hotel, to_char(oi.service_date,'YYYY-MM-DD') AS fecha
     FROM orders o JOIN order_items oi ON oi.order_id = o.id WHERE o.customer_name = $1 ORDER BY o.id DESC LIMIT 1`, [nombre])).rows[0];

/** La fecha del servicio es obligatoria (13/12): se elige en la tarjeta del servicio elegido, el primer día habilitado. */
async function elegirFecha(page: any) {
  const card = page.locator('[id^=product-option-][data-selected=true]').first();
  await card.locator('[data-date-trigger]').click();
  // En el celular el calendario se abre centrado, fuera de la tarjeta: se busca en toda la página.
  await page.locator('[data-date-popover] button:not([disabled])').filter({ hasText: /^\d+$/ }).first().click();
  await page.waitForTimeout(300);
}
async function abrirCompra(page: any, slug: string) {
  await page.goto(`${SITIO}/shows/${slug}?ref=${CODIGO}`);
  await page.waitForLoadState('networkidle');
  // Cartel de bienvenida del recomendador: aparece con un instante de demora.
  const explorar = page.getByRole('button', { name: /Explorar experiencias/ });
  await explorar.waitFor({ state: 'visible', timeout: 8000 }).then(() => explorar.click()).catch(() => {});
  await elegirFecha(page);
  await page.getByRole('button', { name: 'Pagar con Tarjeta' }).first().click();
  return page.locator('form').filter({ has: page.locator('#checkout-terms') });
}
async function completarDatos(page: any, form: any, nombre: string) {
  await form.locator('input[type=text]').first().fill(nombre);
  await form.locator('input[type=tel]').fill('5491133334444');
  const mails = form.locator('input[type=email]');
  for (let i = 0; i < await mails.count(); i++) await mails.nth(i).fill('cliente-flujos@ejemplo.com');
  await form.locator('button[aria-haspopup="listbox"]').last().click();
  await page.getByRole('option', { name: 'Brasil' }).click();
  await form.locator('label:has(#checkout-terms)').click();
}
async function elegirHotel(page: any, ambito: any, nombre: string, ayuda = 'Nombre del hotel o barrio...') {
  // En el celular es un botón que abre la lista a pantalla completa, fuera del formulario.
  const abrirLista = ambito.getByRole('button', { name: ayuda });
  if (await abrirLista.count()) {
    await abrirLista.first().click();
    const hoja = page.getByRole('dialog').filter({ has: page.getByPlaceholder(ayuda) });
    await hoja.getByPlaceholder(ayuda).fill(nombre);
    await hoja.locator('button', { hasText: nombre }).last().click();
    return;
  }
  const buscador = ambito.getByPlaceholder(ayuda);
  await buscador.click();
  await buscador.fill(nombre);
  await page.locator('button', { hasText: nombre }).last().dispatchEvent('mousedown');
}
// Dos estructuras: etiqueta sobre el selector (modificar reserva) o filas de pasajeros con la etiqueta a
// la izquierda y el selector a la derecha (PaxRows, 07/12: carga de reservas y checkout).
const boton = (ambito: any, etiqueta: string, labels: string[]) => ambito.locator(labels.flatMap((l) => [
  `span:text-matches("^${etiqueta}") + div button[aria-label="${l}"]`,
  `div:has(> span:text-matches("^${etiqueta}")) + div button[aria-label="${l}"]`,
]).join(', ')).first();
const mas = (ambito: any, etiqueta: string) => boton(ambito, etiqueta, ['más', 'increment']);
const menos = (ambito: any, etiqueta: string) => boton(ambito, etiqueta, ['menos', 'decrement']);

async function entrar(page: any, quien: 'admin' | 'seller') {
  await page.goto(`${SITIO}/${quien}/login`);
  await page.fill('input[type=email]', quien === 'admin' ? 'admin-flujos@ejemplo.com' : 'vendedor-flujos@ejemplo.com');
  await page.fill('input[type=password]', 'cualquiera-en-la-prueba');
  await page.locator('form button[type=submit]').click();
  await page.waitForURL((u: URL) => !u.pathname.endsWith('/login'));
}

/** Crea una reserva en efectivo por la API del portal (para tener qué modificar). */
async function reservaPortal(nombre: string, extra: object = {}) {
  const s = sesion(idVend, 'vendedor-flujos@ejemplo.com');
  const r = await fetch(`http://localhost:${PUERTO}/api/seller/me/checkout`, {
    method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${s.access_token}`, 'x-forwarded-for': `10.5.0.${++foto % 250}` },
    body: JSON.stringify({
      option_id: opcional, service_date: diaBA(20), adults: 2, children: 0, infants: 1, payment_method: 'cash',
      customer: { name: nombre, email: 'cliente-flujos@ejemplo.com', nationality: 'Brasil' },
      transfer_qty: 2, transfer_hotel: CENTRO_LABEL, ...extra,
    }),
  });
  if (!r.ok) throw new Error(`alta ${r.status} ${await r.text()}`);
  return (await ordenPorCliente(nombre))!.public_id as string;
}

try {
  await escenario('Turista (celular): traslado opcional, hotel obligatorio, menor e infante, Palermo', async (page) => {
    const form = await abrirCompra(page, 'flujos-opcional');
    await completarDatos(page, form, 'Turista Palermo');
    await mas(form, 'Adultos').click(); // la página arranca con 1 adulto
    await mas(form, 'Menores').click();
    await mas(form, 'Infantes').click();
    await form.getByRole('button', { name: 'Sí', exact: true }).click();
    await form.locator('button[type=submit]').click();
    await page.waitForTimeout(800);
    check('sin hotel no deja pagar y lo explica', /Elegí el hotel donde te pasamos a buscar/.test(await texto(page)) && !page.url().includes('mp.banco'));
    await captura(page, 'turista-sin-hotel');
    await elegirHotel(page, form, PALERMO);
    await page.waitForTimeout(500);
    // 2 adultos (200) + 1 menor (50) + traslado Palermo para 3 y el infante (4 × 15 = 60)
    check('con hotel de Palermo la pantalla muestra USD 310', /USD 310(?!\d)/.test(await form.innerText()), (await form.innerText()).match(/Total[^≈]{0,40}/)?.[0]);
    check('al elegir el hotel, el aviso desaparece', !/Elegí el hotel donde te pasamos a buscar/.test(await form.innerText()));
    await captura(page, 'turista-total');
    await form.locator('button[type=submit]').click();
    await page.waitForURL(/mp\.banco\.invalid/);
    await page.getByText('Aprobar pago').click();
    await page.waitForURL(/checkout\/success/);
    await page.waitForTimeout(2500);
    await captura(page, 'turista-exito');
    const o = await ordenPorCliente('Turista Palermo');
    check('queda guardado lo mismo que vio: USD 310, 2+1+1, traslado 3, hotel de Palermo', o?.total === 310 && o.adults === 2 && o.children === 1 && o.infants === 1 && o.qty === 3 && o.hotel.startsWith(PALERMO), JSON.stringify(o));
  }, { celular: true });

  await escenario('Turista: traslado incluido, puede decir que no lo necesita', async (page) => {
    const form = await abrirCompra(page, 'flujos-incluido');
    await completarDatos(page, form, 'Turista Incluido');
    await form.locator('button[type=submit]').click();
    await page.waitForTimeout(800);
    check('con traslado incluido también pide el hotel', /Elegí el hotel/.test(await texto(page)) && !page.url().includes('mp.banco'));
    await form.getByRole('button', { name: 'No', exact: true }).click();
    await form.locator('button[type=submit]').click();
    await page.waitForURL(/mp\.banco\.invalid/);
    await page.getByText('Aprobar pago').click();
    await page.waitForURL(/checkout\/success/);
    await page.waitForTimeout(2000);
    const o = await ordenPorCliente('Turista Incluido');
    check('indicando "No" reserva sin traslado', o?.qty === 0 && o.adults === 1 && o.total === 100, JSON.stringify(o));
  });

  const noche = new Date(`${diaBA(0)}T22:30:00-03:00`);
  await escenario('A las 22:30 la web sigue tomando hoy como hoy', async (page) => {
    const form = await abrirCompra(page, 'flujos-opcional');
    await completarDatos(page, form, 'Turista Nocturno');
    const dia = Number(diaBA(0).slice(8));
    await captura(page, 'noche-formulario');
    await form.locator('button[type=submit]').click();
    await page.waitForURL(/mp\.banco\.invalid/);
    await page.getByText('Aprobar pago').click();
    await page.waitForURL(/checkout\/success/);
    await page.waitForTimeout(1500);
    const o = await ordenPorCliente('Turista Nocturno');
    check(`la fecha propuesta es hoy (día ${dia}), no mañana`, o?.fecha === diaBA(0), JSON.stringify(o));
  }, { hora: noche });

  const pasada = await reservaPortal('Cliente Ayer');
  await pool.query(`UPDATE order_items SET service_date = $2 WHERE order_id = (SELECT id FROM orders WHERE public_id = $1)`, [pasada, diaBA(-1)]);
  await reservaPortal('Cliente Sin Cobrar', { adults: 3, transfer_qty: 3 });

  await escenario('Recomendador: show pasado bloqueado, reducir sin cobrar, infante y cambio de zona', async (page) => {
    await entrar(page, 'seller');
    await page.goto(`${SITIO}/seller/ventas`);
    await page.waitForLoadState('networkidle');
    await page.locator('tr', { hasText: 'Cliente Ayer' }).first().click();
    await page.waitForTimeout(800);
    const modificar = page.getByRole('button', { name: /Modificar\s*Pasajeros/i }).filter({ visible: true }).first();
    const cancelar = page.getByRole('button', { name: /Cancelar\s*Anula la reserva/ }).filter({ visible: true }).first();
    check('en un show pasado, "Modificar" y "Cancelar" están deshabilitados', await modificar.isDisabled() && await cancelar.isDisabled());
    check('y explica que lo corrige el administrador', /El show ya pasó/.test(await texto(page)));
    await captura(page, 'portal-show-pasado');
    await page.locator('tr', { hasText: 'Cliente Ayer' }).first().click();

    await page.locator('tr', { hasText: 'Cliente Sin Cobrar' }).first().click();
    await page.waitForTimeout(800);
    const abrir = () => page.getByRole('button', { name: /Modificar\s*Pasajeros/i }).filter({ visible: true }).first().click();
    await abrir();
    const modal = page.locator('div.fixed').filter({ hasText: 'Infantes' }).last();
    await menos(modal, 'Infantes').click();
    check('quitar solo el infante habilita guardar', await page.getByRole('button', { name: 'Guardar cambios' }).isEnabled().catch(() => false));
    await menos(modal, 'Adultos').click();
    await page.waitForTimeout(300);
    check('reducir sin cobrar dice que no hay nada que devolver', /Todavía no está cobrada: no hay nada que devolver/.test(await texto(page)));
    await captura(page, 'portal-reducir-sin-cobrar');
    await page.getByRole('button', { name: 'Guardar cambios' }).click();
    await page.waitForTimeout(2500);
    const o = await ordenPorCliente('Cliente Sin Cobrar');
    check('se guarda la reducción sin anotar devolución', o.adults === 2 && o.infants === 0 && o.devuelto === 0 && o.total === 220, JSON.stringify(o));

    await page.reload(); await page.waitForLoadState('networkidle');
    await page.locator('tr', { hasText: 'Cliente Sin Cobrar' }).first().click();
    await abrir();
    await page.getByRole('button', { name: 'Cambiar hotel' }).click();
    await page.getByRole('button', { name: 'Cambiar', exact: true }).click();
    await elegirHotel(page, page, PALERMO);
    await page.waitForTimeout(400);
    check('al elegir un hotel de otra zona avisa la diferencia y no deja guardar', /traslado saldría USD 10 más/.test(await texto(page)) && await page.getByRole('button', { name: 'Guardar hotel' }).isDisabled());
    await captura(page, 'portal-cambio-zona');
  });

  await escenario('Admin: quitar un infante y cambiar de zona en una reserva cobrada', async (page) => {
    const id = await reservaPortal('Cliente Del Admin');
    await pool.query(`UPDATE orders SET status = 'paid', paid_at = NOW(), cash_collected_at = NOW() WHERE public_id = $1`, [id]);
    await entrar(page, 'admin');
    await page.goto(`${SITIO}/admin/orders/${id}`);
    await page.getByRole('button', { name: /Modificar pasajeros/ }).click();
    await page.getByRole('button', { name: 'Cambiar hotel' }).click();
    await page.getByRole('button', { name: 'Cambiar', exact: true }).click();
    await elegirHotel(page, page, PALERMO);
    await page.waitForTimeout(400);
    check('al admin le avisa la diferencia y ofrece "Cambiar igual"', /traslado saldría USD 15 más/.test(await texto(page)) && await page.getByRole('button', { name: 'Cambiar igual' }).isEnabled());
    await captura(page, 'admin-cambio-zona');
    await page.getByRole('button', { name: 'Cambiar igual' }).click();
    await page.waitForTimeout(2500);
    let o = await ordenPorCliente('Cliente Del Admin');
    check('cambia el hotel y no toca el importe', o.hotel.startsWith(PALERMO) && o.total === 230, JSON.stringify(o));

    await page.reload(); await page.waitForLoadState('networkidle');
    await page.getByRole('button', { name: /Modificar pasajeros/ }).click();
    const modal = page.locator('div.fixed').filter({ hasText: 'Infantes' }).last();
    await menos(modal, 'Infantes').click();
    await page.waitForTimeout(300);
    await captura(page, 'admin-quitar-infante');
    await page.getByRole('button', { name: /Guardar cambios|Reintegrar ARS/ }).click();
    await page.waitForTimeout(2500);
    o = await ordenPorCliente('Cliente Del Admin');
    check('quitar el infante devuelve su traslado', o.infants === 0 && o.total === 220 && o.devuelto === 10, JSON.stringify(o));
  });

  /** Completa el formulario de carga (portal y admin comparten BookingForm) y elige efectivo. */
  async function completarCarga(page: any, nombre: string) {
    await page.locator('#bf-name').fill(nombre);
    await page.locator('#bf-email').fill('cliente-flujos@ejemplo.com');
    await page.locator('#bf-email-confirm').fill('cliente-flujos@ejemplo.com');
    await page.locator('#bf-nationality button[aria-haspopup="listbox"], button#bf-nationality').first().click();
    await page.getByRole('option', { name: 'Brasil' }).click();
    await page.getByRole('button', { name: 'Sí', exact: true }).click();
  }
  const formulario = (page: any) => page.locator('form').filter({ has: page.locator('#bf-name') });

  await escenario('Recomendador: carga una reserva nueva con traslado', async (page) => {
    await entrar(page, 'seller');
    await page.goto(`${SITIO}/seller/nueva-reserva`);
    await page.getByRole('button', { name: /Casa de prueba opcional/ }).first().click();
    await page.getByRole('button', { name: /Reservar esta opción/ }).click();
    await completarCarga(page, 'Carga Del Portal');
    const enviar = formulario(page).locator('button[type=submit]');
    await enviar.click();
    await page.waitForTimeout(800);
    check('el portal pide el hotel antes de cargar', /Elegí el hotel de retiro/.test(await texto(page)) && !(await ordenPorCliente('Carga Del Portal')));
    await elegirHotel(page, page, PALERMO);
    await page.waitForTimeout(300);
    check('al elegirlo, el aviso desaparece', !/Elegí el hotel de retiro/.test(await texto(page)));
    await captura(page, 'portal-carga');
    await enviar.click();
    await page.waitForTimeout(2500);
    const o = await ordenPorCliente('Carga Del Portal');
    // 2 adultos (200) + traslado Palermo 2 × 15
    check('carga la reserva con la tarifa de Palermo: USD 230', o?.total === 230 && o.qty === 2 && o.hotel.startsWith(PALERMO), JSON.stringify(o));
  });

  await escenario('Admin: carga una reserva nueva con traslado', async (page) => {
    await entrar(page, 'admin');
    await page.goto(`${SITIO}/admin/orders`);
    await page.getByRole('button', { name: /Nueva reserva/ }).click();
    // Desde los alias (06/12) la lista muestra nombre y alias, no el código.
    await page.getByRole('button', { name: /Vendedor de prueba/ }).first().click();
    await page.getByRole('button', { name: /Casa de prueba opcional/ }).first().click();
    await page.getByRole('button', { name: /Reservar esta opción/ }).click();
    await completarCarga(page, 'Carga Del Admin');
    const enviar = formulario(page).locator('button[type=submit]');
    await enviar.click();
    await page.waitForTimeout(800);
    check('el admin también tiene que elegir hotel', /Elegí el hotel de retiro/.test(await texto(page)));
    await elegirHotel(page, page, CENTRO);
    await page.waitForTimeout(300);
    await enviar.click();
    await page.waitForTimeout(800);
    check('el resumen antes de confirmar muestra USD 220', /Total ?USD 220/.test(await texto(page)));
    await captura(page, 'admin-carga-resumen');
    await page.getByRole('button', { name: /^Confirmar/ }).click();
    await page.waitForTimeout(2500);
    const o = await ordenPorCliente('Carga Del Admin');
    check('guarda lo que mostró el resumen', o?.total === 220 && o.qty === 2, JSON.stringify(o));
  });

  // ── Comisiones y liquidaciones (auditoría del 2026-12-01) ──
  await settings.setExchangeRateMode('auto');
  await settings.setExchangeRateFromAuto(1000);
  await settings.setExchangeRateMarkupPercent(5); // se cobra a 1050: neto 2 × 60 = ARS 126.000
  const sellerId = (await pool.query(`SELECT id FROM sellers WHERE code = $1`, [CODIGO])).rows[0].id;
  const sinTraslado = { transfer_qty: 0, transfer_hotel: undefined, infants: 0 };
  const idDe = async (publicId: string) => (await pool.query(`SELECT id FROM orders WHERE public_id = $1`, [publicId])).rows[0].id;
  const cobrar = (publicId: string) => pool.query(`UPDATE orders SET status = 'paid', paid_at = NOW(), cash_collected_at = NOW(), cash_collected_currency = 'ARS' WHERE public_id = $1`, [publicId]);
  const estadoDe = async (publicId: string) => (await pool.query(`SELECT status::text AS s FROM orders WHERE public_id = $1`, [publicId])).rows[0].s;
  const dialogos = (page: any) => {
    const vistos: string[] = [];
    page.on('dialog', async (d: any) => { vistos.push(d.message().replace(/\s+/g, ' ')); await d.accept(); });
    // Desde el rediseño (02/12) los carteles son propios (DialogHost → role="alertdialog"), no
    // confirm/alert del navegador: se leen y se acepta con su último botón (Confirmar / Entendido).
    let activo = true;
    page.on('close', () => { activo = false; });
    (async () => {
      while (activo) {
        try {
          const d = page.locator('[role="alertdialog"]').last();
          if (await d.count()) {
            vistos.push((await d.innerText()).replace(/\s+/g, ' '));
            await d.locator('button').last().click({ timeout: 2000 });
          }
        } catch { /* el cartel se cerró o la página cambió */ }
        await new Promise((r) => setTimeout(r, 250));
      }
    })();
    return vistos;
  };
  const apiAdmin = async (ruta: string, cuerpo: unknown) => {
    const t = sesion(idAdmin, 'admin-flujos@ejemplo.com').access_token;
    const r = await fetch(`http://localhost:${PUERTO}/api/admin${ruta}`, { method: 'POST', headers: { 'content-type': 'application/json', authorization: `Bearer ${t}` }, body: JSON.stringify(cuerpo) });
    if (!r.ok) throw new Error(`${ruta} ${r.status} ${await r.text()}`);
    return (await r.json()).data;
  };

  const conAmpliacion = await reservaPortal('Cliente Con Ampliacion', sinTraslado);
  await cobrar(conAmpliacion);
  await apiAdmin(`/orders/${conAmpliacion}/increase-cash`, { adults: 3, children: 0, infants: 0 });
  const rendida = await reservaPortal('Cliente Rendido', sinTraslado);
  await cobrar(rendida);
  const sinNeto = await reservaPortal('Cliente Sin Neto', sinTraslado);
  await cobrar(sinNeto);
  await pool.query(`UPDATE order_attributions SET net_total_usd_snapshot = NULL, commission_amount_usd = 0, commission_amount_ars = 0 WHERE order_id = $1`, [await idDe(sinNeto)]);
  const online = (await apiAdmin('/orders', {
    option_id: opcional, service_date: diaBA(20), adults: 1, children: 0, infants: 0, payment_method: 'mercadopago', seller_id: sellerId,
    customer: { name: 'Cliente Online', email: 'cliente-flujos@ejemplo.com', nationality: 'Brasil' },
  }));
  const onlineId = online.public_id ?? online.order_public_id;
  await pool.query(`UPDATE orders SET status = 'paid', paid_at = NOW() WHERE public_id = $1`, [onlineId]);
  await apiAdmin(`/sellers/${sellerId}/commissions/mark-paid`, { order_ids: [await idDe(onlineId)] });

  await escenario('Recomendador: porcentaje del catálogo y neto de sus ventas', async (page) => {
    await entrar(page, 'seller');
    await page.waitForLoadState('networkidle');
    check('el resumen separa los incentivos online de la ganancia estimada en efectivo', /Incentivos por recomendación/i.test(await texto(page)) && /Ganancia estimada en reservas asistidas/i.test(await texto(page)));
    await page.goto(`${SITIO}/seller/nueva-reserva`);
    await page.getByRole('button', { name: /Casa de prueba opcional/ }).first().click();
    await page.getByText(/Tu incentivo online/).first().waitFor();
    check('el catálogo dice "online" y explica el efectivo', /Tu incentivo online: 10([.,]0)?% del servicio, sin el traslado/.test(await texto(page)) && /En efectivo: lo que cobres menos el neto a rendir/.test(await texto(page)));
    await captura(page, 'portal-incentivo');
    await page.goto(`${SITIO}/seller/ventas`);
    await page.waitForLoadState('networkidle');
    const fila = await page.locator('tr', { hasText: 'Cliente Rendido' }).first().innerText();
    check('en "Mis órdenes" el neto es ARS 126.000', /126\.000/.test(fila), fila.replace(/\s+/g, ' '));
    const filaSinNeto = await page.locator('tr', { hasText: 'Cliente Sin Neto' }).first().innerText();
    check('una venta sin neto cargado muestra el total, no 0', /210\.000/.test(filaSinNeto), filaSinNeto.replace(/\s+/g, ' '));
    await captura(page, 'portal-ventas');
  });

  await escenario('Admin: no se puede rendir con una ampliación sin cobrar', async (page) => {
    const vistos = dialogos(page);
    await entrar(page, 'admin');
    await page.goto(`${SITIO}/admin/sellers/${sellerId}?tab=orders`);
    await page.waitForLoadState('networkidle');
    // La casilla real está oculta: se hace clic en su etiqueta visible.
    const marcar = (nombre: string) => page.locator('tr', { hasText: nombre }).first().locator('label:has([aria-label="Seleccionar venta"])').click();
    await marcar('Cliente Con Ampliacion');
    await marcar('Cliente Rendido');
    await page.getByRole('button', { name: /^Liquidar 2 ventas/ }).click();
    await page.waitForTimeout(2000);
    check('avisa cuál venta tiene la ampliación pendiente', vistos.some((m) => /ampliaciones sin cobrar en #\d+\./.test(m) && !m.includes('##')), vistos.join(' | '));
    const marcadas = (await pool.query(`SELECT 1 FROM order_attributions WHERE seller_id = $1 AND net_settled_at IS NOT NULL`, [sellerId])).rows.length;
    check('y no marca ninguna', marcadas === 0, String(marcadas));
    await captura(page, 'admin-rendir-bloqueado');
  });

  await escenario('Admin: neto en el detalle y en la lista, y marcar cobrado sin neto cargado', async (page) => {
    const vistos = dialogos(page);
    await entrar(page, 'admin');
    await page.goto(`${SITIO}/admin/orders`);
    await page.waitForLoadState('networkidle');
    check('la lista muestra 126.000 y 210.000', /126\.000/.test(await page.locator('tr', { hasText: 'Cliente Rendido' }).first().innerText())
      && /210\.000/.test(await page.locator('tr', { hasText: 'Cliente Sin Neto' }).first().innerText()));
    await page.goto(`${SITIO}/admin/orders/${rendida}`);
    await page.getByRole('button', { name: /Marcar neto cobrado/ }).click();
    await page.waitForTimeout(2000);
    check('la confirmación dice ARS 126.000', vistos.some((m) => /126\.000/.test(m)), vistos.join(' | '));
    await page.goto(`${SITIO}/admin/orders/${sinNeto}`);
    await page.getByRole('button', { name: /Marcar neto cobrado/ }).click();
    await page.waitForTimeout(2000);
    check('sin neto cargado igual se puede marcar (ARS 210.000)', vistos.some((m) => /210\.000/.test(m))
      && (await pool.query(`SELECT net_settled_at FROM order_attributions WHERE order_id = $1`, [await idDe(sinNeto)])).rows[0].net_settled_at != null, vistos.join(' | '));
    await captura(page, 'admin-neto-sin-cargar');
  });

  await escenario('Admin: cancelar una venta ya saldada pide confirmación', async (page) => {
    const vistos = dialogos(page);
    await entrar(page, 'admin');
    const cancelar = async (id: string, nota: string) => {
      await page.goto(`${SITIO}/admin/orders/${id}`);
      await page.waitForLoadState('networkidle');
      // Selector propio (Headless UI) desde el rediseño, no un <select> nativo.
      await page.locator('div', { hasText: 'Cambiar estado manual' }).last().locator('button[aria-haspopup="listbox"]').click();
      await page.getByRole('option', { name: 'Cancelada', exact: true }).click();
      if (nota) await page.getByPlaceholder('Nota interna (opcional)').fill(nota);
      vistos.length = 0;
      await page.getByRole('button', { name: 'Aplicar cambio manual' }).click();
      await page.waitForTimeout(2500);
    };
    await cancelar(rendida, '');
    check('sin motivo explica que el neto ya fue rendido y pide anotarlo', vistos.some((m) => /ya fue rendido/.test(m) && /escribí el motivo/.test(m)) && await estadoDe(rendida) === 'paid', vistos.join(' | '));
    await cancelar(rendida, 'show suspendido');
    check('con motivo pregunta y cancela', vistos.some((m) => /¿Confirmás el cambio igual\?/.test(m)) && await estadoDe(rendida) === 'cancelled', vistos.join(' | '));
    check('el historial dice que hay que ajustar a mano', /Ajustar a mano: el neto ya se había rendido/.test(await texto(page)));
    await captura(page, 'admin-ajustar-efectivo');
    await cancelar(onlineId, 'devuelto por fuera');
    check('online ya pagada: pregunta las dos cosas', vistos.some((m) => /por fuera del sistema/.test(m)) && vistos.some((m) => /ya se le pagó al recomendador/.test(m)) && await estadoDe(onlineId) === 'cancelled', vistos.join(' | '));
    check('y el historial lo anota', /Ajustar a mano: la comisión ya se había pagado/.test(await texto(page)));
    await captura(page, 'admin-ajustar-online');
  });

  await escenario('Archivo del recomendador y textos de ayuda del admin', async (page) => {
    await entrar(page, 'seller');
    await page.goto(`${SITIO}/seller/archivo`);
    await page.waitForLoadState('networkidle');
    await page.getByText('Cliente Sin Neto').first().click();
    await page.waitForTimeout(800);
    const t = await texto(page);
    check('en efectivo dice "Neto rendido", no "Te liquidamos: Pendiente"', /Neto rendido/i.test(t) && !/Te liquidamos/i.test(t), t.slice(t.indexOf('Detalle'), t.indexOf('Detalle') + 300));
    await captura(page, 'portal-archivo');
  });

  await escenario('Admin: textos de cómo se calcula el incentivo', async (page) => {
    await entrar(page, 'admin');
    await page.goto(`${SITIO}/admin/settings`);
    await page.waitForLoadState('networkidle');
    check('Configuración menciona tarjeta o PIX', /Tarjeta o PIX → le liquidamos/.test(await texto(page)));
    const producto = (await pool.query(`SELECT id FROM products WHERE slug = 'flujos-opcional'`)).rows[0].id;
    await page.goto(`${SITIO}/admin/products/${producto}?tab=options`);
    await page.waitForLoadState('networkidle');
    await page.getByText('Cena de prueba').first().click();
    await page.waitForTimeout(600);
    await page.getByRole('button', { name: /^Editar/ }).first().click({ timeout: 4000 }).catch(() => {});
    await page.waitForTimeout(800);
    check('el editor del servicio explica bien el neto', /En tarjeta y PIX el neto no se usa/.test(await texto(page)));
    await captura(page, 'admin-editor-neto');
  });

  await escenario('Admin: cambiar la fecha y quitar un pasajero en un solo paso', async (page) => {
    const id = await reservaPortal('Cliente Fecha Y Pax', { adults: 3, transfer_qty: 3 });
    await pool.query(`UPDATE orders SET status = 'paid', paid_at = NOW(), cash_collected_at = NOW() WHERE public_id = $1`, [id]);
    await entrar(page, 'admin');
    await page.goto(`${SITIO}/admin/orders/${id}`);
    const pedidos: string[] = [];
    page.on('request', (r: any) => { if (r.method() === 'POST' && r.url().includes(id)) pedidos.push(new URL(r.url()).pathname.split('/').pop()!); });
    await page.getByRole('button', { name: /Modificar pasajeros/ }).click();
    const modal = page.locator('div.fixed').filter({ hasText: 'Infantes' }).last();
    await menos(modal, 'Adultos').click();
    const destino = diaBA(22);
    const dia = String(Number(destino.slice(8)));
    // Si el destino cae en el mes siguiente, se avanza el calendario.
    if (destino.slice(0, 7) !== diaBA(20).slice(0, 7)) await modal.getByRole('button', { name: /siguiente|›|→/i }).first().click().catch(() => {});
    await modal.getByRole('button', { name: new RegExp(`^${dia}(\\D|$)`) }).first().click();
    await page.waitForTimeout(500);
    await captura(page, 'admin-fecha-y-pasajeros');
    await page.getByRole('button', { name: 'Guardar cambios' }).click();
    await page.waitForTimeout(2500);
    const o = await ordenPorCliente('Cliente Fecha Y Pax');
    check('se guardan la fecha y el pasajero', o.adults === 2 && o.fecha === destino, `${o.adults} ${o.fecha} (esperado ${destino})`);
    check('con un solo pedido al servidor', pedidos.join(',') === 'reduce-cash', pedidos.join(','));
  });

  await escenario('Infantes visibles: ampliación pendiente, historial y comprobante', async (page) => {
    const id = await reservaPortal('Cliente Infante');
    await pool.query(`UPDATE orders SET status = 'paid', paid_at = NOW(), cash_collected_at = NOW() WHERE public_id = $1`, [id]);
    await entrar(page, 'admin');
    await page.goto(`${SITIO}/admin/orders/${id}`);
    await page.getByRole('button', { name: /Modificar pasajeros/ }).click();
    const modal = page.locator('div.fixed').filter({ hasText: 'Infantes' }).last();
    await mas(modal, 'Infantes').click();
    await page.getByRole('button', { name: /Registrar ampliación/ }).click();
    await page.waitForTimeout(2500);
    check('la ampliación pendiente dice "+1 inf"', /\+1 inf/.test(await texto(page)));
    await captura(page, 'admin-ampliacion-infante');
    dialogos(page); // acepta el cartel propio de confirmación
    await page.getByRole('button', { name: 'Cancelar', exact: true }).first().click();
    await page.waitForTimeout(2500);
    await page.reload(); await page.waitForLoadState('networkidle');
    check('el historial muestra la ampliación cancelada', /Ampliación cancelada \(no se cobra\)/.test(await texto(page)));
    await captura(page, 'admin-historial-cancelada');
    await page.goto(`${SITIO}/verificar/${id}`);
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(800);
    check('el comprobante que ve la casa muestra el infante', /1 infante/.test(await texto(page)), (await texto(page)).slice(0, 300));
    await captura(page, 'verificar-infante');
  });

  await escenario('Operador: consulta y cambia estados, nada más', async () => {
    const idOp = randomUUID();
    await pool.query(`INSERT INTO admin_users (id, email, role, is_active) VALUES ($1,'operador-flujos@ejemplo.com','operator',TRUE)`, [idOp]);
    const token = sesion(idOp, 'operador-flujos@ejemplo.com').access_token;
    const pedir = async (m: string, ruta: string, body?: unknown) => (await fetch(`http://localhost:${PUERTO}/api/admin${ruta}`, { method: m, headers: { 'content-type': 'application/json', authorization: `Bearer ${token}` }, body: body ? JSON.stringify(body) : undefined })).status;
    const id = await reservaPortal('Cliente Del Operador');
    check('puede consultar', await pedir('GET', '/orders') === 200 && await pedir('GET', '/settings') === 200);
    const prohibido = [
      await pedir('PUT', '/settings/exchange-rate-markup', { percent: 1 }), await pedir('PUT', '/settings/maintenance', { enabled: true }),
      await pedir('PATCH', `/products/options/${opcional}`, { price_adult_usd: 1 }), await pedir('DELETE', '/sellers/999999/permanent?force=true'),
      await pedir('POST', `/orders/${id}/refund`, {}), await pedir('POST', `/orders/${id}/reduce-cash`, { adults: 1, children: 0, transfer_qty: 0, infants: 0 }),
    ];
    check('no puede tocar dólar, mantenimiento, precios, recomendadores, reintegros ni modificar', prohibido.every((s) => s === 403), prohibido.join(','));
    check('sí puede cambiar el estado de una orden', await pedir('PATCH', `/orders/${id}/status`, { status: 'cancelled', note: 'lo pidió el pasajero' }) === 200);
  });

  // Tablas y tarjetas sin nada encimado (07/12: en Admins el selector de rol y los botones pisaban
  // "Último login" y "Estado" porque las tablas pasaron a anchos fijos). Se mide en celular, tablet y
  // tres anchos de escritorio: cualquier cosa que se salga de su celda o de su tarjeta cuenta.
  await escenario('Tablas y tarjetas: nada se pisa en ningún ancho', async (page) => {
    const pantallas: Array<['admin' | 'seller', string]> = [
      ['admin', '/admin/orders'], ['admin', '/admin/orders/archivo'], ['admin', '/admin/holds'], ['admin', '/admin/sellers'],
      ['admin', '/admin/products'], ['admin', '/admin/admins'], ['admin', `/admin/sellers/${sellerId}?tab=orders`], ['admin', `/admin/sellers/${sellerId}?tab=ordenes`],
      ['seller', '/seller/ventas'], ['seller', '/seller'], ['seller', '/seller/mi-cuenta'],
      // Formularios en dos columnas (07/12): que nada se pise al repartirlos en escritorio.
      ['admin', '/admin/settings'], ['admin', '/admin/content'], ['admin', `/admin/sellers/${sellerId}`],
      ['admin', `/admin/products/${(await pool.query(`SELECT id FROM products WHERE slug = 'flujos-opcional'`)).rows[0].id}`],
      ['admin', `/admin/products/${(await pool.query(`SELECT id FROM products WHERE slug = 'flujos-opcional'`)).rows[0].id}?tab=options`],
      ['seller', '/seller/configuracion'],
    ];
    const medir = `(() => {
      const fuera = [];
      const desborda = (e, r) => { const q = e.getBoundingClientRect(); return q.width > 1 && q.height > 1 && (q.right > r.right + 1 || q.left < r.left - 1); };
      for (const td of document.querySelectorAll('main td')) {
        const r = td.getBoundingClientRect();
        if (r.width < 2) continue;
        const e = [...td.querySelectorAll('*')].find((x) => desborda(x, r));
        if (e) fuera.push('celda: ' + (e.textContent || e.getAttribute('aria-label') || e.tagName).trim().slice(0, 25));
      }
      for (const card of document.querySelectorAll('main .rounded-2xl')) {
        const r = card.getBoundingClientRect();
        if (r.width < 2 || card.closest('table')) continue;
        const e = [...card.querySelectorAll('*')].find((x) => desborda(x, r));
        if (e) fuera.push('tarjeta: ' + (e.textContent || e.getAttribute('aria-label') || e.tagName).trim().slice(0, 25));
      }
      // Tarjetas pegadas o encimadas (07/12: en Settings había contenedores sin separación).
      const cards = [...document.querySelectorAll('main section.rounded-2xl')].map((e) => [e, e.getBoundingClientRect()]).filter(([, r]) => r.width > 1);
      for (let i = 0; i < cards.length; i++) for (let j = i + 1; j < cards.length; j++) {
        const [ea, a] = cards[i], [eb, b] = cards[j];
        if (ea.contains(eb) || eb.contains(ea)) continue;
        const solapanX = Math.min(a.right, b.right) - Math.max(a.left, b.left) > 4;
        const solapanY = Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 4;
        const gapY = Math.max(b.top - a.bottom, a.top - b.bottom);
        const gapX = Math.max(b.left - a.right, a.left - b.right);
        if ((solapanX && gapY < 12) || (solapanY && gapX < 12)) fuera.push('pegadas: ' + (ea.querySelector('h2,p')?.textContent ?? '').trim().slice(0, 20) + ' / ' + (eb.querySelector('h2,p')?.textContent ?? '').trim().slice(0, 20));
      }
      return [...new Set(fuera)];
    })()`;
    let quienActual = '';
    for (const [quien, ruta] of pantallas) {
      if (quien !== quienActual) {
        await page.context().clearCookies();
        await page.goto(SITIO); await page.evaluate('localStorage.clear()');
        await entrar(page, quien); quienActual = quien;
      }
      const problemas: string[] = [];
      for (const ancho of [390, 768, 1280, 1440, 1920]) {
        await page.setViewportSize({ width: ancho, height: 900 });
        await page.goto(`${SITIO}${ruta}`);
        await page.waitForLoadState('networkidle');
        await page.waitForTimeout(500);
        const fuera = await page.evaluate(medir) as string[];
        if (fuera.length) problemas.push(`${ancho}px → ${fuera.slice(0, 4).join(' | ')}`);
      }
      check(`${ruta}: nada se pisa (390 a 1920 px)`, problemas.length === 0, problemas.join(' ‖ '));
    }
  });

  await escenario('Tablet: las órdenes se ven completas', async (page) => {
    for (const [quien, ruta] of [['seller', '/seller/ventas'], ['admin', '/admin/orders']] as const) {
      await entrar(page, quien);
      await page.goto(`${SITIO}${ruta}`);
      await page.waitForLoadState('networkidle');
      await page.waitForTimeout(800);
      const cortado = await page.evaluate(`[...document.querySelectorAll('main *')].filter((e) => e.children.length === 0 && e.textContent.trim() && e.getBoundingClientRect().width > 1 && e.getBoundingClientRect().right > innerWidth + 4).length`);
      check(`${ruta}: ningún texto queda fuera de la pantalla y se ve el importe`, cortado === 0 && /ARS [\d.]+/.test(await page.locator('main').innerText()), `${cortado} cortados`);
      await captura(page, `tablet-${quien}-ordenes`);
      await page.context().clearCookies();
      await page.evaluate('localStorage.clear()');
    }
  }, { tablet: true });

  await escenario('Sin servidor: no se promete ni se niega nada', async (page) => {
    const id = await reservaPortal('Cliente Sin Servidor');
    sinServidor = true;
    await page.goto(`${SITIO}/verificar/${id}`);
    await page.waitForTimeout(1500);
    let t = await texto(page);
    check('el comprobante dice que es la conexión, no que no existe', /No pudimos consultar la reserva/.test(t) && !/No encontramos esta reserva/.test(t), t.slice(0, 200));
    await captura(page, 'sin-servidor-verificar');
    sinServidor = false;
    await page.getByRole('button', { name: 'Reintentar' }).click();
    await page.waitForTimeout(1500);
    check('y al reintentar la muestra', /Cliente Sin Servidor/.test(await texto(page)));
    sinServidor = true;
    await page.goto(`${SITIO}/checkout/success?order=${id}`);
    await page.waitForTimeout(2000);
    t = await texto(page);
    check('la vuelta del pago no dice "confirmada" sin comprobarlo', /No pudimos comprobar tu reserva/.test(t) && !/Reserva confirmada/.test(t), t.slice(0, 200));
    sinServidor = false;
    await page.goto(`${SITIO}/checkout/success?order=${id}`);
    await page.waitForTimeout(2000);
    t = await texto(page);
    check('ni cuando la orden sigue sin pagar', !/Reserva confirmada/.test(t), t.slice(0, 200));
    sinServidor = true;
    await page.goto(`${SITIO}/shows?ref=${CODIGO}`);
    await page.waitForTimeout(2000);
    t = await texto(page);
    check('con un QR válido dice que no pudo conectar, no pide código', /No pudimos conectar/.test(t) && !/Acceso exclusivo/i.test(t), t.slice(0, 200));
    await captura(page, 'sin-servidor-inicio');
    sinServidor = false;
    await page.waitForTimeout(7000);
    check('y se recupera solo cuando vuelve', !/No pudimos conectar/.test(await texto(page)));
  }, { celular: true });
  sinServidor = false;

  await escenario('Celular: "atrás" cierra la ventana y no pierde la página', async (page) => {
    await abrirCompra(page, 'flujos-opcional');
    await page.waitForTimeout(400);
    const ruta = new URL(page.url()).pathname;
    await page.goBack();
    await page.waitForTimeout(700);
    check('compra: se cierra y sigue en el show', new URL(page.url()).pathname === ruta && await page.locator('#checkout-terms').count() === 0, page.url());
    await page.getByRole('button', { name: 'Pagar con Tarjeta' }).first().click();
    await page.waitForTimeout(400);
    check('y se puede volver a abrir', await page.locator('#checkout-terms').count() === 1);
    await entrar(page, 'admin');
    await page.goto(`${SITIO}/admin/orders`);
    await page.waitForLoadState('networkidle');
    const id = await reservaPortal('Cliente Atras');
    await pool.query(`UPDATE orders SET status = 'paid', paid_at = NOW(), cash_collected_at = NOW() WHERE public_id = $1`, [id]);
    await page.goto(`${SITIO}/admin/orders/${id}`);
    await page.getByRole('button', { name: /Modificar pasajeros/ }).click();
    await page.waitForTimeout(400);
    await page.goBack();
    await page.waitForTimeout(700);
    check('panel: "atrás" cierra "Modificar" y queda en la orden', new URL(page.url()).pathname.endsWith(id) && await page.getByRole('button', { name: 'Sin cambios' }).count() === 0, page.url());
    await page.getByRole('button', { name: /Modificar pasajeros/ }).click();
    await page.waitForTimeout(400);
    await page.getByRole('button', { name: 'Cancelar', exact: true }).last().click();
    await page.waitForTimeout(600);
    await page.goBack();
    await page.waitForTimeout(700);
    check('cerrada con su botón, "atrás" vuelve a la pantalla anterior', new URL(page.url()).pathname === '/admin/orders', page.url());
  }, { tactil: true });

  await escenario('Celular: sin zoom, botones alcanzables y detalle de orden completo', async (page) => {
    const form = await abrirCompra(page, 'flujos-opcional');
    await form.getByRole('button', { name: 'Sí', exact: true }).click();
    await page.waitForTimeout(500);
    const chicos = await page.evaluate(`[...document.querySelectorAll('input:not([type=checkbox]):not([type=radio]), select, textarea')].filter((e) => e.getBoundingClientRect().width > 1 && parseFloat(getComputedStyle(e).fontSize) < 16).length`);
    check('ningún campo del formulario hace zoom en iPhone', chicos === 0, String(chicos));
    const id = await reservaPortal('María Fernanda de los Ángeles Rodríguez Etcheverry', {
      customer: { name: 'María Fernanda de los Ángeles Rodríguez Etcheverry', email: 'mariafernanda.rodriguez.etcheverry@correo-muy-largo-de-ejemplo.com.br', nationality: 'Brasil' },
    });
    await entrar(page, 'admin');
    await page.goto(`${SITIO}/admin/orders/${id}`);
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(800);
    const cortados = await page.evaluate(`[...document.querySelectorAll('main *')].filter((e) => e.children.length === 0 && e.textContent.trim() && e.getBoundingClientRect().width > 1 && e.getBoundingClientRect().right > innerWidth + 4).length`);
    check('el detalle de la orden no se corta', cortados === 0, `${cortados} textos fuera`);
    check('la fecha del servicio va como día/mes/año', new RegExp(diaBA(20).split('-').reverse().join('/')).test(await texto(page)));
    await captura(page, 'celular-detalle-orden');
    // Desde el rediseño, en celular "Cerrar sesión" es un ícono: tiene que ser tocable (≥ 32 px) y no quedar tapado.
    const alcanza = await page.evaluate(`(() => { const b = [...document.querySelectorAll('button[aria-label="Cerrar sesión"]')].find((x) => x.getBoundingClientRect().width > 1); if (!b) return 'no está'; const r = b.getBoundingClientRect(); if (r.width < 32 || r.height < 32) return 'chico ' + r.width + 'x' + r.height; return b.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2)) ? true : 'tapado'; })()`);
    check('"Cerrar sesión" se puede tocar en el celular', alcanza === true, String(alcanza));
  }, { tactil: true });

  // 07/12: en el celular la lista de casas de la home quedaba DETRÁS de la tarjeta "Cómo reservás".
  await escenario('Inicio (celular): la lista de casas queda por encima de todo', async (page) => {
    await page.goto(`${SITIO}/?ref=${CODIGO}`);
    await page.waitForLoadState('networkidle');
    const explorar = page.getByRole('button', { name: /Explorar experiencias/ });
    await explorar.waitFor({ state: 'visible', timeout: 4000 }).then(() => explorar.click()).catch(() => {});
    await page.locator('button[id^="headlessui-listbox-button"]:visible').first().click();
    await page.waitForTimeout(500);
    const tapadas = await page.evaluate(`(() => {
      const ops = [...document.querySelectorAll('[role="option"]')].filter((o) => { const r = o.getBoundingClientRect(); return r.height > 1 && r.bottom > 0 && r.top < innerHeight; });
      if (!ops.length) return 'no se abrió la lista';
      return ops.filter((o) => { const r = o.getBoundingClientRect(); const e = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return !e || !o.contains(e); }).length;
    })()`);
    check('cada casa visible de la lista se puede tocar (nada encima)', tapadas === 0, String(tapadas));
  }, { tactil: true });

  // 13/12: toda acción que cambia algo muestra un cartelito de confirmación (role="status"), a la vista y que se va solo.
  for (const [ancho, alto, nombre] of [[390, 760, 'celular'], [1440, 800, 'escritorio']] as const) {
    await escenario(`Cartel de confirmación (${nombre}): guardar el horizonte de venta`, async (page) => {
      await page.setViewportSize({ width: ancho, height: alto });
      await entrar(page, 'admin');
      await page.goto(`${SITIO}/admin/products/bulk-capacity`);
      await page.waitForLoadState('networkidle');
      const guardar = page.getByRole('button', { name: 'Guardar', exact: true }).nth(1);
      await guardar.scrollIntoViewIfNeeded();
      await guardar.click();
      const cartel = page.getByRole('status').filter({ hasText: 'Horizonte de venta guardado' });
      await cartel.waitFor({ state: 'visible', timeout: 4000 }).catch(() => {});
      const caja = await cartel.boundingBox();
      check('aparece el cartel "Horizonte de venta guardado"', caja != null);
      check('y se ve en pantalla', caja != null && caja.y >= 0 && caja.y + caja.height <= alto, JSON.stringify(caja));
      check('con el detalle de qué cambia', await cartel.getByText('Rige para la web, el portal').count() === 1);
      await cartel.waitFor({ state: 'detached', timeout: 11_000 }).catch(() => {});
      check('y se va solo', await cartel.count() === 0);
    });
  }

  // Cartel con botón para seguir: archivar una orden lleva al Archivo.
  await escenario('Cartel de confirmación: archivar una orden ofrece ir al Archivo', async (page) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await entrar(page, 'admin');
    const { rows } = await pool.query(`SELECT o.public_id FROM orders o JOIN order_attributions a ON a.order_id = o.id WHERE a.seller_id = $1 AND o.archived_at IS NULL LIMIT 1`, [sellerId]);
    if (!rows[0]) { check('hay una orden para archivar', false, 'sin datos'); return; }
    await page.goto(`${SITIO}/admin/orders/${rows[0].public_id}`);
    await page.waitForLoadState('networkidle');
    await page.getByRole('button', { name: /Archivar/ }).first().click();
    await page.getByRole('alertdialog').getByRole('textbox').fill('ARCHIVAR'); // pide escribirlo para confirmar
    await page.getByRole('alertdialog').getByRole('button', { name: 'Archivar', exact: true }).click();
    const cartel = page.getByRole('status').filter({ hasText: 'Orden archivada' });
    await cartel.waitFor({ state: 'visible', timeout: 5000 }).catch(() => {});
    check('dice "Orden archivada" y que se puede restaurar', await cartel.getByText(/se puede restaurar/).count() === 1);
    await cartel.getByRole('button', { name: /Ver archivo/ }).click().catch(() => {});
    await page.waitForURL(/\/admin\/archivo/, { timeout: 5000 }).catch(() => {});
    check('"Ver archivo" lleva al Archivo', page.url().includes('/admin/archivo'), page.url());
    await pool.query('UPDATE orders SET archived_at = NULL WHERE public_id = $1', [rows[0].public_id]);
  });

  // 13/12: pestaña "Órdenes" en la ficha del recomendador (antes había que ir a Órdenes y filtrar a mano).
  await escenario('Admin: órdenes del recomendador desde su ficha', async (page) => {
    await page.setViewportSize({ width: 1440, height: 900 });
    await entrar(page, 'admin');
    await page.goto(`${SITIO}/admin/sellers/${sellerId}`);
    await page.waitForLoadState('networkidle');
    await page.getByRole('tab', { name: /Órdenes/ }).or(page.getByRole('button', { name: /^Órdenes$/ })).first().click();
    await page.waitForLoadState('networkidle');
    await page.waitForTimeout(800);
    const r = await page.evaluate(`(() => {
      const filas = [...document.querySelectorAll('table tbody tr')].filter((tr) => tr.getBoundingClientRect().height > 0);
      const links = filas.flatMap((tr) => [...tr.querySelectorAll('a[href^="/admin/sellers/"]')].map((a) => a.getAttribute('href')));
      const conteo = (document.body.innerText.match(/(\\d+) orden(es)?/) || [])[1];
      return { links: [...new Set(links)], conteo: Number(conteo || 0) };
    })()`) as { links: string[]; conteo: number };
    check('muestra órdenes', r.conteo > 0, JSON.stringify(r));
    check('todas son de este recomendador', r.links.length === 1 && r.links[0] === `/admin/sellers/${sellerId}`, r.links.join(','));
    // Enlace directo (lo usa el asistente): ?tab=ordenes abre la pestaña.
    await page.goto(`${SITIO}/admin/sellers/${sellerId}?tab=ordenes`);
    await page.waitForLoadState('networkidle');
    check('el enlace directo abre la pestaña', await page.getByRole('tab', { name: /Órdenes/ }).first().getAttribute('aria-selected') === 'true');
    const esperadas = Number((await pool.query(`SELECT COUNT(*) FROM order_attributions a JOIN orders o ON o.id = a.order_id WHERE a.seller_id = $1 AND o.archived_at IS NULL`, [sellerId])).rows[0].count);
    check('el total coincide con la base', r.conteo === esperadas, `${r.conteo} vs ${esperadas}`);
  });

  // 13/12: al eliminar un recomendador con ventas el aviso salía arriba de la ficha y la pantalla se quedaba abajo,
  // junto al botón: parecía que se había borrado. Todo aviso de error (role="alert") se trae a la vista.
  for (const [ancho, alto, nombre] of [[390, 760, 'celular'], [1440, 800, 'escritorio']] as const) {
    await escenario(`Errores a la vista (${nombre}): eliminar un recomendador con ventas`, async (page) => {
      await page.setViewportSize({ width: ancho, height: alto });
      await entrar(page, 'admin');
      await page.goto(`${SITIO}/admin/sellers/${sellerId}`);
      await page.waitForLoadState('networkidle');
      await page.getByRole('button', { name: /^Eliminar(\s*recomendador)?$/ }).scrollIntoViewIfNeeded();
      await page.getByRole('button', { name: /^Eliminar(\s*recomendador)?$/ }).click();
      await page.getByRole('alertdialog').getByRole('button', { name: 'Eliminar', exact: true }).click();
      await page.waitForTimeout(1500);
      const aviso = await page.evaluate(`(() => { const a = [...document.querySelectorAll('[role="alert"]')].find((x) => x.getBoundingClientRect().height > 0); if (!a) return 'no apareció'; const r = a.getBoundingClientRect(); return r.top >= 0 && r.bottom <= innerHeight ? a.textContent : 'fuera de la vista (top ' + Math.round(r.top) + ')'; })()`);
      check('el motivo queda en pantalla', typeof aviso === 'string' && /venta/i.test(aviso), String(aviso));
      const sigue = (await pool.query('SELECT 1 FROM sellers WHERE id = $1', [sellerId])).rows.length;
      check('y el recomendador no se borró', sigue === 1);
    });
  }

  for (const celular of [true, false]) {
    await escenario(`Página de la casa (${celular ? 'celular' : 'escritorio'}): info de la casa arriba y nada se sale`, async (page) => {
      await page.goto(`${SITIO}/shows/flujos-opcional?ref=${CODIGO}`);
      await page.waitForLoadState('networkidle');
      const cerrar = page.getByRole('button', { name: /Explorar/ });
      await cerrar.waitFor({ state: 'visible', timeout: 10000 }).then(() => cerrar.click()).catch(() => {});
      const ancho = await page.evaluate(() => ({ doc: document.documentElement.scrollWidth, ventana: window.innerWidth }));
      check('la página no se sale de costado', ancho.doc <= ancho.ventana + 1, JSON.stringify(ancho));
      // Como texto (igual que `medir` más abajo): tsx le agrega a las funciones con nombre un ayudante que el navegador no tiene.
      const orden = await page.evaluate(`(() => {
        const y = (sel) => { const e = document.querySelector(sel); return e ? e.getBoundingClientRect().top : null; };
        return { info: y('#house-info-title'), opciones: y('#product-options') };
      })()`);
      check('la info de la casa queda antes de los servicios', orden.info != null && orden.opciones != null && orden.info < orden.opciones, JSON.stringify(orden));
      const enCard = await page.evaluate(`(() => {
        const c = document.querySelector('[id^=product-option-]');
        const top = (txt) => { const p = [...c.querySelectorAll('p,span')].find((x) => (x.textContent || '').trim().startsWith(txt)); return p ? p.getBoundingClientRect().top : null; };
        return { dias: top('Días'), armar: top('Armá tu reserva') };
      })()`);
      check('en la tarjeta, la info del servicio va antes que "Armá tu reserva"', enCard.armar != null && (enCard.dias == null || enCard.dias < enCard.armar), JSON.stringify(enCard));
      await captura(page, `casa-${celular ? 'celular' : 'escritorio'}`);
    }, { celular });
  }

  for (const celular of [true, false]) {
    await escenario(`Acordeón de servicios (${celular ? 'celular' : 'escritorio'}): cerrados, hasta dos abiertos`, async (page) => {
      const cerrarCartel = async () => {
        const c = page.getByRole('button', { name: /Explorar/ });
        await c.waitFor({ state: 'visible', timeout: 10000 }).then(() => c.click()).catch(() => {});
      };
      const tarjeta = (i: number) => page.locator(`#product-option-${idsVarios[i]}`);
      const encabezado = (i: number) => tarjeta(i).locator('[aria-expanded]').first();
      const abiertas = async () => (await Promise.all(idsVarios.map((_, i) => encabezado(i).getAttribute('aria-expanded')))).map((v, i) => (v === 'true' ? i : -1)).filter((i) => i >= 0).join(',');
      const arriba = (i: number) => page.evaluate(`document.getElementById('product-option-${idsVarios[i]}').getBoundingClientRect().top`);
      const bajoElMenu = async (i: number) => { const y = await arriba(i); return y >= 0 && y < 160; };

      await page.goto(`${SITIO}/shows/flujos-varios?ref=${CODIGO}`);
      await page.waitForLoadState('networkidle');
      await cerrarCartel();
      check('al entrar sin elegir, los servicios están cerrados', await abiertas() === '', await abiertas());
      const cerrada = await tarjeta(1).innerText();
      check('cerrada muestra nombre y precio de adulto y menor, y no el detalle', /Servicio dos/.test(cerrada) && /USD 110/.test(cerrada) && /USD 40/.test(cerrada) && !/Detalle de/.test(cerrada), cerrada);
      await tarjeta(0).scrollIntoViewIfNeeded();
      await captura(page, `acordeon-cerrado-${celular ? 'celular' : 'escritorio'}`);

      await encabezado(1).click(); await page.waitForTimeout(1500);
      check('al tocarla se abre con toda su información y queda arriba', /Detalle de Servicio dos/.test(await tarjeta(1).innerText()) && await bajoElMenu(1), String(await arriba(1)));
      await encabezado(2).click(); await page.waitForTimeout(1500);
      check('se pueden tener dos abiertas', await abiertas() === '1,2', await abiertas());
      await encabezado(3).click(); await page.waitForTimeout(1500);
      check('al abrir la tercera se cierra la más vieja', await abiertas() === '2,3', await abiertas());
      check('y la recién abierta queda arriba aunque se haya cerrado otra', await bajoElMenu(3), String(await arriba(3)));
      check('"Tu elección" sigue a la última que se abrió', /Servicio cuatro/.test(await page.locator('aside').innerText()));

      // Lo cargado no se pierde al cerrar y reabrir la misma tarjeta.
      await mas(tarjeta(3), 'Adultos').click();
      await elegirFecha(page);
      await encabezado(3).click(); await page.waitForTimeout(300);
      check('tocar una abierta la cierra', await abiertas() === '2', await abiertas());
      check('cerrada, "Tu elección" conserva lo cargado', /2 × USD/.test(await page.locator('aside').innerText()));
      await encabezado(3).click(); await page.waitForTimeout(1200);
      check('al reabrirla están los pasajeros y la fecha', /2 × USD/.test(await tarjeta(3).innerText()) && !/Elegí fecha/.test(await tarjeta(3).innerText()));

      // Con la elegida cerrada y sin fecha, "Reservar" la abre y muestra qué falta.
      await page.goto(`${SITIO}/shows/flujos-varios?ref=${CODIGO}`);
      await page.waitForLoadState('networkidle');
      await cerrarCartel(); // con ?ref= el cartel vuelve a salir
      if (celular) await page.getByRole('button', { name: 'Reservar ahora' }).last().click();
      else await page.getByRole('button', { name: 'Pagar con Tarjeta' }).first().click();
      await page.waitForTimeout(1500);
      const aviso = tarjeta(0).getByRole('alert');
      const caja = await aviso.boundingBox().catch(() => null);
      check('reservar sin fecha abre la tarjeta y deja el aviso a la vista', await abiertas() === '0' && !!caja && caja.y > 0 && caja.y < 844, JSON.stringify(caja));
      await encabezado(1).click(); await page.waitForTimeout(1200);
      check('elegir después otro servicio no arrastra el aviso de la fecha', await tarjeta(1).getByRole('alert').count() === 0 && await bajoElMenu(1));

      if (!celular) {
        // El calendario de escritorio cuelga de la tarjeta: el acordeón no puede recortarlo.
        await tarjeta(1).locator('[data-date-trigger]').click();
        await page.waitForTimeout(500);
        const visible = await page.evaluate(`(() => { const d = [...document.querySelectorAll('[data-date-popover] button:not([disabled])')].filter((b) => /^\\d+$/.test(b.textContent.trim())).pop(); d.scrollIntoView({ block: 'center', behavior: 'instant' }); const r = d.getBoundingClientRect(); const e = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2); return d === e || d.contains(e); })()`);
        check('el calendario se ve entero, sin recortes', visible === true);
      }

      // Desde la home: ?option= llega con ese servicio abierto y a la vista.
      await page.goto(`${SITIO}/shows/flujos-varios?option=${idsVarios[2]}`);
      await page.waitForLoadState('networkidle');
      await page.waitForTimeout(2000);
      check('viniendo de elegir el servicio en la home, llega abierto y arriba', await abiertas() === '2' && await bajoElMenu(2), `${await abiertas()} ${await arriba(2)}`);
      await captura(page, `acordeon-desde-home-${celular ? 'celular' : 'escritorio'}`);
    }, { celular });

    await escenario(`Acordeón en el Catálogo del recomendador (${celular ? 'celular' : 'escritorio'})`, async (page) => {
      await entrar(page, 'seller');
      await page.goto(`${SITIO}/seller/catalogo`);
      await page.getByRole('button', { name: /Casa de prueba varios/ }).first().click();
      const tarjeta = (i: number) => page.locator(`[data-reveal="option-${idsVarios[i]}"]`);
      const encabezado = (i: number) => tarjeta(i).locator('[aria-expanded]').first();
      await encabezado(0).waitFor();
      const abiertas = async () => (await Promise.all(idsVarios.map((_, i) => encabezado(i).getAttribute('aria-expanded')))).map((v, i) => (v === 'true' ? i : -1)).filter((i) => i >= 0).join(',');
      check('los servicios arrancan cerrados, con precios', await abiertas() === '' && /USD 110/.test(await tarjeta(1).innerText()) && /USD 40/.test(await tarjeta(1).innerText()) && !/Detalle de/.test(await tarjeta(1).innerText()));
      await captura(page, `catalogo-acordeon-${celular ? 'celular' : 'escritorio'}`);
      for (const i of [1, 2, 3]) { await encabezado(i).click(); await page.waitForTimeout(1300); }
      check('quedan dos abiertas como máximo', await abiertas() === '2,3', await abiertas());
      const y = (await tarjeta(3).boundingBox())?.y ?? -1;
      check('la recién abierta queda a la vista', y >= 0 && y < 400, String(y));
      await tarjeta(3).getByRole('button', { name: /Reservar esta opción/ }).click();
      await page.locator('#bf-name').waitFor();
      check('desde la tarjeta abierta se reserva', await abiertas() === '2,3');
    }, { celular });
  }

  await escenario('Tarjeta del servicio: traslado con hotel y botón para seguir', async (page) => {
    await page.goto(`${SITIO}/shows/flujos-opcional?ref=${CODIGO}`);
    await page.waitForLoadState('networkidle');
    const cerrar = page.getByRole('button', { name: /Explorar/ });
    await cerrar.waitFor({ state: 'visible', timeout: 10000 }).then(() => cerrar.click()).catch(() => {});
    const card = page.locator('[id^=product-option-]').first();
    check('sin fecha, la tarjeta dice qué falta', /Elegí la fecha del servicio para seguir/.test(await card.innerText()));
    await card.getByRole('button', { name: 'Sí', exact: true }).click();
    check('con traslado pedido aparece el buscador de hotel en la tarjeta', await card.getByPlaceholder('Nombre del hotel o barrio...').isVisible());
    await elegirHotel(page, card, CENTRO);
    // Escribir un espacio en la habitación no puede "apretar" la tarjeta ni perderse.
    await card.getByPlaceholder(/Ej: 305/).fill('');
    await card.getByPlaceholder(/Ej: 305/).pressSequentially('Suite 12');
    check('la habitación se escribe completa (con espacio)', (await card.getByPlaceholder(/Ej: 305/).inputValue()) === 'Suite 12');
    await card.getByRole('button', { name: /Continuar con la reserva/ }).click();
    await page.waitForTimeout(400);
    check('sin fecha no deja seguir y lo dice', /Seleccioná primero la fecha del servicio/.test(await card.innerText()) && await page.locator('#checkout-terms').count() === 0);
    await page.getByRole('button', { name: 'Pagar con Tarjeta' }).first().click();
    await page.waitForTimeout(300);
    check('desde "Tu elección" tampoco se sigue sin fecha', await page.locator('#checkout-terms').count() === 0);
    await elegirFecha(page); // el calendario no se abre solo: el aviso lleva hasta la fecha y la persona lo toca
    await page.waitForTimeout(300);
    check('al elegir la fecha, el aviso se va', !/Seleccioná primero la fecha del servicio/.test(await card.innerText()));
    const resumen = await page.locator('aside').innerText();
    check('"Tu elección" muestra la casa, el precio por adulto, el traslado y el hotel',
      /Casa de prueba opcional/.test(resumen) && /1 × USD/.test(resumen) && /Traslado/.test(resumen) && resumen.includes(CENTRO), resumen.slice(0, 400));
    await page.evaluate('window.scrollTo(0, document.body.scrollHeight)');
    await page.waitForTimeout(400);
    await page.locator('aside').getByRole('button', { name: /Cena de prueba/ }).click();
    await page.waitForTimeout(1200);
    const enPantalla = await page.evaluate(`(() => { const r = document.querySelector('[id^=product-option-]').getBoundingClientRect(); return r.top < window.innerHeight && r.bottom > 0; })()`);
    check('tocar el servicio en "Tu elección" lleva a su tarjeta', enPantalla === true);
    await card.getByRole('button', { name: /Continuar con la reserva/ }).click();
    const form = page.locator('form').filter({ has: page.locator('#checkout-terms') });
    await form.waitFor({ state: 'visible' });
    check('el formulario llega con la habitación cargada', (await form.getByPlaceholder(/Ej: 305/).inputValue()) === 'Suite 12');
    await completarDatos(page, form, 'Turista Tarjeta');
    await form.locator('button[type=submit]').click();
    await page.waitForTimeout(1500);
    const h = (await pool.query(`SELECT payload FROM checkout_holds WHERE payload->'customer'->>'name' = 'Turista Tarjeta'`)).rows[0];
    check('la reserva sale con el hotel y la habitación elegidos en la tarjeta',
      String(h?.payload.item.transfer_hotel ?? '').startsWith(CENTRO) && h?.payload.item.transfer_room === 'Suite 12', JSON.stringify(h?.payload?.item));
  }, { celular: false });

  await escenario('Turista en portugués: PIX imitado y aviso de hotel', async (page) => {
    await page.goto(`${SITIO}/shows/flujos-opcional?ref=${CODIGO}`);
    await page.waitForLoadState('networkidle');
    const cerrar = page.getByRole('button', { name: /Explorar/ });
    await cerrar.waitFor({ state: 'visible', timeout: 4000 }).then(() => cerrar.click()).catch(() => {});
    await page.getByRole('button', { name: 'Cambiar idioma a PT' }).first().click();
    await page.waitForTimeout(800);
    await elegirFecha(page);
    await page.getByRole('button', { name: /PIX/ }).first().click();
    const form = page.locator('form').filter({ has: page.locator('#checkout-terms') });
    await completarDatos(page, form, 'Turista Pix');
    await form.getByRole('button', { name: 'Sim', exact: true }).click();
    await form.locator('button[type=submit]').click();
    await page.waitForTimeout(800);
    check('el aviso de hotel sale en portugués', /Escolha o hotel onde vamos buscar você/.test(await texto(page)));
    const enPt = await form.innerText();
    check('la sección de traslado y el buscador de hotel están en portugués',
      /Quer adicionar transporte/.test(enPt) && /Busque seu hotel/.test(enPt) && /Número do quarto/i.test(enPt)
      && !/Buscá tu hotel|Querés agregar|Número de habitación/i.test(enPt), enPt.slice(enPt.indexOf('transporte') - 80, enPt.indexOf('transporte') + 200));
    await captura(page, 'portugues-sin-hotel');
    await elegirHotel(page, form, CENTRO, 'Nome do hotel ou bairro...');
    await form.locator('button[type=submit]').click();
    await page.waitForURL(/checkout\/pix/);
    await page.waitForTimeout(2000);
    await captura(page, 'portugues-pix');
    const h = (await pool.query(`SELECT payload FROM checkout_holds WHERE payload->'customer'->>'name' = 'Turista Pix'`)).rows[0];
    check('PIX queda esperando el pago con USD 110 y el hotel', h?.payload.total_usd === 110 && String(h.payload.item.transfer_hotel).startsWith(CENTRO), JSON.stringify(h?.payload?.item));
  }, { celular: false });

  check('ninguna pantalla tiró errores', erroresPagina.length === 0, erroresPagina.slice(0, 3).join(' | '));
  // La consulta del dólar oficial corre sola cada 30 min: queda cortada. Cualquier otro intento es falla.
  const otros = bloqueados.filter((b) => !b.includes('dolarapi.com'));
  check('nada salió a internet (la API no intentó hablar con ningún servicio)', otros.length === 0, otros.slice(0, 3).join(' | '));
} catch (e) {
  check('el recorrido terminó sin errores', false, (e as Error).message);
} finally {
  await navegador.close();
  await limpiar().catch((e) => hallazgos.push(`no se pudo limpiar: ${(e as Error).message}`));
  await pool.query(`DELETE FROM auth.users WHERE id = $1`, [idVend]).catch(() => {});
  await settings.setBookingHorizonMonths(horizonte);
  await settings.setModifyWindow(ventana);
  for (const [k, v] of guardados) await pool.query(`INSERT INTO settings (key, value) VALUES ($1, $2::jsonb) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`, [k, JSON.stringify(v)]);
  if (existsSync(dirEmails)) for (const f of readdirSync(dirEmails)) if (!emailsPrevios.has(f)) unlinkSync(join(dirEmails, f));
  decir(`\nCapturas en ${CAPTURAS}`);
  for (const h of hallazgos) decir(` • ${h}`);
  decir(`${ok} OK, ${mal} fallas`);
  await pool.end().catch(() => {});
  process.exit(mal ? 1 : 0);
}
