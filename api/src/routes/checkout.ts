import { isSelectableHotel, UNLISTED_HOTEL_MESSAGE } from '../services/transferZoneLogic.js';
import { publicWelcome } from '../services/sellerWelcomeLogic.js';
import { todayInBuenosAires } from '../services/bookingWindowLogic.js';
import { missingTransferHotel, TRANSFER_HOTEL_MESSAGE } from '../services/orderChangeLogic.js';
import { Router, type Request, type Response, type NextFunction } from 'express';
import { verifyMpSignature, verifyStandardWebhookSignature as verifyStandardSig } from '../services/webhookSignature.js';
import { computeBookingTotals } from '../services/bookingTotalsLogic.js';
import { isOperatingDay } from '../services/operatingDayLogic.js';
import { z } from 'zod';
import { pool } from '../db.js';
import { config } from '../config.js';
import {
  createPreference,
  fetchPayment,
  searchPaymentByExternalRef,
  mapMpStatusToOrderStatus,
} from '../services/mercadopago.js';
import {
  createPixCharge,
  getNauttOrder,
  mapNauttStatusToOrderStatus,
  NauttError,
} from '../services/nautt.js';
import { getExchangeRate, getBaseExchangeRate, convertUsdToArs, isOnlineMethodEnabled, isCardCheckoutAvailable, getActiveSwitches, bookingWindowError } from '../services/settings.js';
import { cardRouting, canOfferCardFallback } from '../services/paymentMethodsLogic.js';
import { createPaywayCharge, resolvePaywayOperation, PaywayError } from '../services/payway.js';
import { mapPaywayStatus, paywayPaymentRef, paywayDate, PAYWAY_WATCH_HOURS } from '../services/paywayLogic.js';
import {
  createPendingOrder,
  setOrderPixCharge,
  handleGatewayReversal,
  findOrderPaywayRef,
  listOrdersWithLivePaywayLink,
  confirmGatewayPayment,
  logPaymentEvent,
  logPaymentEventOnce,
  claimCriticalPaymentAlert,
  findOrderByPublicId,
  getOrderVerificationInfo,
} from '../repos/orders.js';
import {
  createCheckoutHold,
  setHoldPreference,
  setHoldCardProvider,
  setHoldPaywayCharge,
  setHoldPixCharge,
  findHoldById,
  findHoldOrOrderRefByNauttOrderUuid,
  releaseHold,
  reserveExpiredHold,
  type HoldRow,
} from '../repos/checkoutHolds.js';
import { sendOrderPaidNotifications, sendCashOrderNotifications, sendOrderIncreasedNotifications, sendCriticalPaymentAlert } from '../services/email.js';
import { createOrderPaidNotification, createCashBookingNotification, notifyAdminsNewOrderPaid, notifySellerOrderChangedByAdmin } from '../repos/notifications.js';
import { checkSingleDateAvailability, AvailabilityError } from '../repos/availability.js';
import { findAddonByPublicId, applyAddonPayment, cancelPendingAddonsForOrder, isAddonReversedOutsidePanel } from '../repos/addons.js';
import { checkoutLimiter, webhookLimiter } from '../middleware/rateLimit.js';
import { generateVoucherPdf } from '../services/voucherPdf.js';
import { ars } from '../services/moneyFormat.js';

// TTL inicial de los checkout_holds (cupo congelado del checkout público, antes de
// confirmarse el pago). PIX se ajusta después a la expiración real del QR de Nautt
// (verificado en vivo: ~30 min, pero viene siempre de la respuesta de Nautt, nunca
// hardcodeado — puede cambiar de su lado) vía setHoldPixCharge; este valor es solo el
// margen mientras se genera el cobro. MP no tiene ese ajuste posterior, así que su
// hold vive el TTL completo.
const PIX_HOLD_INITIAL_TTL_MINUTES = 20;
const MP_HOLD_TTL_MINUTES = 30;

export const checkoutRouter = Router();

// ─── Validación del request ────────────────────────────────
const createCheckoutSchema = z.object({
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
  // Exclusividad de venta: toda reserva debe venir de un vendedor autorizado.
  ref_code: z.string().regex(/^[A-Za-z0-9_-]{3,32}$/, 'Se requiere el código de un recomendador autorizado'),
  utm: z.object({
    source: z.string().max(80).optional().nullable(),
    medium: z.string().max(80).optional().nullable(),
    campaign: z.string().max(80).optional().nullable(),
  }).optional(),
  transfer_qty: z.number().int().min(0).max(40).optional(),
  transfer_hotel: z.string().max(200).optional().nullable(),
  transfer_room: z.string().max(80).optional().nullable(),
  // Zona del hotel elegido -- algunas casas cobran distinto el traslado a
  // Palermo (ver product_options.transfer_price_usd_palermo). Default 'centro'
  // (el precio base) si no viene o la casa no distingue por zona.
  transfer_zone: z.enum(['centro', 'palermo']).optional(),
  // Infantes (bebés): nunca pagan tarifa de entrada, no cuentan para el cupo del
  // día. Siempre pagan traslado si el tier lo tiene con costo (ver computeBookingTotals).
  infants: z.number().int().min(0).max(20).optional(),
  // El check "Acepto los Términos y Condiciones" del checkout es obligatorio — z.literal(true)
  // rechaza cualquier otro valor (false, ausente, etc.), no solo lo marca opcional.
  terms_accepted: z.literal(true, {
    errorMap: () => ({ message: 'Tenés que aceptar los Términos y Condiciones para continuar.' }),
  }),
});

// Prepara un checkout_hold de cupo (MP o PIX): valida vendedor, opción, fecha,
// disponibilidad y precios (fuente de verdad = backend) y congela el cupo hasta que el
// pago se confirme — la orden real recién se crea al confirmarse (ver applyGatewayResolution
// → createOrderFromHold). Devuelve todo lo necesario para generar el cobro, o un error
// HTTP listo para responder. Compartida por /pix y /preferences.
type PreparedHold =
  | {
      ok: true; holdId: string; expiresAt: Date;
      option: { id: number; name_es: string; product_name: string; product_slug: string };
      subtotalUsd: number; totalArs: number; rate: number;
    }
  | { ok: false; status: number; body: Record<string, unknown> };

async function prepareCheckoutHold(
  input: z.infer<typeof createCheckoutSchema>,
  paymentMethod: 'mercadopago' | 'pix',
  ttlMinutes: number,
): Promise<PreparedHold> {
  // 0) Exclusividad de venta: el ref_code debe pertenecer a un vendedor activo.
  const { rows: sellerCheck } = await pool.query<{ id: number; card_enabled: boolean }>(
    `SELECT id, card_enabled FROM sellers WHERE code = $1 AND is_active = TRUE LIMIT 1`,
    [input.ref_code],
  );
  if (sellerCheck.length === 0) return { ok: false, status: 403, body: { error: 'SELLER_REQUIRED' } };
  // Tarjeta (Mercado Pago + Pix) deshabilitada para esta cuenta -- lo apaga solo el
  // admin de la plataforma, nunca el propio vendedor (ver sellers.card_enabled).
  if (!sellerCheck[0].card_enabled) {
    return { ok: false, status: 403, body: { error: 'CARD_DISABLED' } };
  }
  // Interruptor GLOBAL del medio (panel admin → Medios de pago). Solo frena cobros NUEVOS:
  // los webhooks y la sincronización de pagos ya en curso siguen funcionando aunque el medio
  // se apague, para no dejar pagos aprobados sin confirmar.
  // 'mercadopago' acá significa "tarjeta": alcanza con que Mercado Pago O Payway estén prendidos.
  const methodOn = paymentMethod === 'pix' ? await isOnlineMethodEnabled('pix') : await isCardCheckoutAvailable();
  if (!methodOn) {
    return { ok: false, status: 403, body: { error: 'PAYMENT_METHOD_DISABLED', method: paymentMethod } };
  }

  // 1) Cargar option + product (precios autoritativos del backend)
  const { rows: optionRows } = await pool.query<{
    id: number; product_id: number;
    name_es: string; name_en: string;
    price_adult_usd: string; price_child_usd: string | null;
    net_price_adult_usd: string | null; net_price_child_usd: string | null;
    transfer_mode: 'none' | 'optional' | 'included';
    transfer_price_usd: string; transfer_price_usd_palermo: string | null; net_transfer_price_usd: string | null;
    net_transfer_price_usd_palermo: string | null;
    net_price_currency: string;
    net_price_adult_ars: string | null; net_price_child_ars: string | null;
    net_transfer_price_ars: string | null; net_transfer_price_ars_palermo: string | null;
    available_days: number[];
    product_available_days: number[];
    default_capacity_per_day: number;
    product_name: string; product_slug: string;
    is_active: boolean; product_active: boolean;
  }>(
    `SELECT o.id, o.product_id, o.name_es, o.name_en,
            o.price_adult_usd::text          AS price_adult_usd,
            o.price_child_usd::text          AS price_child_usd,
            o.net_price_adult_usd::text      AS net_price_adult_usd,
            o.net_price_child_usd::text      AS net_price_child_usd,
            o.transfer_mode,
            o.transfer_price_usd::text       AS transfer_price_usd,
            o.transfer_price_usd_palermo::text AS transfer_price_usd_palermo,
            o.net_transfer_price_usd::text   AS net_transfer_price_usd,
            o.net_transfer_price_usd_palermo::text AS net_transfer_price_usd_palermo,
            o.net_price_currency,
            o.net_price_adult_ars::text      AS net_price_adult_ars,
            o.net_price_child_ars::text      AS net_price_child_ars,
            o.net_transfer_price_ars::text   AS net_transfer_price_ars,
            o.net_transfer_price_ars_palermo::text AS net_transfer_price_ars_palermo,
            o.available_days, p.available_days AS product_available_days, o.default_capacity_per_day, o.is_active,
            p.name AS product_name, p.slug AS product_slug, p.is_active AS product_active
       FROM product_options o
       JOIN products p ON p.id = o.product_id
      WHERE o.id = $1 LIMIT 1`,
    [input.option_id],
  );
  const option = optionRows[0];
  if (!option || !option.is_active || !option.product_active) {
    return { ok: false, status: 404, body: { error: 'Option not found or inactive' } };
  }

  // 2) Validar día de operación
  const date = new Date(`${input.service_date}T00:00:00`);
  if (Number.isNaN(date.getTime())) return { ok: false, status: 400, body: { error: 'Invalid service_date' } };
  if (input.service_date < todayInBuenosAires()) return { ok: false, status: 400, body: { error: 'service_date cannot be in the past' } };
  // Horizonte de meses + horario límite del mismo día (bookingWindowLogic.ts).
  const windowErr = await bookingWindowError(input.service_date, { cutoff: true });
  if (windowErr) return { ok: false, status: windowErr.status, body: { error: windowErr.message } };
  // Días de la casa Y del tier (operatingDayLogic.ts).
  if (!isOperatingDay(input.service_date, option.available_days, option.product_available_days)) {
    return { ok: false, status: 400, body: { error: 'This option does not operate on the selected day', available_days: option.available_days } };
  }

  // 2b) Disponibilidad puntual (fechas cerradas y capacidad real)
  const availCheck = await checkSingleDateAvailability(
    option.id, option.default_capacity_per_day, input.service_date, input.adults + input.children,
  );
  if (!availCheck.ok) return { ok: false, status: 409, body: { error: availCheck.message ?? 'Fecha no disponible' } };

  // 3) Totales (USD)
  // Totales, traslado por zona, infantes y neto: reglas en bookingTotalsLogic.ts (con tests).
  const rate = await getExchangeRate();
  const totals = computeBookingTotals(option, input, rate);
  if (!totals.ok) return { ok: false, status: 400, body: { error: 'This option does not allow children pricing' } };
  const { priceAdult, priceChild, subtotalUsd } = totals;
  const transferQty = totals.transferQty;
  if (missingTransferHotel(transferQty, input.transfer_hotel)) return { ok: false, status: 400, body: { error: TRANSFER_HOTEL_MESSAGE } };
  if (transferQty > 0 && !isSelectableHotel(input.transfer_hotel)) return { ok: false, status: 400, body: { error: UNLISTED_HOTEL_MESSAGE } };
  const infants = totals.infants;
  const infantTransferUsd = totals.infantTransferUsd;
  const netTotalUsd = totals.netTotalUsd;
  const totalArs = convertUsdToArs(subtotalUsd, rate);
  // Sin el markup del admin: solo para convertir la comisión del recomendador.
  const commissionRate = await getBaseExchangeRate();

  // 5) Congelar el cupo (hold) — la orden real se crea recién cuando se confirma el pago
  const hold = await createCheckoutHold({
    paymentMethod,
    optionId: option.id,
    serviceDate: input.service_date,
    pax: input.adults + input.children,
    ttlMinutes,
    defaultCapacityPerDay: option.default_capacity_per_day,
    payload: {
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
      ref_code: input.ref_code ?? null,
      payment_method: paymentMethod,
      default_capacity_per_day: option.default_capacity_per_day,
      utm: input.utm,
    },
  });

  return {
    ok: true,
    holdId: hold.id,
    expiresAt: hold.expiresAt,
    option: { id: option.id, name_es: option.name_es, product_name: option.product_name, product_slug: option.product_slug },
    subtotalUsd, totalArs, rate,
  };
}

// ─── POST /api/checkout/pix ───────────────────────────────
// Cobra en reales (BRL) con PIX vía Nautt: crea la orden pendiente, abre la orden on-ramp
// y devuelve el "copia e cola" para que el front renderice el QR. Confirmación por webhook
// + polling (POST /orders/:publicId/sync).
checkoutRouter.post('/pix', checkoutLimiter, async (req, res, next) => {
  try {
    const parsed = createCheckoutSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid input', details: parsed.error.flatten() });
    }
    const prep = await prepareCheckoutHold(parsed.data, 'pix', PIX_HOLD_INITIAL_TTL_MINUTES);
    if (!prep.ok) return res.status(prep.status).json(prep.body);

    try {
      const charge = await createPixCharge({
        amountUsd: prep.subtotalUsd,
        orderRef: prep.holdId,
        description: `${prep.option.name_es} — ${prep.option.product_name}`,
      });
      await setHoldPixCharge(prep.holdId, charge);
      await logPaymentEvent(null, 'pix_charge_created', charge.nauttOrderUuid, {
        hold_id: prep.holdId, fiat_brl: charge.fiatAmountBrl, pix_expires_at: charge.pixExpiresAt,
      });
      res.json({
        data: {
          order_public_id: prep.holdId,
          nautt_order_uuid: charge.nauttOrderUuid,
          pix_qrcode: charge.pixQrcode,
          pix_expires_at: charge.pixExpiresAt,
          fiat_brl: charge.fiatAmountBrl,
          total_usd: prep.subtotalUsd,
        },
      });
    } catch (err) {
      // El hold nunca llegó a mostrarse al cliente (no se generó ningún QR real) — se
      // libera el cupo al instante en vez de esperar a que venza el TTL.
      await releaseHold(prep.holdId);
      await logPaymentEvent(null, 'pix_charge_failed', null, {
        hold_id: prep.holdId, message: (err as Error).message, code: err instanceof NauttError ? err.code : undefined,
      }).catch(() => {});
      const status = err instanceof NauttError ? (err.status && err.status >= 500 ? 502 : 400) : 502;
      return res.status(status).json({ error: 'No se pudo generar el cobro con PIX. Probá con otro medio de pago.' });
    }
  } catch (err) {
    next(err);
  }
});

// ─── POST /api/checkout/orders/:publicId/pix-refresh ──────
// Regenera el QR PIX de una orden pendiente cuyo "copia e cola" venció, sin recrear la
// orden. Reutiliza el monto original (total_usd). Solo aplica a órdenes PIX pendientes.
// Un hold vencido deja de contar en la disponibilidad (expires_at > NOW() lo filtra) —
// mientras estuvo vencido, otro checkout pudo haber tomado ese mismo cupo. Antes de
// revivirlo (regenerar el cobro en pix-refresh / mp-refresh) se vuelve a reservar el cupo
// con el mismo lock que el checkout (reserveExpiredHold). Antes era un chequeo sin lock y
// dos compras simultáneas por el último lugar podían pasar las dos.
async function reserveHoldIfExpired(hold: HoldRow, ttlMinutes: number): Promise<{ ok: true } | { ok: false; message: string }> {
  if (new Date(hold.expires_at).getTime() >= Date.now()) return { ok: true };
  try {
    await reserveExpiredHold(hold.id, ttlMinutes, hold.payload.default_capacity_per_day);
    return { ok: true };
  } catch (err) {
    if (err instanceof AvailabilityError) {
      return { ok: false, message: err.message || 'Ese cupo ya no está disponible — probá con otra fecha.' };
    }
    throw err;
  }
}

// Regenera el QR de una orden PIX pendiente (cargada por el recomendador o el admin). Antes se
// respondía "ya está pagada" y el cliente no tenía forma de pagar una vez vencido el primer QR.
async function refreshOrderPix(
  publicId: string,
  order: NonNullable<Awaited<ReturnType<typeof findOrderByPublicId>>>,
  res: Response,
) {
  if (order.status === 'paid') return res.status(409).json({ error: 'La orden ya está pagada' });
  if (order.payment_method !== 'pix') return res.status(400).json({ error: 'La orden no es de PIX' });
  if (order.status !== 'pending') return res.status(409).json({ error: 'La reserva ya no está activa.' });

  const data = (nauttOrderUuid: string, qrcode: string, expiresAt: unknown, fiatBrl: number | null) => ({
    data: {
      order_public_id: publicId, nautt_order_uuid: nauttOrderUuid, pix_qrcode: qrcode,
      pix_expires_at: expiresAt, fiat_brl: fiatBrl, total_usd: order.total_usd,
    },
  });
  if (order.nautt_order_uuid && order.pix_qrcode && order.pix_expires_at
      && new Date(order.pix_expires_at).getTime() > Date.now()) {
    return res.json(data(order.nautt_order_uuid, order.pix_qrcode, order.pix_expires_at, order.pix_fiat_amount_brl));
  }
  if (order.nautt_order_uuid) {
    const prev = await getNauttOrder(order.nautt_order_uuid).catch(() => null);
    if (prev && mapNauttStatusToOrderStatus(prev.status) === 'paid') {
      await syncOrderWithNautt(publicId).catch(() => {});
      return res.status(409).json({ error: 'PAYMENT_IN_PROGRESS', message: 'Ese PIX ya se pagó. No hace falta pagar de nuevo.' });
    }
  }
  try {
    const charge = await createPixCharge({
      amountUsd: order.total_usd, orderRef: publicId, description: `Reserva ${publicId.slice(0, 8)}`,
    });
    await setOrderPixCharge(order.id, charge);
    await logPaymentEvent(order.id, 'pix_charge_refreshed', charge.nauttOrderUuid, { fiat_brl: charge.fiatAmountBrl });
    return res.json(data(charge.nauttOrderUuid, charge.pixQrcode, charge.pixExpiresAt, charge.fiatAmountBrl));
  } catch (err) {
    const status = err instanceof NauttError ? (err.status && err.status >= 500 ? 502 : 400) : 502;
    return res.status(status).json({ error: 'No se pudo regenerar el QR de PIX.' });
  }
}

checkoutRouter.post('/orders/:publicId/pix-refresh', checkoutLimiter, async (req, res, next) => {
  try {
    const publicId = req.params.publicId;
    if (!/^[0-9a-f-]{8,40}$/i.test(publicId)) return res.status(400).json({ error: 'Invalid id' });

    // Si ya hay una orden con este id, el pago ya se confirmó (el checkout público de
    // PIX solo crea la orden al materializarse desde el hold) — no hay nada que refrescar.
    // Las reservas del portal y del panel ya existen como orden (pendiente) antes de pagarse.
    // Las del checkout público recién se crean al pagar.
    const existingOrder = await findOrderByPublicId(publicId);
    if (existingOrder) return refreshOrderPix(publicId, existingOrder, res);

    const hold = await findHoldById(publicId);
    if (!hold) return res.status(404).json({ error: 'Not found' });
    if (hold.payment_method !== 'pix') return res.status(400).json({ error: 'La orden no es de PIX' });
    if (!(await isOnlineMethodEnabled('pix'))) return res.status(403).json({ error: 'PAYMENT_METHOD_DISABLED', method: 'pix' });

    // Antes se generaba SIEMPRE un QR nuevo y se pisaba el uuid de Nautt del hold: si el cliente
    // pagaba el QR anterior (todavía válido), ese pago no encontraba la reserva y se perdía.
    // 1) QR todavía vigente → se devuelve el mismo.
    if (new Date(hold.expires_at).getTime() > Date.now() && hold.pix_qrcode && hold.nautt_order_uuid) {
      return res.json({
        data: {
          order_public_id: publicId,
          nautt_order_uuid: hold.nautt_order_uuid,
          pix_qrcode: hold.pix_qrcode,
          pix_expires_at: hold.expires_at,
          fiat_brl: hold.pix_fiat_amount_brl,
          total_usd: hold.payload.total_usd,
          reused: true,
        },
      });
    }
    // 2) El QR anterior ya se pagó (Nautt lo reporta como pagado/procesando): se sincroniza en vez
    //    de generar otro cobro.
    if (hold.nautt_order_uuid) {
      const prev = await getNauttOrder(hold.nautt_order_uuid).catch(() => null);
      if (prev && mapNauttStatusToOrderStatus(prev.status) === 'paid') {
        await syncOrderWithNautt(publicId).catch(() => {});
        return res.status(409).json({
          error: 'PAYMENT_IN_PROGRESS',
          message: 'Ese PIX ya se pagó. No hace falta pagar de nuevo: te va a llegar la confirmación por email.',
        });
      }
    }

    const availCheck = await reserveHoldIfExpired(hold, PIX_HOLD_INITIAL_TTL_MINUTES);
    if (!availCheck.ok) return res.status(409).json({ error: availCheck.message });

    try {
      const charge = await createPixCharge({
        amountUsd: hold.payload.total_usd,
        orderRef: publicId,
        description: `Reserva ${publicId.slice(0, 8)}`,
      });
      // También extiende expires_at del hold a la nueva expiración real del QR.
      await setHoldPixCharge(publicId, charge);
      await logPaymentEvent(null, 'pix_charge_refreshed', charge.nauttOrderUuid, {
        hold_id: publicId, fiat_brl: charge.fiatAmountBrl, pix_expires_at: charge.pixExpiresAt,
      });
      res.json({
        data: {
          order_public_id: publicId,
          nautt_order_uuid: charge.nauttOrderUuid,
          pix_qrcode: charge.pixQrcode,
          pix_expires_at: charge.pixExpiresAt,
          fiat_brl: charge.fiatAmountBrl,
          total_usd: hold.payload.total_usd,
        },
      });
    } catch (err) {
      const status = err instanceof NauttError ? (err.status && err.status >= 500 ? 502 : 400) : 502;
      return res.status(status).json({ error: 'No se pudo regenerar el QR de PIX.' });
    }
  } catch (err) {
    next(err);
  }
});

// ─── POST /api/checkout/orders/:publicId/mp-refresh ───────
// Mirror de /pix-refresh para Mercado Pago: si la preference venció (expiration_date_to,
// mismo TTL que el hold), regenera una preference nueva para el MISMO hold — sin perder
// el cupo reservado ni tener que reiniciar el checkout desde cero — y extiende el
// vencimiento del hold al del nuevo link.
checkoutRouter.post('/orders/:publicId/mp-refresh', checkoutLimiter, async (req, res, next) => {
  try {
    const publicId = req.params.publicId;
    if (!/^[0-9a-f-]{8,40}$/i.test(publicId)) return res.status(400).json({ error: 'Invalid id' });

    const existingOrder = await findOrderByPublicId(publicId);
    if (existingOrder) return res.status(409).json({ error: 'La orden ya está pagada' });

    const hold = await findHoldById(publicId);
    if (!hold) return res.status(404).json({ error: 'Not found' });
    if (hold.payment_method !== 'mercadopago') return res.status(400).json({ error: 'La orden no es de Mercado Pago' });
    if (!(await isOnlineMethodEnabled('mercadopago'))) return res.status(403).json({ error: 'PAYMENT_METHOD_DISABLED', method: 'mercadopago' });

    // Protección contra el doble cobro: antes se creaba SIEMPRE una preference nueva, aunque la
    // anterior siguiera vigente → dos links pagables para la misma reserva.
    // 1) Si el link actual todavía no venció, se devuelve el mismo (no se crea otro).
    if (new Date(hold.expires_at).getTime() > Date.now() && hold.mp_init_point) {
      return res.json({
        data: {
          order_public_id: publicId,
          preference_id: hold.mp_preference_id,
          init_point: hold.mp_init_point,
          sandbox_init_point: hold.mp_init_point,
          total_usd: hold.payload.total_usd,
          total_ars: hold.payload.total_ars,
          exchange_rate: hold.payload.exchange_rate_used,
          reused: true,
        },
      });
    }
    // Si pagó (o está pagando) por Payway, no se genera otro cobro.
    if (hold.payway_operation_id && (await syncPaywayLink(publicId)).inProgress) {
      return res.status(409).json(PAYMENT_IN_PROGRESS_BODY);
    }
    if (hold.payway_operation_id && await findOrderByPublicId(publicId)) {
      return res.status(409).json(PAYMENT_IN_PROGRESS_BODY);
    }
    // 2) Si MP ya tiene un pago aprobado o en curso para esta reserva, no se genera otro link:
    //    se sincroniza (puede materializar la orden) y se le avisa al cliente.
    const existingPayment = await searchPaymentByExternalRef(publicId).catch(() => null);
    if (existingPayment && ['approved', 'authorized', 'pending', 'in_process', 'in_mediation'].includes(existingPayment.status ?? '')) {
      await syncOrderWithMp(publicId).catch(() => {});
      await logPaymentEvent(null, 'preference_refresh_blocked_payment_in_progress', existingPayment.id != null ? String(existingPayment.id) : null, {
        hold_id: publicId, status: existingPayment.status,
      }).catch(() => {});
      return res.status(409).json({
        error: 'PAYMENT_IN_PROGRESS',
        message: 'Ya hay un pago registrado para esta reserva. No hace falta pagar de nuevo: te va a llegar la confirmación por email.',
      });
    }

    const availCheck = await reserveHoldIfExpired(hold, MP_HOLD_TTL_MINUTES);
    if (!availCheck.ok) return res.status(409).json({ error: availCheck.message });

    const { rows: optionRows } = await pool.query<{ product_slug: string }>(
      `SELECT p.slug AS product_slug FROM product_options po JOIN products p ON p.id = po.product_id WHERE po.id = $1 LIMIT 1`,
      [hold.option_id],
    );
    const productSlug = optionRows[0]?.product_slug ?? '';

    try {
      const pref = await createPreference({
        orderPublicId: publicId,
        title: `${hold.payload.item.option_name_snapshot} — ${hold.payload.item.product_name_snapshot}`,
        totalArs: hold.payload.total_ars,
        quantityAdults: hold.payload.item.adults,
        quantityChildren: hold.payload.item.children,
        customer: {
          name: hold.payload.customer.name,
          email: hold.payload.customer.email,
          phone: hold.payload.customer.phone ?? undefined,
        },
        metadata: {
          order_id: publicId,
          seller_ref: hold.payload.ref_code,
          option_id: hold.option_id,
          product_slug: productSlug,
          service_date: hold.service_date,
        },
        webOrigin: config.WEB_ORIGIN,
        expiresInMinutes: MP_HOLD_TTL_MINUTES,
      });
      const newExpiresAt = new Date(Date.now() + MP_HOLD_TTL_MINUTES * 60_000);
      await setHoldPreference(publicId, pref.id, pref.init_point, newExpiresAt);
      await setHoldCardProvider(publicId, 'mercadopago');
      await logPaymentEvent(null, 'preference_refreshed', pref.id, { hold_id: publicId, init_point: pref.init_point });
      res.json({
        data: {
          order_public_id: publicId,
          preference_id: pref.id,
          init_point: pref.init_point,
          sandbox_init_point: pref.sandbox_init_point,
          total_usd: hold.payload.total_usd,
          total_ars: hold.payload.total_ars,
          exchange_rate: hold.payload.exchange_rate_used,
        },
      });
    } catch (err) {
      await logPaymentEvent(null, 'preference_refresh_failed', null, {
        hold_id: publicId, message: (err as Error).message,
      }).catch(() => {});
      return res.status(502).json({ error: 'No se pudo regenerar el link de pago.' });
    }
  } catch (err) {
    next(err);
  }
});

// ─── POST /api/checkout/orders/:publicId/card-fallback ────
// Respaldo de tarjeta: el pago con Mercado Pago falló y el cliente elige "probar con otra
// vía" → se cobra con Payway el MISMO cupo (hold). Solo si Payway está prendido.
// Ojo: los links ya emitidos siguen vivos hasta que vencen; si el cliente pagara los dos, el
// segundo se detecta como doble cobro y llega la alerta para reintegrarlo.
checkoutRouter.post('/orders/:publicId/card-fallback', checkoutLimiter, async (req, res, next) => {
  try {
    const publicId = req.params.publicId;
    if (!/^[0-9a-f-]{8,40}$/i.test(publicId)) return res.status(400).json({ error: 'Invalid id' });

    const existingOrder = await findOrderByPublicId(publicId);
    if (existingOrder) return res.status(409).json({ error: 'La orden ya está pagada' });

    const hold = await findHoldById(publicId);
    if (!hold) return res.status(404).json({ error: 'Not found' });
    if (!canOfferCardFallback(await getActiveSwitches(), hold)) {
      return res.status(403).json({ error: 'PAYMENT_METHOD_DISABLED', method: 'payway' });
    }

    // Antes de ofrecer otro cobro, ver si alguno de los ya emitidos está pago o en curso:
    // ofrecer la segunda vía ahí era un doble cobro.
    if (await syncIfCardPaymentStarted(publicId)) return res.status(409).json(PAYMENT_IN_PROGRESS_BODY);

    const availCheck = await reserveHoldIfExpired(hold, MP_HOLD_TTL_MINUTES);
    if (!availCheck.ok) return res.status(409).json({ error: availCheck.message });

    // Un solo link de Payway por reserva: si ya se emitió, se vuelve al mismo.
    if (hold.payway_link) {
      await setHoldCardProvider(publicId, 'payway');
      return res.json({ data: { order_public_id: publicId, init_point: hold.payway_link } });
    }

    try {
      const charge = await createPaywayCharge({
        reference: publicId, webOrigin: config.WEB_ORIGIN, totalArs: hold.payload.total_ars,
        description: `${hold.payload.item.option_name_snapshot} — ${hold.payload.item.product_name_snapshot}`,
      });
      await setHoldPaywayCharge(publicId, charge, new Date(Date.now() + MP_HOLD_TTL_MINUTES * 60_000));
      await logPaymentEvent(null, 'payway_fallback_started', charge.operationId, {
        hold_id: publicId, previous_provider: 'mercadopago',
      });
      res.json({ data: { order_public_id: publicId, init_point: charge.redirectUrl } });
    } catch (err) {
      await logPaymentEvent(null, 'payway_fallback_failed', null, {
        hold_id: publicId, message: (err as Error).message,
      }).catch(() => {});
      return res.status(err instanceof PaywayError ? err.status : 502).json({
        error: 'No se pudo iniciar el pago con la otra vía. Probá de nuevo en un momento.',
      });
    }
  } catch (err) {
    next(err);
  }
});

const PAYMENT_IN_PROGRESS_BODY = {
  error: 'PAYMENT_IN_PROGRESS',
  message: 'Ya hay un pago registrado para esta reserva. No hace falta pagar de nuevo: te va a llegar la confirmación por email.',
};

/**
 * ¿Algún cobro con tarjeta de esta reserva ya está aprobado o en curso? Si es así lo sincroniza.
 * Si no se puede consultar, tira: es preferible no ofrecer otro cobro a cobrar dos veces.
 */
async function syncIfCardPaymentStarted(publicId: string): Promise<boolean> {
  const r = await syncOrderWithMp(publicId);
  return r.inProgress === true || r.status === 'paid';
}

// ─── POST /api/checkout/payway-sandbox/:publicId/resolve ──
// SOLO desarrollo local (PAYWAY_MODE=mock; la config lo prohíbe en producción): resuelve el
// cobro simulado de Payway como aprobado o rechazado, para probar el flujo de respaldo.
checkoutRouter.post('/payway-sandbox/:publicId/resolve', checkoutLimiter, async (req, res, next) => {
  try {
    if (config.PAYWAY_MODE !== 'mock') return res.status(404).json({ error: 'Not found' });
    const publicId = req.params.publicId;
    if (!/^[0-9a-f-]{8,40}$/i.test(publicId)) return res.status(400).json({ error: 'Invalid id' });

    const hold = await findHoldById(publicId);
    if (hold && hold.card_provider !== 'payway') return res.status(400).json({ error: 'El cobro no es de Payway' });
    if (!hold && !(await findOrderByPublicId(publicId))) return res.status(404).json({ error: 'Not found' });

    const approved = req.body?.outcome === 'approved';
    const result = await applyGatewayResolution(publicId, approved ? 'paid' : 'failed', {
      label: 'Payway (simulado)', paymentId: `mock-${publicId}`,
      gatewayStatus: approved ? 'approved' : 'rejected', gatewayMethod: 'payway_mock', cardProvider: 'payway',
    });
    res.json({ data: { outcome: approved ? 'approved' : 'rejected', applied: result.applied } });
  } catch (err) {
    next(err);
  }
});

// ─── POST /api/checkout/preferences ───────────────────────
checkoutRouter.post('/preferences', checkoutLimiter, async (req, res, next) => {
  try {
    const parsed = createCheckoutSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid input', details: parsed.error.flatten() });
    }
    const input = parsed.data;

    const prep = await prepareCheckoutHold(input, 'mercadopago', MP_HOLD_TTL_MINUTES);
    if (!prep.ok) return res.status(prep.status).json(prep.body);

    // Mercado Pago apagado y Payway prendido: la tarjeta la cobra Payway. La respuesta mantiene
    // la forma de siempre (init_point = URL donde el cliente paga), así la web no cambia.
    if (cardRouting(await getActiveSwitches()).primary === 'payway') {
      try {
        const charge = await createPaywayCharge({
          reference: prep.holdId, webOrigin: config.WEB_ORIGIN, totalArs: prep.totalArs,
          description: `${prep.option.name_es} — ${prep.option.product_name}`,
        });
        await setHoldPaywayCharge(prep.holdId, charge);
        await logPaymentEvent(null, 'payway_charge_created', charge.operationId, { hold_id: prep.holdId });
        return res.json({
          data: {
            order_public_id: prep.holdId,
            preference_id: charge.operationId,
            init_point: charge.redirectUrl,
            sandbox_init_point: charge.redirectUrl,
            total_usd: prep.subtotalUsd,
            total_ars: prep.totalArs,
            exchange_rate: prep.rate,
          },
        });
      } catch (err) {
        await releaseHold(prep.holdId);
        await logPaymentEvent(null, 'payway_charge_failed', null, {
          hold_id: prep.holdId, message: (err as Error).message,
        }).catch(() => {});
        return res.status(err instanceof PaywayError ? err.status : 502).json({
          error: 'No se pudo iniciar el pago con tarjeta. Probá con otro medio de pago.',
        });
      }
    }

    try {
      const pref = await createPreference({
        orderPublicId: prep.holdId,
        title: `${prep.option.name_es} — ${prep.option.product_name}`,
        totalArs: prep.totalArs,
        quantityAdults: input.adults,
        quantityChildren: input.children,
        customer: {
          name: input.customer.name,
          email: input.customer.email,
          phone: input.customer.phone ?? undefined,
        },
        metadata: {
          order_id: prep.holdId,
          seller_ref: input.ref_code ?? null,
          option_id: prep.option.id,
          product_slug: prep.option.product_slug,
          service_date: input.service_date,
        },
        webOrigin: config.WEB_ORIGIN,
        expiresInMinutes: MP_HOLD_TTL_MINUTES,
      });

      await setHoldPreference(prep.holdId, pref.id, pref.init_point);
      await logPaymentEvent(null, 'preference_created', pref.id, { hold_id: prep.holdId, init_point: pref.init_point });

      res.json({
        data: {
          order_public_id: prep.holdId,
          preference_id: pref.id,
          init_point: pref.init_point,
          sandbox_init_point: pref.sandbox_init_point,
          total_usd: prep.subtotalUsd,
          total_ars: prep.totalArs,
          exchange_rate: prep.rate,
        },
      });
    } catch (err) {
      // Igual que /pix: el hold nunca llegó a mostrarse al cliente, se libera al instante.
      await releaseHold(prep.holdId);
      await logPaymentEvent(null, 'preference_creation_failed', null, {
        hold_id: prep.holdId, message: (err as Error).message,
      }).catch(() => {});
      next(err);
    }
  } catch (err) {
    next(err);
  }
});

// ─── GET /api/checkout/seller-info?code=XXX ──────────────
// Endpoint público: devuelve si el vendedor existe, está activo y es permanente.
// Usado por el frontend para mostrar/ocultar la opción de pago en efectivo.
checkoutRouter.get('/seller-info', async (req, res, next) => {
  try {
    const code = req.query.code;
    if (!code || typeof code !== 'string' || !/^[A-Za-z0-9_-]{3,32}$/.test(code)) {
      return res.status(400).json({ error: 'Invalid code' });
    }
    res.set('Cache-Control', 'no-store');
    const { rows } = await pool.query<{
      welcome_mode: string; public_name: string | null; is_permanent: boolean; card_enabled: boolean; is_active: boolean;
      landing_customization_enabled: boolean; logo_url: string | null; tagline: string | null; public_phone: string | null;
    }>(
      `SELECT welcome_mode, public_name, is_permanent, card_enabled, is_active,
              landing_customization_enabled, logo_url, tagline, public_phone
         FROM sellers WHERE code = $1 LIMIT 1`,
      [code],
    );
    if (!rows[0]) return res.status(404).json({ error: 'Seller not found' });
    if (!rows[0].is_active) return res.status(410).json({ error: 'SELLER_INACTIVE' });
    const s = rows[0];
    res.json({
      data: {
        // Solo lo que el pasajero puede ver (migr. 088): nunca el nombre interno ni el Perfil.
        ...publicWelcome(s.welcome_mode, s.public_name),
        is_permanent: s.is_permanent,
        card_enabled: s.card_enabled,
        // Solo viaja al público si el admin habilitó la personalización para este vendedor.
        branding: s.landing_customization_enabled
          ? { logo_url: s.logo_url, tagline: s.tagline, public_phone: s.public_phone }
          : null,
      },
    });
  } catch (err) { next(err); }
});

// ─── POST /api/checkout/cash ──────────────────────────────
// Reserva directa con pago al vendedor. No genera preferencia de MP.
// Requiere ref_code válido (el vendedor cobra en efectivo).
const cashCheckoutSchema = createCheckoutSchema.extend({
  ref_code: z.string().regex(/^[A-Za-z0-9_-]{3,32}$/, 'ref_code is required for cash payment'),
});

checkoutRouter.post('/cash', checkoutLimiter, async (req, res, next) => {
  try {
    const parsed = cashCheckoutSchema.safeParse(req.body);
    if (!parsed.success) {
      return res.status(400).json({ error: 'Invalid input', details: parsed.error.flatten() });
    }
    const input = parsed.data;

    // Cargar option + product
    const { rows: optionRows } = await pool.query<{
      id: number; product_id: number;
      name_es: string; price_adult_usd: string; price_child_usd: string | null;
      net_price_adult_usd: string | null; net_price_child_usd: string | null;
      transfer_mode: 'none' | 'optional' | 'included';
      transfer_price_usd: string; transfer_price_usd_palermo: string | null; net_transfer_price_usd: string | null;
      net_transfer_price_usd_palermo: string | null;
      net_price_currency: string;
      net_price_adult_ars: string | null; net_price_child_ars: string | null;
      net_transfer_price_ars: string | null; net_transfer_price_ars_palermo: string | null;
      available_days: number[];
      product_available_days: number[];
      default_capacity_per_day: number;
      product_name: string; product_slug: string;
      is_active: boolean; product_active: boolean;
    }>(
      `SELECT o.id, o.product_id, o.name_es,
              o.price_adult_usd::text        AS price_adult_usd,
              o.price_child_usd::text        AS price_child_usd,
              o.net_price_adult_usd::text    AS net_price_adult_usd,
              o.net_price_child_usd::text    AS net_price_child_usd,
              o.transfer_mode,
              o.transfer_price_usd::text     AS transfer_price_usd,
              o.transfer_price_usd_palermo::text AS transfer_price_usd_palermo,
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
      return res.status(404).json({ error: 'Option not found or inactive' });
    }

    // Validar día de operación
    const date = new Date(`${input.service_date}T00:00:00`);
    if (Number.isNaN(date.getTime())) return res.status(400).json({ error: 'Invalid service_date' });
    if (input.service_date < todayInBuenosAires()) return res.status(400).json({ error: 'service_date cannot be in the past' });
    // Días de la casa Y del tier (operatingDayLogic.ts).
    if (!isOperatingDay(input.service_date, option.available_days, option.product_available_days)) {
      return res.status(400).json({ error: 'This option does not operate on the selected day', available_days: option.available_days });
    }
    // Horizonte de meses + horario límite del mismo día (bookingWindowLogic.ts).
    const windowErrCash = await bookingWindowError(input.service_date, { cutoff: true });
    if (windowErrCash) return res.status(windowErrCash.status).json({ error: windowErrCash.message });

    // Validar disponibilidad puntual: fechas cerradas y capacidad real
    const availCheckCash = await checkSingleDateAvailability(
      option.id, option.default_capacity_per_day, input.service_date, input.adults + input.children,
    );
    if (!availCheckCash.ok) {
      return res.status(409).json({ error: availCheckCash.message ?? 'Fecha no disponible' });
    }

    // Cálculo de totales
    // Totales, traslado por zona, infantes y neto: reglas en bookingTotalsLogic.ts (con tests).
    const rate = await getExchangeRate();
    const totals = computeBookingTotals(option, input, rate);
    if (!totals.ok) return res.status(400).json({ error: 'This option does not allow children pricing' });
    const { priceAdult, priceChild, subtotalUsd } = totals;
    const transferQtyCash = totals.transferQty;
    if (missingTransferHotel(transferQtyCash, input.transfer_hotel)) return res.status(400).json({ error: TRANSFER_HOTEL_MESSAGE });
    if (transferQtyCash > 0 && !isSelectableHotel(input.transfer_hotel)) return res.status(400).json({ error: UNLISTED_HOTEL_MESSAGE });
    const infantsCash = totals.infants;
    const infantTransferUsdCash = totals.infantTransferUsd;
    const netTotalUsdCash = totals.netTotalUsd;
    const totalArs = convertUsdToArs(subtotalUsd, rate);
    // Sin el markup del admin: solo para convertir la comisión del recomendador.
    const commissionRate = await getBaseExchangeRate();

    // Verificar que el ref_code pertenece a un vendedor activo y permanente
    const { rows: sellerCheck } = await pool.query<{ id: number; is_permanent: boolean }>(
      `SELECT id, is_permanent FROM sellers WHERE code = $1 AND is_active = TRUE LIMIT 1`,
      [input.ref_code],
    );
    if (sellerCheck.length === 0) {
      return res.status(400).json({ error: 'Código de recomendador inválido o inactivo' });
    }
    if (!sellerCheck[0].is_permanent) {
      return res.status(403).json({ error: 'Este recomendador no tiene habilitado el cobro en efectivo' });
    }

    // Crear la orden con payment_method = 'cash'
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
        transfer_qty: transferQtyCash,
        transfer_hotel: input.transfer_hotel ?? null,
        transfer_room: (transferQtyCash > 0 && input.transfer_room) ? input.transfer_room : null,
        infants: infantsCash,
        infant_transfer_usd: infantTransferUsdCash,
        net_total_usd: netTotalUsdCash,
        net_units: totals.netUnits,
      },
      total_usd: subtotalUsd,
      total_ars: totalArs,
      exchange_rate_used: rate,
      commission_exchange_rate_used: commissionRate,
      ref_code: input.ref_code,
      payment_method: 'cash',
      default_capacity_per_day: option.default_capacity_per_day,
      utm: input.utm,
    });

    await logPaymentEvent(order.id, 'cash_order_created', null, { ref_code: input.ref_code });

    // Notificaciones: fire-and-forget
    sendCashOrderNotifications(order.id).catch((err) =>
      console.error('[email] sendCashOrderNotifications failed for order', order.id, err),
    );
    createCashBookingNotification(order.id).catch((err) =>
      console.error('[notif] createCashBookingNotification failed for order', order.id, err),
    );

    res.status(201).json({ data: { order_public_id: order.public_id, total_usd: subtotalUsd } });
  } catch (err) {
    next(err);
  }
});

// Avisa al admin por email de un pago aprobado que requiere reconciliación manual, UNA sola vez
// por (referencia, pago): los reintentos del webhook y las re-sincronizaciones vuelven a pasar por
// acá. Fire-and-forget: nunca debe romper el procesamiento del webhook.
function alertCriticalPaymentOnce(input: {
  gateway: string; reference: string; paymentId: string | null; reason: string;
  /** 'devolucion': el dinero salió desde el proveedor (contracargo o reintegro hecho allá). */
  kind?: 'devolucion';
}): void {
  const key = `${input.reference}:${input.paymentId ?? 'sin-pago'}${input.kind ? `:${input.kind}` : ''}`;
  claimCriticalPaymentAlert(key, { gateway: input.gateway, reason: input.reason })
    .then((first) => (first ? sendCriticalPaymentAlert(input) : undefined))
    .catch((err) => console.error('[email] alerta de pago a reconciliar falló', input.reference, err));
}

// Aplica un pago de MP a su orden: actualiza estado + payment_id y, si pasa a
// 'paid' por primera vez, dispara las notificaciones. Idempotente y atómico —
// updateOrderFromPayment toma el lock de fila y aplica la guarda de estado terminal
// en un solo UPDATE, así dos entregas del webhook (o un webhook tardío que llega
// después de un refund manual) nunca pisan un estado ya resuelto.
async function applyPaymentToOrder(
  payment: { id?: number | string; status?: string; payment_method_id?: string; external_reference?: string | null; date_approved?: string | null },
  eventDataId?: string | null,
): Promise<{ applied: boolean; status?: string; orderId?: number }> {
  const externalRef = payment.external_reference;
  if (!externalRef) return { applied: false };
  const newStatus = mapMpStatusToOrderStatus(payment.status);
  return applyGatewayResolution(externalRef, newStatus, {
    label: 'Mercado Pago',
    paymentId: payment.id != null ? String(payment.id) : null,
    gatewayStatus: payment.status ?? null,
    gatewayMethod: payment.payment_method_id ?? null,
    cardProvider: 'mercadopago',
    paidAt: payment.date_approved,
  }, eventDataId);
}

/**
 * Núcleo compartido MP/PIX: aplica un estado ya resuelto a la orden, respetando la guarda
 * de estado terminal (updateOrderFromPayment) y disparando notificaciones solo en la
 * transición real a 'paid'. Los datos del gateway se guardan en las columnas mp_* (que
 * funcionan como columnas genéricas de "pago del gateway": para PIX, paymentId = uuid de
 * la orden Nautt, gatewayMethod = 'pix'). `label` solo se usa en logs/mensajes.
 */
async function applyGatewayResolution(
  publicId: string,
  newStatus: 'pending' | 'paid' | 'failed' | 'cancelled' | 'refunded',
  gateway: {
    label: string; paymentId: string | null; gatewayStatus: string | null; gatewayMethod: string | null;
    cardProvider?: 'mercadopago' | 'payway';
    paidAt?: string | null;
  },
  eventDataId?: string | null,
): Promise<{ applied: boolean; status?: string; orderId?: number }> {
  const confirmation = await confirmGatewayPayment(publicId, {
    status: newStatus,
    mp_payment_id: gateway.paymentId,
    mp_payment_status: gateway.gatewayStatus,
    mp_payment_method: gateway.gatewayMethod,
    paid_at: newStatus === 'paid' ? new Date() : null,
    card_provider: gateway.cardProvider,
    provider_paid_at: gateway.paidAt,
  });

  if (confirmation.kind !== 'order') {
    // Todavía no había orden: reserva temporal del checkout público (MP/PIX).
    if (confirmation.kind === 'hold_pending') {
      // Pago no aprobado: nada que materializar, la reserva temporal sigue hasta vencer.
      await logPaymentEventOnce(null, `hold_gateway_${newStatus}`, eventDataId ?? gateway.paymentId, {
        hold_id: publicId, status: gateway.gatewayStatus,
      }).catch(() => {});
      return { applied: false };
    }
    const materialized = confirmation.kind === 'materialized' ? confirmation.materialized : null;

    if (!materialized) {
      // Ni orden ni hold: el pago llegó cuando el hold ya se había purgado (o el id
      // nunca existió). Requiere reconciliación manual — mismo criterio que hoy tiene una
      // orden 'expired' con un pago tardío, ahora bastante menos frecuente (ver purgeStaleHolds).
      console.error(
        `[CRITICAL] Pago aprobado en ${gateway.label} para "${publicId}" (payment_id=${gateway.paymentId ?? '?'}) ` +
        `no tiene orden ni hold asociado (probablemente ya purgado). Requiere reconciliación manual.`,
      );
      await logPaymentEvent(null, 'webhook_paid_no_hold_or_order', eventDataId ?? gateway.paymentId, {
        hold_id: publicId, status: gateway.gatewayStatus,
      }).catch(() => {});
      alertCriticalPaymentOnce({
        gateway: gateway.label, reference: publicId, paymentId: gateway.paymentId,
        reason: 'Llegó un pago APROBADO que no tiene orden ni reserva temporal asociada (probablemente se purgó antes de que se confirmara el pago). El cliente pagó y no tiene reserva.',
      });
      return { applied: false };
    }

    await logPaymentEvent(materialized.id, 'hold_materialized', eventDataId ?? gateway.paymentId, {
      hold_id: publicId, payment_id: gateway.paymentId, status: gateway.gatewayStatus,
      hold_expired_before_payment: materialized.holdExpiredBeforePayment,
    });
    if (materialized.holdExpiredBeforePayment || materialized.oversold) {
      // El pago llegó después de que el cupo ya se había dado por liberado (pudo
      // revenderse). La orden se crea igual — el cliente sí pagó — pero queda marcada
      // para que el admin verifique el cupo real.
      console.error(
        `[CRITICAL] Pago aprobado en ${gateway.label} para la orden ${materialized.public_id} llegó después de que ` +
        `su cupo (hold) ya había vencido. Se creó igual (hold_expired_before_payment=true) — revisar cupo real.`,
      );
      alertCriticalPaymentOnce({
        gateway: gateway.label, reference: materialized.public_id, paymentId: gateway.paymentId,
        reason: materialized.oversold
          ? 'La reserva se confirmó tarde y esa fecha quedó SOBREVENDIDA (o cerrada). El cliente pagó y tiene su orden: resolvé el lugar con la casa o reprogramá.'
          : 'El pago se aprobó DESPUÉS de que venció la reserva temporal del cupo. La orden se creó igual (el cliente pagó), pero ese cupo pudo haberse vendido a otra persona: verificá la disponibilidad real.',
      });
    }

    sendOrderPaidNotifications(materialized.id).catch((err) =>
      console.error('[email] sendOrderPaidNotifications failed for order', materialized.id, err),
    );
    createOrderPaidNotification(materialized.id).catch((err) =>
      console.error('[notif] createOrderPaidNotification failed for order', materialized.id, err),
    );
    notifyAdminsNewOrderPaid(materialized.id).catch((err) =>
      console.error('[notif] notifyAdminsNewOrderPaid failed for order', materialized.id, err),
    );
    return { applied: true, status: 'paid', orderId: materialized.id };
  }

  const { updated } = confirmation;
  if (updated.decision.action === 'ignore') {
    const { reason } = updated.decision;
    // El mismo pago aprobado reportado de nuevo (reintento del webhook, sync del retorno): no es
    // un bloqueo, la orden ya está como corresponde. No ensucia el histórico.
    if (reason === 'sin_cambio_en_orden_pagada' && newStatus === updated.status) {
      return { applied: true, status: updated.status, orderId: updated.id };
    }
    // Eco de una devolución hecha desde el panel: la reserva sigue pagada por sus ampliaciones, no hay nada que revisar.
    if (reason === 'devolucion_propia') return { applied: true, status: updated.status, orderId: updated.id };
    // Ver paymentTransitionLogic.ts: otro intento sobre una orden pagada, un doble cobro o un pago
    // sobre una orden ya cerrada. Queda registrado; la orden no se toca.
    await logPaymentEventOnce(updated.id, `webhook_ignored_${reason}`, eventDataId ?? gateway.paymentId, {
      payment_id: gateway.paymentId, status: gateway.gatewayStatus, current_status: updated.status, attempted_status: newStatus,
    });
    if (updated.decision.alert) {
      console.error(
        `[CRITICAL] ${gateway.label}: pago ${gateway.paymentId ?? '?'} (${gateway.gatewayStatus}) sobre la orden ${publicId} ` +
        `en estado ${updated.status} — ${reason}. Requiere reconciliación manual.`,
      );
      alertCriticalPaymentOnce({
        gateway: gateway.label, reference: publicId, paymentId: gateway.paymentId,
        reason: reason === 'pago_duplicado'
          ? 'DOBLE COBRO: llegó un SEGUNDO pago aprobado para una reserva que ya estaba pagada con otro pago. El cliente pagó dos veces: reintegrá este segundo pago desde el panel de Mercado Pago/Nautt.'
          : reason === 'pago_aprobado_sobre_fallida_sin_cupo'
          ? 'Llegó un pago APROBADO para una reserva que estaba FALLIDA y esa fecha ya no tiene lugar. No se reabrió: devolvé el pago desde el panel del medio de pago o conseguile lugar y reactivala a mano.'
          : `Llegó un pago APROBADO para una reserva que ya estaba ${updated.status === 'expired' ? 'CADUCADA' : updated.status === 'refunded' ? 'REINTEGRADA' : 'CANCELADA'}. El sistema no la reabre solo (el cupo pudo revenderse): decidí si se confirma o se reintegra.`,
      });
    }
    return { applied: false, status: updated.status, orderId: updated.id };
  }

  // Se había marcado pagada a mano y ahora llegó el pago real: el estado no cambia, pero queda anotado que se cobró.
  if (updated.status === 'paid' && updated.priorStatus === 'paid' && updated.decision.setPaymentId) {
    await logPaymentEventOnce(updated.id, 'order_payment_linked', gateway.paymentId, { payment_id: gateway.paymentId, status: gateway.gatewayStatus });
  }
  // Solo se loguea en el histórico cuando el estado REALMENTE cambió — el gateway puede
  // reenviar la misma notificación varias veces (reintentos de webhook) y antes cada
  // una agregaba un evento idéntico al histórico de la orden, aunque no cambiara nada.
  if (updated.status !== updated.priorStatus) {
    await logPaymentEvent(updated.id, `order_${updated.status}`, eventDataId ?? gateway.paymentId, {
      payment_id: gateway.paymentId, status: gateway.gatewayStatus,
    });
    if (updated.status === 'refunded' || updated.status === 'cancelled') {
      // Un refund/cancelación disparado del lado del gateway (chargeback, refund manual, etc.
      // — no por nuestro botón admin) también cierra la reserva por completo: cancelamos
      // ampliaciones sin cobrar por la misma razón que en /refund.
      cancelPendingAddonsForOrder(updated.id).catch((err) =>
        console.error('[addons] cancelPendingAddonsForOrder failed for order', updated.id, err),
      );
      // Si estaba pagada, el dinero salió desde el proveedor y no desde el panel (el reintegro
      // del panel ya la deja "reintegrada" antes de que llegue el aviso): hay que enterarse.
      if (updated.priorStatus === 'paid') {
        handleGatewayReversal(updated.id).catch((err) =>
          console.error('[pagos] handleGatewayReversal failed for order', updated.id, err),
        );
        notifySellerOrderChangedByAdmin(updated.id, 'el pago se devolvió desde el medio de pago. La venta queda anulada.').catch((err) =>
          console.error('[notif] aviso de devolución al vendedor falló', updated.id, err),
        );
        alertCriticalPaymentOnce({
          gateway: gateway.label, reference: publicId, paymentId: gateway.paymentId, kind: 'devolucion',
          reason: 'Se DEVOLVIÓ el pago de una reserva desde el medio de pago (contracargo o reintegro hecho fuera del panel). La reserva quedó anulada: avisá a la casa y, si la comisión ya estaba liquidada, descontala.',
        });
      }
    }
  }
  // Notificar solo en la transición a 'paid' (primera vez) → nunca duplica emails.
  if (updated.status === 'paid' && updated.priorStatus !== 'paid') {
    sendOrderPaidNotifications(updated.id).catch((err) =>
      console.error('[email] sendOrderPaidNotifications failed for order', updated.id, err),
    );
    createOrderPaidNotification(updated.id).catch((err) =>
      console.error('[notif] createOrderPaidNotification failed for order', updated.id, err),
    );
    notifyAdminsNewOrderPaid(updated.id).catch((err) =>
      console.error('[notif] notifyAdminsNewOrderPaid failed for order', updated.id, err),
    );
  }
  return { applied: true, status: updated.status, orderId: updated.id };
}

// Respaldo del webhook de Nautt: consulta el estado en vivo de la orden PIX y la sincroniza.
// Se usa desde el retorno del checkout, el webhook y el barrido de caducidad.
export async function syncOrderWithNautt(publicId: string): Promise<{ found: boolean; status?: string; blockedByTerminalState?: boolean }> {
  const order = await findOrderByPublicId(publicId);
  let nauttOrderUuid = order?.nautt_order_uuid ?? null;
  if (!nauttOrderUuid) {
    // Todavía no hay orden — puede ser un checkout_hold de PIX en curso.
    const hold = await findHoldById(publicId);
    nauttOrderUuid = hold?.nautt_order_uuid ?? null;
  }
  if (!nauttOrderUuid) return { found: false };
  const nauttOrder = await getNauttOrder(nauttOrderUuid);
  const newStatus = mapNauttStatusToOrderStatus(nauttOrder.status);
  const result = await applyGatewayResolution(publicId, newStatus, {
    label: 'PIX/Nautt',
    paymentId: nauttOrderUuid,
    gatewayStatus: nauttOrder.status,
    gatewayMethod: 'pix',
  }, nauttOrderUuid);
  const blockedByTerminalState = !result.applied && result.status != null;
  return { found: result.applied, status: result.status, blockedByTerminalState };
}

type CardSync = { found: boolean; status?: string; blockedByTerminalState?: boolean; inProgress?: boolean };

// Consulta qué pasó con el link de Payway de una reserva y lo aplica. Es la ÚNICA forma de
// enterarse: Payway no manda un aviso de pago confiable.
export async function syncPaywayLink(publicId: string): Promise<CardSync> {
  const order = await findOrderPaywayRef(publicId);
  const hold = order ? null : await findHoldById(publicId);
  const operationId = order?.operationId ?? hold?.payway_operation_id;
  if (!operationId) return { found: false, inProgress: false };
  const totalArs = order?.totalArs ?? hold!.payload.total_ars;

  const { payment, amountMismatch, inReview } = await resolvePaywayOperation(operationId, totalArs);
  if (!payment) return { found: false, inProgress: false };
  const paymentId = paywayPaymentRef(payment.id);
  // El monto se controla al CONFIRMAR. Después de un reintegro parcial o una reducción, tanto el
  // pago en Payway como el total de la orden bajan: compararlos daría una alerta falsa.
  if (amountMismatch && order?.paymentId !== paymentId) {
    alertCriticalPaymentOnce({
      gateway: 'Payway', reference: publicId, paymentId,
      reason: `Payway informa un pago APROBADO que no coincide con la reserva (monto, moneda o comercio). No se confirmó sola: revisalo en el portal de Payway. Total esperado: ${ars(totalArs)}.`,
    });
    return { found: false, inProgress: true };
  }
  const status = mapPaywayStatus(payment.status);
  // Un rechazo no cambia nada: el link se puede volver a intentar.
  if (status !== 'paid' && status !== 'refunded') return { found: false, inProgress: inReview };
  const result = await applyGatewayResolution(publicId, status, {
    label: 'Payway', paymentId, gatewayStatus: payment.status ?? null, gatewayMethod: 'payway', cardProvider: 'payway',
    paidAt: paywayDate(payment.date),
  });
  return {
    found: result.applied, status: result.status, inProgress: false,
    blockedByTerminalState: !result.applied && result.status != null && result.status !== 'pending',
  };
}

// Respaldo del webhook: consulta a los proveedores de tarjeta por la reserva y la sincroniza.
// Se usa desde el retorno del checkout, los barridos y el admin.
export async function syncOrderWithMp(publicId: string): Promise<CardSync> {
  // Una caída de Mercado Pago no puede impedir confirmar un pago de Payway: el error se guarda
  // y se relanza al final, salvo que Payway haya resuelto la reserva.
  let mpError: unknown = null;
  const payment = await searchPaymentByExternalRef(publicId).catch((e) => { mpError = e; return null; });
  let mp: CardSync = { found: false, inProgress: false };
  if (payment) {
    const result = await applyPaymentToOrder({ ...payment, external_reference: publicId });
    // MP sí tiene un pago para esta orden, pero la guarda de estado terminal
    // (updateOrderFromPayment) bloqueó aplicarlo — ej. la orden ya está 'expired' y el pago
    // llegó tarde. Distinto de "MP no tiene ningún pago": el admin necesita distinguirlo.
    const blockedByTerminalState = !result.applied && result.status != null && result.status !== 'pending';
    mp = { found: result.applied, status: result.status, blockedByTerminalState, inProgress: payment.inProgress };
  }
  const payway = await syncPaywayLink(publicId);
  if (mpError && !payway.found) throw mpError;
  const applied = payway.found ? payway : mp;
  return {
    found: mp.found || payway.found,
    status: applied.status ?? payway.status ?? mp.status,
    blockedByTerminalState: Boolean(mp.blockedByTerminalState || payway.blockedByTerminalState),
    inProgress: Boolean(mp.inProgress || payway.inProgress),
  };
}

/** Barrido: órdenes con un link de Payway todavía pagable (ver listOrdersWithLivePaywayLink). */
export async function syncLivePaywayLinks(): Promise<void> {
  for (const publicId of await listOrdersWithLivePaywayLink(PAYWAY_WATCH_HOURS)) {
    await syncPaywayLink(publicId).catch((e) => console.error('[payway] no se pudo consultar', publicId, e.message));
  }
}

// ─── Aviso de Payway ───
// Se usa solo como "andá a mirar": el cuerpo no se lee y el estado se consulta a Payway.
// Ruta corta a propósito: Payway no acepta direcciones de aviso de más de 100 caracteres.
checkoutRouter.all('/pw', webhookLimiter, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const ref = typeof req.query.ref === 'string' ? req.query.ref : '';
    if (/^[0-9a-f-]{36}$/i.test(ref)) {
      await logPaymentEvent(null, 'payway_webhook', ref, { method: req.method });
      await syncPaywayLink(ref);
    }
    res.status(200).json({ received: true });
  } catch (err) {
    next(err);
  }
});

// Aplica el pago aprobado de un addon a su orden y notifica (solo en la primera aplicación).
async function applyAddonAndNotify(publicId: string, mpPaymentId: string | null): Promise<void> {
  const r = await applyAddonPayment(publicId, mpPaymentId);
  // Ampliación cobrada que no se pudo sumar sola (caducada, orden cerrada o el cargo ya
  // no coincide): la plata está en MP y alguien tiene que resolverla. Aviso único.
  if (r.needsReview) {
    console.error(`[CRITICAL] Ampliación ${publicId} (orden ${r.orderId ?? '?'}): ${r.needsReview}`);
    alertCriticalPaymentOnce({ gateway: 'Mercado Pago (ampliación)', reference: publicId, paymentId: mpPaymentId, reason: r.needsReview });
  }
  if (r.applied && !r.alreadyApplied && !r.closedOrder && !r.needsReview && r.orderId != null) {
    sendOrderIncreasedNotifications(r.orderId, r.chargeUsd ?? 0, r.chargeArs ?? 0, null, r.extraAdults != null ? {
      extraAdults: r.extraAdults, extraChildren: r.extraChildren ?? 0, extraInfants: r.extraInfants ?? 0,
      origTransferQty: r.origTransferQty ?? 0, newTransferQty: r.newTransferQty ?? 0,
    } : null).catch((e) =>
      console.error('[email] addon increase notification failed for order', r.orderId, e),
    );
  }
}

// Respaldo del webhook para addons: consulta MP por la ref del addon y lo aplica si está aprobado.
export async function syncAddonWithMp(publicId: string): Promise<{ found: boolean; status: string; inProgress: boolean }> {
  const addon = await findAddonByPublicId(publicId);
  if (!addon) return { found: false, status: 'not_found', inProgress: false };
  if (addon.status === 'paid') return { found: true, status: 'paid', inProgress: false };
  const payment = await searchPaymentByExternalRef(publicId);
  if (!payment) return { found: true, status: addon.status, inProgress: false };
  if (mapMpStatusToOrderStatus(payment.status) === 'paid') {
    await applyAddonAndNotify(publicId, payment.id != null ? String(payment.id) : null);
    return { found: true, status: 'paid', inProgress: false };
  }
  // Un intento rechazado no es un pago en curso (mismo criterio que las reservas): antes alcanzaba con uno para que la
  // ampliación no caducara nunca, reteniendo el cupo y trabando las modificaciones.
  return { found: true, status: addon.status, inProgress: payment.inProgress };
}

// ─── POST /api/checkout/webhook ──────────────────────────
// MP envía notificaciones cuando cambia el estado de un pago.
// Firma: header x-signature con HMAC-SHA256(`id:${data.id};request-id:${x-request-id};ts:${ts}`, secret)
checkoutRouter.post('/webhook', webhookLimiter, async (req: Request, res: Response, next: NextFunction) => {
  try {
    const eventType = (req.body?.type ?? req.query?.type) as string | undefined;
    const dataId = (req.body?.data?.id ?? req.query?.['data.id']) as string | undefined;

    // MP manda además cada aviso en su formato viejo (?id=…&topic=payment|merchant_order). No trae
    // data.id, así que no hay nada que procesar ni forma de verificar su firma: se acusa recibo.
    // Antes se respondía 401 (unas 20 veces por compra), MP reintentaba y se llenaba el historial de
    // "firma inválida", tapando un aviso falso de verdad.
    if (!dataId) return res.status(200).json({ received: true, note: 'aviso sin data.id' });

    // Verificación de firma solo si MP envía el header x-signature. Un aviso sin firma queda
    // registrado (webhook_unsigned); la defensa real contra datos falsos es que el pago se
    // re-consulta siempre a la API de MP por su id, nunca se confía en el body de la request.
    const signatureHeader = req.header('x-signature');
    if (signatureHeader && config.MP_WEBHOOK_SECRET) {
      const requestId = req.header('x-request-id') ?? '';
      const isValid = verifyMpSignature(signatureHeader, requestId, dataId, config.MP_WEBHOOK_SECRET);
      if (!isValid) {
        await logPaymentEvent(null, 'webhook_invalid_signature', dataId ?? null, req.body);
        return res.status(401).json({ error: 'Invalid signature' });
      }
    } else if (config.MP_WEBHOOK_SECRET) {
      await logPaymentEvent(null, 'webhook_unsigned', dataId ?? null, { eventType });
    }

    await logPaymentEvent(null, `webhook_${eventType ?? 'unknown'}`, dataId ?? null, req.body);

    // Solo procesamos eventos de tipo 'payment'
    if (eventType !== 'payment') {
      return res.status(200).json({ received: true });
    }

    // Consultar el pago en MP
    let payment;
    try {
      payment = await fetchPayment(dataId);
    } catch (err) {
      const isNotFound = (err as { status?: number; error?: string })?.status === 404
        || (err as { error?: string })?.error === 'not_found';
      if (isNotFound) {
        await logPaymentEvent(null, 'webhook_payment_not_found', dataId, req.body);
        return res.status(200).json({ received: true, note: 'payment not found in MP' });
      }
      throw err;
    }
    const externalRef = payment.external_reference;
    if (!externalRef) {
      await logPaymentEvent(null, 'webhook_no_external_ref', dataId, payment);
      return res.status(200).json({ received: true, note: 'no external_reference' });
    }

    // ¿La referencia es un ADDON (ampliación) o una orden normal?
    const addon = await findAddonByPublicId(externalRef);
    if (addon) {
      await logPaymentEvent(addon.order_id, `addon_webhook_${payment.status ?? 'unknown'}`, dataId, {
        addon_public_id: externalRef,
      });
      if (mapMpStatusToOrderStatus(payment.status) === 'paid') {
        await applyAddonAndNotify(externalRef, payment.id != null ? String(payment.id) : null);
      } else if (mapMpStatusToOrderStatus(payment.status) === 'refunded' && await isAddonReversedOutsidePanel(addon.id)) {
        alertCriticalPaymentOnce({
          gateway: 'Mercado Pago (ampliación)', reference: externalRef, paymentId: dataId, kind: 'devolucion',
          reason: 'Se DEVOLVIÓ el pago de una ampliación desde Mercado Pago. Los pasajeros agregados siguen en la reserva: ajustala a mano.',
        });
      }
      return res.status(200).json({ received: true, addon: true });
    }

    await applyPaymentToOrder(
      {
        id: payment.id,
        status: payment.status,
        payment_method_id: payment.payment_method_id,
        external_reference: externalRef,
        date_approved: payment.date_approved,
      },
      dataId,
    );

    res.status(200).json({ received: true });
  } catch (err) {
    next(err);
  }
});

// ─── POST /api/checkout/nautt-webhook ─────────────────────
// Nautt notifica cambios de estado de la orden PIX. El body no viene firmado: lo
// autenticamos con un token compartido (query ?token= o header x-webhook-token) que se
// configura al registrar la URL en el panel de Nautt. La defensa real contra datos falsos
// es que NUNCA confiamos en el body: re-consultamos el estado a Nautt por el uuid.
checkoutRouter.post('/nautt-webhook', webhookLimiter, async (req: Request, res: Response, next: NextFunction) => {
  try {
    // Autenticación: aceptamos si la FIRMA (Standard Webhooks/Svix) es válida O si el TOKEN
    // coincide. Así funciona tanto si Nautt firma el webhook como si registrás la URL con
    // ?token=. Igual, la defensa real es que el estado se re-consulta a Nautt por el uuid.
    const secret = config.NAUTT_WEBHOOK_SECRET;
    const expectedToken = config.NAUTT_WEBHOOK_TOKEN;
    const token = req.header('x-webhook-token') ?? (typeof req.query.token === 'string' ? req.query.token : undefined);
    const rawBody = (req as Request & { rawBody?: Buffer }).rawBody;
    const signatureOk = secret ? verifyStandardWebhookSignature(req, rawBody, secret) : false;
    const tokenOk = expectedToken != null && token === expectedToken;
    if ((secret || expectedToken) && !signatureOk && !tokenOk) {
      await logPaymentEvent(null, 'nautt_webhook_unauthenticated', null, {
        event: req.body?.event, had_signature: !!req.header('webhook-signature'),
      }).catch(() => {});
      return res.status(401).json({ error: 'Unauthorized' });
    }
    const event = req.body?.event as string | undefined;
    const nauttOrderUuid = req.body?.data?.uuid as string | undefined;
    await logPaymentEvent(null, `nautt_webhook_${event ?? 'unknown'}`, nauttOrderUuid ?? null, req.body);
    if (!nauttOrderUuid) return res.status(200).json({ received: true });

    // Busca primero en orders (ya materializada) y si no, en checkout_holds — un webhook
    // que llega mientras la referencia todavía es un hold no debe descartarse.
    const ref = await findHoldOrOrderRefByNauttOrderUuid(nauttOrderUuid);
    if (!ref) {
      await logPaymentEvent(null, 'nautt_webhook_no_match', nauttOrderUuid, {});
      // Puede ser un QR viejo que se pagó después de que se generó otro, o un hold ya purgado.
      // Si Nautt lo da por PAGADO, el cliente pagó y no hay reserva: se avisa al admin (antes
      // se perdía sin rastro). Se re-consulta a Nautt: nunca se confía en el body.
      const real = await getNauttOrder(nauttOrderUuid).catch(() => null);
      if (real && mapNauttStatusToOrderStatus(real.status) === 'paid') {
        console.error(`[CRITICAL] PIX/Nautt: orden ${nauttOrderUuid} PAGADA sin reserva asociada. Requiere reconciliación manual.`);
        alertCriticalPaymentOnce({
          gateway: 'PIX/Nautt', reference: nauttOrderUuid, paymentId: nauttOrderUuid,
          reason: 'Llegó un PIX PAGADO que no corresponde a ninguna reserva activa (por ejemplo, un QR anterior que se pagó después de regenerarlo). El cliente pagó y no tiene reserva confirmada: buscá la orden de Nautt y decidí si se confirma o se devuelve.',
        });
      }
      return res.status(200).json({ received: true, note: 'no matching order or hold' });
    }
    // syncOrderWithNautt re-consulta el estado real a Nautt y lo aplica (idempotente).
    await syncOrderWithNautt(ref.publicId);
    res.status(200).json({ received: true });
  } catch (err) {
    next(err);
  }
});

// ─── GET /api/checkout/orders/:publicId ───────────────────
// Endpoint público para que las páginas de retorno muestren info del pago.
// No expone datos sensibles, solo lo necesario para el "thanks" page.
checkoutRouter.get('/orders/:publicId', async (req, res, next) => {
  try {
    const publicId = req.params.publicId;
    if (!/^[0-9a-f-]{8,40}$/i.test(publicId)) {
      return res.status(400).json({ error: 'Invalid id' });
    }
    const order = await findOrderByPublicId(publicId);
    if (!order) {
      // Puede ser una ampliación (addon) con su propio link de pago.
      const addon = await findAddonByPublicId(publicId);
      if (addon) {
        return res.json({
          data: {
            public_id: publicId,
            status: addon.status === 'paid' ? 'paid' : 'pending',
            total_usd: addon.charge_usd,
            total_ars: addon.charge_ars,
            customer_email: addon.customer_email,
            customer_name: addon.customer_name,
            payment_method: 'mercadopago',
            is_addon: true,
          },
        });
      }

      // Todavía no hay orden — puede ser un checkout_hold (checkout público de MP/PIX en
      // curso). Devolvemos el mismo shape que una orden 'pending' para que la pantalla de
      // "esperando pago" siga funcionando sin cambios, con el vencimiento real del hold.
      const hold = await findHoldById(publicId);
      if (hold) {
        return res.json({
          data: {
            public_id: publicId,
            status: 'pending',
            is_hold: true,
            hold_expires_at: hold.expires_at,
            total_usd: hold.payload.total_usd,
            total_ars: hold.payload.total_ars,
            customer_email: hold.payload.customer.email,
            customer_name: hold.payload.customer.name,
            payment_method: hold.payment_method,
            card_provider: hold.card_provider,
            // El cliente puede reintentar con otra vía de tarjeta (Mercado Pago falló y hay Payway).
            card_fallback_available: canOfferCardFallback(await getActiveSwitches(), hold),
            // "Generar nuevo link" solo tiene sentido si Mercado Pago está disponible.
            mp_refresh_available: Boolean(hold.mp_init_point) && (await getActiveSwitches()).mercadopago,
            pix_qrcode: hold.pix_qrcode,
            pix_expires_at: hold.expires_at,
            pix_fiat_amount_brl: hold.pix_fiat_amount_brl,
          },
        });
      }
      return res.status(404).json({ error: 'Not found' });
    }
    res.json({
      data: {
        public_id: publicId,
        order_number: order.order_number,
        status: order.status,
        total_usd: order.total_usd,
        total_ars: order.total_ars,
        customer_email: order.customer_email,
        customer_name: order.customer_name,
        payment_method: order.payment_method,
        // Datos del cobro PIX (solo presentes en órdenes de PIX) para la página de pago.
        pix_qrcode: order.pix_qrcode,
        pix_expires_at: order.pix_expires_at,
        pix_fiat_amount_brl: order.pix_fiat_amount_brl,
      },
    });
  } catch (err) {
    next(err);
  }
});

// ─── GET /api/checkout/orders/:publicId/verify ────────────
// Estado EN VIVO de una reserva, para la página pública que abre el QR del voucher.
// Público (capability URL, mismo modelo que el voucher) — sin importar qué email o
// PDF viejo muestre el pasajero, esto siempre refleja la composición actual.
checkoutRouter.get('/orders/:publicId/verify', async (req, res, next) => {
  try {
    const publicId = req.params.publicId;
    if (!/^[0-9a-f-]{8,40}$/i.test(publicId)) return res.status(400).json({ error: 'Invalid id' });
    const info = await getOrderVerificationInfo(publicId);
    if (!info) return res.status(404).json({ error: 'Not found' });
    res.json({ data: info });
  } catch (err) { next(err); }
});

// ─── GET /api/checkout/orders/:publicId/voucher.pdf ───────
// Voucher descargable para presentar en la casa de tango sin depender de internet
// en el momento. Público (capability URL por public_id, mismo modelo que el resto
// de los links de la orden) — solo disponible una vez que la orden está pagada.
checkoutRouter.get('/orders/:publicId/voucher.pdf', async (req, res, next) => {
  try {
    const publicId = req.params.publicId;
    if (!/^[0-9a-f-]{8,40}$/i.test(publicId)) return res.status(400).json({ error: 'Invalid id' });
    const order = await findOrderByPublicId(publicId);
    if (!order) return res.status(404).json({ error: 'Not found' });
    if (order.status !== 'paid') {
      return res.status(409).json({ error: 'El voucher solo está disponible una vez confirmado el pago.' });
    }
    const pdf = await generateVoucherPdf(order.id);
    if (!pdf) return res.status(404).json({ error: 'Not found' });
    res.setHeader('Content-Type', 'application/pdf');
    res.setHeader('Content-Disposition', `attachment; filename="voucher-${order.order_number ?? publicId.slice(0, 8)}.pdf"`);
    res.send(pdf);
  } catch (err) { next(err); }
});

// ─── POST /api/checkout/orders/:publicId/sync ─────────────
// Respaldo del webhook: la pantalla de retorno lo llama para confirmar el pago
// consultando MP directamente (por si el webhook no llegó). Idempotente.
checkoutRouter.post('/orders/:publicId/sync', async (req, res, next) => {
  try {
    const publicId = req.params.publicId;
    if (!/^[0-9a-f-]{8,40}$/i.test(publicId)) return res.status(400).json({ error: 'Invalid id' });

    const order = await findOrderByPublicId(publicId);
    if (!order) {
      // ¿Es una ampliación (addon)? Sincronizamos su pago aparte.
      const addon = await findAddonByPublicId(publicId);
      if (addon) {
        if (addon.status === 'paid') return res.json({ data: { status: 'paid', synced: false, is_addon: true } });
        const r = await syncAddonWithMp(publicId);
        return res.json({ data: { status: r.status, synced: true, is_addon: true } });
      }

      // Todavía no hay orden — puede ser un checkout_hold. Sincronizamos contra el
      // gateway correspondiente: si el pago ya estaba aprobado, esto materializa la
      // orden en el momento (mismo camino que usa el webhook).
      const hold = await findHoldById(publicId);
      if (!hold) return res.status(404).json({ error: 'Not found' });
      try {
        if (hold.payment_method === 'pix') await syncOrderWithNautt(publicId);
        else await syncOrderWithMp(publicId);
      } catch { /* dejamos el hold como está, se reintenta en el próximo poll/sweep */ }
      const maybeOrder = await findOrderByPublicId(publicId);
      return res.json({ data: { status: maybeOrder?.status ?? 'pending', synced: true } });
    }

    // Ya confirmada con payment_id → no hace falta consultar el gateway.
    if (order.status === 'paid' && order.mp_payment_id) {
      return res.json({ data: { status: 'paid', synced: false } });
    }
    // PIX (Nautt): consultamos la orden Nautt por su uuid.
    if (order.payment_method === 'pix') {
      try { await syncOrderWithNautt(publicId); } catch { /* dejamos el estado actual */ }
      const fresh = await findOrderByPublicId(publicId);
      return res.json({ data: { status: fresh?.status ?? order.status, synced: true } });
    }
    // El efectivo no pasa por ningún gateway.
    if (order.payment_method !== 'mercadopago') {
      return res.json({ data: { status: order.status, synced: false } });
    }

    await syncOrderWithMp(publicId);
    const fresh = await findOrderByPublicId(publicId);
    res.json({ data: { status: fresh?.status ?? order.status, synced: true } });
  } catch (err) {
    next(err);
  }
});

// Firmas de webhooks: lógica pura en services/webhookSignature.ts (con tests). Acá solo se leen
// los headers del request de Nautt.
function verifyStandardWebhookSignature(req: Request, rawBody: Buffer | undefined, secret: string): boolean {
  return verifyStandardSig({
    id: req.header('webhook-id'),
    timestamp: req.header('webhook-timestamp'),
    signature: req.header('webhook-signature'),
    rawBody,
    secret,
  });
}
