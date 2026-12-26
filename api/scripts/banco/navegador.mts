// NIVEL 2 del banco de pagos: un navegador real (Chrome, visible) usa TU web como un cliente y un
// admin. Payway es el de PRUEBA de verdad; Mercado Pago, PIX y el login son imitados; la base es la
// local. No mueve plata ni manda emails. Deja una captura de cada paso.
//
//   npm run banco:navegador            (claves de prueba en ~/.tangoqr-pruebas.env)
//
// Por qué visible: Payway rechaza navegadores sin ventana.
import { readFileSync, existsSync, mkdirSync, rmSync, readdirSync, unlinkSync } from 'node:fs';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { homedir, tmpdir } from 'node:os';
import { join, resolve, extname } from 'node:path';
import { instalarPasarelas, mp, usuarios, SUPABASE_URL } from './pasarelas.ts';

const API_DIR = resolve(import.meta.dirname, '..', '..');
const RAIZ = resolve(API_DIR, '..');
const SITIO = 'https://tangoqr.example.com'; // dirección ficticia: solo este navegador la conoce
const PUERTO = 4998;
const LOGIN = SUPABASE_URL.replace('http:', 'https:'); // el que ve el navegador
const CAPTURAS = process.env.BANCO_CAPTURAS ?? join(tmpdir(), 'tangoqr-capturas');
const archivoClaves = process.env.BANCO_CLAVES ?? join(homedir(), '.tangoqr-pruebas.env');
if (!existsSync(archivoClaves)) throw new Error(`Faltan las claves de PRUEBA de Payway en ${archivoClaves}`);
const claves = Object.fromEntries(readFileSync(archivoClaves, 'utf8').split('\n')
  .filter((l) => /^PAYWAY_[A-Z_]+=/.test(l)).map((l) => l.split('=')));

Object.assign(process.env, {
  NODE_ENV: 'test', PORT: String(PUERTO), WEB_ORIGIN: SITIO, API_PUBLIC_URL: SITIO, WEBHOOK_PUBLIC_URL: SITIO,
  MP_ACCESS_TOKEN: 'TEST-banco-de-pruebas', MP_WEBHOOK_SECRET: 'secreto-del-banco-de-pruebas',
  NAUTT_API_KEY: 'ntt_banco_de_pruebas', NAUTT_BASE_URL: 'http://nautt.banco.invalid', NAUTT_WEBHOOK_TOKEN: 'token-del-banco',
  PAYWAY_MODE: 'sandbox', PAYWAY_PUBLIC_KEY: claves.PAYWAY_PUBLIC_KEY, PAYWAY_PRIVATE_KEY: claves.PAYWAY_PRIVATE_KEY,
  PAYWAY_SITE_ID: claves.PAYWAY_SITE_ID, PAYWAY_TEMPLATE_ID: '1',
  SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY: 'clave-de-servicio-del-banco-de-pruebas',
  RESEND_API_KEY: 're_banco_de_pruebas', TEST_EMAIL_OVERRIDE: 'banco@ejemplo.com', TEST_EMAIL_DRY_RUN: 'true',
  ADMIN_NOTIFICATION_EMAIL: 'admin-banco@ejemplo.com',
});
instalarPasarelas({ paywayReal: true }); // 'sandbox' solo habla con el entorno de pruebas de Payway

const { config } = await import('../../src/config.ts');
if (!/localhost|127\.0\.0\.1/.test(config.DATABASE_URL)) throw new Error('solo local');
if (config.PAYWAY_MODE !== 'sandbox' || !config.MP_ACCESS_TOKEN.startsWith('TEST-')) throw new Error('credenciales reales: no corre');

const decir = console.log.bind(console);
const registro: string[] = [];
for (const k of ['log', 'info', 'warn', 'error'] as const) console[k] = (...a: unknown[]) => { registro.push(a.map(String).join(' ')); };

// La web se compila apuntando a la dirección ficticia.
rmSync(CAPTURAS, { recursive: true, force: true });
mkdirSync(CAPTURAS, { recursive: true });
const dist = join(tmpdir(), 'tangoqr-web-banco');
decir('Compilando la web…');
execFileSync('npx', ['vite', 'build', '--outDir', dist, '--emptyOutDir', '--logLevel', 'error'], {
  cwd: join(RAIZ, 'apps', 'web'), stdio: 'pipe',
  env: { PATH: process.env.PATH!, HOME: homedir(), VITE_API_URL: SITIO, VITE_SUPABASE_URL: LOGIN, VITE_SUPABASE_ANON_KEY: 'clave-publica-del-banco' },
});

const express = (await import('express')).default as any;
const iniciar = express.application.init;
express.application.init = function (this: any) { iniciar.call(this); this.set('trust proxy', 1); };
const { pool } = await import('../../src/db.ts');
const dirEmails = join(process.cwd(), 'tmp-test-emails');
const emailsPrevios = new Set(existsSync(dirEmails) ? readdirSync(dirEmails) : []);
await import('../../src/index.ts');
const { chromium } = createRequire(join(RAIZ, 'e2e', 'package.json'))('playwright-core');
const dormir = (ms: number) => new Promise((r) => setTimeout(r, ms));
await dormir(1200);
const inicio = new Date();

// ─── Datos de prueba ─────────────────────────────────────
const CODIGO = 'BANCONAV';
const idAdmin = randomUUID(), idVend = randomUUID();
await pool.query(`DELETE FROM admin_users WHERE email = 'admin-navegador@ejemplo.com'`);
await pool.query(`UPDATE sellers SET supabase_user_id = NULL WHERE code = $1`, [CODIGO]);
const guardados = new Map((await pool.query(`SELECT key, value FROM settings WHERE key IN ('payment_methods','same_day_cutoff')`)).rows.map((r) => [r.key, r.value]));
await pool.query(`INSERT INTO auth.users (id) VALUES ($1)`, [idVend]);
await pool.query(`INSERT INTO admin_users (id, email, role, is_active) VALUES ($1, 'admin-navegador@ejemplo.com', 'super_admin', TRUE)`, [idAdmin]);
await pool.query(
  `INSERT INTO sellers (code, name, contact_email, is_active, is_permanent, card_enabled, supabase_user_id)
   VALUES ($1, 'Vendedor de prueba', 'vendedor-navegador@ejemplo.com', TRUE, TRUE, TRUE, $2)
   ON CONFLICT (code) DO UPDATE SET is_active = TRUE, supabase_user_id = $2`, [CODIGO, idVend]);
const show = (await pool.query(
  `SELECT p.slug, o.id FROM product_options o JOIN products p ON p.id = o.product_id
    WHERE o.is_active AND p.is_active AND cardinality(o.available_days) = 7 AND cardinality(p.available_days) = 7 ORDER BY o.id LIMIT 1`)).rows[0];
const medios = (mercadopago: boolean, payway: boolean) => pool.query(
  `INSERT INTO settings (key, value) VALUES ('payment_methods', $1::jsonb) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
  [JSON.stringify({ mercadopago, payway, pix: true })]);

// ─── Navegador ───────────────────────────────────────────
const TIPOS: Record<string, string> = { '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.json': 'application/json', '.woff2': 'font/woff2' };
const sesion = (id: string, email: string) => {
  const exp = Math.floor(Date.now() / 1000) + 3600;
  const b = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const token = `${b({ alg: 'HS256', typ: 'JWT' })}.${b({ sub: id, email, exp, role: 'authenticated', aud: 'authenticated' })}.banco`;
  usuarios.set(token, { id, email });
  return { access_token: token, token_type: 'bearer', expires_in: 3600, expires_at: exp, refresh_token: 'banco', user: { id, email, aud: 'authenticated', role: 'authenticated', app_metadata: {}, user_metadata: {}, created_at: new Date().toISOString() } };
};
const PERMITIDOS_NAVEGADOR = /(^|\.)(decidir\.com|prismamp\.com|online-metrix\.net|googleapis\.com|gstatic\.com)$/;

let ultimaReserva = '';
let textoFormulario = '';
async function enrutar(route: any) {
  const req = route.request();
  const url = new URL(req.url());
  if (url.origin === SITIO) {
    if (url.pathname.startsWith('/api/')) {
      if (url.pathname.includes('stream')) return route.fulfill({ status: 204 }); // avisos en vivo
      const headers = { ...req.headers() };
      for (const h of ['host', 'content-length', 'accept-encoding']) delete headers[h];
      const r = await fetch(`http://localhost:${PUERTO}${url.pathname}${url.search}`, { method: req.method(), headers, body: req.postDataBuffer() ?? undefined, redirect: 'manual' });
      const h: Record<string, string> = {};
      r.headers.forEach((v, k) => { if (!['content-encoding', 'transfer-encoding', 'content-length'].includes(k)) h[k] = v; });
      const cuerpo = Buffer.from(await r.arrayBuffer());
      // La página se va enseguida a la pasarela: el id de la reserva se anota acá.
      if (url.pathname === '/api/checkout/preferences') ultimaReserva = JSON.parse(cuerpo.toString()).data?.order_public_id ?? '';
      return route.fulfill({ status: r.status, headers: h, body: cuerpo });
    }
    const archivo = join(dist, url.pathname);
    const sirve = extname(url.pathname) && existsSync(archivo) ? archivo : join(dist, 'index.html');
    return route.fulfill({ status: 200, contentType: TIPOS[extname(sirve)] ?? 'text/html; charset=utf-8', body: readFileSync(sirve) });
  }
  if (url.origin === new URL(LOGIN).origin) {
    const cors = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*', 'access-control-allow-methods': '*' };
    if (req.method() === 'OPTIONS') return route.fulfill({ status: 204, headers: cors });
    const quien = (email: string) => (email?.startsWith('admin') ? sesion(idAdmin, 'admin-navegador@ejemplo.com') : sesion(idVend, 'vendedor-navegador@ejemplo.com'));
    if (url.pathname.endsWith('/token')) return route.fulfill({ status: 200, headers: cors, contentType: 'application/json', body: JSON.stringify(quien(req.postDataJSON()?.email)) });
    const u = usuarios.get((req.headers().authorization ?? '').replace(/^Bearer /, ''));
    return route.fulfill({ status: u ? 200 : 204, headers: cors, contentType: 'application/json', body: u ? JSON.stringify({ ...u, aud: 'authenticated' }) : '' });
  }
  if (url.hostname === 'mp.banco.invalid') {
    // Pantalla IMITADA de Mercado Pago, con aprobar y rechazar.
    const pref = mp.preferencias.find((p) => url.pathname.includes(p.id));
    const r = url.searchParams.get('resultado');
    if (r && pref) {
      mp.pagar(pref.ref, r === 'aprobar' ? 'approved' : 'rejected');
      const vuelta = `${SITIO}/checkout/${r === 'aprobar' ? 'success' : 'failure'}?order=${pref.ref}`;
      return route.fulfill({ status: 200, contentType: 'text/html', body: `<script>location.href=${JSON.stringify(vuelta)}</script>` });
    }
    return route.fulfill({ status: 200, contentType: 'text/html; charset=utf-8', body: `<body style="font-family:sans-serif;text-align:center;padding:60px"><h2>Mercado Pago (imitado)</h2><p>ARS ${pref?.monto}</p><a href="?resultado=aprobar">Aprobar pago</a> &nbsp; <a href="?resultado=rechazar">Rechazar pago</a></body>` });
  }
  if (PERMITIDOS_NAVEGADOR.test(url.hostname) && url.hostname !== 'live.decidir.com') return route.continue();
  // Fotos de los shows: se dejan cargar para que las capturas se vean como las ve el cliente.
  if (req.method() === 'GET' && req.resourceType() === 'image') return route.continue();
  return route.abort();
}

const navegador = await chromium.launch({ channel: 'chrome', headless: false });
let ok = 0, mal = 0, foto = 0;
const hallazgos: string[] = [];
const check = (n: string, pasa: boolean, d = '') => { if (pasa) ok++; else { mal++; hallazgos.push(`${n} ${d}`); } decir(`${pasa ? '✓' : '✗'} ${n}${!pasa && d ? `  → ${d}` : ''}`); };
const erroresPagina: string[] = [];

async function pestana(vista = { width: 1200, height: 900 }) {
  const ctx = await navegador.newContext({ viewport: vista, locale: 'es-AR' });
  await ctx.route('**/*', enrutar);
  const page = await ctx.newPage();
  page.setDefaultTimeout(25_000);
  page.on('pageerror', (e: Error) => erroresPagina.push(e.message));
  page.on('dialog', (d: any) => { registro.push(`diálogo: ${d.message()}`); d.accept(); });
  return page;
}
const captura = async (page: any, nombre: string, completa = false) => {
  await page.screenshot({ path: join(CAPTURAS, `${String(++foto).padStart(2, '0')}-${nombre}.png`), fullPage: completa });
};
const texto = async (page: any) => (await page.innerText('body')).replace(/\s+/g, ' ');
const esperarTexto = (page: any, re: RegExp, ms = 30_000) => page.waitForFunction((s: string) => new RegExp(s, 'i').test(document.body.innerText), re.source, { timeout: ms });
const ordenDe = async (id: string) => (await pool.query(`SELECT status::text AS status, card_provider, total_usd::float AS usd, total_ars::float AS ars FROM orders WHERE public_id = $1`, [id])).rows[0];

/** Completa el formulario de la web y toca "Pagar con Tarjeta". */
async function comprarEnLaWeb(page: any, nombre: string) {
  await page.goto(`${SITIO}/shows/${show.slug}?ref=${CODIGO}`);
  await page.waitForLoadState('networkidle');
  const cerrar = page.locator('button[aria-label="Cerrar"], button[aria-label="Close"]').first();
  if (await cerrar.isVisible().catch(() => false)) await cerrar.click(); // bienvenida del recomendador
  await captura(page, `${nombre}-show`);
  // La fecha del servicio es obligatoria: el primer día habilitado, en la tarjeta del servicio elegido.
  const card = page.locator('[id^=product-option-][data-selected=true]').first();
  await card.locator('[data-date-trigger]').click();
  await card.locator('[data-date-popover] button:not([disabled])').filter({ hasText: /^\d+$/ }).first().click();
  await page.getByRole('button', { name: 'Pagar con Tarjeta' }).first().click();
  const form = page.locator('form').filter({ has: page.locator('#checkout-terms') });
  await form.locator('input[type=text]').first().fill('Prueba Turista');
  await form.locator('input[type=tel]').fill('5491133334444');
  const mails = form.locator('input[type=email]');
  for (let i = 0; i < await mails.count(); i++) await mails.nth(i).fill('cliente-navegador@ejemplo.com');
  await form.locator('button[aria-haspopup="listbox"]').last().click(); // nacionalidad
  await page.getByRole('option', { name: 'Brasil' }).click();
  await form.locator('label:has(#checkout-terms)').click();
  await captura(page, `${nombre}-formulario`);
  textoFormulario = await texto(page);
  ultimaReserva = '';
  await form.locator('button[type=submit]').click();
  await page.waitForURL((u: URL) => u.origin !== SITIO);
  return ultimaReserva;
}

/** Recorre el formulario de Payway de prueba con la tarjeta de prueba. */
async function pagarEnPayway(page: any, nombre: string) {
  await page.waitForURL(/decidir\.com\/web\/checkout/);
  // Al reintentar, Payway puede volver directo al paso de la tarjeta.
  await page.waitForSelector('input[name=firstName], input[name=cardNumber]', { timeout: 60_000 });
  await captura(page, `${nombre}-payway-datos`, true);
  const seguirPaso = () => page.locator('button:has-text("Continuar"):visible').last().click();
  if (await page.locator('input[name=firstName]').count()) {
  await page.fill('input[name=firstName]', 'Prueba');
  await page.fill('input[name=lastName]', 'Turista');
  await page.locator('input[name=birthDate]').pressSequentially('15/05/1990');
  await page.locator('input[name=documentNumber]').pressSequentially('30123456');
  for (const rotulo of ['Seleccioná tu provincia', 'Seleccioná tu localidad']) {
    await page.getByText(rotulo).click(); await page.waitForTimeout(700);
    await page.keyboard.press('ArrowDown');
    const op = page.locator('[role=option]:visible, li:visible, .option:visible');
    if (await op.count()) await op.first().click(); else await page.keyboard.press('Enter');
    await page.waitForTimeout(1200);
  }
  await page.locator('input[name=street]').fill('Avenida Corrientes');
  await page.locator('input[name=streetNumber]').pressSequentially('1234');
  await page.locator('input[name=zipCode]').pressSequentially('1043');
  await page.locator('input[name=zipCode]').press('Tab');
  await seguirPaso();
  }
  const tipear = async (campo: string, v: string) => { const c = page.locator(`input[name=${campo}]`).first(); await c.click(); await c.pressSequentially(v, { delay: 40 }); };
  await tipear('cardNumber', '4507990000004905'); // tarjeta de PRUEBA
  await tipear('expiryDate', '1230'); await tipear('cardHolderName', 'PRUEBA TURISTA'); await tipear('cvv', '123');
  await page.keyboard.press('Tab'); await page.waitForTimeout(1500);
  await seguirPaso();
  await page.locator('button:has-text("Confirmar compra")').click();
  await esperarTexto(page, /Aprobado|Rechazado/);
  await captura(page, `${nombre}-payway-resultado`);
  return /Aprobado/i.test(await texto(page)) ? null : /Motivo de rechazo ([^\n]{0,60})/i.exec(await texto(page))?.[1] ?? 'rechazado';
}

/** Paga; si el entorno de prueba rechaza, comprueba que no haya reserva y vuelve a intentar. */
async function pagarConReintento(page: any, nombre: string, reservaId: () => string) {
  for (let intento = 1; intento <= 3; intento++) {
    const motivo = await pagarEnPayway(page, `${nombre}${intento > 1 ? `-intento${intento}` : ''}`);
    if (!motivo) return;
    decir(`  (Payway de prueba rechazó el intento ${intento}: ${motivo})`);
    const id = reservaId();
    await fetch(`http://localhost:${PUERTO}/api/checkout/orders/${id}/sync`, { method: 'POST' });
    check('un rechazo de Payway no crea la reserva', !(await ordenDe(id)));
    await page.getByRole('button', { name: 'Intentar nuevamente' }).click();
    await page.waitForTimeout(3000);
  }
  throw new Error('Payway de prueba rechazó tres veces seguidas');
}

/** Después de pagar, Payway tarda ~11 s en devolver al cliente a la tienda. */
async function volverATienda(page: any) {
  await page.waitForURL((u: URL) => u.origin === SITIO, { timeout: 45_000 });
}

async function escenario(nombre: string, vista: { width: number; height: number } | undefined, fn: (page: any) => Promise<void>) {
  decir(`\n── ${nombre}`);
  const page = await pestana(vista);
  try { await fn(page); }
  catch (e) {
    await captura(page, 'ERROR').catch(() => {});
    const m = (e as Error).message;
    const buscaba = /waiting for (.*)/.exec(m)?.[1] ?? '';
    check(`${nombre}: se pudo recorrer`, false, `${m.split('\n')[0]} ${buscaba.slice(0, 140)}`);
  } finally { await page.context().close(); }
}

try {
  let pagada = '';
  await escenario('Cliente compra y paga con Payway (Mercado Pago apagado)', undefined, async (page) => {
    await medios(false, true); await dormir(5500); // la API recuerda los interruptores 5 s
    const reserva = await comprarEnLaWeb(page, 'compra');
    check('con Payway como única tarjeta no se ofrece "dinero en cuenta"', !/dinero en cuenta/i.test(textoFormulario), textoFormulario.slice(-200));
    await page.waitForURL(/decidir\.com/);
    check('"Pagar con Tarjeta" lleva al formulario de Payway', true);
    await pagarConReintento(page, 'compra', () => reserva);
    check('Payway aprueba el pago de prueba', /Aprobado/i.test(await texto(page)));
    await volverATienda(page);
    pagada = new URL(page.url()).searchParams.get('order') ?? '';
    check('vuelve a la página de éxito de la tienda', page.url().includes('/checkout/success'), page.url());
    await esperarTexto(page, /Pagada/).catch(() => {});
    await captura(page, 'compra-exito', true);
    const o = await ordenDe(pagada);
    check('la reserva queda pagada por Payway', o?.status === 'paid' && o.card_provider === 'payway', JSON.stringify(o));
    check('la pantalla le muestra "Pagada" al cliente', /Pagada/.test(await texto(page)), (await texto(page)).slice(0, 200));
  });

  await escenario('Admin reintegra desde el panel', undefined, async (page) => {
    if (!pagada) throw new Error('no hay una compra pagada para reintegrar');
    await page.goto(`${SITIO}/admin/login`);
    await page.fill('input[type=email]', 'admin-navegador@ejemplo.com');
    await page.fill('input[type=password]', 'cualquiera-en-la-prueba');
    await page.locator('form button[type=submit]').click();
    await page.waitForURL((u: URL) => !u.pathname.endsWith('/login'));
    await page.goto(`${SITIO}/admin/orders/${pagada}`);
    await esperarTexto(page, /Reintegrar/);
    await captura(page, 'admin-orden', true);
    check('el detalle dice que cobró Payway', /Tarjeta · Payway/i.test(await texto(page)));
    const antes = await ordenDe(pagada);
    const reintegrar = async (monto?: number) => {
      await page.getByRole('button', { name: /Reintegrar al cliente/ }).click();
      if (monto) { await page.getByRole('button', { name: 'Monto manual' }).click(); await page.locator('input[type=number]').last().fill(String(monto)); }
      await captura(page, monto ? 'admin-reintegro-parcial' : 'admin-reintegro-total');
      await page.getByRole('button', { name: monto ? `Reintegrar USD ${monto}` : 'Confirmar reintegro total' }).click();
      await page.waitForTimeout(6000);
    };
    await reintegrar(10);
    let o = await ordenDe(pagada);
    check('reintegro parcial de USD 10: Payway lo acepta y la orden sigue pagada', o.status === 'paid' && Math.abs(o.usd - (antes.usd - 10)) < 0.01, JSON.stringify(o));
    await page.reload(); await esperarTexto(page, /Reintegrar/);
    await reintegrar();
    o = await ordenDe(pagada);
    check('reintegro total del saldo: la orden queda reintegrada', o.status === 'refunded', JSON.stringify(o));
    await page.reload(); await page.waitForLoadState('networkidle');
    await captura(page, 'admin-orden-reintegrada', true);
    const t = await texto(page);
    check('la orden reintegrada no muestra comisión pendiente de pagar', !/Le liquidamos/i.test(t) && /no hay nada que liquidar/i.test(t));
  });

  await escenario('Respaldo: Mercado Pago rechaza y el cliente prueba con Payway (celular)', { width: 390, height: 844 }, async (page) => {
    await medios(true, true); await dormir(5500);
    const reserva = await comprarEnLaWeb(page, 'respaldo');
    await page.waitForURL(/mp\.banco\.invalid/);
    await page.getByText('Rechazar pago').click();
    await page.waitForURL(/checkout\/failure/);
    await esperarTexto(page, /otra vía/);
    await captura(page, 'respaldo-rechazo', true);
    check('tras el rechazo se ofrece "Probar con otra vía"', true);
    await page.getByRole('button', { name: /Probar con otra vía/ }).click();
    await pagarConReintento(page, 'respaldo', () => reserva);
    await volverATienda(page);
    const id = new URL(page.url()).searchParams.get('order') ?? '';
    await esperarTexto(page, /Pagada/).catch(() => {});
    await captura(page, 'respaldo-exito', true);
    const o = await ordenDe(id);
    check('termina pagada por Payway', o?.status === 'paid' && o.card_provider === 'payway', JSON.stringify(o));
  });

  await escenario('Cliente cancela en el formulario de Payway', { width: 390, height: 844 }, async (page) => {
    await medios(false, true); await dormir(5500);
    await comprarEnLaWeb(page, 'cancela');
    await page.waitForSelector('input[name=firstName]', { timeout: 60_000 });
    await page.getByText('Cancelar', { exact: true }).first().click();
    const confirmar = page.getByRole('button', { name: /^(Sí|Si|Aceptar|Confirmar|Salir)/ }).first();
    if (await confirmar.isVisible({ timeout: 3000 }).catch(() => false)) await confirmar.click();
    await volverATienda(page);
    await page.waitForLoadState('networkidle'); await page.waitForTimeout(1500);
    await captura(page, 'cancela-vuelta', true);
    const t = await texto(page);
    check('vuelve a la página de pago no completado', page.url().includes('/checkout/failure'), page.url());
    check('se le ofrece volver a intentar (sin hablar de "otra vía")', /Volver a intentar/.test(t) && !/otra vía/i.test(t), t.slice(0, 250));
  });

  check('ninguna pantalla tiró errores', erroresPagina.length === 0, erroresPagina.slice(0, 3).join(' | '));
} catch (e) {
  check('el recorrido terminó sin errores', false, (e as Error).message);
} finally {
  await navegador.close();
  await dormir(800);
  const ids = (await pool.query(`SELECT id FROM orders WHERE ref_code = $1`, [CODIGO])).rows.map((r) => r.id);
  const borrar = (sql: string, p: unknown[]) => pool.query(sql, p).catch((e) => decir('  (limpieza)', e.message));
  for (const t of ['order_addons', 'payment_events', 'order_attributions', 'order_items']) await borrar(`DELETE FROM ${t} WHERE order_id = ANY($1)`, [ids]);
  await borrar(`DELETE FROM orders WHERE id = ANY($1)`, [ids]);
  await borrar(`DELETE FROM checkout_holds WHERE payload->>'ref_code' = $1`, [CODIGO]);
  await borrar(`DELETE FROM payment_events WHERE order_id IS NULL AND created_at >= $1`, [inicio]);
  await borrar(`DELETE FROM seller_notifications WHERE seller_id IN (SELECT id FROM sellers WHERE code = $1)`, [CODIGO]);
  await borrar(`DELETE FROM sellers WHERE code = $1`, [CODIGO]);
  await borrar(`DELETE FROM admin_users WHERE id = $1`, [idAdmin]);
  await borrar(`DELETE FROM auth.users WHERE id = $1`, [idVend]);
  const previo = guardados.get('payment_methods');
  if (previo) await borrar(`UPDATE settings SET value = $1::jsonb WHERE key = 'payment_methods'`, [JSON.stringify(previo)]);
  else await borrar(`DELETE FROM settings WHERE key = 'payment_methods'`, []);
  if (existsSync(dirEmails)) for (const f of readdirSync(dirEmails)) if (!emailsPrevios.has(f)) unlinkSync(join(dirEmails, f));
  if (process.env.BANCO_REGISTRO) decir(registro.filter((l) => /error|CRITICAL|failed|diálogo|payway/i.test(l)).slice(-15).join('\n'));
  if (hallazgos.length) decir(`\nFallas:\n- ${hallazgos.join('\n- ')}`);
  decir(`\nCapturas en ${CAPTURAS}\n${ok} OK, ${mal} fallas · datos de prueba borrados`);
  await pool.end();
  process.exit(mal ? 1 : 0);
}
