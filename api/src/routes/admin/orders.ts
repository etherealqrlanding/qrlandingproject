import { createdFromSql, createdToSql, orderSearchSql } from '../../services/orderFilterSql.js';
import { todayInBuenosAires } from '../../services/bookingWindowLogic.js';
import { missingTransferHotel, cashToReturn, TRANSFER_HOTEL_MESSAGE } from '../../services/orderChangeLogic.js';
import { Router } from 'express';
import { computeBookingTotals } from '../../services/bookingTotalsLogic.js';
import { isOperatingDay } from '../../services/operatingDayLogic.js';
import { z } from 'zod';
import type { PoolClient } from 'pg';
import { pool } from '../../db.js';
import { RouteValidationError } from '../../errors.js';
import { refundIdempotencyKey, planRefund, originalPaymentReturned, addonRefundIdempotencyKey } from '../../services/refundLogic.js';
import { createPixCharge } from '../../services/nautt.js';
// Las ampliaciones pagadas por link son siempre de Mercado Pago.
import { refundPayment } from '../../services/mercadopago.js';
import { createOrderCardLink, refundCardPayment } from '../../services/cardCharge.js';
import { ORDER_LINK_EXPIRY_HOURS } from '../../services/paymentWindows.js';
import { sendOrderPaidNotifications, sendOrderRefundedNotifications, sendOrderModifiedNotifications, sendOrderIncreasedNotifications, sendCashCollectedNotifications, sendAdminCancelledNotifications, sendOrderRescheduledNotifications, sendCashOrderNotifications, sendCashAddonPendingNotifications, sendFreeOrderUpdateNotifications, sendPaymentLinkEmail } from '../../services/email.js';
import { commissionAfterPartialRefund } from '../../services/commissionBaseLogic.js';
import { logPaymentEvent, applyOrderReduction, archiveOrders, restoreFromArchive, listAdminArchive, ConcurrentModificationError, createPendingOrder, failOrderWithoutCharge, setOrderPixCharge, updateTransferHotel, updateAttributionCommission } from '../../repos/orders.js';
import { computeOrderReduction, type OrderReductionSnapshot } from '../../services/orderReduction.js';
import { recomputeCashCommission, netUnitsFromRow } from '../../services/orderCommission.js';
import { createAddonForOrder, createCashAddonForOrder } from '../../services/orderAddon.js';
import { listPendingAddonsByOrderPublicId, getAddonForAction, applyAddonPayment, cancelAddon, cancelPendingAddonsForOrder, assertNoPendingAddon, paidAddonsUsd } from '../../repos/addons.js';
import { syncOrderWithMp } from '../checkout.js';
import { getModifyWindow, getCancelWindow, checkOperationWindow, getExchangeRate, getBaseExchangeRate, convertUsdToArs, isOnlineMethodEnabled, isCardCheckoutAvailable, bookingWindowError } from '../../services/settings.js';
import { checkAvailabilityTxLocked, checkSingleDateAvailability, AvailabilityError } from '../../repos/availability.js';
import { createOrderReducedByAdminNotification, createCashAddonCreatedByAdminNotification, createOrderCreatedByAdminNotification, notifySellerOrderChangedByAdmin } from '../../repos/notifications.js';
import { config } from '../../config.js';
import { planOrderDeletion } from '../../services/orderDeleteLogic.js';
import { closesSettledSale } from '../../services/settlementLogic.js';
import { OPERATOR_MESSAGE } from '../../services/adminRoleLogic.js';
import { planReschedule, moveOrderDate, lockDestinationDate, RescheduleError, type DatePlan } from '../../repos/reschedule.js';
import { logDateChange } from '../../repos/reschedule.js';
import { announceAddonClosed } from '../../services/addonClosed.js';
import { attachBreakdowns } from '../../services/eventBreakdown.js';
import { ars, usd } from '../../services/moneyFormat.js';

export const adminOrdersRouter = Router();

// Aviso al vendedor de un cambio hecho por el admin sobre una venta suya (ver
// notifySellerOrderChangedByAdmin). Sale siempre, aunque no se notifique al cliente.
function tellSeller(orderId: number, change: string): void {
  notifySellerOrderChangedByAdmin(orderId, change).catch((e) =>
    console.error('[notif] notifySellerOrderChangedByAdmin failed for order', orderId, e));
}

const round2 = (n: number): number => Math.round(n * 100) / 100;

const collectCashCurrencySchema = z.object({ currency: z.enum(['ARS', 'USD']).default('ARS') });

const listQuery = z.object({
  status: z.enum(['pending', 'paid', 'failed', 'cancelled', 'refunded', 'expired']).optional(),
  ref: z.string().regex(/^[A-Za-z0-9_-]{3,32}$/).optional(),
  // Sub-vendedor puntual dentro del equipo del recomendador filtrado por `ref` — solo
  // tiene sentido combinado con `ref` (el frontend lo resetea si cambia el recomendador).
  member_id: z.coerce.number().int().positive().optional(),
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  search: z.string().max(120).optional(),
  limit: z.coerce.number().int().min(1).max(500).optional(),
  // Ficha de un recomendador: incluye también sus órdenes archivadas (para poder borrarlas por recomendador). Solo vale junto con
  // `ref`: no hay forma de listar el archivo de todos mezclado desde acá.
  include_archived: z.enum(['true']).optional(),
});

// POST /api/admin/orders — reserva manual cargada por el equipo y asignada a un
// vendedor puntual (ej. el vendedor le pidió al equipo que se la cargue). Mirror
// de sellerRouter.post('/me/checkout', ...) pero el vendedor viene del body (elegido
// en el admin) en vez de req.seller, y la trazabilidad queda en payment_events con
// email del admin + datos del vendedor asignado — así el histórico de la orden deja
// claro que no la cargó ni el cliente ni el propio vendedor.
const adminCreateOrderSchema = z.object({
  seller_id: z.number().int().positive(),
  option_id: z.number().int().positive(),
  service_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'service_date must be YYYY-MM-DD'),
  adults: z.number().int().min(1).max(20),
  children: z.number().int().min(0).max(20),
  customer: z.object({
    name: z.string().min(2).max(120),
    email: z.string().email().max(160),
    phone: z.string().max(40).optional().nullable(),
    nationality: z.string().min(1, 'La nacionalidad es obligatoria').max(80),
    dni: z.string().max(40).optional().nullable(),
  }),
  payment_method: z.enum(['mercadopago', 'cash', 'pix']),
  transfer_qty: z.number().int().min(0).max(40).optional(),
  transfer_hotel: z.string().max(200).optional().nullable(),
  transfer_room: z.string().max(80).optional().nullable(),
  transfer_zone: z.enum(['centro', 'palermo']).optional(),
  infants: z.number().int().min(0).max(20).optional(),
});

adminOrdersRouter.post('/', async (req, res, next) => {
  try {
    const parsed = adminCreateOrderSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid input', details: parsed.error.flatten() });
    }
    const input = parsed.data;

    // Revalidamos el vendedor server-side: el selector del admin solo lista activos,
    // pero no podemos confiar únicamente en lo que mandó el cliente.
    const { rows: sellerRows } = await pool.query<{ id: number; code: string; alias: string; name: string; is_permanent: boolean; card_enabled: boolean }>(
      `SELECT id, code, alias, name, is_permanent, card_enabled FROM sellers WHERE id = $1 AND is_active = TRUE LIMIT 1`,
      [input.seller_id],
    );
    const seller = sellerRows[0];
    if (!seller) return res.status(404).json({ error: 'Vendedor no encontrado o inactivo' });

    // Mismo gate que el portal del vendedor: efectivo solo si es permanente.
    if (input.payment_method === 'cash' && !seller.is_permanent) {
      return res.status(403).json({
        error: 'Ese recomendador no tiene habilitado el cobro en efectivo. Usá tarjeta para esta reserva.',
      });
    }
    // Idem tarjeta: solo si el admin de la plataforma la dejó habilitada para esa cuenta.
    if ((input.payment_method === 'mercadopago' || input.payment_method === 'pix') && !seller.card_enabled) {
      return res.status(403).json({
        error: 'Ese recomendador no tiene habilitado el cobro con tarjeta. Usá pago manual para esta reserva.',
      });
    }
    // Interruptor global del medio (Ajustes → Medios de pago).
    if ((input.payment_method === 'mercadopago' || input.payment_method === 'pix')
        && !(input.payment_method === 'pix' ? await isOnlineMethodEnabled('pix') : await isCardCheckoutAvailable())) {
      return res.status(403).json({
        error: 'Ese medio de pago está desactivado en este momento (Ajustes → Medios de pago). Elegí otro para esta reserva.',
      });
    }

    const { rows: optionRows } = await pool.query<{
      id: number; product_id: number;
      name_es: string; name_en: string;
      price_adult_usd: string; price_child_usd: string | null;
      transfer_mode: 'none' | 'optional' | 'included';
      transfer_price_usd: string; transfer_price_usd_palermo: string | null;
      net_price_adult_usd: string | null; net_price_child_usd: string | null;
      net_transfer_price_usd: string | null; net_transfer_price_usd_palermo: string | null; net_price_currency: string;
      net_price_adult_ars: string | null; net_price_child_ars: string | null;
      net_transfer_price_ars: string | null; net_transfer_price_ars_palermo: string | null;
      available_days: number[];
      product_available_days: number[];
      default_capacity_per_day: number;
      product_name: string; product_slug: string;
      is_active: boolean; product_active: boolean;
    }>(
      `SELECT
         o.id, o.product_id, o.name_es, o.name_en,
         o.price_adult_usd::text AS price_adult_usd,
         o.price_child_usd::text  AS price_child_usd,
         o.transfer_mode,
         o.transfer_price_usd::text AS transfer_price_usd,
         o.transfer_price_usd_palermo::text AS transfer_price_usd_palermo,
         o.net_price_adult_usd::text    AS net_price_adult_usd,
         o.net_price_child_usd::text    AS net_price_child_usd,
         o.net_transfer_price_usd::text AS net_transfer_price_usd,
         o.net_transfer_price_usd_palermo::text AS net_transfer_price_usd_palermo,
         o.net_price_currency,
         o.net_price_adult_ars::text    AS net_price_adult_ars,
         o.net_price_child_ars::text    AS net_price_child_ars,
         o.net_transfer_price_ars::text AS net_transfer_price_ars,
         o.net_transfer_price_ars_palermo::text AS net_transfer_price_ars_palermo,
         o.available_days, p.available_days AS product_available_days, o.default_capacity_per_day, o.is_active,
         p.name AS product_name, p.slug AS product_slug,
         p.is_active AS product_active
       FROM product_options o
       JOIN products p ON p.id = o.product_id
      WHERE o.id = $1 LIMIT 1`,
      [input.option_id],
    );
    const option = optionRows[0];
    if (!option || !option.is_active || !option.product_active) {
      return res.status(404).json({ error: 'Opción no encontrada o inactiva' });
    }

    const date = new Date(`${input.service_date}T00:00:00`);
    if (Number.isNaN(date.getTime())) return res.status(400).json({ error: 'Fecha inválida' });
    if (input.service_date < todayInBuenosAires()) return res.status(400).json({ error: 'La fecha no puede ser pasada' });
    // Días de la casa Y del tier (operatingDayLogic.ts).
    if (!isOperatingDay(input.service_date, option.available_days, option.product_available_days)) {
      return res.status(400).json({ error: 'La opción no opera ese día', available_days: option.available_days });
    }
    // El admin no pasa por el horario límite del día, pero sí por el horizonte de venta.
    const windowErr = await bookingWindowError(input.service_date, { cutoff: false });
    if (windowErr) return res.status(windowErr.status).json({ error: windowErr.message });

    const availCheck = await checkSingleDateAvailability(
      option.id, option.default_capacity_per_day, input.service_date, input.adults + input.children,
    );
    if (!availCheck.ok) {
      return res.status(409).json({ error: availCheck.message ?? 'Fecha no disponible' });
    }

    // Totales, traslado por zona, infantes y neto: reglas en bookingTotalsLogic.ts (con tests).
    const rate = await getExchangeRate();
    const totals = computeBookingTotals(option, input, rate);
    if (!totals.ok) return res.status(400).json({ error: 'Esta opción no tiene precio para menores' });
    const { priceAdult, priceChild, subtotalUsd } = totals;
    const transferQty = totals.transferQty;
    if (missingTransferHotel(transferQty, input.transfer_hotel)) return res.status(400).json({ error: TRANSFER_HOTEL_MESSAGE });
    const infants = totals.infants;
    const infantTransferUsd = totals.infantTransferUsd;
    const netTotalUsd = totals.netTotalUsd;
    const totalArs = convertUsdToArs(subtotalUsd, rate);
    // Sin el markup del admin: solo para convertir la comisión del recomendador.
    const commissionRate = await getBaseExchangeRate();

    const order = await createPendingOrder({
      customer: input.customer,
      item: {
        product_id: option.product_id,
        option_id: option.id,
        product_name_snapshot: option.product_name,
        option_name_snapshot: option.name_es,
        service_date: input.service_date,
        adults: input.adults,
        children: input.children,
        unit_price_adult_usd: priceAdult,
        unit_price_child_usd: option.price_child_usd != null ? priceChild : null,
        subtotal_usd: subtotalUsd,
        transfer_qty: transferQty,
        transfer_hotel: input.transfer_hotel ?? null,
        transfer_room: (transferQty > 0 && input.transfer_room) ? input.transfer_room : null,
        infants,
        infant_transfer_usd: infantTransferUsd,
        net_total_usd: netTotalUsd,
        net_units: totals.netUnits,
      },
      total_usd: subtotalUsd,
      total_ars: totalArs,
      exchange_rate_used: rate,
      commission_exchange_rate_used: commissionRate,
      ref_code: seller.code,
      payment_method: input.payment_method,
      default_capacity_per_day: option.default_capacity_per_day,
      utm: { source: 'admin_manual', medium: seller.code, campaign: null },
    });

    const eventPayload = {
      admin_email: req.admin!.email,
      admin_id: req.admin!.id,
      seller_code: seller.code,
      seller_name: seller.name,
    };

    if (input.payment_method === 'cash') {
      await logPaymentEvent(order.id, 'cash_order_created_by_admin', null, eventPayload);
      sendCashOrderNotifications(order.id).catch((err) =>
        console.error('[email] sendCashOrderNotifications failed for admin-created order', order.id, err),
      );
      createOrderCreatedByAdminNotification({
        sellerId: seller.id,
        orderId: order.id,
        orderPublicId: order.public_id,
        paymentMethod: 'cash',
        customerName: input.customer.name,
        optionName: option.name_es,
        serviceDate: input.service_date,
        totalArs,
      }).catch((err) => console.error('[notif] createOrderCreatedByAdminNotification failed', order.id, err));

      return res.status(201).json({
        data: {
          order_public_id: order.public_id, order_number: order.order_number, payment_method: 'cash', total_usd: subtotalUsd,
          seller: { id: seller.id, code: seller.code, alias: seller.alias, name: seller.name },
        },
      });
    }

    // ── PIX (Nautt) ───────────────────────────────────────
    if (input.payment_method === 'pix') {
      try {
        const charge = await createPixCharge({
          amountUsd: subtotalUsd,
          orderRef: order.public_id,
          description: `${option.name_es} — ${option.product_name}`,
        });
        await setOrderPixCharge(order.id, charge);
        await logPaymentEvent(order.id, 'pix_charge_created_by_admin', charge.nauttOrderUuid, { ...eventPayload, fiat_brl: charge.fiatAmountBrl });
        const pixUrl = `${config.WEB_ORIGIN}/checkout/pix?order=${order.public_id}`;
        sendPaymentLinkEmail(order.id, pixUrl).catch((err) =>
          console.error('[email] sendPaymentLinkEmail (PIX) failed for admin-created order', order.id, err),
        );
        createOrderCreatedByAdminNotification({
          sellerId: seller.id, orderId: order.id, orderPublicId: order.public_id,
          paymentMethod: 'pix', customerName: input.customer.name,
          optionName: option.name_es, serviceDate: input.service_date, totalArs,
        }).catch((err) => console.error('[notif] createOrderCreatedByAdminNotification failed', order.id, err));

        return res.status(201).json({
          data: {
            order_public_id: order.public_id, order_number: order.order_number, payment_method: 'pix',
            total_usd: subtotalUsd, total_ars: totalArs,
            seller: { id: seller.id, code: seller.code, alias: seller.alias, name: seller.name },
          },
        });
      } catch (err) {
        await failOrderWithoutCharge(order.id, (err as Error).message).catch(() => {});
        return res.status(502).json({ error: 'No se pudo generar el cobro con PIX. Probá con otro medio de pago.' });
      }
    }

    let link: Awaited<ReturnType<typeof createOrderCardLink>>;
    try {
      link = await createOrderCardLink(order.id, {
        orderPublicId: order.public_id,
        title: `${option.name_es} — ${option.product_name}`,
        totalArs,
        quantityAdults: input.adults,
        quantityChildren: input.children,
        customer: {
          name: input.customer.name,
          email: input.customer.email,
          phone: input.customer.phone ?? undefined,
        },
        metadata: {
          order_id: String(order.id),
          seller_ref: seller.code,
          option_id: option.id,
          product_slug: option.product_slug,
          service_date: input.service_date,
        },
        webOrigin: config.WEB_ORIGIN,
        // El link vence junto con la reserva (expireOrders.ts): antes no vencía y se podía
        // pagar una reserva ya caducada.
        expiresInMinutes: ORDER_LINK_EXPIRY_HOURS * 60,
      });
    } catch (err) {
      await failOrderWithoutCharge(order.id, (err as Error).message).catch(() => {});
      return res.status(502).json({ error: 'No se pudo generar el link de pago con tarjeta. Probá de nuevo en un momento.' });
    }
    await logPaymentEvent(order.id, 'preference_created_by_admin', link.reference, { ...eventPayload, init_point: link.url, provider: link.provider });

    sendPaymentLinkEmail(order.id, link.url).catch((err) =>
      console.error('[email] sendPaymentLinkEmail failed for admin-created order', order.id, err),
    );
    createOrderCreatedByAdminNotification({
      sellerId: seller.id,
      orderId: order.id,
      orderPublicId: order.public_id,
      paymentMethod: 'mercadopago',
      customerName: input.customer.name,
      optionName: option.name_es,
      serviceDate: input.service_date,
      totalArs,
    }).catch((err) => console.error('[notif] createOrderCreatedByAdminNotification failed', order.id, err));

    res.status(201).json({
      data: {
        order_public_id: order.public_id, order_number: order.order_number, payment_method: 'mercadopago',
        total_usd: subtotalUsd, total_ars: totalArs,
        seller: { id: seller.id, code: seller.code, alias: seller.alias, name: seller.name },
      },
    });
  } catch (err) { next(err); }
});

adminOrdersRouter.get('/', async (req, res, next) => {
  try {
    const parsed = listQuery.safeParse(req.query);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid filters', details: parsed.error.flatten() });

    const where: string[] = parsed.data.include_archived && parsed.data.ref ? [] : ['o.archived_at IS NULL'];
    const params: unknown[] = [];
    const add = (sql: string, ...vals: unknown[]) => {
      vals.forEach((v) => { params.push(v); });
      where.push(sql);
    };
    if (parsed.data.status) add(`o.status = $${params.length + 1}`, parsed.data.status);
    if (parsed.data.ref) add(`o.ref_code = $${params.length + 1}`, parsed.data.ref);
    if (parsed.data.member_id) add(`a.seller_member_id = $${params.length + 1}`, parsed.data.member_id);
    if (parsed.data.from) add(createdFromSql(params.length + 1), parsed.data.from);
    if (parsed.data.to) add(createdToSql(params.length + 1), parsed.data.to);
    if (parsed.data.search) where.push(orderSearchSql(parsed.data.search, params));
    const limit = parsed.data.limit ?? 100;

    const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
    const { rows } = await pool.query(
      `SELECT
         o.id, o.public_id, o.order_number, o.status::text AS status,
         o.customer_name, o.customer_email, o.customer_phone, o.customer_nationality,
         o.total_usd::float AS total_usd, o.total_ars::float AS total_ars,
         o.exchange_rate_used::float AS exchange_rate_used,
         o.ref_code, o.mp_payment_id, o.mp_payment_status, o.payment_method,
         o.created_at, o.paid_at, o.admin_viewed_at, o.cash_collected_currency, o.archived_at,
         oi.product_name_snapshot AS product_name,
         oi.option_name_snapshot AS option_name,
         to_char(oi.service_date, 'YYYY-MM-DD') AS service_date,
         oi.adults, oi.children, oi.infants,
         oi.transfer_qty, oi.transfer_hotel, oi.transfer_room,
         a.seller_id, s.code AS seller_code, s.alias AS seller_alias, s.name AS seller_name,
         a.seller_member_id, m.name AS seller_member_name,
         a.commission_amount_usd::float AS commission_amount_usd,
         a.commission_amount_ars::float AS commission_amount_ars,
         a.net_total_usd_snapshot::float AS net_total_usd,
         a.paid_to_seller_at, a.net_settled_at,
         COALESCE(o.refunded_amount_ars, 0) > 0 AS was_reduced,
         EXISTS (
           SELECT 1 FROM order_addons ad WHERE ad.order_id = o.id AND ad.status = 'paid'
         ) AS has_paid_addon
         FROM orders o
         LEFT JOIN order_items oi ON oi.order_id = o.id
         LEFT JOIN order_attributions a ON a.order_id = o.id
         LEFT JOIN sellers s ON s.id = a.seller_id
         LEFT JOIN seller_members m ON m.id = a.seller_member_id
         ${whereSql}
        ORDER BY o.created_at DESC
        LIMIT ${limit}`,
      params,
    );
    res.json({ data: rows });
  } catch (err) { next(err); }
});

// ─── Rutas de archivo ─────────────────────────────────────────────────────────

const archiveListQuery = z.object({
  page:   z.coerce.number().int().min(1).optional(),
  limit:  z.coerce.number().int().min(1).max(100).optional(),
  search: z.string().max(120).optional(),
  status: z.enum(['pending', 'paid', 'failed', 'cancelled', 'refunded', 'expired']).optional(),
  ref:    z.string().regex(/^[A-Za-z0-9_-]{3,32}$/).optional(),
  from:   z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  to:     z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});

// GET /api/admin/orders/archive — lista paginada del archivo
adminOrdersRouter.get('/archive', async (req, res, next) => {
  try {
    const parsed = archiveListQuery.safeParse(req.query);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid filters', details: parsed.error.flatten() });
    const result = await listAdminArchive(parsed.data);
    res.json({ data: result });
  } catch (err) { next(err); }
});

// POST /api/admin/orders/archive/restore — restaura órdenes al panel activo
adminOrdersRouter.post('/archive/restore', async (req, res, next) => {
  try {
    const parsed = z.object({
      public_ids: z.array(z.string().regex(/^[0-9a-f-]{8,40}$/i)).min(1).max(100),
    }).safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid input', details: parsed.error.flatten() });

    const restored = await restoreFromArchive(parsed.data.public_ids);
    res.json({ data: { restored } });
  } catch (err) { next(err); }
});

// GET /api/admin/orders/archive/download — CSV del archivo
adminOrdersRouter.get('/archive/download', async (req, res, next) => {
  try {
    const parsed = archiveListQuery.safeParse(req.query);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid filters', details: parsed.error.flatten() });
    const result = await listAdminArchive({ ...parsed.data, page: 1, limit: 5000 });

    const escape = (v: unknown) => `"${String(v ?? '').replace(/"/g, '""')}"`;
    const header = ['public_id', 'status', 'customer_name', 'customer_email', 'total_usd', 'total_ars', 'payment_method', 'product_name', 'option_name', 'service_date', 'adults', 'children', 'infants', 'seller_name', 'seller_code', 'created_at', 'archived_at', 'seller_alias', 'order_number'].join(',');
    const lines = result.orders.map((r) =>
      [r.public_id, r.status, r.customer_name, r.customer_email, r.total_usd, r.total_ars, r.payment_method, r.product_name, r.option_name, r.service_date, r.adults, r.children, r.infants, r.seller_name, r.seller_code, r.created_at, r.archived_at, r.seller_alias, r.order_number]
        .map(escape).join(','),
    );
    res.setHeader('Content-Type', 'text/csv; charset=utf-8');
    res.setHeader('Content-Disposition', 'attachment; filename="archivo-ordenes.csv"');
    res.send([header, ...lines].join('\n'));
  } catch (err) { next(err); }
});

// ─── Detalle de una orden ─────────────────────────────────────────────────────

// GET /api/admin/orders/:publicId/events — histórico de pasos de una orden, liviano
// (sin el resto del detalle) -- para el desplegable inline del listado, que carga los
// eventos recién al expandir una fila en vez de traerlos todos de entrada.
adminOrdersRouter.get('/:publicId/events', async (req, res, next) => {
  try {
    const publicId = req.params.publicId;
    if (!/^[0-9a-f-]{8,40}$/i.test(publicId)) return res.status(400).json({ error: 'Invalid id' });
    const { rows } = await pool.query(
      `SELECT pe.id, pe.event_type, pe.payload, pe.created_at, o.id AS order_id
         FROM payment_events pe
         JOIN orders o ON o.id = pe.order_id
        WHERE o.public_id = $1
        ORDER BY pe.created_at DESC
        LIMIT 150`,
      [publicId],
    );
    // Con el desglose de cada ampliación o reducción (qué se cobró por adulto, infante y traslado).
    const data = rows.length > 0 ? await attachBreakdowns(rows[0].order_id, rows) : rows;
    res.json({ data: data.map(({ order_id: _o, ...r }) => r) });
  } catch (err) { next(err); }
});

adminOrdersRouter.get('/:publicId', async (req, res, next) => {
  try {
    const publicId = req.params.publicId;
    if (!/^[0-9a-f-]{8,40}$/i.test(publicId)) return res.status(400).json({ error: 'Invalid id' });

    const { rows: orderRows } = await pool.query(
      `SELECT
         o.*,
         a.seller_id, s.code AS seller_code, s.alias AS seller_alias, s.name AS seller_name,
         a.commission_percent_snapshot, a.commission_amount_usd::float AS commission_amount_usd,
         a.commission_amount_ars::float AS commission_amount_ars,
         a.net_total_usd_snapshot::float AS net_total_usd,
         a.paid_to_seller_at, a.net_settled_at
         FROM orders o
         LEFT JOIN order_attributions a ON a.order_id = o.id
         LEFT JOIN sellers s ON s.id = a.seller_id
        WHERE o.public_id = $1
        LIMIT 1`,
      [publicId],
    );
    const order = orderRows[0];
    if (!order) return res.status(404).json({ error: 'Not found' });

    // Primera vez que se abre esta orden: marcamos admin_viewed_at para que deje de
    // aparecer como "Nueva" en el listado. No bloqueamos la respuesta por esto.
    if (!order.admin_viewed_at) {
      order.admin_viewed_at = new Date().toISOString();
      pool.query(`UPDATE orders SET admin_viewed_at = NOW() WHERE id = $1 AND admin_viewed_at IS NULL`, [order.id])
        .catch((e) => console.error('[admin_viewed_at] update failed:', e));
    }

    const [items, events, addons] = await Promise.all([
      pool.query(
        `SELECT oi.*, to_char(oi.service_date, 'YYYY-MM-DD') AS service_date,
                po.transfer_mode, po.transfer_price_usd::float AS transfer_price_usd,
                po.transfer_price_usd_palermo::float AS transfer_price_usd_palermo
           FROM order_items oi
           JOIN product_options po ON po.id = oi.option_id
          WHERE oi.order_id = $1
          ORDER BY oi.id`,
        [order.id],
      ),
      pool.query(
        `SELECT id, event_type, mp_resource_id, payload, created_at
           FROM payment_events WHERE order_id = $1 ORDER BY created_at DESC LIMIT 150`,
        [order.id],
      ),
      // Todas las ampliaciones, con su estado: la reserva original y cada ampliación se leen por separado.
      pool.query(
        `SELECT public_id, status::text AS status, payment_method, extra_adults, extra_children, extra_infants,
                add_transfer, charge_usd::float AS charge_usd, charge_ars::float AS charge_ars,
                created_at, paid_at
           FROM order_addons WHERE order_id = $1 ORDER BY id`,
        [order.id],
      ),
    ]);
    const paidAddonsUsd = addons.rows.filter((a) => a.status === 'paid').reduce((sum, a) => sum + a.charge_usd, 0);
    const eventsWithBreakdown = await attachBreakdowns(order.id, events.rows);
    res.json({ data: {
      ...order, items: items.rows, events: eventsWithBreakdown,
      addons_history: addons.rows,
      // Lo que vale la reserva sin sus ampliaciones cobradas (las pendientes todavía no suman al total).
      base_total_usd: Math.round((Number(order.total_usd) - paidAddonsUsd) * 100) / 100,
    } });
  } catch (err) { next(err); }
});

// 'refunded' está excluido a propósito: el único camino para llegar a ese estado
// es vía el endpoint /refund que llama a Mercado Pago. Permitir setearlo manualmente
// dejaría la DB inconsistente con MP (orden marcada como reintegrada pero sin devolución real).
const STATUS_LABEL: Record<string, string> = {
  pending: 'pendiente', paid: 'pagada', failed: 'fallida', cancelled: 'cancelada', expired: 'caducada', refunded: 'reintegrada',
};

const updateStatusSchema = z.object({
  status: z.enum(['pending', 'paid', 'failed', 'cancelled']),
  note: z.string().max(500).optional(),
  // Confirmación explícita de cerrar una orden pagada ONLINE sin reintegro (ver abajo).
  without_refund: z.boolean().optional(),
  // Confirmación de cerrar una venta ya rendida o con la comisión ya pagada (queda un ajuste a mano).
  confirm_settled: z.boolean().optional(),
});

// ─── Refund: cancela la reserva y reintegra al cliente ────────
const refundSchema = z.object({
  reason: z.string().max(500).nullish(),
  notify_customer: z.boolean().optional().default(true),
  // Si se especifica amount_usd, hace refund parcial. Si se omite, refund total.
  amount_usd: z.number().positive().optional(),
});

/**
 * Espera el turno sobre la orden ANTES de leerla. Con un solo SELECT ... FOR UPDATE, si otra operación la tenía tomada,
 * Postgres relee la orden al destrabarse pero NO la atribución (viene de un LEFT JOIN, sin lock): la segunda calculaba
 * con el incentivo viejo y pisaba el que había dejado la primera.
 */
async function lockOrderRow(client: PoolClient, publicId: string): Promise<void> {
  await client.query('SELECT id FROM orders WHERE public_id = $1 FOR UPDATE', [publicId]);
}

adminOrdersRouter.post('/:publicId/refund', async (req, res, next) => {
  const publicId = req.params.publicId;
  if (!/^[0-9a-f-]{8,40}$/i.test(publicId)) return res.status(400).json({ error: 'Invalid id' });

  const parsed = refundSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid input', details: parsed.error.flatten() });

  // Refund transaccional: el lock de fila (FOR UPDATE) se toma ANTES de llamar a MP y
  // se sostiene hasta después de persistir el resultado, para que ninguna otra
  // modificación concurrente quede pisando datos a mitad de un reintegro real (ver
  // auditoría pre-prod — antes el refund en MP se disparaba sin ningún lock).
  const client: PoolClient = await pool.connect();
  let refundResponse: Awaited<ReturnType<typeof refundCardPayment>> | undefined;
  let refundAlreadyIssued = false;
  try {
    await client.query('BEGIN');
    await lockOrderRow(client, publicId);

    const { rows: orderRows } = await client.query<{
      id: number; status: string; mp_payment_id: string | null; payment_method: string; card_provider: string | null;
      total_usd: number; total_ars: number; exchange_rate_used: number; commission_exchange_rate_used: number;
      service_date: string | Date; commission_percent: number | null; refunded_amount_ars: number;
      commission_service_only: boolean | null; commission_amount_usd: number | null;
    }>(
      `SELECT o.id, o.status::text AS status, o.mp_payment_id, o.payment_method, o.card_provider,
              o.total_usd::float AS total_usd, o.total_ars::float AS total_ars,
              COALESCE(o.refunded_amount_ars, 0)::float AS refunded_amount_ars,
              o.exchange_rate_used::float AS exchange_rate_used,
              COALESCE(o.commission_exchange_rate_used, o.exchange_rate_used)::float AS commission_exchange_rate_used,
              oi.service_date,
              a.commission_percent_snapshot::float AS commission_percent,
              a.commission_service_only, a.commission_amount_usd::float AS commission_amount_usd
         FROM orders o
         JOIN order_items oi ON oi.order_id = o.id
         LEFT JOIN order_attributions a ON a.order_id = o.id
        WHERE o.public_id = $1
        ORDER BY oi.id LIMIT 1
        FOR UPDATE OF o, oi`,
      [publicId],
    );
    const order = orderRows[0];
    if (!order) throw new RouteValidationError(404, 'Not found');

    // PIX no tiene refund automático (Nautt no lo expone): el reintegro se hace a mano por
    // off-ramp desde el panel de Nautt. Cortamos acá para no llamar a MP con el uuid de
    // Nautt (que vive en mp_payment_id) y devolver un error confuso de Mercado Pago.
    if (order.payment_method === 'pix') {
      throw new RouteValidationError(400,
        'Los reintegros de PIX no se procesan automáticamente. Hacé la devolución manualmente desde el panel de Nautt (transferencia PIX a la clave del cliente) y, si corresponde, marcá la orden como "cancelled" desde el detalle.',
      );
    }

    const cancelCheck = checkOperationWindow(await getCancelWindow(), order.service_date);
    if (cancelCheck.blocked) throw new RouteValidationError(409, cancelCheck.message ?? 'Fuera de la ventana permitida.');

    if (order.status === 'refunded') {
      throw new RouteValidationError(409, 'Esta orden ya fue reintegrada');
    }
    if (order.status !== 'paid') {
      throw new RouteValidationError(400, `Solo se pueden reintegrar órdenes pagadas. Estado actual: ${order.status}`);
    }
    if (!order.mp_payment_id) {
      throw new RouteValidationError(400,
        'La orden no tiene un pago con tarjeta confirmado. Sincronizala primero; si el cobro fue por fuera, marcala como "cancelled" desde el detalle.',
      );
    }

    // Ampliaciones pagadas con su PROPIO pago de MP: también hay que devolverlas en un
    // reintegro total (ver planRefund en refundLogic.ts). Lockeadas junto con la orden.
    const { rows: paidMpAddons } = await client.query<{ id: number; mp_payment_id: string; charge_usd: number; charge_ars: number }>(
      `SELECT id, mp_payment_id, charge_usd::float AS charge_usd, charge_ars::float AS charge_ars
         FROM order_addons
        WHERE order_id = $1 AND status = 'paid' AND payment_method = 'mercadopago' AND mp_payment_id IS NOT NULL
        ORDER BY id
        FOR UPDATE`,
      [order.id],
    );
    const plan = planRefund({
      totalUsd: order.total_usd,
      paidMpAddons: paidMpAddons.map((a) => ({ id: a.id, chargeUsd: a.charge_usd })),
      amountUsd: parsed.data.amount_usd,
    });
    if (plan.kind === 'error') throw new RouteValidationError(400, plan.message);

    // Refund parcial: convertir USD → ARS con el rate de la orden
    let amountArs: number | undefined;
    let amountUsdToRefund: number | undefined;
    const isPartial = plan.kind === 'partial';
    if (plan.kind === 'partial') {
      amountUsdToRefund = plan.amountUsd;
      amountArs = Math.round(plan.amountUsd * order.exchange_rate_used * 100) / 100;
    }

    // 2) Disparar los refunds en MP con idempotency key determinística (todavía con el
    //    lock sostenido). Así, si se reintenta (doble clic, timeout, reproceso, o falló una
    //    de las ampliaciones), MP NO reintegra dos veces lo que ya salió. Incluye lo ya
    //    reintegrado para que un segundo parcial del mismo monto no choque (refundLogic.ts).
    const idempotencyKey = refundIdempotencyKey(order.id, order.refunded_amount_ars, isPartial ? amountArs : undefined);
    // Si las reducciones ya devolvieron todo el pago original, ahí no queda nada: la pasarela rechazaría el pedido y la
    // plata de las ampliaciones quedaba sin poder devolverse.
    const originalReturned = originalPaymentReturned({
      totalArs: order.total_ars, refundedArs: order.refunded_amount_ars, paidMpAddonsArs: paidMpAddons.reduce((s, a) => s + a.charge_ars, 0),
    });
    const addonRefunds: { addon_id: number; mp_payment_id: string; refund_id: string | number | null }[] = [];
    try {
      if (!originalReturned) {
        refundResponse = await refundCardPayment({
          paymentId: order.mp_payment_id, amountArs, recordedArs: order.refunded_amount_ars, idempotencyKey,
        });
        refundAlreadyIssued = true;
      }
      if (plan.kind === 'full') {
        for (const addon of paidMpAddons) {
          const r = await refundPayment(addon.mp_payment_id, undefined, addonRefundIdempotencyKey(addon.id));
          refundAlreadyIssued = true;
          addonRefunds.push({ addon_id: addon.id, mp_payment_id: addon.mp_payment_id, refund_id: r?.id ?? null });
        }
      }
    } catch (err) {
      await client.query('ROLLBACK');
      const message = (err as Error).message ?? 'Refund failed';
      await logPaymentEvent(order.id, 'refund_failed', order.mp_payment_id, {
        error: message, reason: parsed.data.reason, amount_usd: amountUsdToRefund,
        original_refunded: refundAlreadyIssued || originalReturned, addon_refunds_done: addonRefunds,
      });
      // Si el pago original (o alguna ampliación) ya se reintegró y falló otra, reintentar es
      // seguro: las claves de idempotencia hacen que MP no repita lo que ya salió.
      return res.status(502).json({
        error: refundAlreadyIssued
          ? `Se reintegró parte de la reserva pero Mercado Pago rechazó el reintegro de una ampliación: ${message}. Volvé a intentarlo: lo ya reintegrado no se repite.`
          : `No se pudo reintegrar: ${message}`,
      });
    }

    // 3) Actualizar la orden:
    //    - Refund total → status = 'refunded'
    //    - Refund parcial → orden sigue 'paid', pero el total y la comisión del
    //      vendedor bajan proporcionalmente (antes quedaban intactos, ver auditoría).
    const newStatus = isPartial ? 'paid' : 'refunded';
    const noteLine = `[${new Date().toISOString()}] ${isPartial ? `Refund parcial ${usd(amountUsdToRefund)}` : 'Refund total procesado'}${parsed.data.reason ? ` — ${parsed.data.reason}` : ''}`;

    const newTotalUsd = isPartial ? round2(order.total_usd - (amountUsdToRefund ?? 0)) : null;
    const newTotalArs = isPartial ? round2(order.total_ars - (amountArs ?? 0)) : null;
    // Regla nueva (migr. 081): la comisión baja en la proporción de lo cobrado, porque el monto reintegrado
    // puede ser del servicio o del traslado. Las ventas anteriores siguen con % × lo que queda cobrado.
    const newCommissionUsd = (isPartial && order.commission_percent != null)
      ? (order.commission_service_only && order.commission_amount_usd != null
        ? commissionAfterPartialRefund(order.commission_amount_usd, order.total_usd, newTotalUsd ?? 0)
        : round2((newTotalUsd ?? 0) * order.commission_percent / 100))
      : null;
    const newCommissionArs = newCommissionUsd != null ? round2(newCommissionUsd * order.commission_exchange_rate_used) : null;

    await client.query(
      `UPDATE orders
          SET status = $1::order_status,
              internal_notes = COALESCE(internal_notes || E'\\n', '') || $2,
              refunded_at = CASE WHEN $1::order_status = 'refunded' THEN NOW() ELSE refunded_at END,
              -- Mercado Pago actualiza este dato con su aviso; Payway no avisa y quedaba "approved".
              mp_payment_status = CASE WHEN $1::order_status = 'refunded' AND mp_payment_id LIKE 'payway:%'
                                       THEN 'annulled' ELSE mp_payment_status END,
              total_usd = COALESCE($4, total_usd),
              total_ars = COALESCE($5, total_ars),
              -- ::numeric a propósito: sin él Postgres infiere el parámetro como ENTERO (por el 0 del COALESCE) y un
              -- reintegro con centavos (USD 12,50) falla al guardarse DESPUÉS de que la pasarela ya devolvió la plata.
              refunded_amount_usd = refunded_amount_usd + COALESCE($6::numeric, 0),
              refunded_amount_ars = refunded_amount_ars + COALESCE($7::numeric, 0),
              updated_at = NOW()
        WHERE id = $3`,
      [newStatus, noteLine, order.id, newTotalUsd, newTotalArs, isPartial ? (amountUsdToRefund ?? 0) : 0, isPartial ? (amountArs ?? 0) : 0],
    );

    if (newCommissionUsd != null) {
      // Si ya se le liquidó al vendedor, no se recalcula (queda la diferencia registrada).
      await updateAttributionCommission(client, order.id, { commissionUsd: newCommissionUsd, commissionArs: newCommissionArs ?? 0 });
    } else if (!isPartial) {
      // Reintegro total de una venta cuya comisión YA se liquidó: el vendedor cobró por una
      // venta que se devolvió. No se toca lo liquidado, pero queda registrado para ajustarlo.
      const { rows: paidOut } = await client.query(
        `SELECT 1 FROM order_attributions WHERE order_id = $1 AND paid_to_seller_at IS NOT NULL`,
        [order.id],
      );
      if (paidOut.length > 0) {
        await updateAttributionCommission(client, order.id, { commissionUsd: 0, commissionArs: 0 });
      }
    }

    await client.query(
      `INSERT INTO payment_events (order_id, event_type, mp_resource_id, payload)
       VALUES ($1, $2, $3, $4::jsonb)`,
      [order.id, isPartial ? 'refund_partial_processed' : 'refund_processed', order.mp_payment_id, JSON.stringify({
        reason: parsed.data.reason ?? null,
        refund_id: refundResponse?.id ?? null,
        amount_ars: refundResponse?.amount ?? amountArs ?? null,
        amount_usd: amountUsdToRefund ?? order.total_usd,
        addon_refunds: addonRefunds,
      })],
    );

    // Refund total = la reserva completa deja de existir: cancelamos cualquier
    // ampliación todavía sin cobrar para que su link de pago no quede huérfano
    // cobrándose días después sobre una orden ya reintegrada.
    if (!isPartial) {
      await cancelPendingAddonsForOrder(order.id, client);
    }

    await client.query('COMMIT');

    tellSeller(order.id, isPartial
      ? `hicimos un reintegro parcial de ${usd(amountUsdToRefund)} al pasajero. Tu incentivo se ajustó al nuevo total.`
      : 'reintegramos la reserva completa al pasajero. La venta queda anulada.');

    // 4) Notificar (fire-and-forget) — incluye cliente + admin + vendedor si hubo atribución
    // Sin "notificar al cliente" el mail al cliente no sale, pero el admin y el recomendador igual se enteran.
    sendOrderRefundedNotifications(order.id, parsed.data.reason, amountUsdToRefund, {
      isPartial, refundedArs: isPartial ? (amountArs ?? 0) : order.total_ars, notifyCustomer: parsed.data.notify_customer !== false,
    }).catch((err) =>
      console.error('[email] refund notification failed for order', order.id, err),
    );

    res.json({
      data: {
        ok: true,
        refund_id: refundResponse?.id ?? null,
        amount_ars: refundResponse?.amount ?? amountArs ?? null,
        amount_usd: amountUsdToRefund ?? order.total_usd,
        is_partial: isPartial,
        new_status: newStatus,
      },
    });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => { /* la conexión puede haber quedado inservible */ });
    if (err instanceof RouteValidationError) {
      return res.status(err.status).json({ error: err.message });
    }
    if (refundAlreadyIssued) {
      // El reintegro YA se ejecutó en Mercado Pago — no hay forma de deshacerlo. Si
      // el guardado local falló igual (con el lock ya tomado, debería ser rarísimo),
      // esto tiene que quedar imposible de pasar por alto en vez de perderse en silencio.
      console.error(
        `[CRITICAL] Refund procesado en MP para la orden ${publicId} (refund_id=${refundResponse?.id ?? '?'}, ` +
        `monto=${refundResponse?.amount ?? '?'}) pero el guardado local falló. Requiere reconciliación manual.`, err,
      );
      return res.status(500).json({
        error: 'El reintegro se procesó en Mercado Pago pero no se pudo guardar en el sistema. Contactá a soporte técnico con el número de esta orden para reconciliar manualmente.',
      });
    }
    next(err);
  } finally {
    client.release();
  }
});

// ─── Modificar reserva reduciendo pax/traslado + reintegro parcial (MP) ───────
// El cliente se baja pasajeros o quita el traslado: se reintegra el delta por MP,
// se ajusta la reserva (pax/totales), se libera el cupo y se recalcula la comisión.
// Para AGREGAR algo o cambiar de servicio: cancelar + crear una reserva nueva.
const modifySchema = z.object({
  adults: z.number().int().min(1).max(20),
  children: z.number().int().min(0).max(20),
  transfer_qty: z.number().int().min(0).max(40),
  infants: z.number().int().min(0).max(20),
  reason: z.string().max(500).nullish(),
  notify_customer: z.boolean().optional().default(true),
  // Presentes solo cuando la misma acción también reprogramó la fecha (ver
  // ModifyReservationModal): permiten mandar un único email combinado.
  reschedule_from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  reschedule_to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  // Cambio de fecha pedido en la misma acción: se guarda todo junto o nada.
  new_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});

adminOrdersRouter.post('/:publicId/modify', async (req, res, next) => {
  const publicId = req.params.publicId;
  if (!/^[0-9a-f-]{8,40}$/i.test(publicId)) return res.status(400).json({ error: 'Invalid id' });

  const parsed = modifySchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid input', details: parsed.error.flatten() });

  // Igual que /refund: lock de fila sostenido desde antes de leer los datos hasta
  // después de persistir el resultado, así el refund en MP y la reducción quedan
  // atómicos entre sí — antes el chequeo de concurrencia de applyOrderReduction podía
  // fallar DESPUÉS de que el dinero ya se hubiera reintegrado (ver auditoría pre-prod).
  const client: PoolClient = await pool.connect();
  let refundAlreadyIssued = false;
  let refundArsIssued: number | undefined;
  try {
    await client.query('BEGIN');
    if (parsed.data.new_date) await lockDestinationDate(client, publicId, parsed.data.new_date);
    await lockOrderRow(client, publicId);

    // 1) Cargar orden + item + atribución CON LOCK (todo lo congelado que necesita el cálculo)
    const { rows } = await client.query<{
      order_id: number; status: string; payment_method: string; card_provider: string | null; mp_payment_id: string | null;
      total_usd: number; total_ars: number; exchange_rate_used: number; commission_exchange_rate_used: number;
      refunded_amount_ars: number;
      item_id: number; adults: number; children: number;
      unit_price_adult_usd: number; unit_price_child_usd: number | null;
      subtotal_usd: number; transfer_qty: number; transfer_hotel: string | null;
      infants: number; infant_transfer_usd: number;
      service_date: string | Date;
      commission_percent: number | null;
      commission_service_only: boolean | null; commission_amount_usd: number | null;
    }>(
      `SELECT o.id AS order_id, o.status::text AS status, o.payment_method, o.card_provider, o.mp_payment_id,
              o.total_usd::float AS total_usd, o.total_ars::float AS total_ars,
              COALESCE(o.refunded_amount_ars, 0)::float AS refunded_amount_ars,
              o.exchange_rate_used::float AS exchange_rate_used,
              COALESCE(o.commission_exchange_rate_used, o.exchange_rate_used)::float AS commission_exchange_rate_used,
              oi.id AS item_id, oi.adults, oi.children,
              oi.unit_price_adult_usd::float AS unit_price_adult_usd,
              oi.unit_price_child_usd::float AS unit_price_child_usd,
              oi.subtotal_usd::float AS subtotal_usd,
              oi.transfer_qty, oi.transfer_hotel,
              oi.infants, oi.infant_transfer_usd::float AS infant_transfer_usd,
              oi.service_date,
              a.commission_percent_snapshot::float AS commission_percent,
              a.commission_service_only, a.commission_amount_usd::float AS commission_amount_usd
         FROM orders o
         JOIN order_items oi ON oi.order_id = o.id
         LEFT JOIN order_attributions a ON a.order_id = o.id
        WHERE o.public_id = $1
        ORDER BY oi.id
        LIMIT 1
        FOR UPDATE OF o, oi`,
      [publicId],
    );
    const row = rows[0];
    if (!row) throw new RouteValidationError(404, 'Not found');

    const modifyCheck = checkOperationWindow(await getModifyWindow(), row.service_date);
    if (modifyCheck.blocked) throw new RouteValidationError(409, modifyCheck.message ?? 'Fuera de la ventana permitida.');

    // 2) Validaciones de estado
    if (row.status !== 'paid') {
      throw new RouteValidationError(400, `Solo se pueden modificar reservas pagadas. Estado actual: ${row.status}`);
    }
    if (row.payment_method !== 'mercadopago') {
      throw new RouteValidationError(400, row.payment_method === 'pix'
        ? 'Las reservas de PIX no se pueden modificar automáticamente (PIX no tiene reintegro ni link incremental). Gestioná el cambio manualmente y, si hay que devolver, hacé la transferencia PIX desde el panel de Nautt.'
        : 'Esta reserva es en efectivo. La devolución en efectivo se gestiona desde su vía correspondiente.');
    }
    if (!row.mp_payment_id) {
      throw new RouteValidationError(400, 'La orden no tiene un pago con tarjeta confirmado. Sincronizala primero.');
    }
    // Con una ampliación pendiente, su link cobraría sobre una composición que ya no existe.
    await assertNoPendingAddon(row.order_id, client);

    // Ampliaciones cobradas con su propio pago de MP: el reintegro de la modificación
    // sale solo del pago original, así que su tope es lo que queda de ese pago.
    const { rows: addonRows } = await client.query<{ addons_usd: number }>(
      `SELECT COALESCE(SUM(charge_usd), 0)::float AS addons_usd
         FROM order_addons
        WHERE order_id = $1 AND status = 'paid' AND payment_method = 'mercadopago' AND mp_payment_id IS NOT NULL`,
      [row.order_id],
    );
    const paidMpAddonsUsd = addonRows[0]?.addons_usd ?? 0;

    // 3) Calcular la reducción (validación + montos) sobre datos congelados
    const snap: OrderReductionSnapshot = {
      origAdults: row.adults,
      origChildren: row.children,
      unitPriceAdultUsd: row.unit_price_adult_usd,
      unitPriceChildUsd: row.unit_price_child_usd,
      subtotalUsd: row.subtotal_usd,
      transferQty: row.transfer_qty,
      origInfants: row.infants,
      infantTransferUsd: row.infant_transfer_usd,
      totalUsd: row.total_usd,
      maxRefundUsd: paidMpAddonsUsd > 0 ? row.total_usd - paidMpAddonsUsd : undefined,
      totalArs: row.total_ars,
      exchangeRateUsed: row.exchange_rate_used,
      commissionExchangeRateUsed: row.commission_exchange_rate_used,
      commissionPercent: row.commission_percent,
      commissionServiceOnly: row.commission_service_only ?? false,
      currentCommissionUsd: row.commission_amount_usd,
    };
    const calc = computeOrderReduction(snap, {
      adults: parsed.data.adults,
      children: parsed.data.children,
      transferQty: parsed.data.transfer_qty,
      infants: parsed.data.infants,
    });
    if (!calc.ok) throw new RouteValidationError(400, calc.error ?? 'No se pudo calcular la reducción.');

    // Si la fecha destino no se puede, se corta acá: antes de devolver un peso.
    const plan = await planReschedule(client, {
      orderId: row.order_id, newDate: parsed.data.new_date, paxAfter: parsed.data.adults + parsed.data.children, cutoff: false,
    });

    // 4) Refund en MP (todavía con el lock sostenido). Misma clave que el reintegro
    //    parcial (refundLogic.ts): cambia solo cuando un reintegro anterior quedó guardado.
    //    Antes se armaba con la composición destino y sin infantes: quitar solo un
    //    infante, o volver a una composición que ya existió (reducir → ampliar → reducir),
    //    repetía la clave → MP devolvía el refund viejo y la orden igual se descontaba.
    const idempotencyKey = refundIdempotencyKey(row.order_id, row.refunded_amount_ars, calc.refundArs);
    try {
      // Sin plata para devolver (un infante, un traslado incluido) no se llama a la pasarela.
      if (calc.refundArs > 0) {
        await refundCardPayment({
          paymentId: row.mp_payment_id, amountArs: calc.refundArs, recordedArs: row.refunded_amount_ars, idempotencyKey,
        });
        refundAlreadyIssued = true;
        refundArsIssued = calc.refundArs;
      }
    } catch (err) {
      await client.query('ROLLBACK');
      const message = (err as Error).message ?? 'Refund failed';
      await logPaymentEvent(row.order_id, 'modify_refund_failed', row.mp_payment_id, {
        error: message, target: parsed.data, refund_ars: calc.refundArs,
      });
      return res.status(502).json({ error: `No se pudo reintegrar: ${message}` });
    }

    // 5) Persistir la reducción en la MISMA transacción (mismo client, mismo lock) —
    //    applyOrderReduction ya no abre/cierra su propia transacción cuando se le pasa un client.
    const newTransferQty = calc.newTransferQty;
    const noteLine = `[${new Date().toISOString()}] Modificación: ${row.adults}→${parsed.data.adults} ad, ${row.children}→${parsed.data.children} men${newTransferQty !== row.transfer_qty ? `, traslado ${row.transfer_qty}→${newTransferQty}` : ''}. Reintegro ${usd(calc.refundUsd)}${parsed.data.reason ? ` — ${parsed.data.reason}` : ''}`;
    await applyOrderReduction({
      orderId: row.order_id,
      itemId: row.item_id,
      origAdults: row.adults,
      origChildren: row.children,
      origInfants: row.infants,
      newAdults: parsed.data.adults,
      newChildren: parsed.data.children,
      newTransferQty,
      newInfants: calc.newInfants,
      newInfantTransferUsd: calc.newInfantTransferUsd,
      newTransferHotel: newTransferQty > 0 ? row.transfer_hotel : null,
      newSubtotalUsd: calc.newSubtotalUsd,
      newTotalUsd: calc.newTotalUsd,
      newTotalArs: calc.newTotalArs,
      refundUsd: calc.refundUsd,
      refundArs: calc.refundArs,
      newCommissionUsd: calc.newCommissionUsd,
      newCommissionArs: calc.newCommissionArs,
      newNetTotalUsd: null,
      noteLine,
      actor: 'admin',
    }, client);
    if (plan) await moveOrderDate(client, plan);

    await client.query('COMMIT');

    if (plan) {
      await logPaymentEvent(row.order_id, 'order_rescheduled', null, {
        prev_date: plan.prevDate, new_date: plan.newDate, actor: 'admin', reason: parsed.data.reason ?? null,
      });
      tellSeller(row.order_id, `cambiamos la fecha del ${plan.prevDate} al ${plan.newDate}.`);
    }
    tellSeller(row.order_id, calc.refundUsd > 0
      ? `la redujimos a ${parsed.data.adults + parsed.data.children} pax y le reintegramos ${usd(calc.refundUsd)} al pasajero por tarjeta. Tu incentivo se ajustó al nuevo total.`
      : 'actualizamos la reserva sin cambios en el importe.');

    // 6) Notificar (fire-and-forget). Sin "notificar al cliente" el admin y el recomendador igual reciben su mail.
    {
      const dateChange = plan ? { prevDate: plan.prevDate, newDate: plan.newDate } : parsed.data.reschedule_from && parsed.data.reschedule_to
        ? { prevDate: parsed.data.reschedule_from, newDate: parsed.data.reschedule_to }
        : null;
      sendOrderModifiedNotifications(row.order_id, calc.refundUsd, calc.refundArs, parsed.data.reason, false, dateChange, {
        origAdults: row.adults, newAdults: parsed.data.adults,
        origChildren: row.children, newChildren: parsed.data.children,
        origInfants: row.infants, newInfants: calc.newInfants,
        origTransferQty: row.transfer_qty, newTransferQty,
      }, { notifyCustomer: parsed.data.notify_customer !== false }).catch((e) =>
        console.error('[email] modify notification failed for order', row.order_id, e),
      );
    }

    res.json({
      data: {
        ok: true,
        refund_usd: calc.refundUsd,
        refund_ars: calc.refundArs,
        new_total_usd: calc.newTotalUsd,
        new_adults: parsed.data.adults,
        new_children: parsed.data.children,
        new_transfer_qty: newTransferQty,
      },
    });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => { /* la conexión puede haber quedado inservible */ });
    if (err instanceof RouteValidationError || err instanceof RescheduleError) {
      return res.status(err.status).json({ error: err.message });
    }
    // Con el lock sostenido desde antes de leer los datos, este chequeo de
    // concurrencia debería ser inalcanzable en la práctica — queda como red de
    // seguridad. Si de todos modos ocurre DESPUÉS de un refund exitoso, el dinero
    // ya se movió y no se puede deshacer: hay que dejarlo bien visible.
    if (err instanceof ConcurrentModificationError && !refundAlreadyIssued) {
      return res.status(409).json({ error: err.message });
    }
    if (refundAlreadyIssued) {
      console.error(
        `[CRITICAL] Refund de ${ars(refundArsIssued)} procesado en MP para la orden ${publicId} pero la modificación no se pudo guardar. Requiere reconciliación manual.`, err,
      );
      return res.status(500).json({
        error: 'El reintegro se procesó en Mercado Pago pero no se pudo guardar la modificación. Contactá a soporte técnico con el número de esta orden para reconciliar manualmente.',
      });
    }
    next(err);
  } finally {
    client.release();
  }
});

// ─── Confirmar cobro en efectivo (admin en nombre del vendedor) ────────────────
// El admin marca como cobrada una orden pendiente en efectivo atribuida a un vendedor,
// cuando el vendedor no puede operar el portal por su cuenta.
adminOrdersRouter.post('/:publicId/collect-cash', async (req, res, next) => {
  try {
    const publicId = req.params.publicId;
    if (!/^[0-9a-f-]{8,40}$/i.test(publicId)) return res.status(400).json({ error: 'Invalid id' });
    const parsedCurrency = collectCashCurrencySchema.safeParse(req.body ?? {});
    if (!parsedCurrency.success) return res.status(400).json({ error: 'Moneda inválida' });
    const { currency } = parsedCurrency.data;

    const { rows } = await pool.query<{ id: number; status: string; payment_method: string }>(
      `SELECT id, status::text AS status, payment_method
         FROM orders WHERE public_id = $1 LIMIT 1`,
      [publicId],
    );
    const order = rows[0];
    if (!order) return res.status(404).json({ error: 'Not found' });
    if (order.payment_method !== 'cash') {
      return res.status(400).json({ error: 'Esta orden no es en efectivo.' });
    }
    if (order.status !== 'pending') {
      return res.status(409).json({ error: 'La orden ya fue procesada anteriormente.' });
    }

    // WHERE status = 'pending' hace la transición atómica: evita que un doble clic (o
    // el vendedor confirmando el mismo cobro en paralelo) dispare el email dos veces.
    const { rowCount } = await pool.query(
      `UPDATE orders SET status = 'paid', paid_at = NOW(), cash_collected_at = NOW(), cash_collected_currency = $2 WHERE id = $1 AND status = 'pending'`,
      [order.id, currency],
    );
    if (!rowCount) {
      return res.status(409).json({ error: 'La orden ya fue procesada anteriormente.' });
    }
    await pool.query(
      `INSERT INTO payment_events (order_id, event_type, payload)
       VALUES ($1, 'cash_collected_by_admin', $2::jsonb)`,
      [order.id, JSON.stringify({ actor: 'admin', currency })],
    );

    tellSeller(order.id, `la marcamos como cobrada en efectivo (${currency}). Queda pendiente de rendir el neto.`);
    sendCashCollectedNotifications(order.id, 'admin').catch((e) =>
      console.error('[collect-cash admin] email send failed:', e),
    );

    res.json({ data: { ok: true } });
  } catch (err) { next(err); }
});

// ─── Reducir reserva en efectivo (devolución en mano) ─────────────────────────
// El pasajero se baja pax o quita traslado en una reserva EN EFECTIVO ya cobrada:
// el vendedor le devuelve el delta en efectivo. Se ajusta la reserva, se libera el
// cupo y se recalcula el neto que el vendedor nos debe rendir. No pasa por MP.
adminOrdersRouter.post('/:publicId/reduce-cash', async (req, res, next) => {
  try {
    const publicId = req.params.publicId;
    if (!/^[0-9a-f-]{8,40}$/i.test(publicId)) return res.status(400).json({ error: 'Invalid id' });

    const parsed = modifySchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid input', details: parsed.error.flatten() });

    const { rows } = await pool.query<{
      order_id: number; status: string; payment_method: string;
      total_usd: number; total_ars: number; exchange_rate_used: number; commission_exchange_rate_used: number;
      item_id: number; adults: number; children: number;
      unit_price_adult_usd: number; unit_price_child_usd: number | null;
      subtotal_usd: number; transfer_qty: number; transfer_hotel: string | null;
      infants: number; infant_transfer_usd: number;
      net_adult: number | null; net_child: number | null; net_transfer: number | null;
      service_date: string | Date; service_date_fmt: string;
      seller_id: number | null; net_total_usd: number | null; net_settled_at: string | null;
      customer_name: string; option_name: string;
    }>(
      `SELECT o.id AS order_id, o.status::text AS status, o.payment_method,
              o.total_usd::float AS total_usd,
              o.total_ars::float AS total_ars, o.exchange_rate_used::float AS exchange_rate_used,
              COALESCE(o.commission_exchange_rate_used, o.exchange_rate_used)::float AS commission_exchange_rate_used,
              o.customer_name,
              oi.id AS item_id, oi.adults, oi.children,
              oi.unit_price_adult_usd::float AS unit_price_adult_usd,
              oi.unit_price_child_usd::float AS unit_price_child_usd,
              oi.subtotal_usd::float AS subtotal_usd, oi.transfer_qty, oi.transfer_hotel,
              oi.infants, oi.infant_transfer_usd::float AS infant_transfer_usd,
              oi.net_adult_usd_snapshot::float AS net_adult, oi.net_child_usd_snapshot::float AS net_child,
              oi.net_transfer_usd_snapshot::float AS net_transfer,
              oi.service_date, to_char(oi.service_date, 'YYYY-MM-DD') AS service_date_fmt,
              oi.option_name_snapshot AS option_name,
              a.seller_id, a.net_total_usd_snapshot::float AS net_total_usd,
              a.net_settled_at
         FROM orders o
         JOIN order_items oi ON oi.order_id = o.id
         LEFT JOIN order_attributions a ON a.order_id = o.id
        WHERE o.public_id = $1
        ORDER BY oi.id
        LIMIT 1`,
      [publicId],
    );
    const row = rows[0];
    if (!row) return res.status(404).json({ error: 'Not found' });
    if (row.payment_method !== 'cash') {
      return res.status(400).json({ error: 'Esta vía es solo para reservas en efectivo. Para tarjeta usá el reintegro.' });
    }
    if (row.status !== 'paid' && row.status !== 'pending') {
      return res.status(400).json({ error: `No se puede reducir una reserva en estado ${row.status}` });
    }
    if (row.net_settled_at) {
      return res.status(409).json({ error: 'Esta orden ya fue rendida al operador. No se puede modificar una vez liquidada.' });
    }
    const adminReduceCheck = checkOperationWindow(await getModifyWindow(), row.service_date);
    if (adminReduceCheck.blocked) return res.status(409).json({ error: adminReduceCheck.message });
    await assertNoPendingAddon(row.order_id);

    const snap: OrderReductionSnapshot = {
      origAdults: row.adults,
      origChildren: row.children,
      unitPriceAdultUsd: row.unit_price_adult_usd,
      unitPriceChildUsd: row.unit_price_child_usd,
      subtotalUsd: row.subtotal_usd,
      transferQty: row.transfer_qty,
      origInfants: row.infants,
      infantTransferUsd: row.infant_transfer_usd,
      totalUsd: row.total_usd,
      totalArs: row.total_ars,
      exchangeRateUsed: row.exchange_rate_used,
      commissionExchangeRateUsed: row.commission_exchange_rate_used,
      commissionPercent: null, // efectivo: la comisión no es por % sino total − neto
    };
    const calc = computeOrderReduction(snap, {
      adults: parsed.data.adults,
      children: parsed.data.children,
      transferQty: parsed.data.transfer_qty,
      infants: parsed.data.infants,
    });
    if (!calc.ok) return res.status(400).json({ error: calc.error });

    // Comisión/neto recalculados para efectivo (solo si hay atribución).
    const hasAttribution = row.seller_id != null;
    const cash = hasAttribution
      ? recomputeCashCommission(row.net_total_usd, row.subtotal_usd, calc.newSubtotalUsd, {
          units: netUnitsFromRow(row.net_adult, row.net_child, row.net_transfer),
          before: { adults: row.adults, children: row.children, transferQty: row.transfer_qty, infants: row.infants },
          after: { adults: parsed.data.adults, children: parsed.data.children, transferQty: calc.newTransferQty, infants: calc.newInfants },
        })
      : { newNetTotalUsd: null, newCommissionUsd: 0 };
    const newCommissionUsd = hasAttribution ? cash.newCommissionUsd : null;
    const newCommissionArs = newCommissionUsd != null ? Math.round(newCommissionUsd * row.commission_exchange_rate_used * 100) / 100 : null;

    const newTransferQty = calc.newTransferQty;
    // Sin cobrar todavía no hay devolución: la reducción solo achica lo que falta cobrar.
    const back = cashToReturn({
      status: row.status, totalUsd: row.total_usd, paidAddonsUsd: await paidAddonsUsd(row.order_id),
      reductionUsd: calc.refundUsd, reductionArs: calc.refundArs,
    });
    const noteLine = `[${new Date().toISOString()}] Reducción efectivo: ${row.adults}→${parsed.data.adults} ad, ${row.children}→${parsed.data.children} men${newTransferQty !== row.transfer_qty ? `, traslado ${row.transfer_qty}→${newTransferQty}` : ''}. ${back.usd > 0 ? `Devolución en efectivo ${usd(back.usd)}` : 'Sin devolución'}${parsed.data.reason ? ` — ${parsed.data.reason}` : ''}`;
    // Fecha y pasajeros en la misma transacción: si algo no se puede, no cambia nada.
    const dateClient = await pool.connect();
    let plan: DatePlan | null = null;
    try {
      await dateClient.query('BEGIN');
      plan = await planReschedule(dateClient, {
        orderId: row.order_id, newDate: parsed.data.new_date, paxAfter: parsed.data.adults + parsed.data.children, cutoff: false,
      });
      await applyOrderReduction({
        orderId: row.order_id,
        itemId: row.item_id,
        origAdults: row.adults,
        origChildren: row.children,
        origInfants: row.infants,
        newAdults: parsed.data.adults,
        newChildren: parsed.data.children,
        newTransferQty,
        newInfants: calc.newInfants,
        newInfantTransferUsd: calc.newInfantTransferUsd,
        newTransferHotel: newTransferQty > 0 ? row.transfer_hotel : null,
        newSubtotalUsd: calc.newSubtotalUsd,
        newTotalUsd: calc.newTotalUsd,
        newTotalArs: calc.newTotalArs,
        refundUsd: back.usd,
        refundArs: back.ars,
        newCommissionUsd,
        newCommissionArs,
        newNetTotalUsd: hasAttribution ? cash.newNetTotalUsd : null,
        noteLine,
        actor: 'admin',
      }, dateClient);
      if (plan) await moveOrderDate(dateClient, plan);
      await dateClient.query('COMMIT');
    } catch (err) {
      await dateClient.query('ROLLBACK');
      throw err;
    } finally {
      dateClient.release();
    }
    if (plan) {
      await logPaymentEvent(row.order_id, 'order_rescheduled', null, {
        prev_date: plan.prevDate, new_date: plan.newDate, reason: parsed.data.reason ?? null, actor: 'admin',
      });
    }

    // Aviso in-app + push en vivo al vendedor: la modificación la hizo el admin, así que
    // no se entera solo mirando la orden — necesita la misma señal que liquidar/rendir.
    if (plan) tellSeller(row.order_id, `cambiamos la fecha del ${plan.prevDate} al ${plan.newDate}.`);
    if (hasAttribution) {
      createOrderReducedByAdminNotification({
        sellerId: row.seller_id!,
        orderId: row.order_id,
        orderPublicId: publicId,
        customerName: row.customer_name,
        optionName: row.option_name,
        serviceDate: plan?.newDate ?? row.service_date_fmt,
        newAdults: parsed.data.adults,
        newChildren: parsed.data.children,
        newInfants: calc.newInfants,
        refundArs: back.ars,
      }).catch((e) => console.error('[notif] createOrderReducedByAdminNotification failed:', e));
    }

    {
      const dateChange = plan ? { prevDate: plan.prevDate, newDate: plan.newDate } : parsed.data.reschedule_from && parsed.data.reschedule_to
        ? { prevDate: parsed.data.reschedule_from, newDate: parsed.data.reschedule_to }
        : null;
      sendOrderModifiedNotifications(row.order_id, back.usd, back.ars, parsed.data.reason, true, dateChange, {
        origAdults: row.adults, newAdults: parsed.data.adults,
        origChildren: row.children, newChildren: parsed.data.children,
        origInfants: row.infants, newInfants: calc.newInfants,
        origTransferQty: row.transfer_qty, newTransferQty,
      }, { notifyCustomer: parsed.data.notify_customer !== false }).catch((e) =>
        console.error('[email] cash reduce notification failed for order', row.order_id, e),
      );
    }

    res.json({
      data: {
        ok: true,
        refund_usd: back.usd,
        refund_ars: back.ars,
        new_total_usd: calc.newTotalUsd,
        new_adults: parsed.data.adults,
        new_children: parsed.data.children,
        new_transfer_qty: newTransferQty,
      },
    });
  } catch (err) {
    if (err instanceof ConcurrentModificationError) return res.status(409).json({ error: err.message });
    next(err);
  }
});

// ─── Ampliar reserva en efectivo → crea ampliación PENDIENTE de cobro ─────────
// El pasajero suma acompañantes: se registra una ampliación pendiente que reserva el
// cupo. El cobro se confirma después (flujo pendiente → cobrada, como la reserva
// original). Aumentar en MP va por link incremental (flujo aparte).
const increaseSchema = z.object({
  adults: z.number().int().min(1).max(20),
  children: z.number().int().min(0).max(20),
  infants: z.number().int().min(0).max(20).optional(),
  // Solo si la reserva nunca tuvo traslado -- si ya lo tenía, se extiende solo.
  add_transfer: z.boolean().optional(),
  transfer_zone: z.enum(['centro', 'palermo']).optional(),
  transfer_hotel: z.string().max(200).optional(),
  transfer_room: z.string().max(80).optional(),
  notify_customer: z.boolean().optional().default(true),
  reason: z.string().max(500).nullish(),
  // Cambio de fecha pedido en la misma acción: se guarda todo junto o nada.
  new_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});

adminOrdersRouter.post('/:publicId/increase-cash', async (req, res, next) => {
  try {
    const publicId = req.params.publicId;
    if (!/^[0-9a-f-]{8,40}$/i.test(publicId)) return res.status(400).json({ error: 'Invalid id' });
    const parsed = increaseSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid input', details: parsed.error.flatten() });

    const result = await createCashAddonForOrder({
      orderPublicId: publicId, adults: parsed.data.adults, children: parsed.data.children,
      infants: parsed.data.infants, addTransfer: parsed.data.add_transfer,
      transferZone: parsed.data.transfer_zone, transferHotel: parsed.data.transfer_hotel,
      transferRoom: parsed.data.transfer_room,
      newDate: parsed.data.new_date, notifyCustomer: parsed.data.notify_customer,
    });
    if (!result.ok) return res.status(result.httpStatus).json({ error: result.error });
    await logDateChange(result.orderId, result.dateChange, { actor: 'admin', reason: parsed.data.reason ?? null });
    if (result.dateChange) tellSeller(result.orderId, `cambiamos la fecha del ${result.dateChange.prevDate} al ${result.dateChange.newDate}.`);
    const mail = { notifyCustomer: parsed.data.notify_customer, reason: parsed.data.reason, dateChange: result.dateChange, actor: 'admin' as const };

    if (result.appliedImmediately) {
      // Infantes solos y/o traslado incluido activado: ya se aplicó, sin costo.
      sendFreeOrderUpdateNotifications(result.orderId, result.transferActivated, mail).catch((e) =>
        console.error('[email] free order update notification failed for order', result.orderId, e));
      tellSeller(result.orderId, result.transferActivated ? 'activamos el traslado del grupo (sin costo).' : 'sumamos infantes (sin costo).');
      return res.json({ data: result.data });
    }

    // Aviso in-app + push en vivo: el vendedor tiene una ampliación nueva para cobrar
    // que no creó él mismo — necesita enterarse aunque no esté mirando el email.
    if (result.sellerId != null) {
      createCashAddonCreatedByAdminNotification({
        sellerId: result.sellerId,
        orderId: result.orderId,
        orderPublicId: publicId,
        customerName: result.customerName,
        optionName: result.optionName,
        serviceDate: result.serviceDate,
        extraAdults: result.extraAdults,
        extraChildren: result.extraChildren,
        extraInfants: result.extraInfants,
        chargeArs: result.data.charge_ars,
      }).catch((e) => console.error('[notif] createCashAddonCreatedByAdminNotification failed:', e));
    }

    sendCashAddonPendingNotifications(
      result.orderId, result.extraAdults, result.extraChildren, result.extraInfants,
      result.data.charge_ars, result.newTransferQty, mail,
    ).catch((e) => console.error('[email] cash addon pending notification failed for order', result.orderId, e));

    res.json({ data: result.data });
  } catch (err) { next(err); }
});

// ─── Ampliaciones pendientes de una orden ─────────────────────────────────────
adminOrdersRouter.get('/:publicId/addons', async (req, res, next) => {
  try {
    const publicId = req.params.publicId;
    if (!/^[0-9a-f-]{8,40}$/i.test(publicId)) return res.status(400).json({ error: 'Invalid id' });
    const addons = await listPendingAddonsByOrderPublicId(publicId);
    res.json({ data: addons });
  } catch (err) { next(err); }
});

// Confirmar cobro de una ampliación en EFECTIVO → la fusiona en la orden.
adminOrdersRouter.post('/addons/:addonPublicId/collect', async (req, res, next) => {
  try {
    const addonPublicId = req.params.addonPublicId;
    if (!/^[0-9a-f-]{8,40}$/i.test(addonPublicId)) return res.status(400).json({ error: 'Invalid id' });
    const addon = await getAddonForAction(addonPublicId);
    if (!addon) return res.status(404).json({ error: 'Ampliación no encontrada' });
    if (addon.payment_method !== 'cash') return res.status(400).json({ error: 'Esta ampliación no es en efectivo.' });
    if (addon.status !== 'pending') return res.status(409).json({ error: 'La ampliación ya fue procesada.' });

    const r = await applyAddonPayment(addonPublicId, null);
    if (!r.applied) return res.status(409).json({ error: r.needsReview ?? 'No se pudo aplicar la ampliación.' });
    if (r.closedOrder) {
      return res.status(409).json({ error: 'La reserva ya se había cerrado (reintegrada/cancelada) antes de este cobro — no se sumó el pasajero extra. Queda registrado para revisión manual.' });
    }
    if (!r.alreadyApplied && r.orderId != null) {
      sendOrderIncreasedNotifications(r.orderId, r.chargeUsd ?? 0, r.chargeArs ?? 0, null, r.extraAdults != null ? {
        extraAdults: r.extraAdults, extraChildren: r.extraChildren ?? 0, extraInfants: r.extraInfants ?? 0,
        origTransferQty: r.origTransferQty ?? 0, newTransferQty: r.newTransferQty ?? 0,
      } : null).catch((e) =>
        console.error('[email] cash addon collect notification failed', e));
      tellSeller(r.orderId, `marcamos como cobrada en efectivo la ampliación de ${usd(r.chargeUsd ?? 0)}.`);
    }
    res.json({ data: { ok: true, charge_usd: r.chargeUsd, charge_ars: r.chargeArs } });
  } catch (err) { next(err); }
});

// Cancelar una ampliación pendiente (libera el cupo).
adminOrdersRouter.post('/addons/:addonPublicId/cancel', async (req, res, next) => {
  try {
    const addonPublicId = req.params.addonPublicId;
    if (!/^[0-9a-f-]{8,40}$/i.test(addonPublicId)) return res.status(400).json({ error: 'Invalid id' });
    const orderId = await cancelAddon(addonPublicId);
    if (orderId == null) return res.status(409).json({ error: 'La ampliación no está pendiente.' });
    await logPaymentEvent(orderId, 'addon_cancelled', null, { addon_public_id: addonPublicId });
    announceAddonClosed({ publicId: addonPublicId }, 'admin').catch((e) => console.error('[addons] aviso de anulación falló', e));
    res.json({ data: { ok: true } });
  } catch (err) { next(err); }
});

// ─── Ampliar reserva de MP: genera link incremental por la diferencia ─────────
// El pasajero suma acompañantes en una reserva pagada por MP: se genera un cobro NUEVO
// solo por el delta (link para el cliente). Reserva el cupo hasta que se pague o caduque.
const addMpSchema = z.object({
  adults: z.number().int().min(1).max(20),
  children: z.number().int().min(0).max(20),
  infants: z.number().int().min(0).max(20).optional(),
  add_transfer: z.boolean().optional(),
  transfer_zone: z.enum(['centro', 'palermo']).optional(),
  transfer_hotel: z.string().max(200).optional(),
  transfer_room: z.string().max(80).optional(),
  notify_customer: z.boolean().optional().default(true),
  reason: z.string().max(500).nullish(),
  // Cambio de fecha pedido en la misma acción: se guarda todo junto o nada.
  new_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
});

adminOrdersRouter.post('/:publicId/add-mp', async (req, res, next) => {
  try {
    const publicId = req.params.publicId;
    if (!/^[0-9a-f-]{8,40}$/i.test(publicId)) return res.status(400).json({ error: 'Invalid id' });
    const parsed = addMpSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid input', details: parsed.error.flatten() });

    const result = await createAddonForOrder({
      orderPublicId: publicId,
      adults: parsed.data.adults,
      children: parsed.data.children,
      infants: parsed.data.infants, addTransfer: parsed.data.add_transfer,
      transferZone: parsed.data.transfer_zone, transferHotel: parsed.data.transfer_hotel,
      transferRoom: parsed.data.transfer_room,
      newDate: parsed.data.new_date,
    });
    // Si la fecha ya cambió, el cliente se entera aunque después falle el link.
    const moved = result.dateChange ?? null;
    const orderId = result.orderId;
    if (moved && orderId != null) {
      await logDateChange(orderId, moved, { actor: 'admin', reason: parsed.data.reason ?? null });
      tellSeller(orderId, `cambiamos la fecha del ${moved.prevDate} al ${moved.newDate}.`);
      if (!(result.ok && result.appliedImmediately)) {
        sendOrderRescheduledNotifications(orderId, moved.prevDate, moved.newDate, parsed.data.reason ?? null, 'admin', { notifyCustomer: parsed.data.notify_customer }).catch((e) =>
          console.error('[email] reschedule notification failed for order', orderId, e));
      }
    }
    if (!result.ok) return res.status(result.httpStatus).json({ error: result.error });

    if (result.appliedImmediately) {
      // Infantes solos y/o traslado incluido activado: ya se aplicó, sin link que generar.
      sendFreeOrderUpdateNotifications(result.orderId, result.transferActivated, {
        notifyCustomer: parsed.data.notify_customer, reason: parsed.data.reason, dateChange: result.dateChange,
      }).catch((e) =>
        console.error('[email] free order update notification failed for order', result.orderId, e));
      tellSeller(result.orderId, result.transferActivated ? 'activamos el traslado del grupo (sin costo).' : 'sumamos infantes (sin costo).');
    }

    res.json({ data: result.data });
  } catch (err) { next(err); }
});

// ─── Sincronizar con Mercado Pago (respaldo del webhook) ──────
// Consulta MP por la referencia de la orden y actualiza estado + payment_id.
// Útil si el webhook no llegó: deja la orden en su estado real (y reintegrable).
adminOrdersRouter.post('/:publicId/sync-mp', async (req, res, next) => {
  try {
    const publicId = req.params.publicId;
    if (!/^[0-9a-f-]{8,40}$/i.test(publicId)) return res.status(400).json({ error: 'Invalid id' });
    const result = await syncOrderWithMp(publicId);
    if (!result.found) {
      if (result.blockedByTerminalState) {
        return res.status(409).json({
          error: `Hay un pago con tarjeta para esta orden, pero quedó en estado "${result.status}" y no se puede confirmar sola (por seguridad de cupo). Revisá el historial de eventos de la orden y resolvé manualmente (confirmar si hay cupo real, o reintegrar el pago).`,
        });
      }
      if (result.status === 'pending') {
        return res.status(404).json({ error: 'Solo hay intentos rechazados para esta orden. El cliente puede volver a intentar con el mismo link mientras no venza.' });
      }
      return res.status(404).json({ error: 'No se encontró ningún pago con tarjeta para esta orden. Si el cobro no se completó, la orden no debería figurar como pagada.' });
    }
    res.json({ data: { ok: true, status: result.status } });
  } catch (err) { next(err); }
});

// POST /api/admin/orders/:publicId/transfer-hotel — corrige el hotel/habitación de un
// traslado ya activo. No toca precio ni pasajeros.
const transferHotelSchema = z.object({
  hotel: z.string().min(1).max(200),
  room: z.string().max(80).optional().nullable(),
  confirm_price_difference: z.boolean().optional(),
});

adminOrdersRouter.post('/:publicId/transfer-hotel', async (req, res, next) => {
  try {
    const publicId = req.params.publicId;
    if (!/^[0-9a-f-]{8,40}$/i.test(publicId)) return res.status(400).json({ error: 'Invalid id' });
    const parsed = transferHotelSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid input', details: parsed.error.flatten() });

    const result = await updateTransferHotel({ orderPublicId: publicId, hotel: parsed.data.hotel, room: parsed.data.room, actor: 'admin', confirmPriceDifference: parsed.data.confirm_price_difference });
    if (!result.ok) return res.status(result.httpStatus).json({ error: result.error });
    res.json({ data: { ok: true, transfer_hotel: result.hotel, transfer_room: result.room } });
  } catch (err) { next(err); }
});

// POST /api/admin/orders/:publicId/reschedule — reprograma la fecha de servicio.
const rescheduleSchema = z.object({
  new_date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
  reason: z.string().max(500).nullish(),
  notify_customer: z.boolean().optional(),
});

adminOrdersRouter.post('/:publicId/reschedule', async (req, res, next) => {
  const publicId = req.params.publicId;
  if (!/^[0-9a-f-]{8,40}$/i.test(publicId)) return res.status(400).json({ error: 'Invalid id' });
  const parsed = rescheduleSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'Invalid input', details: parsed.error.flatten() });

  const { new_date, reason, notify_customer } = parsed.data;
  const newDateObj = new Date(`${new_date}T00:00:00`);
  if (Number.isNaN(newDateObj.getTime())) return res.status(400).json({ error: 'Fecha inválida' });
  if (new_date < todayInBuenosAires()) return res.status(400).json({ error: 'La fecha no puede ser pasada' });

  // Se resuelve ANTES de abrir la transacción: es una config global que no depende de la
  // orden, y no tiene sentido retener el lock de la fila mientras se espera esta consulta.
  const modifyWindowHours = await getModifyWindow();

  // Transaccional con el mismo advisory lock que usa la creación de órdenes/addons: sin
  // esto, dos reprogramaciones (o una reprogramación y una reserva nueva) al mismo
  // tier+fecha podían pasar ambas el chequeo de cupo antes de que ninguna escribiera,
  // y sobrevender la fecha destino (ver auditoría). No se toma FOR UPDATE de la orden acá
  // a propósito: applyOrderIncrease/createOrderAddon toman el advisory lock ANTES que
  // cualquier lock de fila sobre la orden, así que tomar el lock de fila primero (como se
  // hacía antes) invertía ese orden entre rutas y era una receta de deadlock. En su lugar,
  // el UPDATE final es optimista (guarda `AND service_date = $3`) — si la orden cambió
  // entre la lectura y la escritura, no pisa nada, tira ConcurrentModificationError (409).
  const client: PoolClient = await pool.connect();
  try {
    await client.query('BEGIN');

    const { rows } = await client.query<{
      order_id: number; status: string; item_id: number; option_id: number;
      adults: number; children: number; service_date: string;
    }>(
      `SELECT o.id AS order_id, o.status::text AS status,
              oi.id AS item_id, oi.option_id, oi.adults, oi.children,
              to_char(oi.service_date, 'YYYY-MM-DD') AS service_date
         FROM orders o
         JOIN order_items oi ON oi.order_id = o.id
        WHERE o.public_id = $1
        ORDER BY oi.id LIMIT 1`,
      [publicId],
    );
    const row = rows[0];
    if (!row) throw new RouteValidationError(404, 'Not found');
    if (!['pending', 'paid'].includes(row.status)) {
      throw new RouteValidationError(400, `No se puede reprogramar una reserva en estado "${row.status}".`);
    }
    if (row.service_date === new_date) {
      throw new RouteValidationError(400, 'La nueva fecha es igual a la fecha actual.');
    }

    // Misma ventana que ya rige refund (getCancelWindow) y reducir pax (getModifyWindow)
    // en este archivo — reprogramar no tenía este chequeo y quedaba como única excepción.
    const windowCheck = checkOperationWindow(modifyWindowHours, row.service_date);
    if (windowCheck.blocked) throw new RouteValidationError(409, windowCheck.message ?? 'Fuera de la ventana permitida.');

    const { rows: optionRows } = await client.query<{ default_capacity_per_day: number; available_days: number[]; product_available_days: number[] }>(
      `SELECT po.default_capacity_per_day, po.available_days, p.available_days AS product_available_days
         FROM product_options po JOIN products p ON p.id = po.product_id WHERE po.id = $1 LIMIT 1`,
      [row.option_id],
    );
    const option = optionRows[0];
    if (!option) throw new RouteValidationError(404, 'Opción no encontrada');

    if (!isOperatingDay(new_date, option.available_days, option.product_available_days)) {
      throw new RouteValidationError(400, 'El servicio no opera ese día de la semana.');
    }
    const windowErr = await bookingWindowError(new_date, { cutoff: false });
    if (windowErr) throw new RouteValidationError(windowErr.status, windowErr.message);

    // Ampliaciones pendientes (sin cobrar todavía): hoy reservan cupo en la fecha VIEJA.
    // Si no las movemos junto con la orden, ese pax queda reservado en la fecha vieja (cupo
    // fantasma) y cuando se cobre el link se fusiona a la fecha nueva sin haber pasado por
    // ningún chequeo de cupo ahí — hay que contarlas en el chequeo de la fecha nueva y
    // moverlas junto con la orden.
    const { rows: pendingAddons } = await client.query<{ extra_adults: number; extra_children: number }>(
      `SELECT extra_adults, extra_children FROM order_addons WHERE order_id = $1 AND status = 'pending'`,
      [row.order_id],
    );
    const addonPax = pendingAddons.reduce((sum, a) => sum + a.extra_adults + a.extra_children, 0);

    // Chequeo autoritativo con lock — reemplaza el pre-chequeo no transaccional de antes.
    await checkAvailabilityTxLocked(client, row.option_id, option.default_capacity_per_day, new_date, row.adults + row.children + addonPax);

    const { rowCount } = await client.query(
      `UPDATE order_items SET service_date = $1 WHERE id = $2 AND service_date = $3`,
      [new_date, row.item_id, row.service_date],
    );
    if (!rowCount) throw new ConcurrentModificationError();

    if (pendingAddons.length > 0) {
      await client.query(
        `UPDATE order_addons SET service_date = $1 WHERE order_id = $2 AND status = 'pending'`,
        [new_date, row.order_id],
      );
    }

    await client.query('COMMIT');

    await logPaymentEvent(row.order_id, 'order_rescheduled', null, {
      prev_date: row.service_date, new_date, actor: 'admin', reason: reason ?? null,
    });
    tellSeller(row.order_id, `cambiamos la fecha del ${row.service_date} al ${new_date}.`);

    sendOrderRescheduledNotifications(row.order_id, row.service_date, new_date, reason ?? null, 'admin', { notifyCustomer: notify_customer !== false }).catch((e) =>
      console.error('[email] reschedule notification failed for order', row.order_id, e),
    );

    res.json({ data: { ok: true, prev_date: row.service_date, new_date } });
  } catch (err) {
    await client.query('ROLLBACK').catch(() => { /* la conexión puede haber quedado inservible */ });
    if (err instanceof RouteValidationError) {
      return res.status(err.status).json({ error: err.message });
    }
    if (err instanceof ConcurrentModificationError) {
      return res.status(409).json({ error: err.message });
    }
    next(err);
  } finally {
    client.release();
  }
});

adminOrdersRouter.patch('/:publicId/status', async (req, res, next) => {
  try {
    const publicId = req.params.publicId;
    if (!/^[0-9a-f-]{8,40}$/i.test(publicId)) return res.status(400).json({ error: 'Invalid id' });
    const parsed = updateStatusSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid input', details: parsed.error.flatten() });

    // Cargamos el estado previo para detectar transiciones (ej: pending → paid dispara emails)
    const { rows: prevRows } = await pool.query<{
      status: string; payment_method: string; option_id: number; service_date: string; pax: number; default_capacity_per_day: number;
      net_settled_at: string | null; paid_to_seller_at: string | null; net_total_usd: number | null; commission_usd: number | null;
      cash_collected: boolean;
    }>(
      `SELECT o.status::text AS status, o.payment_method, a.net_settled_at, a.paid_to_seller_at, (o.cash_collected_at IS NOT NULL) AS cash_collected,
              a.net_total_usd_snapshot::float AS net_total_usd, a.commission_amount_usd::float AS commission_usd, oi.option_id, to_char(oi.service_date, 'YYYY-MM-DD') AS service_date,
              (oi.adults + oi.children) AS pax, po.default_capacity_per_day
         FROM orders o
         JOIN order_items oi ON oi.order_id = o.id
         JOIN product_options po ON po.id = oi.option_id
         LEFT JOIN order_attributions a ON a.order_id = o.id
        WHERE o.public_id = $1
        ORDER BY oi.id LIMIT 1`,
      [publicId],
    );
    const prev = prevRows[0];
    if (!prev) return res.status(404).json({ error: 'Not found' });
    const previousStatus = prev.status;

    // El dinero de una reintegrada ya volvió al cliente: pasarla a pagada o pendiente dejaba una reserva válida sin cobro
    // (y volvía a sumar lo que se le debe al recomendador).
    if (previousStatus === 'refunded') {
      return res.status(409).json({ error: 'Esta reserva ya se reintegró: el dinero volvió al cliente, así que no se puede cambiar su estado. Si quiere viajar, cargá una reserva nueva.' });
    }

    // Una venta en efectivo se marca pagada con "Confirmar cobro" (pide la moneda, deja la marca de cobro y
    // manda los mails de efectivo). Con el selector de estado quedaba "pagada" sin cobro registrado y los
    // mails hablaban de un pago online. Se permite solo si ya tenía un cobro (reactivar una cancelada).
    if (parsed.data.status === 'paid' && previousStatus !== 'paid' && prev.payment_method === 'cash' && !prev.cash_collected) {
      return res.status(409).json({
        error: previousStatus === 'pending'
          ? 'Esta reserva es en efectivo: usá "Confirmar cobro" para marcarla como pagada.'
          : 'Esta reserva en efectivo nunca se cobró: pasala primero a "Pendiente" y después usá "Confirmar cobro".',
      });
    }

    // Una orden PAGADA online (tarjeta o PIX) no se cierra con un cambio de estado: el cliente
    // pagó y se quedaría sin reserva y sin devolución. Antes se podía con un clic. Para eso está
    // "Reintegrar" (MP) o el reintegro manual desde Nautt (PIX). Solo se permite si el admin
    // confirma que el dinero ya se devolvió por fuera del sistema y deja el motivo anotado.
    const closesPaidOnline = previousStatus === 'paid' && prev.payment_method !== 'cash' && parsed.data.status !== 'paid';
    if (closesPaidOnline && !parsed.data.without_refund) {
      return res.status(409).json({
        code: 'REFUND_REQUIRED',
        error: prev.payment_method === 'pix'
          ? 'Esta reserva se pagó por PIX. Para cancelarla, primero devolvé el dinero desde el panel de Nautt.'
          : 'Esta reserva se pagó con tarjeta. Para cancelarla usá "Reintegrar": así el cliente recupera su dinero.',
      });
    }
    if (closesPaidOnline && (parsed.data.note ?? '').trim().length < 5) {
      return res.status(400).json({ error: 'Para cerrarla sin reintegro, anotá el motivo (por ejemplo, cómo se le devolvió el dinero).' });
    }

    // Cerrar sin reintegro o una venta ya saldada mueve plata: no es solo un cambio de estado.
    if (req.admin?.role === 'operator' && (parsed.data.without_refund || parsed.data.confirm_settled)) {
      return res.status(403).json({ error: OPERATOR_MESSAGE });
    }

    const settled = closesSettledSale({
      previousStatus, newStatus: parsed.data.status, netSettledAt: prev.net_settled_at, paidToSellerAt: prev.paid_to_seller_at,
    });
    if (settled && !parsed.data.confirm_settled) {
      return res.status(409).json({
        code: 'SETTLED_CONFIRM_REQUIRED',
        error: settled === 'cash'
          ? 'El neto de esta venta ya fue rendido. Si la cerrás, hay que devolverle o descontarle ese dinero al recomendador a mano.'
          : 'La comisión de esta venta ya se le pagó al recomendador. Si la cerrás, hay que descontarla a mano en la próxima liquidación.',
      });
    }
    if (settled && (parsed.data.note ?? '').trim().length < 5) {
      return res.status(400).json({ error: 'Para cerrar una venta ya saldada con el recomendador, anotá el motivo.' });
    }

    // Reactivar una orden cerrada (cancelada, caducada o fallida) vuelve a
    // ocupar cupo: mientras estuvo cerrada ese lugar pudo venderse. Antes se reactivaba sin
    // mirar el cupo y el admin podía sobrevender la fecha con un clic. Mismo lock que el
    // checkout. `WHERE status = previo` hace la transición atómica frente a un webhook o
    // a otra acción que la haya cambiado en el medio.
    const holdsCapacity = (s: string) => s === 'pending' || s === 'paid';
    const reactivates = holdsCapacity(parsed.data.status) && !holdsCapacity(previousStatus);
    const closes = !holdsCapacity(parsed.data.status) && holdsCapacity(previousStatus);
    const note = parsed.data.note?.trim();
    const noteLine = note ? `[${new Date().toISOString()}] ${STATUS_LABEL[previousStatus] ?? previousStatus} → ${STATUS_LABEL[parsed.data.status]}: ${note}` : null;
    const client: PoolClient = await pool.connect();
    let rows: { id: number; status: string }[];
    try {
      await client.query('BEGIN');
      if (reactivates) {
        await checkAvailabilityTxLocked(client, prev.option_id, prev.default_capacity_per_day, prev.service_date, prev.pax);
      }
      ({ rows } = await client.query<{ id: number; status: string }>(
        `UPDATE orders
            SET status = $1::order_status,
                -- La nota se SUMA a las anteriores (reintegros, modificaciones): antes las pisaba.
                internal_notes = CASE WHEN $2::text IS NULL THEN internal_notes ELSE COALESCE(internal_notes || E'\\n', '') || $2::text END,
                paid_at = CASE WHEN $1 = 'paid' AND paid_at IS NULL THEN NOW() ELSE paid_at END,
                -- Al reactivarla se borran los datos de la cancelación y sale del Archivo: antes quedaba activa y ocupando
                -- cupo sin aparecer en Órdenes, y si se volvía a cancelar se archivaba en el acto.
                cancelled_by   = CASE WHEN $1 = 'cancelled' THEN 'admin' WHEN $5 THEN NULL ELSE cancelled_by END,
                cancelled_at   = CASE WHEN $1 = 'cancelled' THEN COALESCE(cancelled_at, NOW()) WHEN $5 THEN NULL ELSE cancelled_at END,
                cancel_reason  = CASE WHEN $5 THEN NULL ELSE cancel_reason END,
                archived_at    = CASE WHEN $5 THEN NULL ELSE archived_at END,
                archived_by_admin_id = CASE WHEN $5 THEN NULL ELSE archived_by_admin_id END,
                restored_at    = CASE WHEN $5 THEN NULL ELSE restored_at END,
                updated_at = NOW()
          WHERE public_id = $3 AND status = $4::order_status
          RETURNING id, status::text AS status`,
        [parsed.data.status, noteLine, publicId, previousStatus, reactivates],
      ));
      await client.query('COMMIT');
    } catch (err) {
      await client.query('ROLLBACK').catch(() => {});
      if (err instanceof AvailabilityError) {
        return res.status(409).json({ error: `No se puede reactivar: ${err.message} Liberá cupo o reprogramala a otra fecha.` });
      }
      throw err;
    } finally {
      client.release();
    }
    if (rows.length === 0) return res.status(409).json({ error: 'La orden cambió de estado mientras tanto. Recargá y volvé a intentar.' });

    await pool.query(
      `INSERT INTO payment_events (order_id, event_type, payload)
       VALUES ($1, 'admin_status_change', $2::jsonb)`,
      [rows[0].id, JSON.stringify({
        status: parsed.data.status, note: parsed.data.note ?? null, previous: previousStatus,
        ...(closesPaidOnline ? { sin_reintegro_confirmado: true } : {}),
      })],
    );
    // Queda registrado el ajuste pendiente (aparece en "eventos a revisar" y en el historial).
    if (settled === 'online') {
      await updateAttributionCommission(pool, rows[0].id, { commissionUsd: 0, commissionArs: 0 });
    } else if (settled === 'cash') {
      await logPaymentEvent(rows[0].id, 'closed_after_net_settlement', null, {
        neto_rendido_usd: prev.net_total_usd, comision_usd: prev.commission_usd, nota: parsed.data.note,
      });
    }
    if (parsed.data.status !== previousStatus) {
      tellSeller(rows[0].id, `cambiamos su estado de "${STATUS_LABEL[previousStatus] ?? previousStatus}" a "${STATUS_LABEL[parsed.data.status]}".`);
    }

    // Disparar notificaciones por email según la transición de estado
    if (parsed.data.status === 'paid' && previousStatus !== 'paid') {
      // En efectivo (reactivación de una cobrada) los mails son los del cobro en efectivo, no los de tarjeta.
      (prev.payment_method === 'cash' ? sendCashCollectedNotifications(rows[0].id, 'admin') : sendOrderPaidNotifications(rows[0].id)).catch((err) =>
        console.error('[email] manual paid notification failed for order', rows[0].id, err),
      );
    }
    // "Fallida" sobre una reserva vigente también la deja sin efecto: el cliente puede tener su entrada y hay que avisarle.
    if ((parsed.data.status === 'cancelled' && previousStatus !== 'cancelled') || closes) {
      sendAdminCancelledNotifications(rows[0].id, parsed.data.note ?? null).catch((err) =>
        console.error('[email] admin cancel notification failed for order', rows[0].id, err),
      );
      // La reserva completa se canceló: cualquier ampliación sin cobrar queda sin efecto,
      // para que su link de pago no se cobre después sobre una orden ya cancelada.
      cancelPendingAddonsForOrder(rows[0].id).catch((err) =>
        console.error('[addons] cancelPendingAddonsForOrder failed for order', rows[0].id, err),
      );
    }

    res.json({ data: { ok: true, status: rows[0].status } });
  } catch (err) { next(err); }
});

// POST /api/admin/orders/bulk-archive — mueve hasta 100 órdenes al archivo.
adminOrdersRouter.post('/bulk-archive', async (req, res, next) => {
  try {
    const parsed = z.object({
      public_ids: z.array(z.string().regex(/^[0-9a-f-]{8,40}$/i)).min(1).max(100),
    }).safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid input', details: parsed.error.flatten() });

    const adminId = (req as unknown as { admin: { id: string } }).admin.id;
    const archived = await archiveOrders(parsed.data.public_ids, adminId);
    res.json({ data: { archived } });
  } catch (err) { next(err); }
});

// POST /api/admin/orders/:publicId/archive — archiva una orden.
adminOrdersRouter.post('/:publicId/archive', async (req, res, next) => {
  try {
    const publicId = req.params.publicId;
    if (!/^[0-9a-f-]{8,40}$/i.test(publicId)) return res.status(400).json({ error: 'Invalid id' });

    const adminId = (req as unknown as { admin: { id: string } }).admin.id;
    const archived = await archiveOrders([publicId], adminId);
    if (archived === 0) return res.status(404).json({ error: 'Not found or already archived' });

    res.json({ data: { ok: true } });
  } catch (err) { next(err); }
});

// ─── Borrado definitivo ───────────────────────────────────────────────────────
// Se pidió el 2026-12-16 para limpiar las órdenes de prueba de los primeros clientes, y poder así borrar recomendadores que tenían
// una. BORRA la orden de la base, sin vuelta atrás: se lleva por cascada sus ítems, atribución (comisión/liquidación),
// ampliaciones, links de acción y reclamos, y los avisos que el recomendador tenía de esa orden. Queda un solo rastro: un evento
// `order_deleted_by_admin` con quién, cuándo, por qué y los datos básicos (sin nombre ni mail del cliente). El Operador no puede.
// Lo normal sigue siendo archivar. Una o varias órdenes van en UNA transacción: si una está bloqueada (dinero online sin
// devolver, venta saldada) no se borra ninguna hasta que el admin confirme.
const purgeSchema = z.object({
  note: z.string().max(500),
  without_refund: z.boolean().optional(),
  confirm_settled: z.boolean().optional(),
});

type PurgeResult =
  | { ok: true; deleted: number }
  | { ok: false; status: number; body: { error: string; code?: string; details?: unknown } };

async function purgeOrders(
  publicIds: string[], input: z.infer<typeof purgeSchema>, admin: { id: string; email: string },
): Promise<PurgeResult> {
  const client: PoolClient = await pool.connect();
  try {
    await client.query('BEGIN');
    const { rows } = await client.query<{
      id: number; public_id: string; order_number: number; status: string; payment_method: string; total_usd: number;
      net_settled_at: string | null; paid_to_seller_at: string | null; seller_code: string | null; service_date: string | null;
      has_paid_online_addon: boolean;
    }>(
      `SELECT o.id, o.public_id::text AS public_id, o.order_number, o.status::text AS status, o.payment_method, o.total_usd::float AS total_usd,
              a.net_settled_at, a.paid_to_seller_at, s.code AS seller_code,
              (SELECT to_char(MIN(oi.service_date), 'YYYY-MM-DD') FROM order_items oi WHERE oi.order_id = o.id) AS service_date,
              EXISTS (SELECT 1 FROM order_addons ad WHERE ad.order_id = o.id AND ad.status = 'paid' AND ad.mp_payment_id IS NOT NULL) AS has_paid_online_addon
         FROM orders o
         LEFT JOIN order_attributions a ON a.order_id = o.id
         LEFT JOIN sellers s ON s.id = a.seller_id
        WHERE o.public_id::text = ANY($1)
        ORDER BY o.id
          FOR UPDATE OF o`,
      [publicIds],
    );
    if (rows.length !== publicIds.length) {
      await client.query('ROLLBACK');
      return { ok: false, status: 404, body: { error: publicIds.length === 1 ? 'Not found' : 'Alguna de las órdenes ya no existe: recargá la lista.' } };
    }

    const plans = rows.map((o) => ({
      o,
      verdict: planOrderDeletion({
        status: o.status, paymentMethod: o.payment_method, hasPaidOnlineAddon: o.has_paid_online_addon,
        netSettledAt: o.net_settled_at, paidToSellerAt: o.paid_to_seller_at,
        withoutRefund: input.without_refund === true, confirmSettled: input.confirm_settled === true,
        note: input.note,
      }),
    }));
    const blocked = plans.find((p) => !p.verdict.ok);
    if (blocked && !blocked.verdict.ok) {
      await client.query('ROLLBACK');
      const v = blocked.verdict;
      const n = plans.filter((p) => !p.verdict.ok && p.verdict.code === v.code).length;
      const prefix = publicIds.length > 1 && n > 0 ? `${n} de las ${publicIds.length} órdenes: ` : '';
      return { ok: false, status: v.status, body: { error: prefix + v.error, ...(v.code ? { code: v.code } : {}) } };
    }

    for (const { o, verdict } of plans) {
      if (!verdict.ok) continue;
      await client.query(`DELETE FROM seller_notifications WHERE metadata->>'order_public_id' = $1`, [o.public_id]);
      await client.query('DELETE FROM orders WHERE id = $1', [o.id]);
      await client.query(
        `INSERT INTO payment_events (order_id, event_type, mp_resource_id, payload) VALUES (NULL, 'order_deleted_by_admin', $1, $2::jsonb)`,
        [o.public_id, JSON.stringify({
          order_number: o.order_number, status: o.status, payment_method: o.payment_method, total_usd: o.total_usd,
          service_date: o.service_date, seller_code: o.seller_code, paid_online: verdict.paidOnline, settled: verdict.settled,
          note: input.note.trim(), admin_id: admin.id, admin_email: admin.email,
        })],
      );
    }
    await client.query('COMMIT');
    return { ok: true, deleted: rows.length };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

// POST /api/admin/orders/bulk-delete — borra varias órdenes a la vez (selección de la lista).
adminOrdersRouter.post('/bulk-delete', async (req, res, next) => {
  try {
    const parsed = purgeSchema.extend({
      public_ids: z.array(z.string().regex(/^[0-9a-f-]{8,40}$/i)).min(1).max(100),
    }).safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid input', details: parsed.error.flatten() });
    if (req.admin?.role === 'operator') return res.status(403).json({ error: OPERATOR_MESSAGE });
    const ids = [...new Set(parsed.data.public_ids.map((x) => x.toLowerCase()))];
    const r = await purgeOrders(ids, parsed.data, req.admin!);
    if (!r.ok) return res.status(r.status).json(r.body);
    res.json({ data: { deleted: r.deleted } });
  } catch (err) { next(err); }
});

// POST /api/admin/orders/:publicId/delete — borra una orden (detalle).
adminOrdersRouter.post('/:publicId/delete', async (req, res, next) => {
  try {
    const publicId = req.params.publicId;
    if (!/^[0-9a-f-]{8,40}$/i.test(publicId)) return res.status(400).json({ error: 'Invalid id' });
    const parsed = purgeSchema.safeParse(req.body);
    if (!parsed.success) return res.status(400).json({ error: 'Invalid input', details: parsed.error.flatten() });
    if (req.admin?.role === 'operator') return res.status(403).json({ error: OPERATOR_MESSAGE });
    const r = await purgeOrders([publicId.toLowerCase()], parsed.data, req.admin!);
    if (!r.ok) return res.status(r.status).json(r.body);
    res.json({ data: { ok: true } });
  } catch (err) { next(err); }
});
