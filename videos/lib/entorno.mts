// Entorno de grabación de los videos tutoriales. TODO es imitado, como en el banco de pruebas:
// base LOCAL, pasarelas falsas, login simulado, y el navegador solo puede leer las fotos públicas
// del catálogo y las tipografías. No cobra ni manda nada. Los datos del video son inventados.
//
// Se usa desde los guiones: `npx tsx ../videos/<video>/grabar.mts` (desde api/).
import { readFileSync, existsSync, mkdirSync, rmSync } from 'node:fs';
import { createRequire } from 'node:module';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { homedir, tmpdir } from 'node:os';
import { join, resolve, extname } from 'node:path';
import { instalarPasarelas, usuarios, SUPABASE_URL, NAUTT_URL } from '../../api/scripts/banco/pasarelas.ts';

export const RAIZ = resolve(import.meta.dirname, '..', '..');
export const SITIO = 'https://tangoqr.example.com'; // dirección ficticia: solo este navegador la conoce
const PUERTO = 4995;
const LOGIN = SUPABASE_URL.replace('http:', 'https:');
export const CODIGO = 'VIDEODEMO';

Object.assign(process.env, {
  NODE_ENV: 'test', PORT: String(PUERTO), WEB_ORIGIN: SITIO, API_PUBLIC_URL: SITIO, WEBHOOK_PUBLIC_URL: SITIO,
  MP_ACCESS_TOKEN: 'TEST-banco-de-pruebas', MP_WEBHOOK_SECRET: 'secreto-del-banco-de-pruebas',
  NAUTT_API_KEY: 'ntt_banco_de_pruebas', NAUTT_BASE_URL: NAUTT_URL, NAUTT_WEBHOOK_TOKEN: 'token-del-banco',
  PAYWAY_MODE: 'off', PAYWAY_PUBLIC_KEY: 'publica-falsa-000', PAYWAY_PRIVATE_KEY: 'privada-falsa-000', PAYWAY_SITE_ID: '11111111',
  SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY: 'clave-de-servicio-del-banco-de-pruebas',
  RESEND_API_KEY: 're_banco_de_pruebas', TEST_EMAIL_OVERRIDE: 'banco@ejemplo.com', TEST_EMAIL_DRY_RUN: 'true',
  ADMIN_NOTIFICATION_EMAIL: 'admin-banco@ejemplo.com',
});
instalarPasarelas(); // sin excepciones: ninguna salida a internet desde la API

const { config } = await import('../../api/src/config.ts');
if (!/localhost|127\.0\.0\.1/.test(config.DATABASE_URL)) throw new Error('solo local');
if (!config.MP_ACCESS_TOKEN.startsWith('TEST-') || config.PAYWAY_MODE !== 'off') throw new Error('credenciales reales: no corre');

// Silencia los logs de la API para que no tapen el avance del guion.
export const decir = console.log.bind(console);
for (const k of ['log', 'info', 'warn', 'error'] as const) console[k] = () => {};

const dist = join(tmpdir(), 'tangoqr-web-video');
if (!process.env.SIN_BUILD || !existsSync(dist)) {
  decir('Compilando la web…');
  execFileSync('npx', ['vite', 'build', '--outDir', dist, '--emptyOutDir', '--logLevel', 'error'], {
    cwd: join(RAIZ, 'apps', 'web'), stdio: 'pipe', shell: process.platform === 'win32', // en Windows npx es un .cmd
    env: { ...process.env, HOME: homedir(), VITE_API_URL: SITIO, VITE_SUPABASE_URL: LOGIN, VITE_SUPABASE_ANON_KEY: 'clave-publica-del-banco' },
  });
}

const express = (await import('express')).default as any;
const iniciar = express.application.init;
express.application.init = function (this: any) { iniciar.call(this); this.set('trust proxy', 1); };
export const { pool } = await import('../../api/src/db.ts');
await import('../../api/src/index.ts');
export const settings = await import('../../api/src/services/settings.ts');
export const dormir = (ms: number) => new Promise((r) => setTimeout(r, ms));
await dormir(1500);

const idVend = randomUUID();
export function sesion() {
  const exp = Math.floor(Date.now() / 1000) + 3600 * 6;
  const b = (o: object) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const email = 'recepcion@hotel-demo.example.com';
  const token = `${b({ alg: 'HS256', typ: 'JWT' })}.${b({ sub: idVend, email, exp, role: 'authenticated', aud: 'authenticated' })}.banco`;
  usuarios.set(token, { id: idVend, email });
  return { access_token: token, token_type: 'bearer', expires_in: 3600 * 6, expires_at: exp, refresh_token: 'banco', user: { id: idVend, email, aud: 'authenticated', role: 'authenticated', app_metadata: {}, user_metadata: {}, created_at: new Date().toISOString() } };
}

export async function limpiar() {
  const ids = (await pool.query(`SELECT a.order_id AS id FROM order_attributions a JOIN sellers s ON s.id = a.seller_id WHERE s.code = $1`, [CODIGO])).rows.map((r) => r.id);
  await dormir(600);
  for (const t of ['payment_events', 'order_addons', 'order_attributions', 'order_items', 'seller_notifications']) {
    await pool.query(`DELETE FROM ${t} WHERE order_id = ANY($1)`, [ids]).catch(() => {});
  }
  await pool.query(`DELETE FROM orders WHERE id = ANY($1)`, [ids]);
  await pool.query(`DELETE FROM seller_notifications WHERE seller_id IN (SELECT id FROM sellers WHERE code = $1)`, [CODIGO]).catch(() => {});
  await pool.query(`DELETE FROM sellers WHERE code = $1`, [CODIGO]);
  await pool.query(`DELETE FROM retired_seller_codes WHERE code = $1`, [CODIGO]).catch(() => {});
  await pool.query(`DELETE FROM auth.users WHERE id = $1`, [idVend]).catch(() => {});
}

/** Recomendador de ejemplo (permanente: puede cobrar en efectivo). El nombre es inventado. */
export async function crearRecomendador(nombre: string) {
  await limpiar();
  await pool.query(`INSERT INTO auth.users (id) VALUES ($1)`, [idVend]);
  await pool.query(`INSERT INTO sellers (code, name, contact_email, is_active, is_permanent, card_enabled, supabase_user_id)
    VALUES ($1,$2,'recepcion@hotel-demo.example.com',TRUE,TRUE,TRUE,$3)`, [CODIGO, nombre, idVend]);
  return (await pool.query(`SELECT id, alias FROM sellers WHERE code = $1`, [CODIGO])).rows[0] as { id: number; alias: string };
}

// ─── Navegador ───────────────────────────────────────────
const TIPOS: Record<string, string> = { '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.png': 'image/png', '.jpg': 'image/jpeg', '.webp': 'image/webp', '.json': 'application/json', '.woff2': 'font/woff2' };
// Solo lectura de lo público: fotos del catálogo y tipografías. Nada más sale a internet.
const PERMITIDOS = [/\.supabase\.co\/storage\/v1\/object\/public\//, /^https:\/\/fonts\.(googleapis|gstatic)\.com\//];

async function enrutar(route: any) {
  const req = route.request();
  const url = new URL(req.url());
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
    if (url.pathname.endsWith('/token')) return route.fulfill({ status: 200, headers: cors, contentType: 'application/json', body: JSON.stringify(sesion()) });
    const u = usuarios.get((req.headers().authorization ?? '').replace(/^Bearer /, ''));
    return route.fulfill({ status: u ? 200 : 204, headers: cors, contentType: 'application/json', body: u ? JSON.stringify({ ...u, aud: 'authenticated' }) : '' });
  }
  if (req.method() === 'GET' && PERMITIDOS.some((p) => p.test(req.url()))) return route.continue();
  return route.abort();
}

export const { chromium } = createRequire(join(RAIZ, 'videos', 'package.json'))('playwright-core');
export const ffmpeg: string = createRequire(join(RAIZ, 'videos', 'package.json'))('ffmpeg-static');

export async function abrirNavegador(ancho = 1440, alto = 810, escala = 4 / 3) {
  const navegador = await chromium.launch({ channel: 'chrome', headless: true, args: ['--hide-scrollbars'] });
  const ctx = await navegador.newContext({ viewport: { width: ancho, height: alto }, deviceScaleFactor: escala, locale: 'es-AR', timezoneId: 'America/Argentina/Buenos_Aires', serviceWorkers: 'block', acceptDownloads: true });
  await ctx.grantPermissions(['clipboard-read', 'clipboard-write'], { origin: SITIO }); // para que «Copiar link» muestre «Copiado»
  await ctx.route('**/*', enrutar);
  const page = await ctx.newPage();
  page.setDefaultTimeout(15_000);
  return { navegador, ctx, page };
}

export async function entrarComoRecomendador(page: any) {
  await page.goto(`${SITIO}/seller/login`);
  await page.fill('input[type=email]', 'recepcion@hotel-demo.example.com');
  await page.fill('input[type=password]', 'cualquiera-en-la-prueba');
  await page.locator('form button[type=submit]').click();
  await page.waitForURL((u: URL) => !u.pathname.endsWith('/login'));
}

export async function cerrar() {
  await limpiar();
  await pool.end().catch(() => {});
  process.exit(0);
}
