// AUDITORÍA EN CASCADA (2026-12-26): lo que arrastra cada cambio de una reserva. Cerrar, reactivar o archivar deja congruentes
// la ampliación, el cupo, las listas y los mails; un rechazo no traba una ampliación; al pasajero nunca le llega el nombre
// interno del recomendador ni un importe en efectivo.
//
// Desde api/: `npx tsx scripts/escenarios/auditoria-cascada.mts` · base LOCAL, pasarelas imitadas, red bloqueada.
// Crea su casa y recomendador de prueba y los borra.
import { randomUUID } from 'node:crypto';
import { readdirSync, readFileSync, existsSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';

import { instalarPasarelas, mp, usuarios, NAUTT_URL, SUPABASE_URL, PAYWAY_SITE } from '../banco/pasarelas.ts';
const PUERTO = 4987;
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

const CODIGO = 'AUDCASC';
const SLUG = 'auditoria-cascada';
const idAdmin = randomUUID(), idVend = randomUUID();
usuarios.set('t-admin', { id: idAdmin, email: 'casc-admin@ejemplo.com' });
usuarios.set('t-vendedor', { id: idVend, email: 'casc-vendedor@ejemplo.com' });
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
  await pool.query(`DELETE FROM admin_users WHERE email='casc-admin@ejemplo.com'`);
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
  await pool.query(`INSERT INTO admin_users (id,email,role,is_active) VALUES ($1,'casc-admin@ejemplo.com','super_admin',TRUE)`, [idAdmin]);
  const sellerId = (await pool.query(
    `INSERT INTO sellers (code,name,contact_email,is_active,is_permanent,card_enabled,supabase_user_id) VALUES ($1,'Hotel Interno - Habitaciones','casc-vendedor@ejemplo.com',TRUE,TRUE,TRUE,$2) RETURNING id`, [CODIGO, idVend])).rows[0].id;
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

  const exp = await import('../../src/services/expireOrders.ts');
  const q = async (sql: string, a: unknown[] = []) => (await pool.query(sql, a)).rows;
  const prueba = async (n: string, f: () => Promise<void>) => { try { await f(); } catch (err) { fallas++; decir(`✗ [${n}] se cortó: ${(err as Error).message}`); } };
  const cobrada = async (adults = 1) => { const id = await nueva(T, 'cash', adults); await api('POST', `/seller/me/orders/${id}/collect`, { currency: 'ARS' }, V); return id; };
  const conTarjeta = async (adults = 1) => { const id = await nueva(T, 'mercadopago', adults); mp.pagar(id); await api('POST', `/checkout/orders/${id}/sync`, {}); return id; };
  const ampliacion = async (id: string) => (await q(`SELECT ad.id, ad.public_id, ad.status::text s FROM order_addons ad JOIN orders o ON o.id=ad.order_id WHERE o.public_id=$1 ORDER BY ad.id DESC`, [id]))[0];
  const cambiar = (id: string, status: string, extra: object = {}) => api('PATCH', `/admin/orders/${id}/status`, { status, ...extra });
  const envejecer = (id: number) => q(`UPDATE order_addons SET created_at = NOW() - INTERVAL '30 hours' WHERE id=$1`, [id]);
  let m: Set<string>, r: any;
  let ms: { aud: string; t: string }[];

  await prueba('fallida', async () => {
    const id = await cobrada();
    await api('POST', `/seller/me/orders/${id}/increase-cash`, { adults: 2, children: 0 }, V);
    await dormir(1300); m = marca();
    await cambiar(id, 'failed');
    ms = await nuevos(m);
    check('Fallida cancela la ampliación pendiente', (await ampliacion(id)).s === 'cancelled');
    check('Fallida avisa a las tres partes', ['CLIENTE', 'VENDEDOR', 'ADMIN'].every((a) => de(ms, a) !== ''), ms.map((x) => x.aud).join());
  });
  await prueba('ampliación pagada tarde', async () => {
    for (const cierre of ['failed', 'expired']) {
      const id = await conTarjeta();
      await api('POST', `/admin/orders/${id}/add-mp`, { adults: 2, children: 0 });
      const ad = await ampliacion(id);
      await q(`UPDATE orders SET status=$2::order_status WHERE public_id=$1`, [id, cierre]); // cierre en paralelo: la ampliación quedó viva
      mp.pagar(ad.public_id);
      m = marca();
      await api('POST', `/checkout/orders/${ad.public_id}/sync`, {});
      ms = await nuevos(m);
      const e = await estado(id);
      check(`ampliación cobrada con la reserva "${cierre}": no se suma y alerta al admin`, e.t === 100 && /Hay que devolver ese pago/.test(de(ms, 'ADMIN')) && de(ms, 'CLIENTE') === '', JSON.stringify(e));
    }
  });
  await prueba('rechazo', async () => {
    const id = await conTarjeta();
    await api('POST', `/admin/orders/${id}/add-mp`, { adults: 2, children: 0 });
    const ad = await ampliacion(id);
    const pago = mp.pagar(ad.public_id, 'in_process');
    await envejecer(ad.id);
    await exp.expireStaleMpAddons();
    check('ampliación con un pago en revisión: se conserva', (await ampliacion(id)).s === 'pending');
    mp.cambiar(pago, 'rejected');
    await exp.expireStaleMpAddons();
    check('ampliación con solo un intento rechazado: caduca y libera el cupo', (await ampliacion(id)).s === 'expired');
  });
  await prueba('notas', async () => {
    const id = await nueva(T);
    await q(`UPDATE orders SET internal_notes='NOTA PREVIA' WHERE public_id=$1`, [id]);
    await cambiar(id, 'cancelled', { note: 'motivo nuevo' });
    const n = (await q(`SELECT internal_notes n FROM orders WHERE public_id=$1`, [id]))[0].n as string;
    check('cambiar el estado suma la nota sin borrar las anteriores', /^NOTA PREVIA\n\[.*\] pendiente → cancelada: motivo nuevo$/.test(n), JSON.stringify(n));
    await cambiar(id, 'pending');
    check('sin nota, las anteriores quedan igual', (await q(`SELECT internal_notes n FROM orders WHERE public_id=$1`, [id]))[0].n === n);
  });
  for (const met of ['mercadopago', 'pix']) await prueba(`reactivar ${met}`, async () => {
    const id = await nueva(T, met);
    await q(`UPDATE orders SET status='expired', created_at=NOW()-INTERVAL '10 hours', pix_expires_at=NULL WHERE public_id=$1`, [id]);
    await cambiar(id, 'pending');
    const barrer = met === 'pix' ? exp.expireStalePixOrders : exp.expireStaleMpOrders;
    await barrer();
    check(`${met} reactivada: no caduca en el barrido siguiente`, (await estado(id)).s === 'pending');
    await q(`UPDATE payment_events SET created_at=NOW()-INTERVAL '5 hours' WHERE order_id=(SELECT id FROM orders WHERE public_id=$1)`, [id]);
    await barrer();
    check(`${met} reactivada: caduca cuando vence su plazo nuevo`, (await estado(id)).s === 'expired');
  });
  await prueba('reactivar archivada', async () => {
    const id = await nueva(T);
    await cambiar(id, 'cancelled');
    await api('POST', `/admin/orders/${id}/archive`, {});
    await cambiar(id, 'pending');
    const f = (await q(`SELECT archived_at a, cancelled_at c, cancelled_by b FROM orders WHERE public_id=$1`, [id]))[0];
    check('archivada y reactivada: vuelve a Órdenes del admin y del recomendador',
      (await api('GET', '/admin/orders?limit=100')).data.some((o: any) => o.public_id === id) && (await api('GET', '/seller/me/orders', undefined, V)).data.some((o: any) => o.public_id === id));
    check('reactivada: sin restos de la cancelación', f.a == null && f.c == null && f.b == null, JSON.stringify(f));
  });
  await prueba('rendir archivada', async () => {
    const id = await cobrada();
    const lista = async (s: string) => (await api('GET', `/admin/sellers/${sellerId}/orders?settlement=${s}`)).data as any[];
    await api('POST', `/admin/orders/${id}/archive`, {});
    const fila = (await lista('pending')).find((o) => o.public_id === id);
    check('archivada sin rendir: sigue en la lista para rendir', !!fila);
    const num = (await q(`SELECT order_number n FROM orders WHERE public_id=$1`, [id]))[0].n;
    for (const b of [String(num), `#${num}`]) {
      const x = await api('GET', `/admin/orders/archive?search=${encodeURIComponent(b)}`), y = await api('GET', `/seller/me/orders/archive?search=${encodeURIComponent(b)}`, undefined, V);
      check(`los dos Archivos encuentran "${b[0] === '#' ? '#número' : 'número'}"`, [x, y].every((z) => z.data?.orders?.length === 1 && z.data.orders[0].public_id === id));
    }
  });
  await prueba('fechas', async () => {
    const id = await nueva(T);
    const d = fecha(-3);
    const esta = async (ruta: string, dia: string, quien: 'admin' | 'vendedor' = 'admin') => JSON.stringify((await api('GET', `${ruta}?from=${dia}&to=${dia}`, undefined, quien)).data).includes(id);
    await q(`UPDATE orders SET created_at=($2::date + INTERVAL '22 hours') AT TIME ZONE 'America/Argentina/Buenos_Aires' WHERE public_id=$1`, [id, d]);
    check('una venta de las 22 h sale en su día y no en el siguiente', await esta('/admin/orders', d) && !(await esta('/admin/orders', fecha(-2))));
    await api('POST', `/admin/orders/${id}/archive`, {});
    check('lo mismo en los dos Archivos', await esta('/admin/orders/archive', d) && !(await esta('/admin/orders/archive', fecha(-2))) && await esta('/seller/me/orders/archive', d, 'vendedor') && !(await esta('/seller/me/orders/archive', fecha(-2), 'vendedor')));
  });
  await prueba('ampliación anulada', async () => {
    const id = await cobrada();
    await api('POST', `/admin/orders/${id}/increase-cash`, { adults: 2, children: 0 });
    await envejecer((await ampliacion(id)).id);
    await dormir(1300); m = marca();
    await exp.expireStaleCashAddonsJob();
    ms = await nuevos(m);
    check('ampliación en efectivo anulada: el cliente no ve importes, el admin sí', de(ms, 'CLIENTE') !== '' && sinMontos(de(ms, 'CLIENTE')) && !sinMontos(de(ms, 'ADMIN')));
  });
  await prueba('reintegros', async () => {
    const id = await conTarjeta(2);
    await dormir(1300); m = marca();
    await api('POST', `/admin/orders/${id}/refund`, { amount_usd: 50, reason: 'cortesía' });
    ms = await nuevos(m);
    const v = de(ms, 'VENDEDOR'), com = Math.round((await foto(id)).com_ars).toLocaleString('es-AR');
    check('reintegro parcial: el recomendador lee que sigue vigente y cuánto le queda', /sigue vigente/.test(v) && !/cancelad|no aplica/i.test(v) && v.includes(`Tu incentivo por esta venta ARS ${com}`) && v.includes('ARS 52.500 al pasajero'), v.slice(0, 420));
    await dormir(1300); m = marca();
    await api('POST', `/admin/orders/${id}/refund`, { reason: 'total' });
    ms = await nuevos(m);
    check('reintegro total: sigue diciendo que se canceló', /fue cancelada/.test(de(ms, 'VENDEDOR')));
    for (const s of ['paid', 'pending', 'failed', 'cancelled']) r = (await cambiar(id, s, { note: 'prueba' })).status === 409 ? r : s;
    check('una reintegrada no cambia de estado a mano', r === undefined && (await estado(id)).s === 'refunded', String(r));
  });
  await prueba('aviso', async () => {
    const id = await cobrada(2);
    await api('POST', `/admin/orders/${id}/reduce-cash`, { adults: 1, children: 0, transfer_qty: 0, infants: 0 });
    await dormir(500);
    const n = (await q(`SELECT body FROM seller_notifications WHERE seller_id=$1 AND type='order_modified_by_admin' ORDER BY id DESC LIMIT 1`, [sellerId]))[0].body as string;
    check('reducir en efectivo desde el panel: el recomendador lee que tiene que devolver', /Devolvele ARS 105\.000 al pasajero en efectivo/.test(n) && !/en tu nombre/.test(n), n);
  });
  await prueba('nombre', async () => {
    const id = await nueva(T);
    await api('POST', `/seller/me/orders/${id}/cancel`, { reason: 'prueba' }, V);
    await dormir(1500);
    const alCliente = emails().filter((f) => !previos.has(f) && f.includes('__CLIENTE')).map((f) => readFileSync(join(dirEmails, f), 'utf-8'));
    check('ningún mail al cliente muestra el nombre interno', alCliente.length > 15 && alCliente.every((h) => !h.includes('Hotel Interno')), `${alCliente.length} mails`);
    for (const [modo, nombre, espera] of [['neutro', 'Hotel Visible', 'tu recomendador'], ['hotel', 'Hotel Visible', 'Hotel Visible'], ['conserje', 'Hotel Visible', 'tu conserje']]) {
      await q(`UPDATE sellers SET welcome_mode=$2, public_name=$3 WHERE id=$1`, [sellerId, modo, nombre]);
      m = marca();
      await nueva(T);
      ms = await nuevos(m);
      check(`modo ${modo}: "acercate a ${espera}"`, de(ms, 'CLIENTE').includes(`Acercate a ${espera} y`) && (modo === 'hotel') === de(ms, 'CLIENTE').includes('Hotel Visible') && de(ms, 'VENDEDOR').includes('Hotel Interno'));
    }
  });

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
