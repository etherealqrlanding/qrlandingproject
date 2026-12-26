// Escenario contra la base LOCAL: contador de escaneos del QR (migración 089).
// Desde api/: npx tsx scripts/escenarios/escaneos-qr.mts   → última línea "N OK, M fallas".
import express from 'express';
import { config } from '../../src/config.ts';
import { pool } from '../../src/db.ts';
import { createSeller, updateSeller } from '../../src/repos/sellers.ts';
import { addQrScan, getQrScans } from '../../src/repos/sellerQrScans.ts';
import { catalogRouter } from '../../src/routes/catalog.ts';

if (!/localhost|127\.0\.0\.1/.test(config.DATABASE_URL)) throw new Error('solo local');
let ok = 0, bad = 0;
const check = (n: string, pasa: boolean, d = '') => { pasa ? ok++ : bad++; console.log(`${pasa ? '✓' : '✗'} ${n}${!pasa && d ? `  (${d})` : ''}`); };
const CODIGOS = ['ESC-QR-A', 'ESC-QR-B'];
const limpiar = async () => {
  await pool.query(`DELETE FROM sellers WHERE code = ANY($1)`, [CODIGOS]);
  await pool.query(`DELETE FROM retired_seller_codes WHERE code = ANY($1)`, [CODIGOS]);
};
await limpiar();
const app = express();
app.use('/api', catalogRouter);
const server = app.listen(0);
const base = `http://localhost:${(server.address() as { port: number }).port}/api/ref`;
const escanear = async (code: string) => (await fetch(`${base}/${encodeURIComponent(code)}/scan`, { method: 'POST' })).status;
const filas = async (id: number) => (await pool.query(`SELECT COALESCE(SUM(scans), 0)::int AS n FROM seller_qr_scans WHERE seller_id = $1`, [id])).rows[0].n;
try {
  const a = await createSeller({ code: 'ESC-QR-A', name: 'Escaneos A', kind: 'recepcion' });
  const b = await createSeller({ code: 'ESC-QR-B', name: 'Escaneos B', kind: 'recepcion' });
  const hoy = (await pool.query(`SELECT to_char(NOW() AT TIME ZONE 'America/Argentina/Buenos_Aires', 'YYYY-MM-DD') AS d`)).rows[0].d;

  const vacio = await getQrScans(a);
  check('cuenta nueva: 60 días en cero y el último es hoy', vacio.days.length === 60 && vacio.days.every((d) => d.scans === 0) && vacio.days[59].day === hoy, JSON.stringify(vacio.days.at(-1)));
  check('una cuenta nueva se cuenta desde que existe', vacio.since === hoy, vacio.since);

  check('la ruta pública responde 204', (await escanear('ESC-QR-A')) === 204);
  await Promise.all(Array.from({ length: 20 }, () => addQrScan('ESC-QR-A')));
  check('21 escaneos, 20 de ellos a la vez: no se pierde ninguno', (await getQrScans(a)).days[59].scans === 21, String(await filas(a)));
  check('no se mezclan entre recomendadores', (await filas(b)) === 0);

  check('un código inexistente responde igual (no revela nada)', (await escanear('NO-EXISTE-1')) === 204);
  await updateSeller(b, { is_active: false });
  check('un recomendador inactivo no suma', (await escanear('ESC-QR-B')) === 204 && (await filas(b)) === 0);

  await pool.query(`INSERT INTO seller_qr_scans VALUES ($1, $2::date - 59, 4), ($1, $2::date - 60, 9)`, [a, hoy]);
  const lleno = await getQrScans(a);
  check('entra el día 60 y no el 61', lleno.days[0].scans === 4 && lleno.days.reduce((t, d) => t + d.scans, 0) === 25);
  await pool.query(`UPDATE sellers SET created_at = '2024-01-01' WHERE id = $1`, [a]);
  const inicio = (await pool.query(`SELECT value #>> '{}' AS v FROM settings WHERE key = 'qr_scans_since'`)).rows[0].v;
  check('una cuenta vieja se cuenta desde la migración', (await getQrScans(a)).since === inicio);
  // Para elegir fechas viejas: con más historia llegan más días, hasta un año (el ajuste se repone enseguida).
  await pool.query(`UPDATE settings SET value = to_jsonb('2025-01-01'::text) WHERE key = 'qr_scans_since'`);
  try {
    const anio = await getQrScans(a);
    check('con mucha historia llega hasta un año, sin huecos', anio.days.length === 366 && anio.days.reduce((t, d) => t + d.scans, 0) === 34, String(anio.days.length));
  } finally {
    await pool.query(`UPDATE settings SET value = to_jsonb($1::text) WHERE key = 'qr_scans_since'`, [inicio]);
  }

  const rls = (await pool.query(`SELECT relrowsecurity AS r FROM pg_class WHERE relname = 'seller_qr_scans'`)).rows[0].r;
  check('la tabla tiene RLS', rls === true);
  let ultima = 204;
  for (let i = 0; i < 70 && ultima === 204; i++) ultima = await escanear('NO-EXISTE-1');
  check('la ruta tiene límite por conexión', ultima === 429, String(ultima));
  await pool.query(`DELETE FROM sellers WHERE id = $1`, [a]);
  check('al borrar el recomendador se van sus escaneos', (await filas(a)) === 0);
} finally {
  server.close();
  await limpiar();
}
console.log(`${ok} OK, ${bad} fallas`);
await pool.end();
process.exit(bad ? 1 : 0);
