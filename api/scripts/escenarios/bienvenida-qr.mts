// Escenario contra la base LOCAL: presentación al pasajero del QR (migración 088, sellerWelcomeLogic).
// Desde api/: npx tsx scripts/escenarios/bienvenida-qr.mts   → última línea "N OK, M fallas".
import { readFileSync } from 'node:fs';
import { config } from '../../src/config.ts';
import { pool } from '../../src/db.ts';
import { createSeller, getSeller, updateSeller } from '../../src/repos/sellers.ts';
import { publicWelcome } from '../../src/services/sellerWelcomeLogic.ts';

if (!/localhost|127\.0\.0\.1/.test(config.DATABASE_URL)) throw new Error('solo local');
let ok = 0, bad = 0;
const check = (n: string, pasa: boolean, d = '') => { pasa ? ok++ : bad++; console.log(`${pasa ? '✓' : '✗'} ${n}${d ? `  (${d})` : ''}`); };
const publico = async (code: string) => {
  const { rows } = await pool.query(`SELECT welcome_mode, public_name FROM sellers WHERE code = $1`, [code]);
  return publicWelcome(rows[0].welcome_mode, rows[0].public_name);
};

const TEST_CODES = ['REC-3I7L', 'ESC-NEU', 'ESC-CON'];
// Borrar un recomendador retira su código (retired_seller_codes): en local también se limpia, para poder repetir el escenario.
const limpiar = async () => {
  await pool.query(`DELETE FROM sellers WHERE code = ANY($1)`, [TEST_CODES]);
  await pool.query(`DELETE FROM retired_seller_codes WHERE code = ANY($1)`, [TEST_CODES]);
};
await limpiar();
try {
  // Estado previo a la migración: Hotel Carsson - Habitaciones con valores por defecto.
  const carsson = await createSeller({ code: 'REC-3I7L', name: 'Hotel Carsson - Habitaciones', kind: 'recepcion' });
  check('un recomendador nuevo nace Neutro', (await getSeller(carsson)).welcome_mode === 'neutro');
  const sql = readFileSync(new URL('../../migrations/088_seller_welcome_mode.sql', import.meta.url), 'utf8');
  await pool.query(sql);
  await pool.query(sql); // idempotente
  const c = await publico('REC-3I7L');
  check('REC-3I7L pasa a Hotel con "Hotel Carsson"', c.welcome_mode === 'hotel' && c.public_name === 'Hotel Carsson', JSON.stringify(c));
  check('lo interno no viaja: el nombre público no trae "Habitaciones" ni "Recepción"', !/habitaciones|recepci/i.test(JSON.stringify(c)));
  check('el código no cambió', (await getSeller(carsson)).code === 'REC-3I7L');

  const neu = await createSeller({ code: 'ESC-NEU', name: 'Taxista X', kind: 'freelance' });
  const n = await publico('ESC-NEU');
  check('Neutro: sin nombre', n.welcome_mode === 'neutro' && n.public_name === null);

  const con = await createSeller({ code: 'ESC-CON', name: 'Hotel Y - Conserjería', kind: 'recepcion', welcome_mode: 'conserje', public_name: 'Hotel Y' });
  const k = await publico('ESC-CON');
  check('Conserje: no nombra al hotel aunque haya nombre guardado', k.welcome_mode === 'conserje' && k.public_name === null);

  let rechazo = false;
  try { await updateSeller(neu, { welcome_mode: 'hotel', public_name: null }); } catch (e) { rechazo = (e as { code?: string }).code === '23514'; }
  check('la base rechaza Hotel sin nombre visible', rechazo);
  let largo = false;
  try { await updateSeller(neu, { public_name: 'x'.repeat(41) }); } catch (e) { largo = (e as { code?: string }).code === '23514'; }
  check('la base rechaza un nombre de más de 40', largo);
  let raro = false;
  try { await pool.query(`UPDATE sellers SET welcome_mode = 'recepcion' WHERE id = $1`, [neu]); } catch (e) { raro = (e as { code?: string }).code === '23514'; }
  check('la base rechaza un modo inexistente', raro);
} finally {
  await limpiar();
}
console.log(`${ok} OK, ${bad} fallas`);
await pool.end();
process.exit(bad ? 1 : 0);
