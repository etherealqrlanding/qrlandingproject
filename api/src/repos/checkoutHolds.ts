import { pool } from '../db.js';
import { checkAvailabilityTxLocked } from './availability.js';
import { IN_REVIEW_HOLD_MAX_HOURS } from '../services/paymentWindows.js';
import { PAYWAY_WATCH_HOURS } from '../services/paywayLogic.js';
import type { CreateOrderInput } from './orders.js';

export interface CreateHoldInput {
  paymentMethod: 'mercadopago' | 'pix';
  optionId: number;
  serviceDate: string;
  pax: number;
  ttlMinutes: number;
  defaultCapacityPerDay: number;
  payload: CreateOrderInput;
}

export interface HoldRow {
  id: string;
  payment_method: 'mercadopago' | 'pix';
  /** Proveedor que está cobrando con tarjeta (null en PIX). Ver migración 070. */
  card_provider: 'mercadopago' | 'payway' | null;
  option_id: number;
  service_date: string;
  pax: number;
  expires_at: string;
  payload: CreateOrderInput;
  mp_preference_id: string | null;
  mp_init_point: string | null;
  nautt_order_uuid: string | null;
  pix_qrcode: string | null;
  pix_fiat_amount_brl: number | null;
  /** Cobro de Payway emitido para esta reserva (migr. 075). */
  payway_operation_id: string | null;
  payway_link: string | null;
  created_at: string;
}

/**
 * Crea un hold de cupo para el checkout público (MP/PIX), ANTES de generar el cobro.
 * Mismo mecanismo de serialización que createPendingOrder: advisory lock por
 * opción+fecha + chequeo autoritativo dentro de la transacción, así dos checkouts
 * simultáneos por el último cupo no pueden pasar los dos.
 */
export async function createCheckoutHold(input: CreateHoldInput): Promise<{ id: string; expiresAt: Date }> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    await checkAvailabilityTxLocked(
      client, input.optionId, input.defaultCapacityPerDay, input.serviceDate, input.pax,
    );

    const expiresAt = new Date(Date.now() + input.ttlMinutes * 60_000);
    const { rows } = await client.query<{ id: string }>(
      `INSERT INTO checkout_holds (payment_method, card_provider, option_id, service_date, pax, expires_at, payload)
       VALUES ($1, $2, $3, $4::date, $5, $6, $7::jsonb)
       RETURNING id`,
      [
        input.paymentMethod, input.paymentMethod === 'mercadopago' ? 'mercadopago' : null,
        input.optionId, input.serviceDate, input.pax, expiresAt, JSON.stringify(input.payload),
      ],
    );

    await client.query('COMMIT');
    return { id: rows[0].id, expiresAt };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Vuelve a reservar el cupo de un hold VENCIDO antes de regenerar su cobro (mp-refresh /
 * pix-refresh). Mientras estuvo vencido dejó de contar en la disponibilidad y otro checkout
 * pudo tomar ese lugar. Antes esto se chequeaba sin lock: dos compras simultáneas por el
 * último cupo podían pasar las dos. Ahora usa el mismo advisory lock + chequeo autoritativo
 * que createCheckoutHold y extiende expires_at en la misma transacción (el cobro nuevo
 * después lo ajusta a su vencimiento real). Si el hold sigue vigente no hace nada.
 * Lanza AvailabilityError (→ 409) si ya no hay lugar.
 */
export async function reserveExpiredHold(holdId: string, ttlMinutes: number, defaultCapacityPerDay: number): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query<{ option_id: number; service_date: string; pax: number; expired: boolean }>(
      `SELECT option_id, to_char(service_date, 'YYYY-MM-DD') AS service_date, pax, expires_at <= NOW() AS expired
         FROM checkout_holds WHERE id = $1`,
      [holdId],
    );
    const hold = rows[0];
    if (!hold || !hold.expired) { await client.query('COMMIT'); return; }
    await checkAvailabilityTxLocked(client, hold.option_id, defaultCapacityPerDay, hold.service_date, hold.pax);
    await client.query(
      `UPDATE checkout_holds SET expires_at = NOW() + make_interval(mins => $2) WHERE id = $1`,
      [holdId, ttlMinutes],
    );
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Guarda los datos de la preference de MP en el hold. `expiresAt` es opcional: se pasa
 * al regenerar el link vencido (mp-refresh) para extender `expires_at` del hold al mismo
 * `expiration_date_to` que se le mandó a MP en la nueva preference — no se pasa al crear
 * el hold por primera vez (ya nace con el TTL correcto desde createCheckoutHold).
 */
/** Cambia quién está cobrando la tarjeta de este hold (respaldo Mercado Pago → Payway, o al revés). */
export async function setHoldCardProvider(
  holdId: string, provider: 'mercadopago' | 'payway', expiresAt?: Date,
): Promise<void> {
  await pool.query(
    `UPDATE checkout_holds SET card_provider = $2, expires_at = COALESCE($3, expires_at) WHERE id = $1`,
    [holdId, provider, expiresAt ?? null],
  );
}

/** Guarda el cobro de Payway del hold: sin el operation_id después no hay cómo encontrar el pago. */
export async function setHoldPaywayCharge(
  holdId: string, charge: { operationId: string; redirectUrl: string }, expiresAt?: Date,
): Promise<void> {
  await pool.query(
    `UPDATE checkout_holds
        SET card_provider = 'payway', payway_operation_id = $2, payway_link = $3, expires_at = COALESCE($4, expires_at)
      WHERE id = $1`,
    [holdId, charge.operationId, charge.redirectUrl, expiresAt ?? null],
  );
}

export async function setHoldPreference(
  holdId: string, preferenceId: string, initPoint: string, expiresAt?: Date,
): Promise<void> {
  await pool.query(
    `UPDATE checkout_holds
        SET mp_preference_id = $1, mp_init_point = $2, expires_at = COALESCE($4, expires_at)
      WHERE id = $3`,
    [preferenceId, initPoint, holdId, expiresAt ?? null],
  );
}

/**
 * Guarda los datos del cobro PIX de Nautt en el hold — incluye extender `expires_at` a
 * la expiración real del QR ("copia e cola", ~30 min verificado en vivo — Nautt puede
 * cambiarlo, nunca se hardcodea, siempre se toma de su respuesta), que es lo que gobierna
 * la disponibilidad. Se llama al crear el hold y también al regenerar el QR (pix-refresh).
 */
export async function setHoldPixCharge(holdId: string, pix: {
  nauttOrderUuid: string;
  pixQrcode: string;
  pixExpiresAt: Date | null;
  fiatAmountBrl: number;
}): Promise<void> {
  await pool.query(
    `UPDATE checkout_holds
        SET nautt_order_uuid = $1,
            pix_qrcode = $2,
            pix_fiat_amount_brl = $3,
            expires_at = COALESCE($4, expires_at)
      WHERE id = $5`,
    [pix.nauttOrderUuid, pix.pixQrcode, pix.fiatAmountBrl, pix.pixExpiresAt, holdId],
  );
}

export async function findHoldById(id: string): Promise<HoldRow | null> {
  const { rows } = await pool.query<HoldRow>(
    `SELECT id, payment_method, card_provider, option_id, to_char(service_date, 'YYYY-MM-DD') AS service_date,
            pax, expires_at, payload, mp_preference_id, mp_init_point,
            nautt_order_uuid, pix_qrcode, pix_fiat_amount_brl::float AS pix_fiat_amount_brl,
            payway_operation_id, payway_link, created_at
       FROM checkout_holds WHERE id = $1 LIMIT 1`,
    [id],
  );
  return rows[0] ?? null;
}

/**
 * Para el webhook de Nautt: busca primero en `orders` (ya materializada — el webhook
 * puede llegar duplicado o tarde) y si no, en `checkout_holds`. Sin esto, un webhook que
 * llega mientras la referencia todavía es un hold se descartaría con "no matching order".
 */
export async function findHoldOrOrderRefByNauttOrderUuid(nauttOrderUuid: string): Promise<{ publicId: string } | null> {
  const { rows: orderRows } = await pool.query<{ public_id: string }>(
    `SELECT public_id FROM orders WHERE nautt_order_uuid = $1 LIMIT 1`,
    [nauttOrderUuid],
  );
  if (orderRows[0]) return { publicId: orderRows[0].public_id };

  const { rows: holdRows } = await pool.query<{ id: string }>(
    `SELECT id FROM checkout_holds WHERE nautt_order_uuid = $1 LIMIT 1`,
    [nauttOrderUuid],
  );
  return holdRows[0] ? { publicId: holdRows[0].id } : null;
}

/** Holds a re-consultar: los vencidos, y los de Payway siempre (no manda un aviso de pago confiable). Estos — candidatos a re-sincronizar contra el gateway. */
export async function listExpiredHoldsForSync(): Promise<{ id: string; payment_method: 'mercadopago' | 'pix' }[]> {
  const { rows } = await pool.query<{ id: string; payment_method: 'mercadopago' | 'pix' }>(
    `SELECT id, payment_method FROM checkout_holds WHERE expires_at < NOW() OR payway_operation_id IS NOT NULL`,
  );
  return rows;
}

/**
 * Purga (borrado físico) los holds vencidos hace más de la ventana de gracia por medio
 * de pago, sin pago confirmado (si lo hubiera, ya se habría materializado y borrado antes
 * vía createOrderFromHold). Después de esta ventana, un pago aprobado tardío ya no tiene
 * payload para reconstruir la orden — cae en el camino de reconciliación manual (mismo
 * criterio que ya existe hoy para órdenes 'expired').
 */
export async function purgeStaleHolds(
  mpGraceHours: number,
  pixGraceHours: number,
  // Holds con un pago en revisión (o que no se pudieron consultar): se conservan hasta el tope.
  keepIds: string[] = [],
): Promise<{ id: string; payment_method: string }[]> {
  const { rows } = await pool.query<{ id: string; payment_method: string }>(
    `DELETE FROM checkout_holds
      WHERE ((payment_method = 'mercadopago' AND expires_at < NOW() - make_interval(hours => $1))
          OR (payment_method = 'pix'         AND expires_at < NOW() - make_interval(hours => $2)))
        AND NOT (id::text = ANY($3::text[]) AND expires_at > NOW() - make_interval(hours => $4))
        -- El link de Payway sigue pagable 24 h: hace falta la reserva para crear la orden.
        AND NOT (payway_operation_id IS NOT NULL AND payway_operation_id NOT LIKE 'mock-%'
                 AND created_at > NOW() - make_interval(hours => $5))
      RETURNING id, payment_method`,
    [mpGraceHours, pixGraceHours, keepIds, IN_REVIEW_HOLD_MAX_HOURS, PAYWAY_WATCH_HOURS],
  );
  return rows;
}

/** Libera el cupo al instante — usado cuando falla la creación del cobro (MP/Nautt) justo después de crear el hold. */
export async function releaseHold(holdId: string): Promise<void> {
  await pool.query(`DELETE FROM checkout_holds WHERE id = $1`, [holdId]);
}

export interface AdminHoldRow {
  id: string;
  payment_method: string;
  service_date: string;
  pax: number;
  expires_at: string;
  seconds_remaining: number;
  created_at: string;
  product_name: string;
  option_name: string;
  customer_name: string;
  customer_email: string;
  customer_phone: string | null;
  customer_nationality: string | null;
  customer_dni: string | null;
  adults: number;
  children: number;
  transfer_qty: number;
  transfer_hotel: string | null;
  transfer_room: string | null;
  infants: number;
  infant_transfer_usd: number;
  total_usd: number;
  total_ars: number;
  exchange_rate_used: number;
  ref_code: string | null;
  utm_source: string | null;
  utm_medium: string | null;
  utm_campaign: string | null;
  mp_preference_id: string | null;
  mp_init_point: string | null;
  nautt_order_uuid: string | null;
  pix_qrcode: string | null;
  pix_fiat_amount_brl: number | null;
}

/** Panel admin: holds activos (por default) con datos del producto/cliente para monitoreo en vivo. */
export async function listActiveHoldsForAdmin(filters?: {
  paymentMethod?: 'mercadopago' | 'pix';
  search?: string;
  includeExpired?: boolean;
}): Promise<AdminHoldRow[]> {
  const where: string[] = [];
  const params: unknown[] = [];
  if (!filters?.includeExpired) where.push('h.expires_at > NOW()');
  if (filters?.paymentMethod) {
    params.push(filters.paymentMethod);
    where.push(`h.payment_method = $${params.length}`);
  }
  if (filters?.search) {
    params.push(`%${filters.search.toLowerCase()}%`);
    where.push(`(LOWER(h.payload->'customer'->>'name') LIKE $${params.length} OR LOWER(h.payload->'customer'->>'email') LIKE $${params.length})`);
  }
  const whereSql = where.length ? `WHERE ${where.join(' AND ')}` : '';

  const { rows } = await pool.query<AdminHoldRow>(
    `SELECT
       h.id, h.payment_method, to_char(h.service_date, 'YYYY-MM-DD') AS service_date,
       h.pax, h.expires_at,
       GREATEST(0, EXTRACT(EPOCH FROM (h.expires_at - NOW())))::int AS seconds_remaining,
       h.created_at,
       p.name AS product_name, po.name_es AS option_name,
       h.payload->'customer'->>'name' AS customer_name,
       h.payload->'customer'->>'email' AS customer_email,
       h.payload->'customer'->>'phone' AS customer_phone,
       h.payload->'customer'->>'nationality' AS customer_nationality,
       h.payload->'customer'->>'dni' AS customer_dni,
       (h.payload->'item'->>'adults')::int AS adults,
       (h.payload->'item'->>'children')::int AS children,
       -- Compat temporal: holds creados antes del cambio a transfer_qty todavía
       -- pueden traer el campo booleano viejo en su payload JSONB (holds son de
       -- corta vida, la ventana de transición se cierra sola en minutos).
       COALESCE(
         (h.payload->'item'->>'transfer_qty')::int,
         CASE WHEN (h.payload->'item'->>'transfer_requested')::boolean
              THEN (h.payload->'item'->>'adults')::int + (h.payload->'item'->>'children')::int
              ELSE 0 END,
         0
       ) AS transfer_qty,
       h.payload->'item'->>'transfer_hotel' AS transfer_hotel,
       h.payload->'item'->>'transfer_room' AS transfer_room,
       COALESCE((h.payload->'item'->>'infants')::int, 0) AS infants,
       COALESCE((h.payload->'item'->>'infant_transfer_usd')::float, 0) AS infant_transfer_usd,
       (h.payload->>'total_usd')::float AS total_usd,
       (h.payload->>'total_ars')::float AS total_ars,
       (h.payload->>'exchange_rate_used')::float AS exchange_rate_used,
       h.payload->>'ref_code' AS ref_code,
       h.payload->'utm'->>'source' AS utm_source,
       h.payload->'utm'->>'medium' AS utm_medium,
       h.payload->'utm'->>'campaign' AS utm_campaign,
       h.mp_preference_id, h.mp_init_point, h.nautt_order_uuid, h.pix_qrcode,
       h.pix_fiat_amount_brl::float AS pix_fiat_amount_brl
       FROM checkout_holds h
       JOIN product_options po ON po.id = h.option_id
       JOIN products p ON p.id = po.product_id
       ${whereSql}
      ORDER BY h.expires_at ASC`,
    params,
  );
  return rows;
}
