import type { PoolClient } from 'pg';
import { pool } from '../db.js';
import { checkAvailabilityTxLocked } from './availability.js';
import { computeOrderIncrease, type OrderIncreaseSnapshot } from '../services/orderIncrease.js';
import { recomputeCashCommission, netUnitsFromRow } from '../services/orderCommission.js';
import { updateAttributionCommission } from './orders.js';
import { commissionAfterServiceChange, serviceUsd } from '../services/commissionBaseLogic.js';
import { planReschedule, moveOrderDate, RescheduleError } from './reschedule.js';
import { usd } from '../services/moneyFormat.js';

// Objeto con .query — sirve tanto para el pool como para un client dentro de una transacción.
type Queryable = Pick<PoolClient, 'query'>;

const round2 = (n: number): number => Math.round(n * 100) / 100;

// Vigencia del link de MP de una ampliación. El barrido de caducidad (expireOrders.ts)
// usa el mismo valor: el link deja de aceptar pagos cuando el cupo se libera, en vez
// de seguir cobrando una ampliación que ya caducó.
export const ADDON_LINK_EXPIRY_HOURS = 3;

/**
 * Una orden con una ampliación PENDIENTE no se puede volver a modificar hasta que esa
 * ampliación se cobre o se cancele. El cargo de la ampliación se calculó sobre la
 * composición de ese momento: si en el medio se reduce la reserva o se crea otra
 * ampliación, lo que el cliente paga deja de coincidir con lo que se le suma (ej. dos
 * links que activan el traslado cobran dos veces el traslado de los pax originales).
 */
export class PendingAddonError extends Error {
  readonly status = 409;
  constructor() {
    super('Esta reserva tiene una ampliación pendiente de cobro. Cobrala o cancelala antes de volver a modificarla.');
    this.name = 'PendingAddonError';
  }
}

export async function assertNoPendingAddon(orderId: number, db: Queryable = pool): Promise<void> {
  const { rows } = await db.query(
    `SELECT 1 FROM order_addons WHERE order_id = $1 AND status = 'pending' LIMIT 1`,
    [orderId],
  );
  if (rows.length > 0) throw new PendingAddonError();
}

export interface CreateAddonInput {
  orderId: number;
  optionId: number;
  serviceDate: string;
  defaultCapacityPerDay: number;
  extraAdults: number;
  extraChildren: number;
  extraInfants: number;
  chargeUsd: number;
  chargeArs: number;
  newSubtotalUsd: number;
  newTotalArs: number;
  exchangeRateUsed: number;
  paymentMethod: 'mercadopago' | 'cash';
  // Solo si esta ampliación activa el traslado por primera vez (ver orderIncrease.ts
  // `transferAdded`) -- si el traslado ya estaba activo, se extiende solo y estos
  // campos quedan en null (no hace falta pedir hotel/habitación de nuevo).
  addTransfer?: boolean;
  transferZone?: 'centro' | 'palermo' | null;
  transferHotel?: string | null;
  transferRoom?: string | null;
  transferUnitPriceUsd?: number | null;
  netTransferUnitUsd?: number | null;
  // Cambio de fecha pedido junto con la ampliación: se hace en la misma transacción.
  reschedule?: { newDate: string; cutoff: boolean } | null;
}

export interface CreatedAddon {
  id: number;
  public_id: string;
  dateChange: { prevDate: string; newDate: string } | null;
}

/**
 * Crea un addon PENDIENTE reservando el cupo del pax extra. Toma el advisory lock de la
 * fecha y verifica disponibilidad (que ya cuenta addons pendientes) → si no hay lugar,
 * lanza AvailabilityError (→ 409). El addon queda 'pending' hasta que se pague o caduque.
 */
export async function createOrderAddon(input: CreateAddonInput): Promise<CreatedAddon> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    // Primero el advisory lock de cupo (opción+fecha) y DESPUÉS el de la fila de la orden:
    // es el orden que usan todas las rutas (ver reschedule en admin/orders.ts); invertirlo
    // arma deadlocks. Dos ampliaciones simultáneas de la misma reserva comparten fecha,
    // así que el advisory lock ya las serializa y la segunda ve a la primera pendiente.
    // Con cambio de fecha: primero se valida y se toma el lock de la fecha destino con la composición
    // actual; recién después se mira que además entre el pax extra.
    const plan = await planReschedule(client, {
      orderId: input.orderId, newDate: input.reschedule?.newDate, cutoff: input.reschedule?.cutoff ?? false,
    });
    const serviceDate = plan?.newDate ?? input.serviceDate;
    if (!plan) {
      await checkAvailabilityTxLocked(
        client, input.optionId, input.defaultCapacityPerDay, serviceDate, input.extraAdults + input.extraChildren,
      );
    }
    const { rows: locked } = await client.query<{ status: string }>(
      `SELECT status::text AS status FROM orders WHERE id = $1 FOR UPDATE`, [input.orderId],
    );
    // Pudo cancelarse o reintegrarse mientras esperábamos: antes quedaba una ampliación viva (y su cupo tomado) en una
    // reserva cerrada. En efectivo se puede ampliar también sin cobrar.
    const open = locked[0]?.status === 'paid' || (locked[0]?.status === 'pending' && input.paymentMethod === 'cash');
    if (!open) throw new RescheduleError(409, 'La reserva cambió mientras tanto y ya no se puede ampliar. Recargá y volvé a intentar.');
    await assertNoPendingAddon(input.orderId, client);
    if (plan) {
      await moveOrderDate(client, plan);
      await checkAvailabilityTxLocked(
        client, input.optionId, input.defaultCapacityPerDay, serviceDate, input.extraAdults + input.extraChildren,
      );
    }

    const { rows } = await client.query<{ id: number; public_id: string }>(
      `INSERT INTO order_addons (
         order_id, option_id, service_date, extra_adults, extra_children, extra_infants,
         charge_usd, charge_ars, new_subtotal_usd, new_total_ars, exchange_rate_used,
         payment_method, add_transfer, transfer_zone, transfer_hotel, transfer_room,
         transfer_unit_price_usd, net_transfer_unit_usd_snapshot
       ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18)
       RETURNING id, public_id`,
      [
        input.orderId, input.optionId, serviceDate, input.extraAdults, input.extraChildren, input.extraInfants,
        input.chargeUsd, input.chargeArs, input.newSubtotalUsd, input.newTotalArs, input.exchangeRateUsed,
        input.paymentMethod, input.addTransfer ?? false, input.transferZone ?? null,
        input.transferHotel ?? null, input.transferRoom ?? null, input.transferUnitPriceUsd ?? null,
        input.netTransferUnitUsd ?? null,
      ],
    );

    await client.query('COMMIT');
    return { ...rows[0], dateChange: plan ? { prevDate: plan.prevDate, newDate: plan.newDate } : null };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

export async function setAddonPreferenceId(addonId: number, preferenceId: string, initPoint?: string): Promise<void> {
  await pool.query(
    `UPDATE order_addons SET mp_preference_id = $1, mp_init_point = COALESCE($2, mp_init_point) WHERE id = $3`,
    [preferenceId, initPoint ?? null, addonId],
  );
}

export interface AddonLookup {
  id: number;
  public_id: string;
  order_id: number;
  order_public_id: string;
  status: string;
  charge_usd: number;
  charge_ars: number;
  customer_name: string;
  customer_email: string;
}

export async function findAddonByPublicId(publicId: string): Promise<AddonLookup | null> {
  const { rows } = await pool.query(
    `SELECT ad.id, ad.public_id, ad.order_id, o.public_id AS order_public_id,
            ad.status, ad.charge_usd::float AS charge_usd, ad.charge_ars::float AS charge_ars,
            o.customer_name, o.customer_email
       FROM order_addons ad
       JOIN orders o ON o.id = ad.order_id
      WHERE ad.public_id = $1
      LIMIT 1`,
    [publicId],
  );
  return rows[0] ?? null;
}

/**
 * Ampliación cobrada cuyo pago se devolvió y NO fue por el reintegro del panel (ese deja la orden
 * "reintegrada"). El FOR SHARE espera a que termine un reintegro en curso antes de mirar.
 */
export async function isAddonReversedOutsidePanel(addonId: number): Promise<boolean> {
  const { rows } = await pool.query<{ status: string }>(
    `SELECT o.status::text AS status
       FROM order_addons ad JOIN orders o ON o.id = ad.order_id
      WHERE ad.id = $1 AND ad.status = 'paid'
        FOR SHARE OF o`,
    [addonId],
  );
  return rows[0]?.status === 'paid';
}

export interface ApplyAddonResult {
  applied: boolean;
  alreadyApplied?: boolean;
  // El pago se cobró y el addon quedó 'paid', pero la orden principal ya estaba
  // refunded/cancelled — no se fusionó pax ni se debe notificar al pasajero como si su
  // reserva hubiera aumentado. Requiere reconciliación manual (ver payment_events).
  closedOrder?: boolean;
  // El pago no se pudo fusionar solo y hay que revisarlo a mano (ampliación ya caducada
  // o cancelada que igual se cobró, o un cargo que ya no coincide con la orden). El
  // caller avisa al admin. En efectivo no se marca nada: el vendedor no debe cobrar.
  needsReview?: string;
  orderId?: number;
  chargeUsd?: number;
  chargeArs?: number;
  // Desglose de qué cambió -- solo viene en el merge exitoso (no en alreadyApplied,
  // closedOrder ni mismatch), para el email de confirmación al cliente.
  extraAdults?: number;
  extraChildren?: number;
  extraInfants?: number;
  origTransferQty?: number;
  newTransferQty?: number;
}

/**
 * Aplica el pago de un addon: fusiona el pax extra en la orden (sube pax/total, recalcula
 * comisión) y marca el addon 'paid'. Idempotente: si el addon ya no está 'pending', no
 * vuelve a aplicar. NO re-chequea cupo (ya estaba reservado por el addon pendiente); al
 * marcarlo 'paid' y subir order_items en la misma transacción, el cupo total no cambia.
 */
export async function applyAddonPayment(
  publicId: string,
  mpPaymentId: string | null,
  // Solo lo manda el portal de vendedores (cobro en efectivo con PIN) — el webhook
  // de MP y el admin panel no tienen a quién nombrar acá, siguen sin pasar nada.
  actorMember?: { id: number; name: string } | null,
): Promise<ApplyAddonResult> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');

    const { rows: addonRows } = await client.query<{
      id: number; order_id: number; status: string; payment_method: string; mp_payment_id: string | null;
      extra_adults: number; extra_children: number; extra_infants: number;
      charge_usd: number; charge_ars: number;
      add_transfer: boolean; transfer_hotel: string | null; transfer_room: string | null;
      transfer_unit_price_usd: number | null; net_transfer_unit: number | null;
    }>(
      `SELECT id, order_id, status, payment_method, mp_payment_id, extra_adults, extra_children, extra_infants,
              charge_usd::float AS charge_usd, charge_ars::float AS charge_ars,
              add_transfer, transfer_hotel, transfer_room,
              transfer_unit_price_usd::float AS transfer_unit_price_usd,
              net_transfer_unit_usd_snapshot::float AS net_transfer_unit
         FROM order_addons WHERE public_id = $1 FOR UPDATE`,
      [publicId],
    );
    const addon = addonRows[0];
    if (!addon) { await client.query('ROLLBACK'); return { applied: false }; }
    if (addon.status === 'paid') {
      await client.query('ROLLBACK');
      // El mismo pago avisado de nuevo no es nada; OTRO pago aprobado es un doble cobro (antes no se enteraba nadie).
      if (mpPaymentId && addon.mp_payment_id && mpPaymentId !== addon.mp_payment_id) {
        await pool.query(
          `INSERT INTO payment_events (order_id, event_type, mp_resource_id, payload)
           SELECT $1::int, 'addon_paid_duplicate', $2::text, $3::jsonb
            WHERE NOT EXISTS (SELECT 1 FROM payment_events WHERE event_type = 'addon_paid_duplicate' AND mp_resource_id = $2::text)`,
          [addon.order_id, mpPaymentId, JSON.stringify({ addon_id: addon.id, first_payment_id: addon.mp_payment_id, charge_usd: addon.charge_usd })],
        );
        return {
          applied: true, alreadyApplied: true, orderId: addon.order_id,
          needsReview: `DOBLE COBRO: llegó un SEGUNDO pago aprobado de una ampliación (${usd(addon.charge_usd)}) que ya estaba pagada. El cliente pagó dos veces: reintegrá este segundo pago desde el panel de Mercado Pago.`,
        };
      }
      return { applied: true, alreadyApplied: true, orderId: addon.order_id };
    }
    if (addon.status !== 'pending') {
      // 'expired' o 'cancelled': el cupo ya se liberó y no se fusiona. Si igual entró un
      // pago de MP (link pagado justo al vencer), la plata está cobrada: queda registrado
      // y el caller avisa al admin para devolverla o sumar el pax a mano.
      await client.query('ROLLBACK');
      if (mpPaymentId && addon.payment_method === 'mercadopago') {
        await pool.query(
          `INSERT INTO payment_events (order_id, event_type, mp_resource_id, payload)
           VALUES ($1, 'addon_paid_after_closed', $2, $3::jsonb)`,
          [addon.order_id, mpPaymentId, JSON.stringify({ addon_id: addon.id, addon_status: addon.status, charge_usd: addon.charge_usd })],
        );
        return {
          applied: false, orderId: addon.order_id, chargeUsd: addon.charge_usd, chargeArs: addon.charge_ars,
          needsReview: `Se cobró una ampliación (${usd(addon.charge_usd)}) que ya estaba "${addon.status}": el pasajero extra NO se sumó a la reserva. Devolvé el pago o sumalo a mano si hay cupo.`,
        };
      }
      return { applied: false };
    }

    // Estado ACTUAL de la orden (por si cambió desde que se generó el link). FOR UPDATE OF o
    // toma el mismo lock de fila que updateOrderFromPayment (el webhook de pago de la orden
    // principal) — así, si un refund/cancelación de la orden está corriendo en paralelo
    // (ej. llegó casi al mismo tiempo que este pago de ampliación), una de las dos
    // transacciones espera a la otra en vez de correr con datos ya obsoletos: quien llegue
    // segundo ve el estado ya committeado, no el de antes.
    // Primero se espera el turno y DESPUÉS se lee: así el incentivo y el neto son los que dejó la operación anterior.
    await client.query('SELECT id FROM orders WHERE id = $1 FOR UPDATE', [addon.order_id]);
    const { rows: orderRows } = await client.query<{
      order_id: number; status: string; exchange_rate_used: number; commission_exchange_rate_used: number; payment_method: string;
      total_usd: number; total_ars: number;
      item_id: number; adults: number; children: number; infants: number;
      unit_price_adult_usd: number; unit_price_child_usd: number | null;
      subtotal_usd: number; transfer_qty: number; infant_transfer_usd: number;
      transfer_mode: 'none' | 'optional' | 'included';
      commission_percent: number | null; seller_id: number | null; net_total_usd: number | null; net_settled_at: string | null;
      commission_service_only: boolean | null; commission_amount_usd: number | null;
      net_adult: number | null; net_child: number | null; net_transfer: number | null;
    }>(
      `SELECT o.id AS order_id, o.status::text AS status,
              o.exchange_rate_used::float AS exchange_rate_used,
              COALESCE(o.commission_exchange_rate_used, o.exchange_rate_used)::float AS commission_exchange_rate_used,
              o.payment_method,
              o.total_usd::float AS total_usd, o.total_ars::float AS total_ars,
              oi.id AS item_id, oi.adults, oi.children, oi.infants,
              oi.unit_price_adult_usd::float AS unit_price_adult_usd,
              oi.unit_price_child_usd::float AS unit_price_child_usd,
              oi.subtotal_usd::float AS subtotal_usd, oi.transfer_qty,
              oi.infant_transfer_usd::float AS infant_transfer_usd,
              po.transfer_mode,
              oi.net_adult_usd_snapshot::float AS net_adult, oi.net_child_usd_snapshot::float AS net_child,
              oi.net_transfer_usd_snapshot::float AS net_transfer,
              a.commission_percent_snapshot::float AS commission_percent,
              a.seller_id, a.net_total_usd_snapshot::float AS net_total_usd, a.net_settled_at,
              a.commission_service_only, a.commission_amount_usd::float AS commission_amount_usd
         FROM orders o
         JOIN order_items oi ON oi.order_id = o.id
         JOIN product_options po ON po.id = oi.option_id
         LEFT JOIN order_attributions a ON a.order_id = o.id
        WHERE o.id = $1
        ORDER BY oi.id
        LIMIT 1
        FOR UPDATE OF o`,
      [addon.order_id],
    );
    const cur = orderRows[0];
    if (!cur) { await client.query('ROLLBACK'); return { applied: false }; }
    // Fallida y caducada también son cerradas: antes un pago con tarjeta se sumaba igual a la reserva muerta, sin alerta.
    // (Una ampliación en EFECTIVO de una reserva caducada sigue cayendo en el "primero cobrá la reserva" de abajo.)
    if (cur.status === 'refunded' || cur.status === 'cancelled'
      || (addon.payment_method === 'mercadopago' && (cur.status === 'failed' || cur.status === 'expired'))) {
      // La orden se cerró (reintegro/cancelación) mientras este pago de ampliación estaba
      // en tránsito — no fusionamos pax a una reserva que ya no existe. El dinero cobrado
      // por MP queda registrado para reconciliar manualmente (mismo criterio que el
      // "[CRITICAL]" de checkout.ts para un pago principal tardío sobre orden cerrada).
      await client.query(
        `UPDATE order_addons SET status = 'paid', mp_payment_id = $1, paid_at = NOW() WHERE id = $2`,
        [mpPaymentId, addon.id],
      );
      await client.query(
        `INSERT INTO payment_events (order_id, event_type, payload)
         VALUES ($1, 'addon_paid_after_order_closed', $2::jsonb)`,
        [addon.order_id, JSON.stringify({ addon_id: addon.id, order_status: cur.status })],
      );
      await client.query('COMMIT');
      console.error(
        `[CRITICAL] Pago de ampliación aprobado para la orden ${addon.order_id} (addon=${addon.id}) ` +
        `pero la orden ya estaba "${cur.status}". Requiere reconciliación manual.`,
      );
      return {
        applied: true, closedOrder: true, orderId: addon.order_id, chargeUsd: addon.charge_usd, chargeArs: addon.charge_ars,
        needsReview: `Se cobró una ampliación (${usd(addon.charge_usd)}) de una reserva que ya estaba "${cur.status}". Hay que devolver ese pago.`,
      };
    }

    // Una ampliación en efectivo se puede CARGAR con la reserva todavía sin cobrar (el recomendador
    // suele cobrar todo junto), pero se cobra recién cuando la reserva original está cobrada: son dos
    // cobros separados y cada uno queda con su fecha y su estado. Antes se podía cobrar la ampliación
    // primero y, si la reserva original caducaba a las 24 h, esa plata quedaba sin reserva.
    if (addon.payment_method === 'cash' && cur.status !== 'paid') {
      await client.query('ROLLBACK');
      return {
        applied: false, orderId: addon.order_id,
        needsReview: 'Primero confirmá el cobro de la reserva original; después podés cobrar esta ampliación. Son dos cobros separados.',
      };
    }

    // Venta ya rendida: sumar ahora subiría un neto que ya se saldó y no se reclamaría nunca.
    if (addon.payment_method === 'cash' && cur.net_settled_at) {
      await client.query('ROLLBACK');
      return {
        applied: false, orderId: addon.order_id,
        needsReview: 'Esta venta ya fue rendida: no se le puede sumar la ampliación. Cancelala y cargá una reserva nueva por los pasajeros extra.',
      };
    }

    const snap: OrderIncreaseSnapshot = {
      origAdults: cur.adults,
      origChildren: cur.children,
      origInfants: cur.infants,
      unitPriceAdultUsd: cur.unit_price_adult_usd,
      unitPriceChildUsd: cur.unit_price_child_usd,
      subtotalUsd: cur.subtotal_usd,
      transferQty: cur.transfer_qty,
      infantTransferUsd: cur.infant_transfer_usd,
      transferMode: cur.transfer_mode,
      transferPriceUsd: addon.transfer_unit_price_usd ?? 0,
      exchangeRateUsed: cur.exchange_rate_used,
    };
    const newAdults = cur.adults + addon.extra_adults;
    const newChildren = cur.children + addon.extra_children;
    const newInfants = cur.infants + addon.extra_infants;
    const calc = computeOrderIncrease(snap, {
      adults: newAdults, children: newChildren, infants: newInfants, addTransfer: addon.add_transfer,
    });
    // Lo que se suma a la orden tiene que ser EXACTAMENTE lo que se cobró. Si la orden
    // cambió desde que se generó la ampliación (o el cálculo ya no da), no se fusiona
    // sola: se fusionaría un servicio distinto del que el cliente pagó.
    const mismatch = !calc.ok
      ? (calc.error ?? 'La ampliación ya no se puede aplicar.')
      : Math.abs(calc.chargeUsd - addon.charge_usd) > 0.01
        ? `El cargo de la ampliación (${usd(addon.charge_usd)}) ya no coincide con la reserva actual (${usd(calc.chargeUsd)}).`
        : null;
    if (mismatch) {
      if (addon.payment_method === 'cash') {
        // Efectivo: todavía no se cobró nada. No se marca, para que el vendedor no cobre
        // una ampliación que ya no corresponde; la cancela y crea una nueva.
        await client.query('ROLLBACK');
        return {
          applied: false, orderId: addon.order_id,
          needsReview: `${mismatch} Cancelá esta ampliación y creá una nueva.`,
        };
      }
      // MP: el cobro ya se hizo. Marcamos el addon 'paid' y dejamos rastro para revisión.
      await client.query(
        `UPDATE order_addons SET status = 'paid', mp_payment_id = $1, paid_at = NOW() WHERE id = $2`,
        [mpPaymentId, addon.id],
      );
      await client.query(
        `INSERT INTO payment_events (order_id, event_type, payload)
         VALUES ($1, 'addon_apply_mismatch', $2::jsonb)`,
        [addon.order_id, JSON.stringify({ addon_id: addon.id, error: mismatch })],
      );
      await client.query('COMMIT');
      return {
        applied: true, orderId: addon.order_id, chargeUsd: addon.charge_usd, chargeArs: addon.charge_ars,
        needsReview: `${mismatch} El pago está cobrado pero el pasajero extra NO se sumó a la reserva.`,
      };
    }

    // Totales por DELTA: suben exactamente lo cobrado por esta ampliación. Antes se
    // pisaban con el subtotal nuevo y se perdía cualquier reintegro parcial previo.
    const newTotalUsd = round2(cur.total_usd + addon.charge_usd);
    const newTotalArs = round2(cur.total_ars + addon.charge_ars);

    await client.query(
      `UPDATE order_items
          SET adults = $1, children = $2, infants = $3, subtotal_usd = $4,
              transfer_qty = $5, infant_transfer_usd = $6,
              transfer_hotel = COALESCE($7, transfer_hotel),
              transfer_room = COALESCE($8, transfer_room),
              net_transfer_usd_snapshot = COALESCE($10, net_transfer_usd_snapshot)
        WHERE id = $9`,
      [
        newAdults, newChildren, newInfants, calc.newSubtotalUsd,
        calc.newTransferQty, calc.newInfantTransferUsd,
        calc.transferAdded ? addon.transfer_hotel : null,
        calc.transferAdded ? addon.transfer_room : null,
        cur.item_id,
        calc.transferAdded ? addon.net_transfer_unit : null,
      ],
    );
    await client.query(
      `UPDATE orders SET total_usd = $1, total_ars = $2, updated_at = NOW() WHERE id = $3`,
      [newTotalUsd, newTotalArs, addon.order_id],
    );
    // Recalcular comisión según el medio de pago de la orden.
    if (cur.seller_id != null) {
      let newCommissionUsd: number;
      let newNetTotalUsd: number | null = null;
      if (cur.payment_method === 'cash') {
        const cash = recomputeCashCommission(cur.net_total_usd, cur.subtotal_usd, calc.newSubtotalUsd, {
          units: netUnitsFromRow(cur.net_adult, cur.net_child, calc.transferAdded ? addon.net_transfer_unit : cur.net_transfer),
          before: { adults: cur.adults, children: cur.children, transferQty: cur.transfer_qty, infants: cur.infants },
          after: { adults: newAdults, children: newChildren, transferQty: calc.newTransferQty, infants: newInfants },
        });
        newCommissionUsd = cash.newCommissionUsd;
        newNetTotalUsd = cash.newNetTotalUsd;
      } else {
        // Online: regla nueva (migr. 081) = comisión actual + % × lo que vale el servicio que se suma (sin traslado);
        // ventas anteriores: % congelado × lo cobrado (igual que la reducción y el reintegro parcial).
        newCommissionUsd = cur.commission_service_only && cur.commission_amount_usd != null
          ? commissionAfterServiceChange(
            cur.commission_amount_usd, cur.commission_percent ?? 0,
            serviceUsd(addon.extra_adults, addon.extra_children, cur.unit_price_adult_usd, cur.unit_price_child_usd),
          )
          : round2(newTotalUsd * (cur.commission_percent ?? 0) / 100);
      }
      const newCommissionArs = round2(newCommissionUsd * cur.commission_exchange_rate_used);
      // Si la comisión ya se liquidó, no se recalcula (queda la diferencia registrada).
      await updateAttributionCommission(client, addon.order_id, {
        commissionUsd: newCommissionUsd, commissionArs: newCommissionArs, netTotalUsd: newNetTotalUsd,
      });
    }
    // Efectivo cobrado (cash_collected_at) o pago MP.
    const isCash = addon.payment_method === 'cash';
    await client.query(
      `UPDATE order_addons SET status = 'paid', mp_payment_id = $1, paid_at = NOW() WHERE id = $2`,
      [mpPaymentId, addon.id],
    );
    await client.query(
      `INSERT INTO payment_events (order_id, event_type, mp_resource_id, payload)
       VALUES ($1, $2, $3, $4::jsonb)`,
      [addon.order_id, isCash ? 'addon_cash_collected' : 'addon_paid', mpPaymentId, JSON.stringify({
        addon_id: addon.id,
        extra_adults: addon.extra_adults, extra_children: addon.extra_children, extra_infants: addon.extra_infants,
        new_adults: newAdults, new_children: newChildren, new_infants: newInfants,
        transfer_added: calc.transferAdded, new_transfer_qty: calc.newTransferQty,
        charge_usd: addon.charge_usd, charge_ars: addon.charge_ars,
        // Cómo estaba la reserva antes y cómo quedó: el histórico de la orden lo usa para explicar cada cobro
        // (cuántos pasajeros tenían traslado, a qué precio). Solo información: no se usa para calcular nada.
        before: {
          adults: cur.adults, children: cur.children, infants: cur.infants, transfer_qty: cur.transfer_qty,
          infant_transfer_usd: cur.infant_transfer_usd, subtotal_usd: cur.subtotal_usd,
        },
        after: {
          adults: newAdults, children: newChildren, infants: newInfants, transfer_qty: calc.newTransferQty,
          infant_transfer_usd: calc.newInfantTransferUsd, subtotal_usd: calc.newSubtotalUsd,
        },
        ...(actorMember ? { seller_member_id: actorMember.id, seller_member_name: actorMember.name } : {}),
      })],
    );

    await client.query('COMMIT');
    return {
      applied: true, orderId: addon.order_id, chargeUsd: addon.charge_usd, chargeArs: addon.charge_ars,
      extraAdults: addon.extra_adults, extraChildren: addon.extra_children, extraInfants: addon.extra_infants,
      origTransferQty: cur.transfer_qty, newTransferQty: calc.newTransferQty,
    };
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

export interface PendingAddon {
  public_id: string;
  payment_method: string;
  extra_adults: number;
  extra_children: number;
  extra_infants: number;
  charge_usd: number;
  charge_ars: number;
  mp_init_point: string | null;
  created_at: string;
  // Traslado que se activa recién al cobrarse este addon -- hoy no se ve en ningún
  // lado hasta que se cobra/paga (queda solo en order_addons), así que hay que
  // mostrarlo acá para que quede claro qué hotel se cargó mientras está pendiente.
  add_transfer: boolean;
  transfer_hotel: string | null;
  transfer_room: string | null;
}

/** Addons PENDIENTES de una orden (por public_id de la orden), para surface + cobro/cancelación. */
export async function listPendingAddonsByOrderPublicId(orderPublicId: string, sellerId?: number): Promise<PendingAddon[]> {
  const params: unknown[] = [orderPublicId];
  let sellerJoin = '';
  if (sellerId != null) {
    params.push(sellerId);
    sellerJoin = `JOIN order_attributions a ON a.order_id = o.id AND a.seller_id = $2`;
  }
  const { rows } = await pool.query<PendingAddon>(
    `SELECT ad.public_id, ad.payment_method, ad.extra_adults, ad.extra_children, ad.extra_infants,
            ad.charge_usd::float AS charge_usd, ad.charge_ars::float AS charge_ars,
            ad.mp_init_point, ad.created_at,
            ad.add_transfer, ad.transfer_hotel, ad.transfer_room
       FROM order_addons ad
       JOIN orders o ON o.id = ad.order_id
       ${sellerJoin}
      WHERE o.public_id = $1 AND ad.status = 'pending'
      ORDER BY ad.created_at DESC`,
    params,
  );
  return rows;
}

/** Datos mínimos de un addon para validar cobro/cancelación (con ownership del vendedor). */
export async function getAddonForAction(publicId: string): Promise<{
  order_id: number; seller_id: number | null; payment_method: string; status: string; service_date: string | null;
} | null> {
  const { rows } = await pool.query(
    `SELECT ad.order_id, ad.payment_method, ad.status, a.seller_id,
            (SELECT to_char(oi.service_date, 'YYYY-MM-DD') FROM order_items oi WHERE oi.order_id = ad.order_id ORDER BY oi.id LIMIT 1) AS service_date
       FROM order_addons ad
       LEFT JOIN order_attributions a ON a.order_id = ad.order_id
      WHERE ad.public_id = $1 LIMIT 1`,
    [publicId],
  );
  return rows[0] ?? null;
}

/** USD ya cobrados con ampliaciones de la orden (para saber cuánto hay para devolver). */
export async function paidAddonsUsd(orderId: number): Promise<number> {
  const { rows } = await pool.query<{ usd: number }>(
    `SELECT COALESCE(SUM(charge_usd), 0)::float AS usd FROM order_addons WHERE order_id = $1 AND status = 'paid'`,
    [orderId],
  );
  return rows[0]?.usd ?? 0;
}

/** Cancela un addon pendiente (libera el cupo). Devuelve order_id si lo canceló. */
export async function cancelAddon(publicId: string): Promise<number | null> {
  const { rows } = await pool.query<{ order_id: number }>(
    `UPDATE order_addons SET status = 'cancelled'
      WHERE public_id = $1 AND status = 'pending'
      RETURNING order_id`,
    [publicId],
  );
  return rows[0]?.order_id ?? null;
}

/** Addons de MERCADO PAGO pendientes con más de `hours` horas (barrido de caducidad). */
export async function listStalePendingAddons(hours: number): Promise<Array<{ id: number; public_id: string; order_id: number }>> {
  const { rows } = await pool.query<{ id: number; public_id: string; order_id: number }>(
    `SELECT id, public_id, order_id FROM order_addons
      WHERE status = 'pending' AND payment_method = 'mercadopago' AND mp_payment_id IS NULL
        AND created_at < NOW() - make_interval(hours => $1)`,
    [hours],
  );
  return rows;
}

/** Ampliaciones en EFECTIVO no cobradas con más de `hours` horas → caducan y liberan cupo. */
export async function expireStaleCashAddons(
  hours: number, since: Date | null = null, legacyHours = hours,
): Promise<Array<{ id: number; order_id: number }>> {
  // Las ampliaciones creadas antes de `since` (cuando el plazo era de 24 h) conservan su plazo anterior.
  const { rows } = await pool.query<{ id: number; order_id: number }>(
    `UPDATE order_addons SET status = 'expired'
      WHERE status = 'pending' AND payment_method = 'cash'
        AND created_at < NOW() - make_interval(hours => CASE WHEN $2::timestamptz IS NOT NULL AND created_at < $2::timestamptz THEN $3::int ELSE $1::int END)
      RETURNING id, order_id`,
    [hours, since, legacyHours],
  );
  return rows;
}

export async function expireAddon(id: number): Promise<void> {
  await pool.query(`UPDATE order_addons SET status = 'expired' WHERE id = $1 AND status = 'pending'`, [id]);
}

/**
 * Cancela todos los addons PENDIENTES de una orden — se llama al reintegrar (total) o
 * cancelar la orden completa, para que un link de pago de una ampliación no cobrada no
 * quede huérfano cobrándose días después sobre una reserva que ya no existe. Acepta un
 * client opcional para correr dentro de la misma transacción que el refund/cancel.
 * Devuelve cuántos addons canceló.
 */
export async function cancelPendingAddonsForOrder(orderId: number, db: Queryable = pool): Promise<number> {
  const { rows } = await db.query(
    `UPDATE order_addons SET status = 'cancelled'
      WHERE order_id = $1 AND status = 'pending'
      RETURNING id`,
    [orderId],
  );
  return rows.length;
}
