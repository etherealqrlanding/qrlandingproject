// AUDITORÍA DE CONGRUENCIA: que una reserva dé lo mismo en la web, en el servidor y en la base, se
// cargue desde donde se cargue y se modifique las veces que se modifique.
//
// Desde api/: `npx tsx scripts/escenarios/auditoria-congruencia.mts` · base LOCAL, pasarelas imitadas,
// red bloqueada. Crea su propia casa de prueba y la borra.
import { randomUUID } from 'node:crypto';
import { readdirSync, existsSync, unlinkSync } from 'node:fs';
import { join } from 'node:path';
import { instalarPasarelas, usuarios, NAUTT_URL, SUPABASE_URL, PAYWAY_SITE } from '../banco/pasarelas.ts';

const PUERTO = 4997;
Object.assign(process.env, {
  NODE_ENV: 'test', PORT: String(PUERTO),
  WEB_ORIGIN: 'https://tangoqr-dev.onrender.com', API_PUBLIC_URL: `http://localhost:${PUERTO}`,
  WEBHOOK_PUBLIC_URL: 'https://ethereal-api-develop.onrender.com',
  MP_ACCESS_TOKEN: 'TEST-auditoria', MP_WEBHOOK_SECRET: 'secreto-de-auditoria',
  NAUTT_API_KEY: 'ntt_auditoria', NAUTT_BASE_URL: NAUTT_URL, NAUTT_WEBHOOK_TOKEN: 'token-del-banco',
  NAUTT_WEBHOOK_SECRET: 'whsec_YmFuY28tZGUtcHJ1ZWJhcw==',
  PAYWAY_MODE: 'sandbox', PAYWAY_PUBLIC_KEY: 'publica-banco-000', PAYWAY_PRIVATE_KEY: 'privada-banco-000',
  PAYWAY_SITE_ID: PAYWAY_SITE, PAYWAY_TEMPLATE_ID: '1',
  SUPABASE_URL, SUPABASE_SERVICE_ROLE_KEY: 'clave-de-servicio-de-la-auditoria',
  RESEND_API_KEY: 're_auditoria', TEST_EMAIL_OVERRIDE: 'banco@ejemplo.com', TEST_EMAIL_DRY_RUN: 'true',
  ADMIN_NOTIFICATION_EMAIL: 'admin-banco@ejemplo.com',
});
instalarPasarelas();

const { config } = await import('../../src/config.ts');
if (!/localhost|127\.0\.0\.1/.test(config.DATABASE_URL)) throw new Error('solo local');

const decir = console.log.bind(console);
const registro: string[] = [];
for (const k of ['log', 'info', 'warn', 'error'] as const) console[k] = (...a: unknown[]) => { registro.push(a.map(String).join(' ')); };

const { computeBookingTotals: totalesServidor } = await import('../../src/services/bookingTotalsLogic.ts');
const { computeBookingTotals: totalesWeb } = await import('../../../apps/web/src/lib/pricing.ts');
const { computeOrderIncrease } = await import('../../src/services/orderIncrease.ts');
const { computeOrderReduction } = await import('../../src/services/orderReduction.ts');

let ok = 0;
const hallazgos: string[] = [];
let seccion = '';
const titulo = (t: string) => { seccion = t; decir(`\n── ${t}`); };
const check = (nombre: string, pasa: boolean, detalle = '') => {
  if (pasa) ok++; else hallazgos.push(`[${seccion}] ${nombre} → ${detalle}`);
  decir(`${pasa ? '✓' : '✗'} ${nombre}${detalle ? `  (${detalle})` : ''}`);
};
const r2 = (n: number) => Math.round(n * 100) / 100;

const { HOTELS } = await import('../../src/services/hotelsList.ts');
const HOTEL_PALERMO = HOTELS.find(([, z]) => z === 'palermo')![0];
const HOTEL_CENTRO = HOTELS.find(([, z]) => z === 'centro')![0];

// ─── Casa de prueba ──────────────────────────────────────
type Tier = {
  code: string; adulto: number; menor: number | null; modo: 'none' | 'optional' | 'included';
  traslado: number; palermo: number | null; netoA: number | null; netoM: number | null; netoT: number | null; netoTP: number | null;
};
const TIERS: Tier[] = [
  { code: 'OPT', adulto: 100, menor: 50, modo: 'optional', traslado: 10, palermo: 15, netoA: 60, netoM: 30, netoT: 8, netoTP: 12 },
  { code: 'INC', adulto: 100, menor: 50, modo: 'included', traslado: 0, palermo: null, netoA: 60, netoM: 30, netoT: null, netoTP: null },
  { code: 'SIN', adulto: 80, menor: null, modo: 'none', traslado: 0, palermo: null, netoA: null, netoM: null, netoT: null, netoTP: null },
  { code: 'CEN', adulto: 33.33, menor: 16.67, modo: 'optional', traslado: 7.77, palermo: 9.99, netoA: 21.11, netoM: 10.55, netoT: 5.55, netoTP: 7.01 },
];
const opcionServidor = (t: Tier) => ({
  price_adult_usd: t.adulto, price_child_usd: t.menor, transfer_mode: t.modo,
  transfer_price_usd: t.traslado, transfer_price_usd_palermo: t.palermo,
  net_price_currency: 'USD', net_price_adult_usd: t.netoA, net_price_child_usd: t.netoM,
  net_transfer_price_usd: t.netoT, net_transfer_price_usd_palermo: t.netoTP,
});

// ═════ 1. La web muestra lo mismo que cobra el servidor ═════
titulo('1. Total que muestra la web vs. total que cobra el servidor');
{
  let combos = 0;
  const distintos: string[] = [];
  for (const t of TIERS) for (let a = 1; a <= 8; a++) for (let c = 0; c <= (t.menor == null ? 0 : 6); c++)
    for (let i = 0; i <= 4; i++) for (const quiere of [false, true]) for (const zona of ['centro', 'palermo'] as const) {
      combos++;
      const qty = t.modo !== 'none' && quiere ? a + c : 0;
      const s = totalesServidor(opcionServidor(t), { adults: a, children: c, infants: i, transfer_qty: qty, transfer_zone: zona }, 1000);
      const w = totalesWeb(opcionServidor(t) as any, a, c, qty, t.menor != null, i, zona);
      if (!s.ok || Math.abs(s.subtotalUsd - w.totalUsd) > 0.001) distintos.push(`${t.code} ${a}A ${c}M ${i}I tr=${quiere} ${zona}: web ${w.totalUsd} / servidor ${s.ok ? s.subtotalUsd : s.error}`);
    }
  check(`${combos} combinaciones de pasajeros, traslado y zona dan igual en web y servidor`, distintos.length === 0, distintos.slice(0, 3).join(' | '));
}

// ═════ 2. Modificaciones encadenadas (cálculo puro, miles de secuencias) ═════
titulo('2. Miles de modificaciones encadenadas (cálculo)');
{
  let semilla = 12345;
  const azar = (n: number) => { semilla = (semilla * 1103515245 + 12345) % 2147483648; return Math.floor((semilla / 2147483648) * n); };
  let pasos = 0;
  const roturas: string[] = [];
  for (let s = 0; s < 4000 && roturas.length < 5; s++) {
    const t = TIERS[azar(TIERS.length)];
    const zona = azar(2) ? 'palermo' : 'centro';
    const ini = { a: 1 + azar(4), c: t.menor == null ? 0 : azar(3), i: azar(3), tr: azar(2) === 1 };
    const b = totalesServidor(opcionServidor(t), { adults: ini.a, children: ini.c, infants: ini.i, transfer_qty: ini.tr ? ini.a + ini.c : 0, transfer_zone: zona }, 1000);
    if (!b.ok) continue;
    const e = { a: ini.a, c: ini.c, i: ini.i, qty: b.transferQty, sub: b.subtotalUsd, inf: b.infantTransferUsd };
    const unit = t.modo === 'optional' ? (zona === 'palermo' && t.palermo != null ? t.palermo : t.traslado) : 0;
    const historia: string[] = [`${t.code} ${zona} ${e.a}A ${e.c}M ${e.i}I qty=${e.qty}`];
    for (let k = 0; k < 8; k++) {
      const subir = azar(2) === 1;
      let nuevo: { a: number; c: number; i: number; qty: number; sub: number; inf: number } | null = null;
      if (subir) {
        const m = { adults: e.a + azar(3), children: t.menor == null ? 0 : e.c + azar(2), infants: e.i + azar(2), addTransfer: azar(2) === 1 };
        const x = computeOrderIncrease({
          origAdults: e.a, origChildren: e.c, origInfants: e.i, unitPriceAdultUsd: t.adulto, unitPriceChildUsd: t.menor,
          subtotalUsd: e.sub, transferQty: e.qty, infantTransferUsd: e.inf, transferMode: t.modo, transferPriceUsd: unit, exchangeRateUsed: 1000,
        }, m);
        if (x.ok) { nuevo = { a: m.adults, c: m.children, i: m.infants, qty: x.newTransferQty, sub: x.newSubtotalUsd, inf: x.newInfantTransferUsd }; historia.push(`+ ${m.adults}A ${m.children}M ${m.infants}I tr+=${m.addTransfer}`); }
      } else {
        const m = { adults: Math.max(1, e.a - azar(3)), children: Math.max(0, e.c - azar(2)), infants: Math.max(0, e.i - azar(2)), transferQty: 0 };
        m.transferQty = azar(3) === 0 ? 0 : Math.min(e.qty, m.adults + m.children);
        const x = computeOrderReduction({
          origAdults: e.a, origChildren: e.c, origInfants: e.i, unitPriceAdultUsd: t.adulto, unitPriceChildUsd: t.menor,
          subtotalUsd: e.sub, transferQty: e.qty, infantTransferUsd: e.inf, totalArs: e.sub * 1000,
          exchangeRateUsed: 1000, commissionExchangeRateUsed: 1000, commissionPercent: null,
        }, m);
        if (x.ok) { nuevo = { a: m.adults, c: m.children, i: x.newInfants, qty: x.newTransferQty, sub: x.newSubtotalUsd, inf: x.newInfantTransferUsd }; historia.push(`- ${m.adults}A ${m.children}M ${m.infants}I qty=${m.transferQty}`); }
      }
      if (!nuevo) continue;
      Object.assign(e, nuevo);
      pasos++;
      // Lo que debería valer la reserva con esa composición, a los precios con los que se compró.
      const entradas = e.a * t.adulto + e.c * (t.menor ?? 0);
      const esperado = r2(entradas + (e.qty > 0 ? unit * (e.qty + e.i) : 0));
      const problema =
        Math.abs(e.sub - esperado) > 0.05 ? `total ${e.sub}, por composición debería ser ${esperado}`
        : e.qty > 0 && e.qty !== e.a + e.c ? `traslado para ${e.qty} de ${e.a + e.c} pasajeros`
        : null;
      if (problema) { roturas.push(`${problema} :: ${historia.join(' → ')}`); break; }
    }
  }
  check(`${pasos} modificaciones al azar mantienen total y traslado coherentes`, roturas.length === 0, roturas.slice(0, 3).join(' || '));
}

// ═════ 3. API real ═════
const { pool } = await import('../../src/db.ts');
const dirEmails = join(process.cwd(), 'tmp-test-emails');
const emailsPrevios = new Set(existsSync(dirEmails) ? readdirSync(dirEmails) : []);
const express = (await import('express')).default as any;
const iniciar = express.application.init;
express.application.init = function (this: any) { iniciar.call(this); this.set('trust proxy', 1); };
await import('../../src/index.ts');
const settings = await import('../../src/services/settings.ts');
const dormir = (ms: number) => new Promise((r) => setTimeout(r, ms));
await dormir(1500);

const CODIGO = 'AUDITCONG';
const idAdmin = randomUUID(), idVend = randomUUID();
usuarios.set('t-admin', { id: idAdmin, email: 'audit-admin@ejemplo.com' });
usuarios.set('t-vendedor', { id: idVend, email: 'audit-vendedor@ejemplo.com' });
const horizontePrevio = await settings.getBookingHorizonMonths();
const ventanaPrevia = await settings.getModifyWindow();
const corteRow = (await pool.query(`SELECT value FROM settings WHERE key = 'same_day_booking_cutoff'`)).rows[0]?.value;

async function limpiar() {
  const ordenes = `SELECT o.id FROM orders o JOIN order_items oi ON oi.order_id = o.id JOIN product_options po ON po.id = oi.option_id JOIN products p ON p.id = po.product_id WHERE p.slug = 'auditoria-congruencia'`;
  const ids = (await pool.query(ordenes)).rows.map((r) => r.id);
  await dormir(800);
  for (const t of ['payment_events', 'order_addons', 'order_attributions', 'order_items']) await pool.query(`DELETE FROM ${t} WHERE order_id = ANY($1)`, [ids]).catch(() => {});
  await pool.query(`DELETE FROM seller_notifications WHERE order_id = ANY($1)`, [ids]).catch(() => {});
  await pool.query(`DELETE FROM orders WHERE id = ANY($1)`, [ids]);
  await pool.query(`DELETE FROM checkout_holds WHERE option_id IN (SELECT o.id FROM product_options o JOIN products p ON p.id=o.product_id WHERE p.slug='auditoria-congruencia')`).catch(() => {});
  await pool.query(`DELETE FROM product_options WHERE product_id IN (SELECT id FROM products WHERE slug = 'auditoria-congruencia')`);
  await pool.query(`DELETE FROM products WHERE slug = 'auditoria-congruencia'`);
  await pool.query(`DELETE FROM seller_notifications WHERE seller_id IN (SELECT id FROM sellers WHERE code = $1)`, [CODIGO]).catch(() => {});
  await pool.query(`DELETE FROM sellers WHERE code = $1`, [CODIGO]);
  // Borrar un recomendador retira su código (migración 079): los escenarios usan códigos fijos, así que lo liberan al limpiar.
  await pool.query(`DELETE FROM retired_seller_codes`).catch(() => {});
  await pool.query(`DELETE FROM admin_users WHERE email = 'audit-admin@ejemplo.com'`);
  await pool.query(`DELETE FROM auth.users WHERE id = $1`, [idVend]);
}

try {
  await limpiar();
  await settings.setBookingHorizonMonths(6);
  await settings.setModifyWindow(null);
  await pool.query(`DELETE FROM settings WHERE key = 'same_day_booking_cutoff'`);
  await pool.query(`INSERT INTO auth.users (id) VALUES ($1)`, [idVend]);
  await pool.query(`INSERT INTO admin_users (id, email, role, is_active) VALUES ($1,'audit-admin@ejemplo.com','super_admin',TRUE)`, [idAdmin]);
  await pool.query(`INSERT INTO sellers (code, name, contact_email, is_active, is_permanent, card_enabled, supabase_user_id) VALUES ($1,'Auditoría','audit-vendedor@ejemplo.com',TRUE,TRUE,TRUE,$2)`, [CODIGO, idVend]);
  const prod = (await pool.query(
    `INSERT INTO products (slug, category_id, name, venue_name, is_active, available_days)
     VALUES ('auditoria-congruencia', (SELECT id FROM categories ORDER BY id LIMIT 1), 'Casa de auditoría', 'Casa de auditoría', TRUE, '{0,1,2,3,4,5,6,7}') RETURNING id`)).rows[0];
  const ids: Record<string, number> = {};
  for (const t of TIERS) {
    ids[t.code] = (await pool.query(
      `INSERT INTO product_options (product_id, code, name_es, name_en, price_adult_usd, price_child_usd, transfer_mode, transfer_price_usd, transfer_price_usd_palermo,
          net_price_currency, net_price_adult_usd, net_price_child_usd, net_transfer_price_usd, net_transfer_price_usd_palermo, available_days, default_capacity_per_day, is_active)
       VALUES ($1,$2,$2,$2,$3,$4,$5,$6,$7,'USD',$8,$9,$10,$11,'{0,1,2,3,4,5,6,7}',200,TRUE) RETURNING id`,
      [prod.id, t.code, t.adulto, t.menor, t.modo, t.traslado, t.palermo, t.netoA, t.netoM, t.netoT, t.netoTP])).rows[0].id;
  }

  let ip = 0;
  const api = async (metodo: string, ruta: string, cuerpo?: unknown, quien: 'publico' | 'admin' | 'vendedor' = 'publico') => {
    ip++;
    const token = { admin: 't-admin', vendedor: 't-vendedor', publico: null }[quien];
    const r = await fetch(`http://localhost:${PUERTO}/api${ruta}`, {
      method: metodo,
      headers: { 'content-type': 'application/json', 'x-forwarded-for': `10.7.${(ip >> 8) & 255}.${ip & 255}`, ...(token ? { authorization: `Bearer ${token}` } : {}) },
      body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo),
    });
    const texto = await r.text();
    let json: any = {};
    try { json = JSON.parse(texto); } catch { /* binario */ }
    return { status: r.status, json, data: json.data };
  };
  const diaBA = (mas: number) => new Date(Date.now() - 3 * 3600_000 + mas * 86_400_000).toISOString().slice(0, 10);
  const cliente = { name: 'Cliente Auditoría', email: 'cliente-banco@ejemplo.com', nationality: 'Brasil', phone: '5491100000000' };
  const sellerId = (await pool.query(`SELECT id FROM sellers WHERE code = $1`, [CODIGO])).rows[0].id;
  const base = (tier: string, extra: object = {}) => ({ option_id: ids[tier], service_date: diaBA(20), adults: 2, children: 1, infants: 1, customer: cliente, ...extra });
  const foto = async (id: string) => (await pool.query(
    `SELECT o.status::text AS status, o.total_usd::float AS total, o.total_ars::float AS ars, o.exchange_rate_used::float AS cambio, o.refunded_amount_usd::float AS devuelto,
            oi.adults a, oi.children c, oi.infants i, oi.subtotal_usd::float AS sub, oi.transfer_qty qty, oi.infant_transfer_usd::float AS inf, oi.transfer_hotel hotel,
            to_char(oi.service_date,'YYYY-MM-DD') fecha, oi.option_id,
            x.net_total_usd_snapshot::float AS neto, x.commission_amount_usd::float AS comision
       FROM orders o JOIN order_items oi ON oi.order_id=o.id LEFT JOIN order_attributions x ON x.order_id=o.id WHERE o.public_id=$1`, [id])).rows[0];

  // ── Mismas reservas, distintas puertas de entrada ──
  titulo('3. La misma reserva cargada desde cada lugar');
  const traslado = { transfer_qty: 3, transfer_zone: 'palermo', transfer_hotel: HOTEL_PALERMO };
  const puertas: Array<[string, () => Promise<{ status: number; json: any; data: any }>]> = [
    ['web en efectivo', () => api('POST', '/checkout/cash', { ...base('OPT', traslado), ref_code: CODIGO, terms_accepted: true })],
    ['portal del recomendador', () => api('POST', '/seller/me/checkout', { ...base('OPT', traslado), payment_method: 'cash' }, 'vendedor')],
    ['carga del admin', () => api('POST', '/admin/orders', { ...base('OPT', traslado), seller_id: sellerId, payment_method: 'cash' }, 'admin')],
  ];
  const resultados: string[] = [];
  for (const [nombre, crear] of puertas) {
    const r = await crear();
    const id = r.data?.order_public_id;
    if (!id) { check(`${nombre}: crea la reserva`, false, `${r.status} ${JSON.stringify(r.json).slice(0, 200)}`); continue; }
    const f = await foto(id);
    resultados.push(`${f.total}/${f.qty}/${f.inf}/${f.neto}/${f.comision}`);
  }
  check('web, portal y admin guardan el mismo total, traslado, neto y comisión', resultados.length === 3 && new Set(resultados).size === 1, resultados.join(' vs '));

  // ── Lo que el servidor acepta ──
  titulo('4. Validaciones del servidor');
  const publico = (extra: object) => api('POST', '/checkout/cash', { ...base('OPT', extra), ref_code: CODIGO, terms_accepted: true });
  {
    const r = await publico({ transfer_qty: 3, transfer_hotel: null });
    check('el servidor rechaza un traslado sin hotel de retiro', r.status >= 400, `respondió ${r.status}`);
  }
  {
    const r = await publico({ transfer_qty: 3, transfer_zone: 'centro', transfer_hotel: HOTEL_PALERMO });
    const f = r.data?.order_public_id ? await foto(r.data.order_public_id) : null;
    check('con un hotel de Palermo se cobra el traslado de Palermo, diga lo que diga el navegador', f?.total === 310, f ? `cobró USD ${f.total}` : `respondió ${r.status} ${r.json.error ?? ''}`);
  }
  {
    const r = await api('POST', '/checkout/cash', { ...base('SIN', { children: 1, infants: 0 }), ref_code: CODIGO, terms_accepted: true });
    check('rechaza menores en un servicio sin precio de menor', r.status === 400, `respondió ${r.status}`);
  }

  // ── Cadena completa por la API ──
  titulo('5. Modificaciones encadenadas sobre una reserva real (efectivo, admin)');
  const nueva = async (tier = 'OPT', extra: object = traslado) => {
    const r = await api('POST', '/admin/orders', { ...base(tier, extra), seller_id: sellerId, payment_method: 'cash' }, 'admin');
    if (!r.data?.order_public_id) throw new Error(`alta ${r.status} ${JSON.stringify(r.json)}`);
    return r.data.order_public_id as string;
  };
  const coherente = async (id: string, paso: string) => {
    const f = await foto(id);
    const unidad = f.qty > 0 ? 15 : 0;
    const esperado = r2(f.a * 100 + f.c * 50 + unidad * (f.qty + f.i));
    const fallas = [
      Math.abs(f.total - esperado) > 0.01 && `total ${f.total}≠${esperado}`,
      Math.abs(f.total - f.sub) > 0.01 && `total ${f.total}≠detalle ${f.sub}`,
      f.neto != null && Math.abs(f.neto + f.comision - f.total) > 0.02 && `neto ${f.neto}+comisión ${f.comision}≠${f.total}`,
      Math.abs(f.ars - r2(f.total * f.cambio)) > 1 && `pesos ${f.ars}≠${r2(f.total * f.cambio)}`,
    ].filter(Boolean);
    const cupo = (await pool.query(`SELECT option_booked_pax($1,$2::date) b`, [f.option_id, f.fecha])).rows[0].b;
    const propio = (await pool.query(`SELECT COALESCE(SUM(oi.adults+oi.children),0)::int s FROM order_items oi JOIN orders o ON o.id=oi.order_id WHERE oi.option_id=$1 AND oi.service_date=$2 AND o.status IN ('paid','pending')`, [f.option_id, f.fecha])).rows[0].s;
    if (cupo !== propio) fallas.push(`cupo ${cupo}≠${propio}`);
    check(`${paso}: total, pesos, neto, comisión y cupo cierran`, fallas.length === 0, fallas.join(', '));
    return f;
  };
  const ampliar = async (id: string, body: object) => {
    const r = await api('POST', `/admin/orders/${id}/increase-cash`, body, 'admin');
    if (r.status !== 200) return r;
    if (r.data.addon_public_id) return api('POST', `/admin/orders/addons/${r.data.addon_public_id}/collect`, {}, 'admin');
    return r;
  };
  {
    const id = await nueva();
    await api('POST', `/admin/orders/${id}/collect-cash`, { currency: 'ARS' }, 'admin');
    const inicial = await coherente(id, 'alta');
    await ampliar(id, { adults: 3, children: 1, infants: 2 }); await coherente(id, 'sumar 1 adulto y 1 infante');
    await api('POST', `/admin/orders/${id}/reduce-cash`, { adults: 3, children: 0, transfer_qty: 3, infants: 2 }, 'admin'); await coherente(id, 'quitar el menor');
    await api('POST', `/admin/orders/${id}/reschedule`, { new_date: diaBA(25) }, 'admin'); await coherente(id, 'cambiar la fecha');
    await api('POST', `/admin/orders/${id}/reduce-cash`, { adults: 3, children: 0, transfer_qty: 0, infants: 2 }, 'admin'); await coherente(id, 'quitar el traslado');
    await ampliar(id, { adults: 3, children: 0, infants: 2, add_transfer: true, transfer_zone: 'palermo', transfer_hotel: 'Hotel nuevo' }); await coherente(id, 'volver a sumar el traslado');
    await ampliar(id, { adults: 3, children: 1, infants: 2 }); await coherente(id, 'sumar el menor otra vez');
    await api('POST', `/admin/orders/${id}/reduce-cash`, { adults: 2, children: 1, transfer_qty: 3, infants: 1 }, 'admin');
    const fin = await coherente(id, 'volver a la composición original');
    check('al volver a la composición original, total, neto y comisión son los del principio',
      Math.abs(fin.total - inicial.total) < 0.01 && Math.abs((fin.neto ?? 0) - (inicial.neto ?? 0)) < 0.05,
      `total ${inicial.total}→${fin.total}, neto ${inicial.neto}→${fin.neto}, comisión ${inicial.comision}→${fin.comision}`);
  }

  titulo('6. Casos límite de modificación');
  {
    const id = await nueva('SIN', { children: 0, infants: 2 });
    const r = await api('POST', `/admin/orders/${id}/reduce-cash`, { adults: 2, children: 0, transfer_qty: 0, infants: 1 }, 'admin');
    check('se puede quitar un infante (no cuesta nada)', r.status === 200, `${r.status} ${r.json.error ?? ''}`);
  }
  {
    const id = await nueva('INC', { transfer_qty: 3, transfer_hotel: 'Hotel X' });
    const r = await api('POST', `/admin/orders/${id}/reduce-cash`, { adults: 2, children: 1, transfer_qty: 0, infants: 1 }, 'admin');
    check('se puede dar de baja un traslado incluido (sin devolución)', r.status === 200, `${r.status} ${r.json.error ?? ''}`);
  }
  {
    const id = await nueva('OPT', { transfer_qty: 3, transfer_hotel: HOTEL_CENTRO });
    const antes = await foto(id);
    const vend = await api('POST', `/seller/me/orders/${id}/transfer-hotel`, { hotel: HOTEL_PALERMO }, 'vendedor');
    check('el recomendador no puede pasar solo a un hotel de otra zona', vend.status === 409, `respondió ${vend.status}`);
    const adm = await api('POST', `/admin/orders/${id}/transfer-hotel`, { hotel: HOTEL_PALERMO }, 'admin');
    check('al admin le avisa la diferencia antes de cambiar', adm.status === 409 && /USD 20 más/.test(adm.json.error ?? ''), `${adm.status} ${adm.json.error ?? ''}`);
    const conf = await api('POST', `/admin/orders/${id}/transfer-hotel`, { hotel: HOTEL_PALERMO, confirm_price_difference: true }, 'admin');
    const f = await foto(id);
    check('y si lo confirma, cambia el hotel sin tocar el importe', conf.status === 200 && f.hotel === HOTEL_PALERMO && f.total === antes.total, `${conf.status} total ${antes.total}→${f.total}`);
  }
  {
    const r = await publico({ transfer_qty: 3, transfer_hotel: 'Hotel inventado de Palermo', transfer_zone: 'centro' });
    check('la web pública no acepta un hotel que no está en la lista', r.status === 400, `respondió ${r.status}`);
  }
  {
    const id = await nueva();
    await api('POST', `/admin/orders/${id}/reduce-cash`, { adults: 1, children: 1, transfer_qty: 2, infants: 1 }, 'admin');
    const f = await foto(id);
    check('reducir una reserva todavía NO cobrada no la anota como dinero devuelto', f.status !== 'pending' || f.devuelto === 0, `estado ${f.status}, figura devuelto USD ${f.devuelto}`);
  }
  {
    const id = await nueva();
    await settings.setModifyWindow(720); // 30 días: la reserva (a 20 días) ya está fuera de ventana
    const red = await api('POST', `/admin/orders/${id}/reduce-cash`, { adults: 1, children: 1, transfer_qty: 2, infants: 1 }, 'admin');
    check('fuera de la ventana de modificación no deja reducir', red.status === 409, `${red.status}`);
    const sumV = await api('POST', `/seller/me/orders/${id}/increase-cash`, { adults: 3, children: 1, infants: 1 }, 'vendedor');
    check('fuera de la ventana de modificación el recomendador no puede ampliar', sumV.status === 409, `respondió ${sumV.status}`);
    await settings.setModifyWindow(null);
  }
  {
    const id = await nueva();
    await pool.query(`UPDATE order_items SET service_date = $2 WHERE order_id = (SELECT id FROM orders WHERE public_id = $1)`, [id, diaBA(-3)]);
    await api('POST', `/admin/orders/${id}/collect-cash`, { currency: 'ARS' }, 'admin');
    const red = await api('POST', `/seller/me/orders/${id}/reduce-cash`, { adults: 1, children: 0, transfer_qty: 1, infants: 0 }, 'vendedor');
    check('el recomendador no puede reducir una reserva cuyo show ya pasó', red.status !== 200, `respondió ${red.status}${red.data?.refund_usd ? `, "devolvió" USD ${red.data.refund_usd}` : ''}`);
    const id2 = await nueva();
    await pool.query(`UPDATE order_items SET service_date = $2 WHERE order_id = (SELECT id FROM orders WHERE public_id = $1)`, [id2, diaBA(-3)]);
    const sum = await api('POST', `/seller/me/orders/${id2}/increase-cash`, { adults: 3, children: 1, infants: 1 }, 'vendedor');
    check('ni ampliarla', sum.status !== 200, `respondió ${sum.status}`);
  }
  {
    const pasada = async () => {
      const id = await nueva();
      await pool.query(`UPDATE order_items SET service_date = $2 WHERE order_id = (SELECT id FROM orders WHERE public_id = $1)`, [id, diaBA(-1)]);
      return id;
    };
    const can = await api('POST', `/seller/me/orders/${await pasada()}/cancel`, {}, 'vendedor');
    check('el recomendador no puede cancelar un show que ya pasó', can.status === 409, `respondió ${can.status}`);
    const rep = await api('POST', `/seller/me/orders/${await pasada()}/reschedule`, { new_date: diaBA(22) }, 'vendedor');
    check('ni reprogramarlo', rep.status === 409, `respondió ${rep.status}`);
    const hot = await api('POST', `/seller/me/orders/${await pasada()}/transfer-hotel`, { hotel: 'Otro hotel' }, 'vendedor');
    check('ni cambiarle el hotel', hot.status === 409, `respondió ${hot.status}`);
    const adm = await api('POST', `/admin/orders/${await pasada()}/reduce-cash`, { adults: 1, children: 1, transfer_qty: 2, infants: 1 }, 'admin');
    check('el admin SÍ puede corregir un show que ya pasó', adm.status === 200, `respondió ${adm.status} ${adm.json.error ?? ''}`);
    const hoy = await nueva();
    await pool.query(`UPDATE order_items SET service_date = $2 WHERE order_id = (SELECT id FROM orders WHERE public_id = $1)`, [hoy, diaBA(0)]);
    const delDia = await api('POST', `/seller/me/orders/${hoy}/reduce-cash`, { adults: 1, children: 1, transfer_qty: 2, infants: 1 }, 'vendedor');
    check('el recomendador sigue pudiendo corregir una reserva del mismo día', delDia.status === 200, `respondió ${delDia.status} ${delDia.json.error ?? ''}`);
  }
  {
    const id = await nueva();
    await settings.setModifyWindow(720);
    const r = await api('POST', `/admin/orders/${id}/increase-cash`, { adults: 3, children: 1, infants: 1 }, 'admin');
    check('el admin tampoco amplía fuera de la ventana de modificación', r.status === 409, `respondió ${r.status}`);
    await settings.setModifyWindow(null);
  }
  {
    const sin = await api('POST', '/admin/orders', { ...base('INC', { transfer_qty: 3 }), seller_id: sellerId, payment_method: 'cash' }, 'admin');
    check('el traslado incluido también exige hotel', sin.status === 400, `respondió ${sin.status}`);
    const no = await api('POST', '/admin/orders', { ...base('INC', { transfer_qty: 0 }), seller_id: sellerId, payment_method: 'cash' }, 'admin');
    check('y se puede reservar indicando que no necesita traslado', no.status === 201, `respondió ${no.status}`);
    const port = await api('POST', '/seller/me/checkout', { ...base('OPT', { transfer_qty: 3 }), payment_method: 'cash' }, 'vendedor');
    check('el portal exige hotel', port.status === 400, `respondió ${port.status}`);
    const tarjeta = await api('POST', '/checkout/preferences', { ...base('OPT', { transfer_qty: 3 }), ref_code: CODIGO, terms_accepted: true });
    check('el checkout con tarjeta exige hotel', tarjeta.status === 400, `respondió ${tarjeta.status}`);
    const sinTr = await nueva('OPT', {});
    const act = await api('POST', `/admin/orders/${sinTr}/increase-cash`, { adults: 2, children: 1, infants: 1, add_transfer: true }, 'admin');
    check('activar el traslado en una ampliación exige hotel', act.status === 400, `respondió ${act.status}`);
  }
  {
    const id = await nueva();
    await pool.query(`INSERT INTO option_availability (option_id, date, is_closed) VALUES ($1,$2,TRUE)`, [ids.OPT, diaBA(30)]);
    const r = await api('POST', `/admin/orders/${id}/reschedule`, { new_date: diaBA(30) }, 'admin');
    check('no se puede reprogramar a una fecha cerrada', r.status === 409, `respondió ${r.status}`);
    await pool.query(`DELETE FROM option_availability WHERE option_id = $1`, [ids.OPT]);
  }

  // ── "Hoy" a la noche ──
  titulo('7. Reservas para hoy después de las 21 h');
  {
    const { hoyBuenosAires } = await import('../../../apps/web/src/lib/fechas.ts');
    const { todayInBuenosAires } = await import('../../src/services/bookingWindowLogic.ts');
    const noche = new Date('2026-12-10T22:30:00-03:00');
    check('a las 22:30, web y servidor siguen en el mismo día', hoyBuenosAires(noche) === '2026-12-10' && todayInBuenosAires(noche) === '2026-12-10');
    const hoy = await api('POST', '/admin/orders', { ...base('OPT', traslado), service_date: diaBA(0), seller_id: sellerId, payment_method: 'cash' }, 'admin');
    check('el admin puede cargar una reserva para hoy', hoy.status === 201, `respondió ${hoy.status} ${hoy.json.error ?? ''}`);
    const ayer = await api('POST', '/admin/orders', { ...base('OPT', traslado), service_date: diaBA(-1), seller_id: sellerId, payment_method: 'cash' }, 'admin');
    check('pero no para ayer', ayer.status === 400, `respondió ${ayer.status}`);
  }
} catch (e) {
  hallazgos.push(`la auditoría se cortó: ${(e as Error).stack}`);
} finally {
  await limpiar().catch((e) => hallazgos.push(`no se pudo limpiar: ${(e as Error).message}`));
  await settings.setBookingHorizonMonths(horizontePrevio);
  await settings.setModifyWindow(ventanaPrevia);
  if (corteRow !== undefined) await pool.query(`INSERT INTO settings (key, value) VALUES ('same_day_booking_cutoff', $1::jsonb) ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`, [JSON.stringify(corteRow)]);
  if (existsSync(dirEmails)) for (const f of readdirSync(dirEmails)) if (!emailsPrevios.has(f)) unlinkSync(join(dirEmails, f));
  decir(`\nHallazgos (${hallazgos.length}):`);
  for (const h of hallazgos) decir(` • ${h}`);
  decir(`\n${ok} OK, ${hallazgos.length} fallas`);
  await pool.end().catch(() => {});
  process.exit(hallazgos.length ? 1 : 0);
}
