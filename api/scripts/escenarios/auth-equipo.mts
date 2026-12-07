// Escenario de integración contra la base LOCAL (se niega si DATABASE_URL no es localhost).
// Lo corre el índice de solidez (`npm run solidez`) o a mano: `npx tsx scripts/escenarios/auth-equipo.mts`
// desde api/. Crea sus propios datos de prueba con las funciones reales y los borra al final.
// Última línea: "N OK, M fallas" (el índice la lee). Sale con 1 si algo falla.
//
// Cubre quién puede hacer qué: roles del panel interno (requireRole) y el PIN del equipo de un
// vendedor (sub-vendedor, PIN de administrador del vendedor, modo abierto, equipo apagado).
import type { Request, Response } from 'express';
import { config } from '../../src/config.ts';
import { pool } from '../../src/db.ts';
import { hashPin, verifyPin, generatePin } from '../../src/services/pin.ts';
import { requireMemberIfTeamExists, resolveMemberOrAdmin } from '../../src/repos/sellerMembers.ts';
import { requireRole } from '../../src/middleware/requireAdmin.ts';

if (!/localhost|127\.0\.0\.1/.test(config.DATABASE_URL)) throw new Error('solo local');

let ok = 0, bad = 0;
const check = (n: string, pasa: boolean, d = '') => { pasa ? ok++ : bad++; console.log(`${pasa ? '✓' : '✗'} ${n}${d ? `  (${d})` : ''}`); };

// requireRole con un request/response de mentira.
const role = (r: string | null, allowed: Parameters<typeof requireRole>) => {
  let status = 200; let passed = false;
  const req = { admin: r ? { id: 'x', email: 'x', role: r, full_name: null } : undefined } as unknown as Request;
  const res = { status: (s: number) => { status = s; return { json: () => res }; } } as unknown as Response;
  requireRole(...allowed)(req, res, () => { passed = true; });
  return passed ? 200 : status;
};

const code = `PRUEBA${Date.now().toString(36).toUpperCase()}`;
let sellerId = 0;
try {
  // ── PIN ──
  const h = hashPin('4821');
  check('1. el PIN se guarda con sal (dos hashes del mismo PIN difieren)', h !== hashPin('4821'));
  check('2. PIN correcto valida, incorrecto o hash roto no', verifyPin('4821', h) && !verifyPin('4822', h) && !verifyPin('4821', 'roto'));
  check('3. el PIN generado tiene 4 dígitos', /^\d{4}$/.test(generatePin()));

  // ── Roles del panel interno ──
  check('4. 🔴 un operador no entra a lo que es solo de admin', role('operator', ['super_admin', 'admin']) === 403);
  check('5. admin entra a lo de admin; sin sesión → 401', role('admin', ['super_admin', 'admin']) === 200 && role(null, ['admin']) === 401);

  // ── Equipo del vendedor ──
  sellerId = (await pool.query(
    `INSERT INTO sellers (code, name, is_active, team_enabled, team_pin_required, admin_pin_hash)
     VALUES ($1, 'Vendedor de prueba', TRUE, FALSE, TRUE, $2) RETURNING id`,
    [code, hashPin('9999')],
  )).rows[0].id;
  const sinEquipo = await requireMemberIfTeamExists(sellerId, {});
  check('6. sin equipo no se pide PIN', sinEquipo.ok);

  const memberId = (await pool.query(
    `INSERT INTO seller_members (seller_id, name, pin_hash, is_active) VALUES ($1, 'Conserje', $2, TRUE) RETURNING id`,
    [sellerId, hashPin('1234')],
  )).rows[0].id;
  check('7. con gente cargada pero la función apagada, tampoco', (await requireMemberIfTeamExists(sellerId, {})).ok);

  await pool.query(`UPDATE sellers SET team_enabled = TRUE WHERE id = $1`, [sellerId]);
  const falta = await requireMemberIfTeamExists(sellerId, {});
  check('8. 🔴 con equipo y PIN obligatorio, sin PIN no pasa', !falta.ok && falta.httpStatus === 400);
  const mal = await requireMemberIfTeamExists(sellerId, { seller_member_id: memberId, seller_member_pin: '0000' });
  check('9. 🔴 PIN equivocado no pasa', !mal.ok && mal.httpStatus === 403);
  const bien = await requireMemberIfTeamExists(sellerId, { seller_member_id: memberId, seller_member_pin: '1234' });
  check('10. PIN correcto pasa y deja registrado quién fue', bien.ok && bien.memberId === memberId);

  const adminOk = await resolveMemberOrAdmin(sellerId, { admin_pin: '9999' });
  check('11. el PIN de administrador del vendedor destraba y queda marcado como admin', adminOk.ok && adminOk.byAdmin === true);
  const adminMal = await resolveMemberOrAdmin(sellerId, { admin_pin: '1111' });
  check('12. 🔴 PIN de administrador equivocado no pasa', !adminMal.ok && adminMal.httpStatus === 403);

  await pool.query(`UPDATE seller_members SET is_active = FALSE WHERE id = $1`, [memberId]);
  await pool.query(`INSERT INTO seller_members (seller_id, name, pin_hash, is_active) VALUES ($1, 'Otro', $2, TRUE)`, [sellerId, hashPin('5555')]);
  const inactivo = await requireMemberIfTeamExists(sellerId, { seller_member_id: memberId, seller_member_pin: '1234' });
  check('13. 🔴 una persona desactivada ya no puede firmar', !inactivo.ok);

  await pool.query(`UPDATE sellers SET team_pin_required = FALSE WHERE id = $1`, [sellerId]);
  check('14. en modo abierto no se pide PIN', (await requireMemberIfTeamExists(sellerId, {})).ok);
} catch (e) {
  // Sin esto, el process.exit del final escondía el error y el escenario daba verde.
  bad++;
  console.log('✗ el escenario terminó sin errores', (e as Error).message);
} finally {
  if (sellerId) {
    await pool.query(`DELETE FROM seller_members WHERE seller_id = $1`, [sellerId]).catch(() => {});
    await pool.query(`DELETE FROM sellers WHERE id = $1`, [sellerId]).catch((e) => console.error('sellers', e.message));
    // Borrar un recomendador retira su código (migración 079): los escenarios usan códigos fijos, así que lo liberan al limpiar.
    await pool.query(`DELETE FROM retired_seller_codes`).catch(() => {});
  }
  console.log(`\n${ok} OK, ${bad} fallas · datos de prueba borrados`);
  await pool.end();
  process.exit(bad ? 1 : 0);
}
