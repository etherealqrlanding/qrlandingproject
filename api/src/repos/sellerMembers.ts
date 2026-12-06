import { pool } from '../db.js';
import { generatePin, hashPin, verifyPin } from '../services/pin.js';
import { logPaymentEvent } from './orders.js';

export interface SellerMember {
  id: number;
  name: string;
  email: string | null;
  phone: string | null;
  is_active: boolean;
  created_at: string;
}

export interface SellerMemberStats extends SellerMember {
  orders_paid: number;
  revenue_paid_ars: number;
}

export interface SellerPeriodStats {
  orders_paid: number;
  revenue_paid_usd: number;
  revenue_paid_ars: number;
  commission_earned_usd: number;
  commission_earned_ars: number;
  commission_paid_usd: number;
  commission_paid_ars: number;
  commission_pending_usd: number;
  commission_pending_ars: number;
  net_pending_settlement_usd: number;
  net_pending_settlement_ars: number;
}

/**
 * Misma paridad de métricas que GET /me (facturación/comisión solo Mercado Pago,
 * neto a rendir solo efectivo), pero con dos recortes opcionales: por sub-vendedor
 * (memberId — si se omite, es toda la cuenta) y por período (from/to, fechas
 * YYYY-MM-DD sobre orders.paid_at — si se omiten, es todo el histórico, igual que
 * /me). El corte de fecha se aplica a TODAS las métricas por igual (ej. "comisión
 * pendiente" con período = comisión generada en ese rango que sigue sin liquidar,
 * no el estado actual de ventas de otros rangos). No hace falta que memberId
 * pertenezca realmente al vendedor autenticado para blindar esto: la condición
 * `a.seller_id = $1` ya acota todo a las propias atribuciones del seller
 * autenticado, así que un memberId ajeno simplemente no matchea ninguna fila.
 */
export async function getSellerPeriodStats(
  sellerId: number,
  opts: { memberId?: number; from?: string; to?: string },
): Promise<SellerPeriodStats> {
  const { rows } = await pool.query<SellerPeriodStats>(
    `SELECT
       COALESCE(COUNT(*) FILTER (WHERE o.status = 'paid'), 0)::int AS orders_paid,
       COALESCE(SUM(o.total_usd) FILTER (WHERE o.status = 'paid' AND o.payment_method IN ('mercadopago', 'pix')), 0)::float AS revenue_paid_usd,
       COALESCE(SUM(o.total_ars) FILTER (WHERE o.status = 'paid' AND o.payment_method IN ('mercadopago', 'pix')), 0)::float AS revenue_paid_ars,
       COALESCE(SUM(a.commission_amount_usd) FILTER (WHERE o.status = 'paid' AND o.payment_method IN ('mercadopago', 'pix')), 0)::float AS commission_earned_usd,
       COALESCE(SUM(a.commission_amount_ars) FILTER (WHERE o.status = 'paid' AND o.payment_method IN ('mercadopago', 'pix')), 0)::float AS commission_earned_ars,
       COALESCE(SUM(a.commission_amount_usd) FILTER (
         WHERE o.payment_method IN ('mercadopago', 'pix') AND a.paid_to_seller_at IS NOT NULL
       ), 0)::float AS commission_paid_usd,
       COALESCE(SUM(a.commission_amount_ars) FILTER (
         WHERE o.payment_method IN ('mercadopago', 'pix') AND a.paid_to_seller_at IS NOT NULL
       ), 0)::float AS commission_paid_ars,
       COALESCE(SUM(a.commission_amount_usd) FILTER (
         WHERE o.status = 'paid' AND o.payment_method IN ('mercadopago', 'pix') AND a.paid_to_seller_at IS NULL
       ), 0)::float AS commission_pending_usd,
       COALESCE(SUM(a.commission_amount_ars) FILTER (
         WHERE o.status = 'paid' AND o.payment_method IN ('mercadopago', 'pix') AND a.paid_to_seller_at IS NULL
       ), 0)::float AS commission_pending_ars,
       COALESCE(SUM(COALESCE(a.net_total_usd_snapshot, o.total_usd - a.commission_amount_usd)) FILTER (
         WHERE o.status = 'paid' AND o.payment_method = 'cash' AND a.net_settled_at IS NULL
       ), 0)::float AS net_pending_settlement_usd,
       COALESCE(SUM(COALESCE(a.net_total_usd_snapshot * o.exchange_rate_used, o.total_ars - a.commission_amount_ars)) FILTER (
         WHERE o.status = 'paid' AND o.payment_method = 'cash' AND a.net_settled_at IS NULL
       ), 0)::float AS net_pending_settlement_ars
       FROM order_attributions a
       JOIN orders o ON o.id = a.order_id
      WHERE a.seller_id = $1
        AND ($2::int IS NULL OR a.seller_member_id = $2)
        AND ($3::date IS NULL OR o.paid_at >= ($3::date)::timestamp AT TIME ZONE 'America/Argentina/Buenos_Aires')
        AND ($4::date IS NULL OR o.paid_at < ($4::date + INTERVAL '1 day') AT TIME ZONE 'America/Argentina/Buenos_Aires')`,
    [sellerId, opts.memberId ?? null, opts.from ?? null, opts.to ?? null],
  );
  return rows[0];
}

export async function listSellerMembers(sellerId: number): Promise<SellerMember[]> {
  const { rows } = await pool.query<SellerMember>(
    `SELECT id, name, email, phone, is_active, created_at
       FROM seller_members
      WHERE seller_id = $1
      ORDER BY is_active DESC, name`,
    [sellerId],
  );
  return rows;
}

export async function listSellerMemberStats(sellerId: number): Promise<SellerMemberStats[]> {
  const { rows } = await pool.query<SellerMemberStats>(
    `SELECT
       m.id, m.name, m.email, m.phone, m.is_active, m.created_at,
       COUNT(*) FILTER (WHERE o.status = 'paid')::int AS orders_paid,
       COALESCE(SUM(o.total_ars) FILTER (WHERE o.status = 'paid'), 0)::float AS revenue_paid_ars
       FROM seller_members m
       LEFT JOIN order_attributions a ON a.seller_member_id = m.id
       LEFT JOIN orders o ON o.id = a.order_id
      WHERE m.seller_id = $1
      GROUP BY m.id, m.name, m.email, m.phone, m.is_active, m.created_at
      ORDER BY m.is_active DESC, m.name`,
    [sellerId],
  );
  return rows;
}

export type ResolveMemberResult =
  | { ok: true; memberId: number; memberName: string }
  | { ok: false; httpStatus: number; error: string };

/**
 * Valida que seller_member_id pertenezca al vendedor autenticado, esté activo, y que
 * el PIN ingresado coincida — usado donde el propio sub-vendedor se identifica en
 * persona (alta de reserva, confirmación de cobro en efectivo). Para el tag-eo
 * posterior de una orden ya creada (asignarle a alguien una venta que no cerró él
 * mismo) se usa `findActiveSellerMember` + `requireAdminPin` en su lugar — ahí quien
 * autoriza es el administrador del vendedor, no el sub-vendedor asignado.
 */
export async function resolveSellerMember(
  sellerId: number,
  sellerMemberId: number,
  pin: string,
): Promise<ResolveMemberResult> {
  const { rows } = await pool.query<{ id: number; name: string; pin_hash: string }>(
    `SELECT id, name, pin_hash FROM seller_members WHERE id = $1 AND seller_id = $2 AND is_active = TRUE LIMIT 1`,
    [sellerMemberId, sellerId],
  );
  const member = rows[0];
  if (!member) return { ok: false, httpStatus: 404, error: 'No encontramos a esa persona en tu equipo.' };
  if (!verifyPin(pin, member.pin_hash)) return { ok: false, httpStatus: 403, error: 'PIN incorrecto.' };
  return { ok: true, memberId: member.id, memberName: member.name };
}

/**
 * Igual que `resolveSellerMember` pero sin pedir el PIN del sub-vendedor — para
 * cuando quien autoriza la asignación es el administrador del vendedor (con su
 * propio PIN, ver `requireAdminPin`), no la persona que se está asignando.
 */
export async function findActiveSellerMember(
  sellerId: number,
  sellerMemberId: number,
): Promise<{ id: number; name: string } | null> {
  const { rows } = await pool.query<{ id: number; name: string }>(
    `SELECT id, name FROM seller_members WHERE id = $1 AND seller_id = $2 AND is_active = TRUE LIMIT 1`,
    [sellerMemberId, sellerId],
  );
  return rows[0] ?? null;
}

/**
 * PIN de administrador del vendedor (distinto del PIN de cada seller_member): lo carga
 * el equipo (admin panel) al dar de alta un vendedor con sub-vendedores. Gatea crear
 * miembros y editar el registro de OTRO miembro (activar/desactivar, resetear su PIN),
 * y asignar/corregir retroactivamente qué sub-vendedor cerró una venta.
 */
export async function getSellerAdminPinHash(sellerId: number): Promise<string | null> {
  const { rows } = await pool.query<{ admin_pin_hash: string | null }>(
    `SELECT admin_pin_hash FROM sellers WHERE id = $1 LIMIT 1`,
    [sellerId],
  );
  return rows[0]?.admin_pin_hash ?? null;
}

/**
 * Da un mensaje distinto según si el PIN admin directamente no está configurado
 * (nosotros tenemos que activarlo) vs. si el que se ingresó está mal.
 */
export async function requireAdminPin(
  sellerId: number,
  adminPin: string | undefined,
): Promise<{ ok: true } | { ok: false; httpStatus: number; error: string }> {
  if (!adminPin) return { ok: false, httpStatus: 400, error: 'Ingresá el PIN de administrador.' };
  const hash = await getSellerAdminPinHash(sellerId);
  if (!hash) return { ok: false, httpStatus: 409, error: 'Todavía no tenés un PIN de administrador configurado. Contactanos para activarlo.' };
  if (!verifyPin(adminPin, hash)) return { ok: false, httpStatus: 403, error: 'PIN de administrador incorrecto.' };
  return { ok: true };
}

/**
 * Blanqueo de emergencia: un super_admin desde el panel interno le genera un PIN
 * nuevo a un sub-vendedor puntual, sin depender de que tenga email cargado ni del
 * PIN de administrador del vendedor (que puede ser justo lo que se perdió). Además
 * de reemplazar el PIN, invalida cualquier link de "olvidé mi PIN" pendiente de esa
 * persona para que no queden dos caminos de reset abiertos al mismo tiempo. Devuelve
 * el PIN en texto plano una sola vez — el admin lo tiene que comunicar a mano.
 */
export async function resetSellerMemberPinByAdmin(
  sellerId: number,
  memberId: number,
): Promise<{ id: number; name: string; pin: string } | null> {
  const pin = generatePin();
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query<{ id: number; name: string }>(
      `UPDATE seller_members SET pin_hash = $1 WHERE id = $2 AND seller_id = $3 RETURNING id, name`,
      [hashPin(pin), memberId, sellerId],
    );
    if (!rows[0]) {
      await client.query('ROLLBACK');
      return null;
    }
    await client.query(
      `UPDATE seller_member_pin_resets SET used_at = NOW() WHERE seller_member_id = $1 AND used_at IS NULL`,
      [memberId],
    );
    await client.query('COMMIT');
    return { id: rows[0].id, name: rows[0].name, pin };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

// ─── Autogestión del PIN de administrador (visible en "Mi equipo") ────────
// A diferencia de cada seller_member, hay uno solo por vendedor y NO tiene un flujo
// de "olvidé mi PIN" por email — si se pierde del todo, se resuelve desde el panel
// interno (ver adminSellersRouter POST /:id/admin-pin, restringido a super_admin).
// Acá solo habilitamos que quien YA lo tiene pueda cambiarlo y cargar/editar el
// email de contacto asociado, sin depender de nosotros para cada ajuste menor.

export interface SellerAdminPinInfo {
  has_admin_pin: boolean;
  email: string | null;
}

export async function getSellerAdminPinInfo(sellerId: number): Promise<SellerAdminPinInfo> {
  const { rows } = await pool.query<{ admin_pin_hash: string | null; admin_pin_email: string | null }>(
    `SELECT admin_pin_hash, admin_pin_email FROM sellers WHERE id = $1 LIMIT 1`,
    [sellerId],
  );
  const row = rows[0];
  return { has_admin_pin: !!row?.admin_pin_hash, email: row?.admin_pin_email ?? null };
}

export type UpdateAdminPinResult =
  | { ok: true; info: SellerAdminPinInfo }
  | { ok: false; httpStatus: number; error: string };

export async function updateSellerAdminPin(
  sellerId: number,
  input: { pin?: string; email?: string | null; current_pin?: string },
): Promise<UpdateAdminPinResult> {
  const { rows } = await pool.query<{ admin_pin_hash: string | null; admin_pin_email: string | null }>(
    `SELECT admin_pin_hash, admin_pin_email FROM sellers WHERE id = $1 LIMIT 1`,
    [sellerId],
  );
  const current = rows[0];
  if (!current) return { ok: false, httpStatus: 404, error: 'No encontrado' };

  // Cargar el email por primera vez (todavía no tenía ninguno) no pide PIN — mismo
  // criterio que en seller_members: ya estás logueado en esta cuenta de vendedor,
  // que es el gate real acá.
  const settingEmailFirstTime = current.admin_pin_email == null
    && input.email != null && input.email.trim() !== ''
    && input.pin === undefined;

  if (!settingEmailFirstTime) {
    if (!current.admin_pin_hash) {
      return { ok: false, httpStatus: 409, error: 'Todavía no tenés un PIN de administrador configurado. Contactanos para activarlo.' };
    }
    if (!input.current_pin || !verifyPin(input.current_pin, current.admin_pin_hash)) {
      return { ok: false, httpStatus: 403, error: 'PIN de administrador actual incorrecto.' };
    }
  }

  const { rows: updated } = await pool.query<{ admin_pin_hash: string | null; admin_pin_email: string | null }>(
    `UPDATE sellers
        SET admin_pin_hash = COALESCE($2, admin_pin_hash),
            admin_pin_email = CASE WHEN $3::boolean THEN $4 ELSE admin_pin_email END,
            updated_at = NOW()
      WHERE id = $1
      RETURNING admin_pin_hash, admin_pin_email`,
    [sellerId, input.pin ? hashPin(input.pin) : null, input.email !== undefined, input.email || null],
  );
  const row = updated[0];
  return { ok: true, info: { has_admin_pin: !!row.admin_pin_hash, email: row.admin_pin_email ?? null } };
}

// ─── Reset del PIN de administrador por email (para cuando SÍ lo perdió del todo
// y no puede autogestionarlo con updateSellerAdminPin) — mismo patrón que el reset
// de un seller_member (ver más abajo), pero atado a sellers.admin_pin_email en vez
// de a un seller_member puntual. Pedirlo es interno (sesión de esta cuenta + saber
// el email exacto cargado); completar el link no requiere sesión.

const ADMIN_PIN_RESET_TTL_HOURS = 2;

export async function createAdminPinResetToken(sellerId: number): Promise<string> {
  const { rows } = await pool.query<{ token: string }>(
    `INSERT INTO seller_admin_pin_resets (seller_id, expires_at)
     VALUES ($1, NOW() + INTERVAL '${ADMIN_PIN_RESET_TTL_HOURS} hours')
     RETURNING token`,
    [sellerId],
  );
  return rows[0].token;
}

export interface AdminPinResetPreview { sellerName: string }

export async function getAdminPinResetPreview(token: string): Promise<AdminPinResetPreview | null> {
  const { rows } = await pool.query<{ name: string }>(
    `SELECT s.name
       FROM seller_admin_pin_resets r
       JOIN sellers s ON s.id = r.seller_id
      WHERE r.token = $1 AND r.used_at IS NULL AND r.expires_at > NOW()
      LIMIT 1`,
    [token],
  );
  return rows[0] ? { sellerName: rows[0].name } : null;
}

/**
 * Consume el token (un solo uso, atómico) y setea el PIN de administrador nuevo.
 * Devuelve false si el token ya se usó, venció, o no existe.
 */
export async function consumeAdminPinReset(token: string, newPin: string): Promise<boolean> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query<{ seller_id: number }>(
      `UPDATE seller_admin_pin_resets
          SET used_at = NOW()
        WHERE token = $1 AND used_at IS NULL AND expires_at > NOW()
        RETURNING seller_id`,
      [token],
    );
    const sellerId = rows[0]?.seller_id;
    if (!sellerId) { await client.query('ROLLBACK'); return false; }
    await client.query(`UPDATE sellers SET admin_pin_hash = $1, updated_at = NOW() WHERE id = $2`, [hashPin(newPin), sellerId]);
    await client.query('COMMIT');
    return true;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

export type DeleteMemberResult =
  | { ok: true }
  | { ok: false; httpStatus: number; error: string };

/**
 * Borrado real (no desactivar) de un sub-vendedor — solo si nunca tuvo ventas
 * atribuidas: si las tiene, borrar dejaría esas órdenes sin registro de quién las
 * cerró (order_attributions.seller_member_id → ON DELETE SET NULL), y eso es
 * historial que no se puede reconstruir. En ese caso hay que desactivarlo en su
 * lugar (ver PATCH is_active), que no borra nada.
 */
export async function deleteSellerMember(sellerId: number, memberId: number): Promise<DeleteMemberResult> {
  const { rows: existing } = await pool.query<{ id: number }>(
    `SELECT id FROM seller_members WHERE id = $1 AND seller_id = $2 LIMIT 1`,
    [memberId, sellerId],
  );
  if (!existing[0]) return { ok: false, httpStatus: 404, error: 'No encontrado' };

  const { rows: attrRows } = await pool.query<{ count: string }>(
    `SELECT COUNT(*)::text AS count FROM order_attributions WHERE seller_member_id = $1`,
    [memberId],
  );
  if (Number(attrRows[0].count) > 0) {
    return { ok: false, httpStatus: 409, error: 'Esta persona ya tiene ventas registradas — no se puede eliminar. Desactivala en su lugar.' };
  }

  await pool.query(`DELETE FROM seller_members WHERE id = $1 AND seller_id = $2`, [memberId, sellerId]);
  return { ok: true };
}

// Además de tener gente activa cargada, la cuenta tiene que tener la función
// habilitada (sellers.team_enabled) — si el admin la apaga, esto pasa a dar false
// aunque el equipo siga ahí sin tocar, y las acciones sobre órdenes dejan de pedir
// PIN de sub-vendedor (vuelven a comportarse como vendedor individual).
export async function sellerHasActiveMembers(sellerId: number): Promise<boolean> {
  const { hasTeam } = await getTeamMode(sellerId);
  return hasTeam;
}

export interface TeamMode {
  hasTeam: boolean;
  // Si es false, la cuenta opera en "modo abierto": cualquiera del equipo puede
  // tomar/reasignar/modificar/cancelar sin PIN. Lo prende/apaga solo el admin de la
  // plataforma (sellers.team_pin_required) — nunca la cuenta. Ver migración 055.
  pinRequired: boolean;
}

export async function getTeamMode(sellerId: number): Promise<TeamMode> {
  const { rows } = await pool.query<{ has_members: boolean; team_enabled: boolean; team_pin_required: boolean }>(
    `SELECT
       EXISTS(SELECT 1 FROM seller_members m WHERE m.seller_id = s.id AND m.is_active = TRUE) AS has_members,
       s.team_enabled, s.team_pin_required
       FROM sellers s WHERE s.id = $1 LIMIT 1`,
    [sellerId],
  );
  const row = rows[0];
  return {
    hasTeam: Boolean(row?.team_enabled && row?.has_members),
    pinRequired: row?.team_pin_required ?? true,
  };
}

export type RequireMemberResult =
  | { ok: true; memberId: number | null; memberName: string | null }
  | { ok: false; httpStatus: number; error: string };

/**
 * Gate para acciones sensibles (modificar/cancelar/cobrar) sobre una orden. Si el
 * vendedor tiene equipo cargado Y opera con PIN, exige seller_member_id + PIN válidos
 * antes de dejar pasar. Si el vendedor no tiene equipo, o su equipo opera en modo
 * abierto (team_pin_required = false), no exige nada obligatorio — como mucho, si
 * mandan seller_member_id igual lo valida (para dejar registrado quién fue, sin pedir
 * PIN), pero no bloquea la acción si no lo mandan.
 */
export async function requireMemberIfTeamExists(
  sellerId: number,
  input: { seller_member_id?: number; seller_member_pin?: string },
): Promise<RequireMemberResult> {
  const { hasTeam, pinRequired } = await getTeamMode(sellerId);
  if (!hasTeam) return { ok: true, memberId: null, memberName: null };
  if (!pinRequired) {
    if (input.seller_member_id == null) return { ok: true, memberId: null, memberName: null };
    const member = await findActiveSellerMember(sellerId, input.seller_member_id);
    if (!member) return { ok: false, httpStatus: 404, error: 'No encontramos a esa persona en tu equipo.' };
    return { ok: true, memberId: member.id, memberName: member.name };
  }
  if (!input.seller_member_id || !input.seller_member_pin) {
    return { ok: false, httpStatus: 400, error: 'Ingresá quién sos y tu PIN para continuar.' };
  }
  return resolveSellerMember(sellerId, input.seller_member_id, input.seller_member_pin);
}

export type ResolveMemberOrAdminResult =
  | { ok: true; memberId: number | null; memberName: string | null; byAdmin: boolean }
  | { ok: false; httpStatus: number; error: string };

/**
 * Igual que `requireMemberIfTeamExists`, pero con salida de emergencia: si no viene
 * el PIN de la persona (no está disponible, nadie tiene su PIN), el administrador del
 * vendedor puede desbloquear la acción con SU propio PIN. `byAdmin` le indica al caller
 * si tiene que dejarlo anotado en el historial de la orden como hecho por el admin, en
 * vez de por la persona correspondiente. En modo abierto no hay nada que desbloquear
 * (no se pide PIN de entrada), así que el admin_pin ni se evalúa.
 */
export async function resolveMemberOrAdmin(
  sellerId: number,
  input: { seller_member_id?: number; seller_member_pin?: string; admin_pin?: string },
): Promise<ResolveMemberOrAdminResult> {
  const { hasTeam, pinRequired } = await getTeamMode(sellerId);
  if (!hasTeam) return { ok: true, memberId: null, memberName: null, byAdmin: false };

  if (!pinRequired) {
    if (input.seller_member_id == null) return { ok: true, memberId: null, memberName: null, byAdmin: false };
    const member = await findActiveSellerMember(sellerId, input.seller_member_id);
    if (!member) return { ok: false, httpStatus: 404, error: 'No encontramos a esa persona en tu equipo.' };
    return { ok: true, memberId: member.id, memberName: member.name, byAdmin: false };
  }

  if (input.seller_member_id != null && input.seller_member_pin) {
    const resolved = await resolveSellerMember(sellerId, input.seller_member_id, input.seller_member_pin);
    if (!resolved.ok) return resolved;
    return { ok: true, memberId: resolved.memberId, memberName: resolved.memberName, byAdmin: false };
  }

  const adminCheck = await requireAdminPin(sellerId, input.admin_pin);
  if (!adminCheck.ok) return adminCheck;
  let memberId: number | null = null;
  let memberName: string | null = null;
  if (input.seller_member_id != null) {
    const member = await findActiveSellerMember(sellerId, input.seller_member_id);
    if (!member) return { ok: false, httpStatus: 404, error: 'No encontramos a esa persona en tu equipo.' };
    memberId = member.id;
    memberName = member.name;
  }
  return { ok: true, memberId, memberName, byAdmin: true };
}

// ─── Reset de PIN por email (interno: exige la sesión del vendedor, ver
// routes/seller/members.ts POST /:id/forgot-pin — sin login público) ──────

const PIN_RESET_TTL_HOURS = 2;

export async function createPinResetToken(sellerMemberId: number): Promise<string> {
  const { rows } = await pool.query<{ token: string }>(
    `INSERT INTO seller_member_pin_resets (seller_member_id, expires_at)
     VALUES ($1, NOW() + INTERVAL '${PIN_RESET_TTL_HOURS} hours')
     RETURNING token`,
    [sellerMemberId],
  );
  return rows[0].token;
}

export interface PinResetPreview { memberName: string }

export async function getPinResetPreview(token: string): Promise<PinResetPreview | null> {
  const { rows } = await pool.query<{ name: string }>(
    `SELECT m.name
       FROM seller_member_pin_resets r
       JOIN seller_members m ON m.id = r.seller_member_id
      WHERE r.token = $1 AND r.used_at IS NULL AND r.expires_at > NOW() AND m.is_active = TRUE
      LIMIT 1`,
    [token],
  );
  return rows[0] ? { memberName: rows[0].name } : null;
}

/**
 * Consume el token (un solo uso, atómico) y setea el PIN nuevo. Devuelve false si el
 * token ya se usó, venció, o no existe — el caller responde 410 genérico.
 */
export async function consumePinReset(token: string, newPin: string): Promise<boolean> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query<{ seller_member_id: number }>(
      `UPDATE seller_member_pin_resets
          SET used_at = NOW()
        WHERE token = $1 AND used_at IS NULL AND expires_at > NOW()
        RETURNING seller_member_id`,
      [token],
    );
    const memberId = rows[0]?.seller_member_id;
    if (!memberId) { await client.query('ROLLBACK'); return false; }
    await client.query(`UPDATE seller_members SET pin_hash = $1 WHERE id = $2`, [hashPin(newPin), memberId]);
    await client.query('COMMIT');
    return true;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

// ─── Reclamo de atribución (sin PIN de administrador) ─────────────────────
// Para ventas sin touchpoint humano (MP/Pix pagadas solo desde la habitación) un
// sub-vendedor puede pedir que se le sume la venta con SU PROPIO PIN, pero eso no la
// asigna todavía: queda "pendiente" hasta que el administrador del vendedor la
// aprueba o la rechaza con su propio PIN. Ver migración 053.

export type RequestAttributionResult =
  | { ok: true; requestId: number; memberName: string }
  | { ok: false; httpStatus: number; error: string };

export async function requestOrderAttribution(
  sellerId: number,
  orderPublicId: string,
  sellerMemberId: number,
  pin: string,
): Promise<RequestAttributionResult> {
  const resolved = await resolveSellerMember(sellerId, sellerMemberId, pin);
  if (!resolved.ok) return resolved;

  const { rows } = await pool.query<{ id: number; current_member_id: number | null }>(
    `SELECT o.id, a.seller_member_id AS current_member_id
       FROM orders o
       JOIN order_attributions a ON a.order_id = o.id
      WHERE o.public_id = $1 AND a.seller_id = $2
      LIMIT 1`,
    [orderPublicId, sellerId],
  );
  const order = rows[0];
  if (!order) return { ok: false, httpStatus: 404, error: 'Orden no encontrada' };
  if (order.current_member_id != null) {
    return { ok: false, httpStatus: 409, error: 'Esta venta ya tiene a alguien asignado.' };
  }

  try {
    const { rows: inserted } = await pool.query<{ id: number }>(
      `INSERT INTO order_attribution_requests (order_id, seller_member_id) VALUES ($1, $2) RETURNING id`,
      [order.id, resolved.memberId],
    );
    await logPaymentEvent(order.id, 'attribution_requested', null, {
      seller_member_id: resolved.memberId,
      seller_member_name: resolved.memberName,
    });
    return { ok: true, requestId: inserted[0].id, memberName: resolved.memberName };
  } catch (err) {
    if (err && typeof err === 'object' && 'code' in err && (err as { code?: string }).code === '23505') {
      return { ok: false, httpStatus: 409, error: 'Ya hay un reclamo pendiente para esta venta.' };
    }
    throw err;
  }
}

/**
 * Si la orden se asignó por el camino directo (admin, o auto-tag en efectivo) mientras
 * había un reclamo sin resolver para esa misma orden, ese reclamo queda obsoleto — lo
 * marcamos rechazado en vez de dejarlo colgado para siempre en el panel de pendientes.
 */
export async function clearPendingAttributionRequests(orderId: number): Promise<void> {
  await pool.query(
    `UPDATE order_attribution_requests SET status = 'rejected', resolved_at = NOW()
      WHERE order_id = $1 AND status = 'pending'`,
    [orderId],
  );
}

export interface PendingAttributionRequest {
  request_id: number;
  order_id: number;
  order_public_id: string;
  order_number: number;
  customer_name: string;
  total_ars: number;
  service_date: string;
  seller_member_id: number;
  seller_member_name: string;
  created_at: string;
}

export async function listPendingAttributionRequests(sellerId: number): Promise<PendingAttributionRequest[]> {
  const { rows } = await pool.query<PendingAttributionRequest>(
    `SELECT
       r.id AS request_id, o.id AS order_id, o.public_id AS order_public_id, o.order_number,
       o.customer_name, o.total_ars::float AS total_ars,
       to_char(oi.service_date, 'YYYY-MM-DD') AS service_date,
       r.seller_member_id, m.name AS seller_member_name, r.created_at
       FROM order_attribution_requests r
       JOIN order_attributions a ON a.order_id = r.order_id
       JOIN orders o ON o.id = r.order_id
       LEFT JOIN order_items oi ON oi.order_id = o.id
       JOIN seller_members m ON m.id = r.seller_member_id
      WHERE a.seller_id = $1 AND r.status = 'pending'
      ORDER BY r.created_at ASC`,
    [sellerId],
  );
  return rows;
}

export type ResolveAttributionRequestResult =
  | { ok: true; approved: boolean; memberName: string }
  | { ok: false; httpStatus: number; error: string };

export async function resolveAttributionRequest(
  sellerId: number,
  requestId: number,
  decision: 'approve' | 'reject',
  adminPin: string | undefined,
): Promise<ResolveAttributionRequestResult> {
  const adminCheck = await requireAdminPin(sellerId, adminPin);
  if (!adminCheck.ok) return adminCheck;

  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query<{ id: number; order_id: number; seller_member_id: number; member_name: string }>(
      `SELECT r.id, r.order_id, r.seller_member_id, m.name AS member_name
         FROM order_attribution_requests r
         JOIN seller_members m ON m.id = r.seller_member_id
         JOIN order_attributions a ON a.order_id = r.order_id
        WHERE r.id = $1 AND a.seller_id = $2 AND r.status = 'pending'
        FOR UPDATE OF r
        LIMIT 1`,
      [requestId, sellerId],
    );
    const request = rows[0];
    if (!request) {
      await client.query('ROLLBACK');
      return { ok: false, httpStatus: 404, error: 'Reclamo no encontrado o ya resuelto.' };
    }

    await client.query(
      `UPDATE order_attribution_requests SET status = $2, resolved_at = NOW() WHERE id = $1`,
      [requestId, decision === 'approve' ? 'approved' : 'rejected'],
    );
    if (decision === 'approve') {
      await client.query(
        `UPDATE order_attributions SET seller_member_id = $2 WHERE order_id = $1 AND seller_member_id IS NULL`,
        [request.order_id, request.seller_member_id],
      );
    }
    await client.query('COMMIT');

    await logPaymentEvent(
      request.order_id,
      decision === 'approve' ? 'attribution_request_approved' : 'attribution_request_rejected',
      null,
      { seller_member_id: request.seller_member_id, seller_member_name: request.member_name },
    );
    return { ok: true, approved: decision === 'approve', memberName: request.member_name };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}
