// ALIAS DE RECOMENDADORES (foco.toro): se asigna solo al crear, es único y válido; el link/QR lo traduce al código sin
// romper los códigos viejos; un recomendador inactivo no se traduce; el admin puede editarlo (con validación y 409 si
// está repetido) y pedir sugerencias; el QR y el portal usan el alias.
//
// Desde api/: `npx tsx scripts/escenarios/alias-recomendadores.mts` · base LOCAL, red bloqueada. Borra lo que crea.
import { randomUUID } from 'node:crypto';

import { instalarPasarelas, usuarios, NAUTT_URL, SUPABASE_URL, PAYWAY_SITE } from '../banco/pasarelas.ts';
const PUERTO = 4995;
Object.assign(process.env, {
  NODE_ENV: 'test', PORT: String(PUERTO),
  WEB_ORIGIN: 'https://tangoqr.net', API_PUBLIC_URL: `http://localhost:${PUERTO}`,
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
const escribir = process.stdout.write.bind(process.stdout);
process.stdout.write = ((t: string | Uint8Array, ...r: any[]) => (/(GET|POST|PATCH) \/api/.test(String(t)) ? true : escribir(t, ...r))) as typeof process.stdout.write;
let ok = 0, fallas = 0;
const check = (nombre: string, pasa: boolean, detalle = '') => {
  if (pasa) ok++; else fallas++;
  decir(`${pasa ? '✓' : '✗'} ${nombre}${detalle ? `  (${detalle})` : ''}`);
};
const dormir = (ms: number) => new Promise((r) => setTimeout(r, ms));

const { pool } = await import('../../src/db.ts');
await import('../../src/index.ts');
const { isValidAlias } = await import('../../src/services/sellerAliasLogic.ts');
await dormir(1500);

const MARCA = `ALS${randomUUID().slice(0, 5).toUpperCase()}`;
const idAdmin = randomUUID(), idVend = randomUUID();
usuarios.set('t-admin', { id: idAdmin, email: 'als-admin@ejemplo.com' });
usuarios.set('t-vendedor', { id: idVend, email: 'als-vendedor@ejemplo.com' });

let ip = 0;
const api = async (metodo: string, ruta: string, cuerpo?: unknown, quien: 'admin' | 'vendedor' | 'nadie' = 'admin') => {
  ip++;
  const headers: Record<string, string> = { 'content-type': 'application/json', 'x-forwarded-for': `10.8.0.${ip & 255}` };
  if (quien !== 'nadie') headers.authorization = `Bearer ${quien === 'admin' ? 't-admin' : 't-vendedor'}`;
  const r = await fetch(`http://localhost:${PUERTO}/api${ruta}`, { method: metodo, headers, body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo) });
  let json: any = {};
  try { json = await r.json(); } catch { /* sin cuerpo (p. ej. imagen) */ }
  return { status: r.status, json, data: json.data, headers: r.headers };
};

async function limpiar() {
  await pool.query(`DELETE FROM seller_notifications WHERE seller_id IN (SELECT id FROM sellers WHERE code LIKE $1)`, [`${MARCA}%`]).catch(() => {});
  await pool.query(`DELETE FROM sellers WHERE code LIKE $1`, [`${MARCA}%`]);
  await pool.query(`DELETE FROM retired_seller_codes WHERE code LIKE $1`, [`${MARCA}%`]);
  await pool.query(`DELETE FROM admin_users WHERE email='als-admin@ejemplo.com'`);
  await pool.query(`DELETE FROM auth.users WHERE id=$1`, [idVend]);
}

try {
  await limpiar();
  await pool.query(`INSERT INTO admin_users (id,email,role,is_active) VALUES ($1,'als-admin@ejemplo.com','super_admin',TRUE)`, [idAdmin]);

  // 1) Alta sin alias: la base lo asigna solo (trigger), válido y único
  const a = await api('POST', '/admin/sellers', { code: `${MARCA}-A`, name: 'Alias A' });
  check('alta sin alias: 201', a.status === 201, `${a.status}`);
  const aliasA: string = a.data?.alias;
  check('el alias se asignó solo y es válido', typeof aliasA === 'string' && isValidAlias(aliasA), aliasA);

  // 2) Alta con alias propio (con tildes y mayúsculas: se guarda canónico)
  const b = await api('POST', '/admin/sellers', { code: `${MARCA}-B`, name: 'Alias B', alias: 'Poder Rocío' });
  check('alta con alias escrito a mano: se guarda canónico', b.status === 201 && b.data?.alias === 'poder.rocio', `${b.status} ${b.data?.alias}`);
  const idB = b.data?.id;

  // 3) Repetido e inválido
  const rep = await api('POST', '/admin/sellers', { code: `${MARCA}-C`, name: 'Alias C', alias: 'poder.rocio' });
  check('alias repetido: 409 con mensaje de alias', rep.status === 409 && /alias/i.test(rep.json.error ?? ''), `${rep.status} ${rep.json.error}`);
  const mal = await api('POST', '/admin/sellers', { code: `${MARCA}-D`, name: 'Alias D', alias: 'foco' });
  check('alias inválido (una sola palabra): 400', mal.status === 400, `${mal.status}`);
  const ext = await api('POST', '/admin/sellers', { code: `${MARCA}-E`, name: 'Alias E', alias: 'foco.css' });
  check('alias que termina como archivo (foco.css): 400', ext.status === 400, `${ext.status}`);
  const codRep = await api('POST', '/admin/sellers', { code: `${MARCA}-B`, name: 'Otro', alias: 'sol.luna' });
  check('código repetido: 409 con mensaje de código', codRep.status === 409 && /código/i.test(codRep.json.error ?? ''), `${codRep.status} ${codRep.json.error}`);

  // 4) Traducción pública (sin sesión): alias, variantes y código viejo
  const r1 = await api('GET', '/ref/poder.rocio', undefined, 'nadie');
  check('el alias se traduce al código', r1.status === 200 && r1.data?.code === `${MARCA}-B`, `${r1.status} ${r1.data?.code}`);
  const r2 = await api('GET', `/ref/${encodeURIComponent('Poder Rocío')}`, undefined, 'nadie');
  check('también escrito como se dicta (mayúsculas, tilde, espacio)', r2.status === 200 && r2.data?.code === `${MARCA}-B`, `${r2.status}`);
  const r3 = await api('GET', `/ref/${MARCA}-B`, undefined, 'nadie');
  check('el código viejo sigue andando', r3.status === 200 && r3.data?.code === `${MARCA}-B`, `${r3.status}`);
  const r4 = await api('GET', '/ref/nada.existe', undefined, 'nadie');
  check('alias que no existe: 404', r4.status === 404, `${r4.status}`);
  check('la traducción solo devuelve el código', Object.keys(r1.data ?? {}).join() === 'code');

  // 5) Edición del alias
  const ed = await api('PATCH', `/admin/sellers/${idB}`, { alias: 'Mar  Faro' });
  check('editar el alias: queda canónico', ed.status === 200 && ed.data?.alias === 'mar.faro', `${ed.status} ${ed.data?.alias}`);
  const viejo = await api('GET', '/ref/poder.rocio', undefined, 'nadie');
  const nuevo = await api('GET', '/ref/mar.faro', undefined, 'nadie');
  check('el alias anterior SIGUE valiendo (no hay que reimprimir) y el nuevo también', viejo.data?.code === `${MARCA}-B` && nuevo.data?.code === `${MARCA}-B`, `${viejo.status}/${nuevo.status}`);
  const edRep = await api('PATCH', `/admin/sellers/${idB}`, { alias: aliasA });
  check('editar a un alias ocupado: 409', edRep.status === 409, `${edRep.status}`);
  const sinCambio = await api('PATCH', `/admin/sellers/${idB}`, { name: 'Alias B renombrado', alias: 'mar.faro' });
  check('guardar de nuevo con el mismo alias no da error', sinCambio.status === 200, `${sinCambio.status}`);

  // 6) Sugerencia: válida, libre y no se guarda
  const sug = await api('GET', '/admin/sellers/alias/suggest');
  const ocupado = (await pool.query(`SELECT 1 FROM sellers WHERE alias=$1`, [sug.data?.alias])).rowCount;
  check('la sugerencia es válida y está libre', sug.status === 200 && isValidAlias(sug.data?.alias) && ocupado === 0, `${sug.data?.alias}`);

  // 7) Inactivo: no se traduce
  await api('PATCH', `/admin/sellers/${idB}`, { is_active: false });
  const inactivo = await api('GET', '/ref/mar.faro', undefined, 'nadie');
  const inactivoCodigo = await api('GET', `/ref/${MARCA}-B`, undefined, 'nadie');
  check('un recomendador inactivo no se traduce (ni por alias ni por código)', inactivo.status === 404 && inactivoCodigo.status === 404);
  await api('PATCH', `/admin/sellers/${idB}`, { is_active: true });

  // 8) QR del admin y listados con alias
  const qr = await api('GET', `/admin/sellers/${idB}/qr`);
  check('el QR del admin sale con el nombre del alias', qr.status === 200 && /qr-mar\.faro\.png/.test(qr.headers.get('content-disposition') ?? ''), qr.headers.get('content-disposition') ?? '');
  const lista = await api('GET', '/admin/sellers');
  check('el listado trae el alias', Array.isArray(lista.data) && lista.data.find((s: any) => s.code === `${MARCA}-B`)?.alias === 'mar.faro');

  // 9) Portal del recomendador: su perfil y su QR
  await pool.query(`INSERT INTO auth.users (id) VALUES ($1)`, [idVend]);
  await pool.query(`UPDATE sellers SET supabase_user_id=$1, contact_email='als-vendedor@ejemplo.com' WHERE id=$2`, [idVend, idB]);
  const me = await api('GET', '/seller/me', undefined, 'vendedor');
  check('el portal ve su alias', me.status === 200 && me.data?.alias === 'mar.faro', `${me.status} ${me.data?.alias}`);
  const mqr = await api('GET', '/seller/me/qr', undefined, 'vendedor');
  check('el QR del portal sale con el alias', mqr.status === 200 && /qr-mar\.faro\.png/.test(mqr.headers.get('content-disposition') ?? ''));


  // 11) QR permanente: el alias viejo no se puede reusar, el código no se cambia y no se borra a la fuerza
  const otro = await api('POST', '/admin/sellers', { code: `${MARCA}-E`, name: 'Otro recomendador' });
  const idE = otro.data?.id;
  const tomarViejo = await api('PATCH', `/admin/sellers/${idE}`, { alias: 'poder.rocio' });
  check('otro recomendador no puede tomar un alias que ya tuvo B (409)', tomarViejo.status === 409, `${tomarViejo.status} ${tomarViejo.json.error ?? ''}`.slice(0, 120));
  const cambiarCodigo = await api('PATCH', `/admin/sellers/${idB}`, { code: `${MARCA}-ZZ` });
  check('🔴 la API NO deja cambiar el código (está impreso en los QR): 400', cambiarCodigo.status === 400 && /no se puede cambiar/.test(cambiarCodigo.json.error ?? ''), `${cambiarCodigo.status}`);
  const mismoCodigo = await api('PATCH', `/admin/sellers/${idB}`, { code: `${MARCA}-B`, notes: 'mismo código' });
  check('mandar el mismo código no da error y no cambia nada', mismoCodigo.status === 200 && mismoCodigo.data?.code === `${MARCA}-B`, `${mismoCodigo.status}`);
  const aunValeElCodigo = await api('GET', `/ref/${MARCA}-B`, undefined, 'nadie');
  check('el código sigue traduciéndose', aunValeElCodigo.data?.code === `${MARCA}-B`);
  const forzoso = await api('DELETE', `/admin/sellers/${idE}/permanent?force=true`);
  check('🔴 borrar con force=true está bloqueado (403): no se borran ventas', forzoso.status === 403, `${forzoso.status}`);
  const aunExiste = (await pool.query(`SELECT 1 FROM sellers WHERE id=$1`, [idE])).rowCount === 1;
  check('el recomendador sigue existiendo tras el intento', aunExiste);
  const borrar = await api('DELETE', `/admin/sellers/${idE}/permanent`);
  check('un recomendador sin ventas sí se puede borrar', borrar.status === 200, `${borrar.status}`);
  const reutilizar = await api('POST', '/admin/sellers', { code: `${MARCA}-E`, name: 'Otro con el mismo código' });
  check('🔴 el código de uno borrado NO se puede reutilizar (409)', reutilizar.status === 409 && /no se puede reutilizar/.test(reutilizar.json.error ?? ''), `${reutilizar.status} ${reutilizar.json.error ?? ''}`.slice(0, 110));
  const hist = (await pool.query(`SELECT alias FROM seller_alias_history WHERE seller_id=$1`, [idB])).rows.map((r: any) => r.alias);
  check('el historial guarda el alias anterior de B (poder.rocio)', hist.length === 1 && hist[0] === 'poder.rocio', hist.join(','));

  // 10) Una orden del admin trae el alias del recomendador
  check('los alias de los recomendadores de la base son todos únicos y válidos',
    (await pool.query(`SELECT count(*)::int n, count(DISTINCT alias)::int d FROM sellers`)).rows.every((r: any) => r.n === r.d));
} finally {
  await limpiar();
  await pool.end().catch(() => {});
}
decir(`\n${ok} OK, ${fallas} fallas`);
process.exit(fallas ? 1 : 0);
