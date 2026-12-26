import { createdFromSql, createdToSql, orderSearchSql } from '../services/orderFilterSql.js';
import { zoneChangeDifference } from '../services/transferZoneLogic.js';
import type { PoolClient } from 'pg';
import { pool } from '../db.js';
import { showAlreadyPassed, SHOW_PASSED_MESSAGE } from '../services/orderChangeLogic.js';
import { AvailabilityError, checkAvailabilityTxLocked } from './availability.js';
import { getArchiveRetentionDays } from '../services/settings.js';
import { computeEffectiveCommissionPercent } from '../services/commission.js';
import { onlineCommissionOnService, serviceUsd } from '../services/commissionBaseLogic.js';
import { originalPaymentReturned } from '../services/refundLogic.js';
import { decidePaymentUpdate, plausiblePaidAt, type PaymentDecision, type OrderStatus } from '../services/paymentTransitionLogic.js';

export interface CreateOrderInput {
  customer: {
    name: string;
    email: string;
    phone?: string | null;
    nationality?: string | null;
    dni?: string | null;
  };
  item: {
    product_id: number;
    option_id: number;
    product_name_snapshot: string;
    option_name_snapshot: string;
    service_date: string;          // ISO yyyy-mm-dd
    adults: number;
    children: number;
    unit_price_adult_usd: number;
    unit_price_child_usd: number | null;
    subtotal_usd: number;
    transfer_qty?: number;
    transfer_hotel?: string | null;
    transfer_room?: string | null;
    // Infantes: nunca pagan entrada, solo eventualmente traslado (infant_transfer_usd
    // ya viene calculado y congelado desde el caller, no se deriva acá).
    infants?: number;
    infant_transfer_usd?: number;
    // Net prices snapshot (optional: only set when option has them configured)
    net_total_usd?: number | null;
    // Neto por persona (migr. 076). Los cupos en espera anteriores no lo traen.
    net_units?: { adultUsd: number; childUsd: number; transferUsd: number } | null;
  };
  total_usd: number;
  total_ars: number;
  exchange_rate_used: number;
  // Tipo de cambio SIN el markup del admin -- se usa solo para convertir la
  // comisión del recomendador a ARS (ver services/settings.ts getBaseExchangeRate).
  commission_exchange_rate_used: number;
  ref_code: string | null;
  payment_method?: 'mercadopago' | 'cash' | 'pix';
  utm?: { source?: string | null; medium?: string | null; campaign?: string | null };
  // Capacidad efectiva de la opción para el día: se usa para el chequeo autoritativo
  // de cupo (con lock) dentro de la transacción, evitando sobreventa por concurrencia.
  default_capacity_per_day: number;
  // Sub-vendedor (ej. conserje) que cerró la venta dentro de la cuenta del vendedor —
  // solo viene del checkout del portal de vendedores, nunca del checkout público.
  seller_member_id?: number | null;
}

export interface CreatedOrder {
  id: number;
  public_id: string;
  /** Número de reserva (#1042), lo asigna la base al crear la orden. */
  order_number: number;
}

/**
 * Se lanza cuando applyOrderReduction detecta que la composición de pax cambió entre
 * que se leyó la orden y que se escribió el resultado (dos modificaciones concurrentes
 * sobre la misma reserva). El caller debe responder 409 y pedir reintentar con datos
 * frescos, en vez de pisar silenciosamente el cambio del otro request.
 */
export class ConcurrentModificationError extends Error {
  constructor() {
    super('La reserva fue modificada por otra acción justo antes. Volvé a intentarlo.');
    this.name = 'ConcurrentModificationError';
  }
}

/**
 * Inserta order_items y (si vino ref_code de un vendedor activo) order_attributions con
 * su comisión calculada. Compartido por createPendingOrder (cash/vendedor/admin) y
 * createOrderFromHold (materialización de MP/PIX desde un checkout_hold) — la lógica de
 * comisión es intrincada (difiere cash vs MP) y no queremos dos copias que puedan divergir.
 */
async function insertOrderItemAndAttribution(
  client: PoolClient,
  orderId: number,
  item: CreateOrderInput['item'],
  ctx: { total_usd: number; exchange_rate_used: number; commission_exchange_rate_used: number; ref_code: string | null; payment_method?: 'mercadopago' | 'cash' | 'pix'; seller_member_id?: number | null },
): Promise<void> {
  await client.query(
    `INSERT INTO order_items (
       order_id, product_id, option_id,
       product_name_snapshot, option_name_snapshot, service_date,
       adults, children, unit_price_adult_usd, unit_price_child_usd, subtotal_usd,
       transfer_qty, transfer_hotel, transfer_room, infants, infant_transfer_usd,
       net_adult_usd_snapshot, net_child_usd_snapshot, net_transfer_usd_snapshot
     ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19)`,
    [
      orderId, item.product_id, item.option_id,
      item.product_name_snapshot, item.option_name_snapshot, item.service_date,
      item.adults, item.children,
      item.unit_price_adult_usd, item.unit_price_child_usd, item.subtotal_usd,
      item.transfer_qty ?? 0,
      item.transfer_hotel ?? null,
      item.transfer_room ?? null,
      item.infants ?? 0,
      item.infant_transfer_usd ?? 0,
      item.net_units?.adultUsd ?? null,
      item.net_units?.childUsd ?? null,
      // Sin traslado no hay neto de traslado que congelar: se fija si después se activa.
      (item.transfer_qty ?? 0) > 0 ? item.net_units?.transferUsd ?? null : null,
    ],
  );

  // Atribución a vendedor si vino ref válido
  if (ctx.ref_code) {
    const { rows: sellerRows } = await client.query<{ id: number; kind: string | null; is_house: boolean }>(
      `SELECT id, kind, is_house FROM sellers WHERE code = $1 AND is_active = TRUE LIMIT 1`,
      [ctx.ref_code],
    );
    const seller = sellerRows[0];
    if (seller) {
      let netTotalUsd = item.net_total_usd ?? null;
      // Cuentas internas (ej. ADMINPREVIEW, el link de "ver sitio en vivo" del admin)
      // nunca generan comisión real -- no pasan por el cálculo base+ajuste.
      const commissionPercent = seller.is_house
        ? 0
        : await computeEffectiveCommissionPercent(seller.kind, item.option_id);
      let commissionUsd = 0;
      let serviceOnly = false;

      if (ctx.payment_method === 'cash') {
        // Efectivo: el vendedor cobra el total y se queda con (total − neto).
        // Nos debe liquidar el neto. Su "comisión" (ganancia) = total − neto.
        if (netTotalUsd != null) {
          commissionUsd = Math.max(0, Math.round((ctx.total_usd - netTotalUsd) * 100) / 100);
        } else if (commissionPercent > 0) {
          // Sin precio neto: derivamos comisión desde el % y guardamos el neto implícito.
          // Así las modificaciones futuras pueden recalcular via recomputeCashCommission.
          commissionUsd = Math.max(0, Math.round((ctx.total_usd * commissionPercent / 100) * 100) / 100);
          netTotalUsd = Math.max(0, Math.round((ctx.total_usd - commissionUsd) * 100) / 100);
        }
      } else {
        // Mercado Pago / PIX: nosotros cobramos y le liquidamos su comisión = % × servicio (adultos y menores
        // a su precio, SIN el traslado; pedido del 14/12, migr. 081). Se marca la venta para que las
        // modificaciones posteriores sigan la misma regla.
        commissionUsd = onlineCommissionOnService(
          commissionPercent,
          serviceUsd(item.adults, item.children, item.unit_price_adult_usd, item.unit_price_child_usd),
          ctx.total_usd,
        );
        serviceOnly = true;
      }

      const commissionArs = Math.round(commissionUsd * ctx.commission_exchange_rate_used * 100) / 100;
      await client.query(
        `INSERT INTO order_attributions (
           order_id, seller_id,
           net_total_usd_snapshot, commission_percent_snapshot,
           commission_amount_usd, commission_amount_ars, seller_member_id, commission_service_only
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8)`,
        [orderId, seller.id, netTotalUsd, commissionPercent, commissionUsd, commissionArs, ctx.seller_member_id ?? null, serviceOnly],
      );
    }
  }
}

export async function createPendingOrder(input: CreateOrderInput): Promise<CreatedOrder> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    // Guarda autoritativa contra sobreventa: toma un advisory lock por opción+fecha y
    // re-verifica el cupo dentro de la transacción. Si no hay lugar, lanza AvailabilityError
    // (→ 409) y el ROLLBACK del catch revierte la orden. Serializa reservas simultáneas
    // del mismo día sin bloquear el resto del catálogo.
    await checkAvailabilityTxLocked(
      client,
      input.item.option_id,
      input.default_capacity_per_day,
      input.item.service_date,
      input.item.adults + input.item.children,
    );

    const { rows: orderRows } = await client.query<{ id: number; public_id: string; order_number: number }>(
      `INSERT INTO orders (
         status, customer_name, customer_email, customer_phone, customer_nationality, customer_dni,
         total_usd, total_ars, exchange_rate_used, commission_exchange_rate_used, currency,
         ref_code, payment_method, utm_source, utm_medium, utm_campaign
       ) VALUES (
         'pending', $1, $2, $3, $4, $5, $6, $7, $8, $9, 'ARS', $10, $11, $12, $13, $14
       )
       RETURNING id, public_id, order_number`,
      [
        input.customer.name, input.customer.email, input.customer.phone ?? null,
        input.customer.nationality ?? null, input.customer.dni ?? null,
        input.total_usd, input.total_ars, input.exchange_rate_used, input.commission_exchange_rate_used,
        input.ref_code, input.payment_method ?? 'mercadopago',
        input.utm?.source ?? null, input.utm?.medium ?? null, input.utm?.campaign ?? null,
      ],
    );
    const order = orderRows[0];

    await insertOrderItemAndAttribution(client, order.id, input.item, {
      total_usd: input.total_usd,
      exchange_rate_used: input.exchange_rate_used,
      commission_exchange_rate_used: input.commission_exchange_rate_used,
      ref_code: input.ref_code,
      payment_method: input.payment_method,
      seller_member_id: input.seller_member_id,
    });

    await client.query('COMMIT');
    return order;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Materializa un checkout_hold (MP/PIX del checkout público, pago ya confirmado) en una
 * orden 'paid' real. Atómico: lock del hold + INSERT orden/item/atribución + DELETE del
 * hold, todo o nada. `public_id` de la orden queda igual al `id` del hold (continuidad de
 * links/voucher/página de gracias que el cliente ya pudo haber visto). Sin re-chequeo de
 * disponibilidad: el hold ya reservó el cupo desde que se creó (ver checkAvailabilityTxLocked
 * en createCheckoutHold). Si el hold ya no existe (purgado o nunca existió) devuelve null —
 * el caller decide cómo escalarlo (log CRITICAL para reconciliación manual).
 */
export async function createOrderFromHold(
  holdId: string,
  gateway: {
    mp_payment_id: string | null; mp_payment_status: string | null; mp_payment_method: string | null;
    /** Quién cobró DE VERDAD. El hold solo sabe cuál fue el último link que se generó. */
    card_provider?: 'mercadopago' | 'payway' | null;
    /** Hora del pago según el proveedor: puede confirmarse mucho después (API dormida). */
    provider_paid_at?: string | null;
  },
): Promise<{ id: number; public_id: string; holdExpiredBeforePayment: boolean; oversold: boolean } | null> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query(`SELECT pg_advisory_xact_lock(hashtext($1))`, [holdId]);

    const { rows: holdRows } = await client.query<{
      id: string; payment_method: string; card_provider: string | null; expires_at: string; payload: CreateOrderInput;
      payway_operation_id: string | null; created_at: string;
    }>(
      `SELECT id, payment_method, card_provider, expires_at, created_at, payload, payway_operation_id FROM checkout_holds WHERE id = $1 FOR UPDATE`,
      [holdId],
    );
    const hold = holdRows[0];
    if (!hold) {
      await client.query('ROLLBACK');
      return null;
    }
    const payload = hold.payload;
    // Importa cuándo PAGÓ, no cuándo nos enteramos.
    const confirmedLate = new Date(hold.expires_at).getTime() < Date.now();
    const paidAt = plausiblePaidAt(gateway.provider_paid_at, new Date(hold.created_at));
    const holdExpiredBeforePayment = paidAt ? paidAt.getTime() > new Date(hold.expires_at).getTime() : confirmedLate;

    // Fallback defensivo: un hold creado justo antes de este deploy no tendría el
    // campo todavía. No debería pasar en la práctica (los holds duran minutos).
    const commissionRateUsed = payload.commission_exchange_rate_used ?? payload.exchange_rate_used;

    const { rows: orderRows } = await client.query<{ id: number; public_id: string; order_number: number }>(
      `INSERT INTO orders (
         public_id, status, customer_name, customer_email, customer_phone, customer_nationality, customer_dni,
         total_usd, total_ars, exchange_rate_used, commission_exchange_rate_used, currency,
         ref_code, payment_method, utm_source, utm_medium, utm_campaign,
         mp_payment_id, mp_payment_status, mp_payment_method, paid_at,
         hold_expired_before_payment, card_provider, payway_operation_id
       ) VALUES (
         $1::uuid, 'paid', $2, $3, $4, $5, $6, $7, $8, $9, $10, 'ARS', $11, $12, $13, $14, $15,
         $16, $17, $18, NOW(), $19, $20, $21
       )
       RETURNING id, public_id, order_number`,
      [
        holdId,
        payload.customer.name, payload.customer.email, payload.customer.phone ?? null,
        payload.customer.nationality ?? null, payload.customer.dni ?? null,
        payload.total_usd, payload.total_ars, payload.exchange_rate_used, commissionRateUsed,
        payload.ref_code, payload.payment_method ?? hold.payment_method,
        payload.utm?.source ?? null, payload.utm?.medium ?? null, payload.utm?.campaign ?? null,
        gateway.mp_payment_id, gateway.mp_payment_status, gateway.mp_payment_method,
        holdExpiredBeforePayment,
        // Quién cobró la tarjeta (Mercado Pago o Payway); null para PIX.
        hold.payment_method === 'mercadopago' ? (gateway.card_provider ?? hold.card_provider ?? 'mercadopago') : null,
        hold.payway_operation_id,
      ],
    );
    const order = orderRows[0];

    await insertOrderItemAndAttribution(client, order.id, payload.item, {
      total_usd: payload.total_usd,
      exchange_rate_used: payload.exchange_rate_used,
      commission_exchange_rate_used: commissionRateUsed,
      ref_code: payload.ref_code,
      payment_method: payload.payment_method,
    });

    await client.query(`DELETE FROM checkout_holds WHERE id = $1`, [holdId]);

    await client.query('COMMIT');
    // Pagó a tiempo pero se confirmó tarde: el lugar estuvo libre en el medio. Solo es un problema
    // si de verdad se vendió de más (o la fecha se cerró).
    let oversold = false;
    if (confirmedLate) {
      const { rows } = await pool.query<{ oversold: boolean }>(
        `SELECT COALESCE(oa.is_closed, FALSE)
                OR option_booked_pax(po.id, $2::date) > COALESCE(oa.capacity_override, po.default_capacity_per_day) AS oversold
           FROM product_options po
           LEFT JOIN option_availability oa ON oa.option_id = po.id AND oa.date = $2::date
          WHERE po.id = $1`,
        [payload.item.option_id, payload.item.service_date],
      );
      oversold = rows[0]?.oversold ?? false;
    }
    return { id: order.id, public_id: order.public_id, holdExpiredBeforePayment, oversold };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

export async function setOrderPreferenceId(orderId: number, preferenceId: string, initPoint?: string): Promise<void> {
  await pool.query(
    `UPDATE orders SET mp_preference_id = $1, mp_init_point = COALESCE($2, mp_init_point), updated_at = NOW() WHERE id = $3`,
    [preferenceId, initPoint ?? null, orderId],
  );
}

/**
 * Guarda (o refresca) los datos del cobro PIX de Nautt en la orden: el uuid de la orden
 * Nautt (clave de mapeo del webhook), el "copia e cola" y su expiración. Se llama al crear
 * la orden PIX y también al regenerar el QR cuando venció (pix-refresh).
 */
export async function setOrderPixCharge(orderId: number, pix: {
  nauttOrderUuid: string;
  pixQrcode: string;
  pixExpiresAt: Date | null;
  fiatAmountBrl: number;
}): Promise<void> {
  await pool.query(
    `UPDATE orders
        SET nautt_order_uuid = $1,
            pix_qrcode = $2,
            pix_expires_at = $3,
            pix_fiat_amount_brl = $4,
            updated_at = NOW()
      WHERE id = $5`,
    [pix.nauttOrderUuid, pix.pixQrcode, pix.pixExpiresAt, pix.fiatAmountBrl, orderId],
  );
}

/**
 * No se pudo generar el cobro de una orden recién creada (MP o Nautt caídos): se marca fallida para
 * que no quede reteniendo cupo ni aparezca como pendiente de pago un cobro que nunca existió.
 */
export async function failOrderWithoutCharge(orderId: number, message: string): Promise<void> {
  await pool.query(
    `UPDATE orders SET status = 'failed', updated_at = NOW() WHERE id = $1 AND status = 'pending'`,
    [orderId],
  );
  await logPaymentEvent(orderId, 'charge_creation_failed', null, { message });
}

/** Cobro de Payway de una orden ya creada (portal / panel). */
export async function setOrderPaywayCharge(orderId: number, charge: { operationId: string; redirectUrl: string }): Promise<void> {
  await pool.query(
    `UPDATE orders SET payway_operation_id = $2, mp_init_point = $3, card_provider = 'payway', updated_at = NOW() WHERE id = $1`,
    [orderId, charge.operationId, charge.redirectUrl],
  );
}

/** Referencia de Payway de una orden, para consultar qué pasó con su link. */
export async function findOrderPaywayRef(
  publicId: string,
): Promise<{ operationId: string; totalArs: number; paymentId: string | null } | null> {
  const { rows } = await pool.query<{ operationId: string; totalArs: number; paymentId: string | null }>(
    `SELECT payway_operation_id AS "operationId", total_ars::float AS "totalArs", mp_payment_id AS "paymentId"
       FROM orders WHERE public_id = $1 AND payway_operation_id IS NOT NULL`,
    [publicId],
  );
  return rows[0] ?? null;
}

/**
 * Órdenes cuyo link de Payway todavía puede cobrarse y nadie las confirmaría solas: pendientes,
 * caducadas o canceladas (un pago tardío tiene que avisar) y pagadas por Mercado Pago (doble cobro).
 */
export async function listOrdersWithLivePaywayLink(hours: number): Promise<string[]> {
  const { rows } = await pool.query<{ public_id: string }>(
    `SELECT public_id FROM orders
      WHERE payway_operation_id IS NOT NULL AND payway_operation_id NOT LIKE 'mock-%'
        AND created_at > NOW() - make_interval(hours => $1)
        AND NOT (card_provider = 'payway' AND status IN ('paid', 'refunded'))`,
    [hours],
  );
  return rows.map((r) => r.public_id);
}

/** Mapeo inverso para el webhook de Nautt: de la orden Nautt a nuestra orden. */
export async function findOrderByNauttOrderUuid(nauttOrderUuid: string): Promise<{ id: number; public_id: string; status: string } | null> {
  const { rows } = await pool.query<{ id: number; public_id: string; status: string }>(
    `SELECT id, public_id, status::text AS status FROM orders WHERE nautt_order_uuid = $1 LIMIT 1`,
    [nauttOrderUuid],
  );
  return rows[0] ?? null;
}

/**
 * Aplica un cambio de estado proveniente de MP (webhook o sync) de forma atómica:
 * la CTE toma el lock de fila (FOR UPDATE) y la guarda de la misma UPDATE evita que
 * un evento tardío o duplicado revierta un estado terminal (refunded/cancelled, que
 * ya implica un movimiento real de fondos resuelto) de vuelta a 'paid'/'failed'. Un
 * solo statement SQL es atómico en Postgres, no hace falta BEGIN/COMMIT manual acá.
 *
 * 'expired' también está blindado: el cron de expiración (expireOrders.ts) solo caduca
 * pending sin pago encontrado en MP, así que un pago aprobado tardío sobre una orden ya
 * expirada llega DESPUÉS de que su cupo se dio por liberado (pudo revenderse). Si se
 * dejara pisar silenciosamente a 'paid', quedaría una reserva "confirmada" sin garantía
 * real de cupo. El caller (applyPaymentToOrder) detecta que la guarda bloqueó el cambio
 * (updated.status !== newStatus) y lo deja registrado en payment_events sin notificar,
 * para reconciliación manual (el cliente sí fue cobrado en MP).
 *
 * Devuelve también el estado PREVIO para que el caller decida si notificar.
 */
export async function updateOrderFromPayment(
  publicId: string,
  fields: {
    status: 'pending' | 'paid' | 'failed' | 'cancelled' | 'refunded';
    mp_payment_id?: string | null;
    mp_payment_status?: string | null;
    mp_payment_method?: string | null;
    paid_at?: Date | null;
    card_provider?: 'mercadopago' | 'payway' | null;
    provider_paid_at?: string | null;
  },
): Promise<{ id: number; status: string; priorStatus: string; decision: PaymentDecision } | null> {
  // Lock de fila + decisión + UPDATE en la misma transacción: dos webhooks simultáneos se
  // serializan y cada uno decide sobre el estado real (ver paymentTransitionLogic.ts).
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // Una fallida no ocupa cupo: para volver a pagada hay que ver si queda lugar. El lock de cupo va ANTES que el de la fila
    // (mismo orden que el resto de las rutas, si no hay deadlocks), por eso se mira el estado una vez sin bloquear.
    let seat: 'libre' | 'sin_lugar' | null = null;
    if (fields.status === 'paid') {
      const { rows: failed } = await client.query<{ option_id: number; service_date: string; pax: number; capacity: number }>(
        `SELECT oi.option_id, to_char(oi.service_date, 'YYYY-MM-DD') AS service_date, (oi.adults + oi.children) AS pax,
                po.default_capacity_per_day AS capacity
           FROM orders o JOIN order_items oi ON oi.order_id = o.id JOIN product_options po ON po.id = oi.option_id
          WHERE o.public_id = $1 AND o.status = 'failed'
          ORDER BY oi.id LIMIT 1`,
        [publicId],
      );
      if (failed[0]) {
        try {
          await checkAvailabilityTxLocked(client, failed[0].option_id, failed[0].capacity, failed[0].service_date, failed[0].pax);
          seat = 'libre';
        } catch (err) {
          if (!(err instanceof AvailabilityError)) throw err;
          seat = 'sin_lugar';
        }
      }
    }
    const { rows: priorRows } = await client.query<{
      id: number; status: OrderStatus; mp_payment_id: string | null; payment_method: string; total_ars: number; refunded_ars: number;
    }>(
      `SELECT id, status::text AS status, mp_payment_id, payment_method,
              total_ars::float AS total_ars, COALESCE(refunded_amount_ars, 0)::float AS refunded_ars
         FROM orders WHERE public_id = $1 FOR UPDATE`,
      [publicId],
    );
    const prior = priorRows[0];
    if (!prior) {
      await client.query('ROLLBACK');
      return null;
    }
    // Pasó a fallida justo entre las dos lecturas: se empieza de nuevo para mirar el cupo.
    if (prior.status === 'failed' && fields.status === 'paid' && seat === null) {
      await client.query('ROLLBACK');
      return updateOrderFromPayment(publicId, fields);
    }
    let originalReturned = false;
    if (prior.status === 'paid' && fields.status === 'refunded') {
      const { rows: ad } = await client.query<{ ars: number }>(
        `SELECT COALESCE(SUM(charge_ars), 0)::float AS ars FROM order_addons
          WHERE order_id = $1 AND status = 'paid' AND payment_method = 'mercadopago' AND mp_payment_id IS NOT NULL`,
        [prior.id],
      );
      originalReturned = originalPaymentReturned({ totalArs: prior.total_ars, refundedArs: prior.refunded_ars, paidMpAddonsArs: ad[0].ars });
    }
    const decision = decidePaymentUpdate(
      { status: prior.status, paymentId: prior.mp_payment_id, linkRetryable: prior.payment_method === 'mercadopago', noSeat: seat === 'sin_lugar', originalReturned },
      { status: fields.status, paymentId: fields.mp_payment_id ?? null },
    );
    if (decision.action === 'ignore') {
      await client.query('COMMIT');
      return { id: prior.id, status: prior.status, priorStatus: prior.status, decision };
    }
    const { rows } = await client.query<{ status: string }>(
      `UPDATE orders
          SET status = $1::order_status,
              mp_payment_id     = CASE WHEN $2::boolean THEN COALESCE($3, mp_payment_id) ELSE mp_payment_id END,
              mp_payment_status = CASE WHEN $2::boolean OR $3 IS NULL OR $3 = mp_payment_id THEN COALESCE($4, mp_payment_status) ELSE mp_payment_status END,
              mp_payment_method = CASE WHEN $2::boolean THEN COALESCE($5, mp_payment_method) ELSE mp_payment_method END,
              paid_at = CASE WHEN $1 = 'paid' THEN COALESCE(paid_at, $6) ELSE paid_at END,
              card_provider = CASE WHEN $2::boolean AND $1 = 'paid' THEN COALESCE($8, card_provider) ELSE card_provider END,
              -- Una fallida que se paga vuelve a estar vigente: sale del Archivo y se borran los datos de la cancelación.
              archived_at          = CASE WHEN $9::boolean THEN NULL ELSE archived_at END,
              archived_by_admin_id = CASE WHEN $9::boolean THEN NULL ELSE archived_by_admin_id END,
              restored_at          = CASE WHEN $9::boolean THEN NULL ELSE restored_at END,
              cancelled_by         = CASE WHEN $9::boolean THEN NULL ELSE cancelled_by END,
              cancelled_at         = CASE WHEN $9::boolean THEN NULL ELSE cancelled_at END,
              cancel_reason        = CASE WHEN $9::boolean THEN NULL ELSE cancel_reason END,
              updated_at = NOW()
        WHERE id = $7
        RETURNING status::text AS status`,
      [
        decision.status,
        decision.setPaymentId,
        fields.mp_payment_id ?? null,
        fields.mp_payment_status ?? null,
        fields.mp_payment_method ?? null,
        fields.paid_at ?? new Date(),
        prior.id,
        fields.card_provider ?? null,
        prior.status === 'failed' && decision.status === 'paid',
      ],
    );
    await client.query('COMMIT');
    return { id: prior.id, status: rows[0].status, priorStatus: prior.status, decision };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

export interface OrderReductionInput {
  orderId: number;
  itemId: number;
  origAdults: number;
  origChildren: number;
  origInfants: number;
  newAdults: number;
  newChildren: number;
  newTransferQty: number;
  newInfants: number;
  newInfantTransferUsd: number;
  newTransferHotel: string | null;
  newSubtotalUsd: number;
  // orders.total_usd nuevo = lo cobrado menos este reintegro (computeOrderReduction).
  // No es newSubtotalUsd: si hubo un reintegro parcial manual, el total ya era menor.
  newTotalUsd: number;
  newTotalArs: number;
  refundUsd: number;
  refundArs: number;
  // Comisión recalculada sobre el nuevo total (null = no hay atribución que actualizar).
  newCommissionUsd: number | null;
  newCommissionArs: number | null;
  // Neto recalculado (solo relevante para efectivo; null = no tocar).
  newNetTotalUsd: number | null;
  noteLine: string;
  actor?: 'admin' | 'seller';
  actorMemberId?: number | null;
  actorMemberName?: string | null;
}

/**
 * Aplica una REDUCCIÓN de reserva de forma transaccional: ajusta el item (pax/traslado/
 * subtotal), baja los totales de la orden, acumula lo reintegrado y recalcula la comisión
 * atribuida. Al bajar los pax en order_items, el cupo se libera automáticamente (la
 * disponibilidad se calcula desde ahí). NO llama a Mercado Pago: el refund real (o la
 * devolución en efectivo) se resuelve antes en la capa de ruta.
 *
 * Si se pasa `externalClient`, lo usa directo y NO abre/cierra su propia transacción
 * (el caller la maneja) — así el caso de MP puede sostener el mismo lock de fila desde
 * antes de llamar a Mercado Pago hasta después de persistir el resultado, sin la ventana
 * donde el refund ya se ejecutó pero la reducción todavía no se guardó. Sin ese parámetro
 * se comporta exactamente igual que antes (usado por las reducciones en efectivo, que no
 * llaman a ningún gateway externo y no tienen ese riesgo).
 */
export async function applyOrderReduction(input: OrderReductionInput, externalClient?: PoolClient): Promise<void> {
  const client = externalClient ?? await pool.connect();
  const ownsTransaction = !externalClient;
  try {
    if (ownsTransaction) await client.query('BEGIN');

    // Cómo estaba la reserva ANTES de reducirla: se guarda en el evento para que el histórico explique cada
    // movimiento (solo información; la concurrencia la sigue cuidando el UPDATE de abajo).
    const { rows: beforeRows } = await client.query<{
      adults: number; children: number; infants: number; transfer_qty: number; infant_transfer_usd: number; subtotal_usd: number;
    }>(
      `SELECT adults, children, infants, transfer_qty,
              infant_transfer_usd::float AS infant_transfer_usd, subtotal_usd::float AS subtotal_usd
         FROM order_items WHERE id = $1`,
      [input.itemId],
    );
    const before = beforeRows[0] ?? null;

    // AND adults = $7 AND children = $8 es un chequeo de concurrencia optimista: si
    // otra modificación ya cambió la composición desde que esta request la leyó, el
    // UPDATE afecta 0 filas en vez de pisar silenciosamente el resultado del otro.
    const { rowCount } = await client.query(
      `UPDATE order_items
          SET adults = $1, children = $2,
              subtotal_usd = $3,
              transfer_qty = $4,
              transfer_hotel = $5,
              infants = $6,
              infant_transfer_usd = $7
        WHERE id = $8 AND adults = $9 AND children = $10 AND infants = $11`,
      [input.newAdults, input.newChildren, input.newSubtotalUsd,
       input.newTransferQty, input.newTransferHotel, input.newInfants, input.newInfantTransferUsd,
       input.itemId, input.origAdults, input.origChildren, input.origInfants],
    );
    if (!rowCount) throw new ConcurrentModificationError();

    await client.query(
      `UPDATE orders
          SET total_usd = $1,
              total_ars = $2,
              refunded_amount_usd = refunded_amount_usd + $3,
              refunded_amount_ars = refunded_amount_ars + $4,
              internal_notes = COALESCE(internal_notes || E'\\n', '') || $5,
              updated_at = NOW()
        WHERE id = $6`,
      [input.newTotalUsd, input.newTotalArs, input.refundUsd, input.refundArs,
       input.noteLine, input.orderId],
    );

    if (input.newCommissionUsd != null) {
      await updateAttributionCommission(client, input.orderId, {
        commissionUsd: input.newCommissionUsd,
        commissionArs: input.newCommissionArs ?? 0,
        netTotalUsd: input.newNetTotalUsd,
      });
    }

    await client.query(
      `INSERT INTO payment_events (order_id, event_type, payload)
       VALUES ($1, 'order_modified', $2::jsonb)`,
      [input.orderId, JSON.stringify({
        orig_adults: input.origAdults, orig_children: input.origChildren,
        orig_infants: input.origInfants,
        new_adults: input.newAdults, new_children: input.newChildren,
        new_transfer_qty: input.newTransferQty,
        new_infants: input.newInfants, new_infant_transfer_usd: input.newInfantTransferUsd,
        refund_usd: input.refundUsd, refund_ars: input.refundArs,
        before,
        after: {
          adults: input.newAdults, children: input.newChildren, infants: input.newInfants,
          transfer_qty: input.newTransferQty, infant_transfer_usd: input.newInfantTransferUsd,
          subtotal_usd: input.newSubtotalUsd,
        },
        actor: input.actor ?? null,
        seller_member_id: input.actorMemberId ?? null,
        seller_member_name: input.actorMemberName ?? null,
      })],
    );

    if (ownsTransaction) await client.query('COMMIT');
  } catch (err) {
    if (ownsTransaction) await client.query('ROLLBACK');
    throw err;
  } finally {
    if (ownsTransaction) client.release();
  }
}

/**
 * Actualiza la comisión (y el neto, si viene) de la atribución de una orden SALVO que ya se le
 * haya liquidado al vendedor (paid_to_seller_at). Lo liquidado es plata que ya se pagó: antes
 * un reintegro parcial, una reducción o una ampliación posterior la recalculaba y el historial
 * del vendedor cambiaba para atrás. En ese caso no se toca y queda un evento con la diferencia,
 * para ajustarla a mano en la próxima liquidación. Devuelve false si quedó congelada.
 */
export async function updateAttributionCommission(
  db: Pick<PoolClient, 'query'>,
  orderId: number,
  next: { commissionUsd: number; commissionArs: number; netTotalUsd?: number | null },
): Promise<boolean> {
  const { rowCount } = await db.query(
    `UPDATE order_attributions
        SET commission_amount_usd = $1,
            commission_amount_ars = $2,
            net_total_usd_snapshot = COALESCE($3, net_total_usd_snapshot)
      WHERE order_id = $4 AND paid_to_seller_at IS NULL`,
    [next.commissionUsd, next.commissionArs, next.netTotalUsd ?? null, orderId],
  );
  if (rowCount) return true;
  const { rows } = await db.query<{ usd: number; ars: number }>(
    `SELECT commission_amount_usd::float AS usd, commission_amount_ars::float AS ars
       FROM order_attributions WHERE order_id = $1 AND paid_to_seller_at IS NOT NULL`,
    [orderId],
  );
  const paid = rows[0];
  if (!paid) return true; // sin atribución: no había nada que actualizar
  const deltaUsd = Math.round((next.commissionUsd - paid.usd) * 100) / 100;
  if (deltaUsd !== 0) {
    await db.query(
      `INSERT INTO payment_events (order_id, event_type, payload) VALUES ($1, 'commission_frozen_after_payout', $2::jsonb)`,
      [orderId, JSON.stringify({
        liquidada_usd: paid.usd, liquidada_ars: paid.ars,
        corresponderia_usd: next.commissionUsd, corresponderia_ars: next.commissionArs,
        diferencia_usd: deltaUsd,
        nota: deltaUsd < 0
          ? 'La comisión ya se le pagó al vendedor y la orden bajó: el vendedor quedó con de más. Descontalo en la próxima liquidación.'
          : 'La comisión ya se le pagó al vendedor y la orden subió: se le debe la diferencia en la próxima liquidación.',
      })],
    );
    console.warn(`[comision] Orden ${orderId}: comisión ya liquidada, no se recalcula (diferencia USD ${deltaUsd}).`);
  }
  return false;
}

export interface FreeOrderChangeInput {
  orderId: number;
  itemId: number;
  origAdults: number;
  origChildren: number;
  origInfants: number;
  origTransferQty: number;
  newAdults: number;
  newChildren: number;
  newInfants: number;
  newTransferQty: number;
  newInfantTransferUsd: number;
  newTransferHotel: string | null;
  newTransferRoom: string | null;
}

/**
 * Aplica un AUMENTO que no genera ningún cobro -- hoy los únicos casos posibles son
 * agregar infantes solos (nunca pagan entrada) y/o activar un traslado INCLUIDO (sin
 * costo) que estaba en 0 (el pasajero lo había rechazado o se había cancelado antes).
 * No pasa por el circuito de ampliación pendiente de cobro (no hay nada que cobrar):
 * se aplica directo, igual que una reducción. Si también sube adultos/menores con
 * costo real, eso NUNCA da $0 y va por el camino normal de ampliación -- por eso acá
 * no hace falta chequear cupo (el pax que ocupa lugar pagando no cambia en este caso).
 */
export async function applyFreeOrderChange(input: FreeOrderChangeInput, client?: PoolClient): Promise<void> {
  const db = client ?? pool;
  // Cómo estaba antes (para el histórico de la orden; solo información).
  const { rows: beforeRows } = await db.query<{ infant_transfer_usd: number; subtotal_usd: number }>(
    `SELECT infant_transfer_usd::float AS infant_transfer_usd, subtotal_usd::float AS subtotal_usd FROM order_items WHERE id = $1`,
    [input.itemId],
  );
  const prev = beforeRows[0] ?? null;
  // Mismo chequeo de concurrencia optimista que applyOrderReduction: si la orden ya
  // no está en el estado que se leyó, otra modificación se adelantó.
  const { rowCount } = await db.query(
    `UPDATE order_items
        SET adults = $1, children = $2, infants = $3,
            transfer_qty = $4, infant_transfer_usd = $5,
            transfer_hotel = COALESCE($6, transfer_hotel),
            transfer_room = COALESCE($7, transfer_room)
      WHERE id = $8 AND adults = $9 AND children = $10 AND infants = $11 AND transfer_qty = $12`,
    [
      input.newAdults, input.newChildren, input.newInfants,
      input.newTransferQty, input.newInfantTransferUsd,
      input.newTransferHotel, input.newTransferRoom,
      input.itemId, input.origAdults, input.origChildren, input.origInfants, input.origTransferQty,
    ],
  );
  if (!rowCount) throw new ConcurrentModificationError();

  await db.query(
    `INSERT INTO payment_events (order_id, event_type, payload)
     VALUES ($1, 'order_increased_free', $2::jsonb)`,
    [input.orderId, JSON.stringify({
      orig_infants: input.origInfants, new_infants: input.newInfants,
      orig_transfer_qty: input.origTransferQty, new_transfer_qty: input.newTransferQty,
      transfer_hotel: input.newTransferHotel, transfer_room: input.newTransferRoom,
      // Sin cobro: el subtotal no cambia; solo cambian los infantes y/o el traslado incluido.
      before: prev && {
        adults: input.origAdults, children: input.origChildren, infants: input.origInfants,
        transfer_qty: input.origTransferQty, infant_transfer_usd: prev.infant_transfer_usd, subtotal_usd: prev.subtotal_usd,
      },
      after: prev && {
        adults: input.newAdults, children: input.newChildren, infants: input.newInfants,
        transfer_qty: input.newTransferQty, infant_transfer_usd: input.newInfantTransferUsd, subtotal_usd: prev.subtotal_usd,
      },
    })],
  );
}

export type UpdateTransferHotelResult =
  | { ok: true; orderId: number; hotel: string; room: string | null }
  | { ok: false; httpStatus: number; error: string };

/**
 * Cambia el hotel/habitación de un traslado YA ACTIVO -- no toca precio ni pax, solo
 * el punto de encuentro. Sirve tanto para corregir un dato mal cargado por el cliente
 * como para que el vendedor lo actualice si el pasajero cambió de hotel.
 */
export async function updateTransferHotel(params: {
  orderPublicId: string;
  hotel: string;
  room?: string | null;
  restrictSellerId?: number;
  // Quién hizo el cambio -- se guarda en el evento para que quede trazado en el
  // histórico de la orden (ej. "Hotel de traslado modificado (admin)").
  actor?: 'admin' | 'seller';
  actorMemberId?: number | null;
  actorMemberName?: string | null;
  // Solo el admin: confirma que cambia de zona sabiendo que el importe no se ajusta solo.
  confirmPriceDifference?: boolean;
}): Promise<UpdateTransferHotelResult> {
  const { rows } = await pool.query<{
    order_id: number; status: string; item_id: number; transfer_qty: number; seller_id: number | null;
    transfer_hotel: string | null; transfer_room: string | null; service_date: string;
    infants: number; transfer_mode: 'none' | 'optional' | 'included';
    base_price: number; palermo_price: number | null;
  }>(
    `SELECT o.id AS order_id, o.status::text AS status, oi.id AS item_id, oi.transfer_qty,
            oi.transfer_hotel, oi.transfer_room, a.seller_id, to_char(oi.service_date, 'YYYY-MM-DD') AS service_date,
            oi.infants, po.transfer_mode, po.transfer_price_usd::float AS base_price,
            po.transfer_price_usd_palermo::float AS palermo_price
       FROM orders o
       JOIN order_items oi ON oi.order_id = o.id
       JOIN product_options po ON po.id = oi.option_id
       LEFT JOIN order_attributions a ON a.order_id = o.id
      WHERE o.public_id = $1
      ORDER BY oi.id
      LIMIT 1`,
    [params.orderPublicId],
  );
  const row = rows[0];
  if (!row) return { ok: false, httpStatus: 404, error: 'Reserva no encontrada' };
  if (params.restrictSellerId != null && row.seller_id !== params.restrictSellerId) {
    return { ok: false, httpStatus: 404, error: 'Reserva no encontrada' };
  }
  if (params.restrictSellerId != null && showAlreadyPassed(row.service_date)) {
    return { ok: false, httpStatus: 409, error: SHOW_PASSED_MESSAGE };
  }
  if (!['pending', 'paid'].includes(row.status)) {
    return { ok: false, httpStatus: 400, error: `No se puede modificar el hotel de una reserva en estado "${row.status}".` };
  }
  if (row.transfer_qty === 0) {
    return { ok: false, httpStatus: 400, error: 'Esta reserva no tiene traslado activo.' };
  }
  const hotel = params.hotel.trim();
  if (!hotel) return { ok: false, httpStatus: 400, error: 'Elegí un hotel de la lista.' };
  const room = params.room?.trim() || null;

  // El cambio de hotel no toca el precio. Si el nuevo es de otra zona con otra tarifa, el
  // recomendador no puede hacerlo solo; el admin tiene que confirmarlo.
  const difference = zoneChangeDifference({
    transferMode: row.transfer_mode, basePriceUsd: row.base_price, palermoPriceUsd: row.palermo_price,
    oldHotel: row.transfer_hotel, newHotel: hotel, paxWithTransfer: row.transfer_qty + row.infants,
  });
  if (difference !== 0 && (params.restrictSellerId != null || !params.confirmPriceDifference)) {
    const cuanto = `${difference > 0 ? 'USD ' + difference + ' más' : 'USD ' + -difference + ' menos'}`;
    return {
      ok: false, httpStatus: 409,
      error: `Ese hotel es de otra zona: el traslado saldría ${cuanto}. ${params.restrictSellerId != null
        ? 'Pedile al administrador que haga el cambio.'
        : 'El importe no se ajusta solo: confirmá el cambio o quitá y volvé a sumar el traslado.'}`,
    };
  }

  await pool.query(`UPDATE order_items SET transfer_hotel = $1, transfer_room = $2 WHERE id = $3`, [hotel, room, row.item_id]);
  await logPaymentEvent(row.order_id, 'transfer_hotel_updated', null, {
    orig_hotel: row.transfer_hotel, orig_room: row.transfer_room,
    hotel, room,
    ...(difference !== 0 ? { zone_price_difference_usd: difference } : {}),
    ...(params.actor ? { actor: params.actor } : {}),
    ...(params.actorMemberId != null ? { seller_member_id: params.actorMemberId, seller_member_name: params.actorMemberName } : {}),
  });

  return { ok: true, orderId: row.order_id, hotel, room };
}

export interface OrderIncreaseInput {
  orderId: number;
  itemId: number;
  optionId: number;
  serviceDate: string;
  defaultCapacityPerDay: number;
  extraPax: number;               // pax que se suman (para el chequeo de cupo)
  newAdults: number;
  newChildren: number;
  newSubtotalUsd: number;
  newTotalArs: number;
  chargeUsd: number;
  chargeArs: number;
  newCommissionUsd: number | null;
  newCommissionArs: number | null;
  newNetTotalUsd: number | null;
  eventType: string;              // 'order_increased_cash' | 'order_increased_mp'
  noteLine: string;
}

/**
 * Aplica un AUMENTO de reserva de forma transaccional. Antes de subir los pax, verifica
 * el cupo con advisory lock (el pax extra debe entrar en la capacidad de la fecha); si no,
 * lanza AvailabilityError (→ 409). Recalcula comisión/neto. No cobra: el cobro (efectivo en
 * el momento, o pago del link incremental ya aprobado) se resuelve fuera.
 */
export async function applyOrderIncrease(input: OrderIncreaseInput): Promise<void> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    // Guarda de cupo para el pax extra (serializa contra reservas simultáneas de la fecha).
    await checkAvailabilityTxLocked(
      client, input.optionId, input.defaultCapacityPerDay, input.serviceDate, input.extraPax,
    );

    await client.query(
      `UPDATE order_items
          SET adults = $1, children = $2, subtotal_usd = $3
        WHERE id = $4`,
      [input.newAdults, input.newChildren, input.newSubtotalUsd, input.itemId],
    );

    await client.query(
      `UPDATE orders
          SET total_usd = $1, total_ars = $2,
              internal_notes = COALESCE(internal_notes || E'\\n', '') || $3,
              updated_at = NOW()
        WHERE id = $4`,
      [input.newSubtotalUsd, input.newTotalArs, input.noteLine, input.orderId],
    );

    if (input.newCommissionUsd != null) {
      await updateAttributionCommission(client, input.orderId, {
        commissionUsd: input.newCommissionUsd,
        commissionArs: input.newCommissionArs ?? 0,
        netTotalUsd: input.newNetTotalUsd,
      });
    }

    await client.query(
      `INSERT INTO payment_events (order_id, event_type, payload)
       VALUES ($1, $2, $3::jsonb)`,
      [input.orderId, input.eventType, JSON.stringify({
        new_adults: input.newAdults, new_children: input.newChildren,
        charge_usd: input.chargeUsd, charge_ars: input.chargeArs,
      })],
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
 * El dinero de una orden pagada se devolvió desde el proveedor. Si al vendedor ya se le liquidó la
 * comisión, no se toca lo liquidado pero queda registrada la diferencia para descontarla.
 */
export async function handleGatewayReversal(orderId: number): Promise<void> {
  const { rows } = await pool.query(
    `SELECT 1 FROM order_attributions WHERE order_id = $1 AND paid_to_seller_at IS NOT NULL`,
    [orderId],
  );
  if (rows.length > 0) await updateAttributionCommission(pool, orderId, { commissionUsd: 0, commissionArs: 0 });
}

export type GatewayConfirmation =
  | { kind: 'order'; updated: NonNullable<Awaited<ReturnType<typeof updateOrderFromPayment>>> }
  | { kind: 'materialized'; materialized: NonNullable<Awaited<ReturnType<typeof createOrderFromHold>>> }
  | { kind: 'hold_pending' } // todavía no hay orden y el pago no está aprobado
  | { kind: 'orphan' };      // pago aprobado sin orden ni reserva temporal

/**
 * Lleva un estado de pago a su orden, creándola desde la reserva temporal si el pago se aprobó.
 *
 * El webhook y la pantalla de éxito suelen llegar a la vez: los dos ven que no hay orden, uno la
 * crea y el otro ya no encuentra la reserva temporal. Antes ese segundo mandaba la alerta
 * [URGENTE] "pagó y no tiene reserva" sobre una venta que estaba bien; ahora vuelve a buscar la
 * orden antes de darlo por huérfano.
 */
export async function confirmGatewayPayment(
  publicId: string,
  fields: Parameters<typeof updateOrderFromPayment>[1],
): Promise<GatewayConfirmation> {
  const updated = await updateOrderFromPayment(publicId, fields);
  if (updated) return { kind: 'order', updated };
  if (fields.status !== 'paid') return { kind: 'hold_pending' };
  const materialized = await createOrderFromHold(publicId, {
    mp_payment_id: fields.mp_payment_id ?? null,
    mp_payment_status: fields.mp_payment_status ?? null,
    mp_payment_method: fields.mp_payment_method ?? null,
    card_provider: fields.card_provider,
    provider_paid_at: fields.provider_paid_at,
  });
  if (materialized) return { kind: 'materialized', materialized };
  const createdMeanwhile = await updateOrderFromPayment(publicId, fields);
  return createdMeanwhile ? { kind: 'order', updated: createdMeanwhile } : { kind: 'orphan' };
}

/**
 * Registra (una sola vez) que se avisó al admin de un pago a reconciliar. Devuelve true solo la
 * PRIMERA vez para esa clave: los reintentos del webhook y las re-sincronizaciones vuelven a pasar
 * por el mismo caso y no deben mandar un email cada vez. El advisory lock serializa dos webhooks
 * simultáneos con la misma clave.
 */
export async function claimCriticalPaymentAlert(key: string, payload: unknown): Promise<boolean> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [`critical_payment_alert:${key}`]);
    const { rowCount } = await client.query(
      `SELECT 1 FROM payment_events WHERE event_type = 'critical_payment_alert' AND mp_resource_id = $1 LIMIT 1`,
      [key],
    );
    if (rowCount) {
      await client.query('ROLLBACK');
      return false;
    }
    await client.query(
      `INSERT INTO payment_events (order_id, event_type, mp_resource_id, payload)
       VALUES (NULL, 'critical_payment_alert', $1, $2::jsonb)`,
      [key, JSON.stringify(payload)],
    );
    await client.query('COMMIT');
    return true;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => {});
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Anota un evento de pago solo si no está ya. Las consultas periódicas (Payway cada 15 min, holds
 * cada 2 min) vuelven a ver el mismo pago y llenaban el historial de líneas idénticas.
 */
export async function logPaymentEventOnce(
  orderId: number | null, eventType: string, resourceId: string | null, payload: unknown,
): Promise<void> {
  const { rowCount } = await pool.query(
    `SELECT 1 FROM payment_events
      WHERE event_type = $2 AND order_id IS NOT DISTINCT FROM $1 AND mp_resource_id IS NOT DISTINCT FROM $3
        AND payload->>'status' IS NOT DISTINCT FROM $4::jsonb->>'status'
        AND payload->>'hold_id' IS NOT DISTINCT FROM $4::jsonb->>'hold_id'
      LIMIT 1`,
    [orderId, eventType, resourceId, JSON.stringify(payload)],
  );
  if (!rowCount) await logPaymentEvent(orderId, eventType, resourceId, payload);
}

export async function logPaymentEvent(
  orderId: number | null,
  eventType: string,
  mpResourceId: string | null,
  payload: unknown,
): Promise<void> {
  await pool.query(
    `INSERT INTO payment_events (order_id, event_type, mp_resource_id, payload)
     VALUES ($1, $2, $3, $4::jsonb)`,
    [orderId, eventType, mpResourceId, JSON.stringify(payload)],
  );
}


// ─── Archivo ──────────────────────────────────────────────────────────────────

export interface ArchivedOrder {
  id: number;
  public_id: string;
  order_number: number;
  status: string;
  customer_name: string;
  customer_email: string;
  customer_phone: string | null;
  customer_nationality: string | null;
  total_usd: number;
  total_ars: number;
  payment_method: string;
  created_at: string;
  archived_at: string | null;
  net_settled_at: string | null;
  cancelled_by: string | null;
  cancel_reason: string | null;
  cancelled_at: string | null;
  commission_amount_ars: number | null;
  paid_to_seller_at: string | null;
  seller_name: string | null;
  seller_code: string | null;
  seller_alias: string | null;
  product_name: string | null;
  option_name: string | null;
  service_date: string | null;
  adults: number | null;
  children: number | null;
  infants: number | null;
  seller_member_id: number | null;
  seller_member_name: string | null;
}

export interface ArchivePage {
  orders: ArchivedOrder[];
  total: number;
  page: number;
  total_pages: number;
  limit: number;
}

const ARCHIVE_SELECT = `
  o.id, o.public_id, o.order_number, o.status::text AS status,
  o.customer_name, o.customer_email, o.customer_phone, o.customer_nationality,
  o.total_usd::float AS total_usd,
  o.total_ars::float AS total_ars,
  o.payment_method,
  o.created_at, o.archived_at,
  o.cancelled_by, o.cancel_reason, o.cancelled_at,
  a.net_settled_at, a.commission_amount_ars::float AS commission_amount_ars, a.paid_to_seller_at,
  s.name AS seller_name, s.code AS seller_code, s.alias AS seller_alias,
  oi.product_name_snapshot AS product_name,
  oi.option_name_snapshot AS option_name,
  to_char(oi.service_date, 'YYYY-MM-DD') AS service_date,
  oi.adults, oi.children, oi.infants,
  a.seller_member_id, m.name AS seller_member_name`;

export async function archiveOrders(publicIds: string[], adminId: string): Promise<number> {
  if (publicIds.length === 0) return 0;
  const result = await pool.query(
    `UPDATE orders
        SET archived_at = NOW(),
            archived_by_admin_id = $1::uuid,
            restored_at = NULL,
            updated_at = NOW()
      WHERE public_id = ANY($2::uuid[])
        AND archived_at IS NULL`,
    [adminId, publicIds],
  );
  return result.rowCount ?? 0;
}

export async function restoreFromArchive(publicIds: string[]): Promise<number> {
  if (publicIds.length === 0) return 0;
  const result = await pool.query(
    `UPDATE orders
        SET archived_at = NULL,
            archived_by_admin_id = NULL,
            restored_at = NOW(),
            updated_at = NOW()
      WHERE public_id = ANY($1::uuid[])
        AND archived_at IS NOT NULL`,
    [publicIds],
  );
  return result.rowCount ?? 0;
}

export async function listAdminArchive(params: {
  search?: string;
  status?: string;
  ref?: string;
  from?: string;
  to?: string;
  page?: number;
  limit?: number;
}): Promise<ArchivePage> {
  const page  = Math.max(1, params.page  ?? 1);
  const limit = Math.min(100, Math.max(1, params.limit ?? 20));
  const offset = (page - 1) * limit;

  const where: string[] = ['o.archived_at IS NOT NULL'];
  const args: unknown[] = [];
  const add = (sql: string, ...vals: unknown[]) => {
    vals.forEach((v) => args.push(v));
    where.push(sql);
  };

  if (params.status) add(`o.status = $${args.length + 1}`, params.status);
  if (params.ref) add(`o.ref_code = $${args.length + 1}`, params.ref);
  if (params.from) add(createdFromSql(args.length + 1), params.from);
  if (params.to) add(createdToSql(args.length + 1), params.to);
  if (params.search) where.push(orderSearchSql(params.search, args));

  const whereSql = `WHERE ${where.join(' AND ')}`;
  args.push(limit, offset);

  const { rows } = await pool.query<ArchivedOrder & { total_count: number }>(
    `SELECT COUNT(*) OVER() AS total_count, ${ARCHIVE_SELECT}
       FROM orders o
       LEFT JOIN order_items oi ON oi.order_id = o.id
       LEFT JOIN order_attributions a ON a.order_id = o.id
       LEFT JOIN sellers s ON s.id = a.seller_id
       LEFT JOIN seller_members m ON m.id = a.seller_member_id
      ${whereSql}
      ORDER BY o.archived_at DESC
      LIMIT $${args.length - 1} OFFSET $${args.length}`,
    args,
  );

  const total = rows[0]?.total_count ?? 0;
  return { orders: rows, total, page, limit, total_pages: Math.ceil(total / limit) };
}

export async function listSellerArchive(sellerId: number, params: {
  status?: string;
  page?: number;
  limit?: number;
  search?: string;
  memberId?: number;
  from?: string;
  to?: string;
  /** Una sola orden: el enlace de "Mi cuenta" llega directo a ella, esté en la página que esté. */
  order?: string;
}): Promise<ArchivePage> {
  const page  = Math.max(1, params.page  ?? 1);
  const limit = Math.min(100, Math.max(1, params.limit ?? 20));
  const offset = (page - 1) * limit;

  // Una rendida que el vendedor restauró deja de "vivir" en el archivo — pasa a
  // Mis Órdenes hasta que la vuelva a archivar (ver listSellerOrders/hideAutoArchived).
  const args: unknown[] = [sellerId];
  // Canceladas/reintegradas/vencidas/fallidas: espejo exacto de listSellerOrders — solo
  // caen acá después de archive_retention_days, para que la orden no aparezca a la vez
  // en "Mis Órdenes" y en "Archivo" mientras está dentro de la ventana. Con el archivado
  // automático desactivado (null), mantiene el comportamiento previo (aparecen al instante).
  const retentionDays = await getArchiveRetentionDays();
  let terminalStatusCondition = `o.status IN ('cancelled', 'refunded', 'expired', 'failed')`;
  if (retentionDays != null) {
    args.push(retentionDays);
    terminalStatusCondition = `(
      o.status IN ('cancelled', 'refunded', 'expired', 'failed')
      AND COALESCE(o.cancelled_at, o.refunded_at, o.updated_at) < NOW() - make_interval(days => $${args.length})
    )`;
  }
  const baseWhere = `a.seller_id = $1
    AND (
      ${terminalStatusCondition}
      OR (a.net_settled_at IS NOT NULL AND o.restored_at IS NULL)
      OR o.archived_at IS NOT NULL
    )`;
  const extra: string[] = [];

  if (params.status === 'cancelled') extra.push(`o.status = 'cancelled'`);
  else if (params.status === 'refunded') extra.push(`o.status = 'refunded'`);
  else if (params.status === 'expired')  extra.push(`o.status IN ('expired', 'failed')`);
  else if (params.status === 'settled')  extra.push(`a.net_settled_at IS NOT NULL AND o.restored_at IS NULL`);

  if (params.search) extra.push(orderSearchSql(params.search, args));
  if (params.memberId) {
    args.push(params.memberId);
    extra.push(`a.seller_member_id = $${args.length}`);
  }
  if (params.order) {
    args.push(params.order);
    extra.push(`o.public_id = $${args.length}`);
  }
  if (params.from) {
    args.push(params.from);
    extra.push(createdFromSql(args.length));
  }
  if (params.to) {
    args.push(params.to);
    extra.push(createdToSql(args.length));
  }

  const whereSql = `WHERE ${baseWhere}${extra.length ? ' AND ' + extra.join(' AND ') : ''}`;
  args.push(limit, offset);

  const { rows } = await pool.query<ArchivedOrder & { total_count: number }>(
    `SELECT COUNT(*) OVER() AS total_count, ${ARCHIVE_SELECT}
       FROM order_attributions a
       JOIN orders o ON o.id = a.order_id
       LEFT JOIN order_items oi ON oi.order_id = o.id
       LEFT JOIN sellers s ON s.id = a.seller_id
       LEFT JOIN seller_members m ON m.id = a.seller_member_id
      ${whereSql}
      ORDER BY COALESCE(o.archived_at, o.cancelled_at, o.updated_at) DESC
      LIMIT $${args.length - 1} OFFSET $${args.length}`,
    args,
  );

  const total = rows[0]?.total_count ?? 0;
  return { orders: rows, total, page, limit, total_pages: Math.ceil(total / limit) };
}

// listSellerTrashedOrders kept for backwards compat — remove after migration
export async function listSellerTrashedOrders(sellerId: number): Promise<ArchivedOrder[]> {
  const result = await listSellerArchive(sellerId, { limit: 100 });
  return result.orders;
}

// Restaura a "Mis Órdenes" una orden del archivo del vendedor: ya sea archivada
// (manualmente por el vendedor/admin, o auto-archivada por estado terminal o por
// rendida) o rendida (net_settled_at) sin archivar todavía. Restaurar solo la trae
// de vuelta a la vista -- no deshace la cancelación/reintegro/vencimiento en sí,
// pero el vendedor puede querer volver a tenerla a la vista igual (ej. para
// consultarla sin entrar al archivo). Mismo criterio que el restore del admin, que
// tampoco restringe por estado.
export async function restoreFromSellerArchive(publicId: string, sellerId: number): Promise<number> {
  const result = await pool.query(
    `UPDATE orders o
        SET archived_at = NULL,
            archived_by_admin_id = NULL,
            restored_at = NOW(),
            updated_at = NOW()
       FROM order_attributions a
      WHERE o.id = a.order_id
        AND o.public_id = $1
        AND a.seller_id = $2
        AND (o.archived_at IS NOT NULL OR a.net_settled_at IS NOT NULL)`,
    [publicId, sellerId],
  );
  return result.rowCount ?? 0;
}

// Archiva manualmente una orden desde "Mis Órdenes" del vendedor. Cubre dos casos:
//  (a) una rendida que el vendedor había restaurado y quiere volver a archivar, y
//  (b) una orden en estado terminal (cancelada/reintegrada/vencida/fallida) que
//      todavía sigue en "Mis Órdenes" porque no pasaron los días configurados de
//      archive_retention_days — el vendedor no tiene por qué esperar esa ventana.
export async function archiveBySeller(publicId: string, sellerId: number): Promise<number> {
  const result = await pool.query(
    `UPDATE orders o
        SET archived_at = NOW(),
            restored_at = NULL,
            updated_at = NOW()
       FROM order_attributions a
      WHERE o.id = a.order_id
        AND o.public_id = $1
        AND a.seller_id = $2
        AND o.archived_at IS NULL
        AND (
          o.restored_at IS NOT NULL
          OR o.status IN ('cancelled', 'refunded', 'expired', 'failed')
        )`,
    [publicId, sellerId],
  );
  return result.rowCount ?? 0;
}

// ─────────────────────────────────────────────────────────────────────────────

export interface OrderVerificationInfo {
  public_id: string;
  order_number: number;
  status: string;
  customer_name: string;
  product_name: string;
  option_name: string;
  service_date: string;
  adults: number;
  children: number;
  transfer_qty: number;
  infants: number;
  updated_at: string;
}

// Estado EN VIVO de una reserva, para la página pública de verificación (QR del
// voucher). A diferencia de un email o un PDF ya generado, esto siempre refleja la
// composición actual (post modificaciones): así no importa qué versión vieja del
// comprobante muestre el pasajero en la puerta, escanear el QR dice la verdad.
export async function getOrderVerificationInfo(publicId: string): Promise<OrderVerificationInfo | null> {
  const { rows } = await pool.query<OrderVerificationInfo>(
    `SELECT o.public_id, o.order_number, o.status::text AS status, o.customer_name,
            oi.product_name_snapshot AS product_name,
            oi.option_name_snapshot AS option_name,
            to_char(oi.service_date, 'YYYY-MM-DD') AS service_date,
            oi.adults, oi.children, oi.transfer_qty, oi.infants,
            o.updated_at
       FROM orders o
       JOIN order_items oi ON oi.order_id = o.id
      WHERE o.public_id = $1
      ORDER BY oi.id
      LIMIT 1`,
    [publicId],
  );
  return rows[0] ?? null;
}

export async function findOrderByPublicId(publicId: string): Promise<{
  id: number;
  order_number: number;
  status: string;
  total_usd: number;
  total_ars: number;
  customer_email: string;
  customer_name: string;
  mp_preference_id: string | null;
  mp_payment_id: string | null;
  payment_method: string;
  nautt_order_uuid: string | null;
  pix_qrcode: string | null;
  pix_expires_at: string | null;
  pix_fiat_amount_brl: number | null;
} | null> {
  const { rows } = await pool.query(
    `SELECT id, order_number, status::text AS status, total_usd::float AS total_usd,
            total_ars::float AS total_ars, customer_email, customer_name,
            mp_preference_id, mp_payment_id, payment_method,
            nautt_order_uuid, pix_qrcode, pix_expires_at,
            pix_fiat_amount_brl::float AS pix_fiat_amount_brl
       FROM orders WHERE public_id = $1 LIMIT 1`,
    [publicId],
  );
  return rows[0] ?? null;
}
