import { zoneOfHotel } from './transferZoneLogic.js';
import { pool } from '../db.js';
import { config } from '../config.js';
import { createPreference } from './mercadopago.js';
import { isOnlineMethodEnabled, getModifyWindow, checkOperationWindow } from './settings.js';
import { showAlreadyPassed, missingTransferHotel, SHOW_PASSED_MESSAGE, TRANSFER_HOTEL_MESSAGE } from './orderChangeLogic.js';
import { computeOrderIncrease, type OrderIncreaseSnapshot } from './orderIncrease.js';
import { createOrderAddon, setAddonPreferenceId, cancelAddon, assertNoPendingAddon, PendingAddonError, ADDON_LINK_EXPIRY_HOURS } from '../repos/addons.js';
import { logPaymentEvent, applyFreeOrderChange } from '../repos/orders.js';
import { netTransferUnitUsd } from './bookingTotalsLogic.js';
import { planReschedule, moveOrderDate } from '../repos/reschedule.js';

type DateChange = { prevDate: string; newDate: string } | null;

const dateRequest = (p: { newDate?: string | null; restrictSellerId?: number }) =>
  (p.newDate ? { newDate: p.newDate, cutoff: p.restrictSellerId != null } : null);

/** Ampliación sin cobro (infantes o traslado incluido), con el cambio de fecha en la misma transacción. */
async function applyFreeWithDate(
  params: { newDate?: string | null; restrictSellerId?: number },
  change: Parameters<typeof applyFreeOrderChange>[0] & { orderId: number },
): Promise<DateChange> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const plan = await planReschedule(client, {
      orderId: change.orderId, newDate: params.newDate, cutoff: params.restrictSellerId != null,
    });
    await applyFreeOrderChange(change, client);
    if (plan) await moveOrderDate(client, plan);
    await client.query('COMMIT');
    return plan ? { prevDate: plan.prevDate, newDate: plan.newDate } : null;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

export type AddonLinkResult =
  | {
      ok: true;
      appliedImmediately: false;
      orderId: number;
      dateChange: DateChange;
      data: {
        addon_public_id: string;
        order_public_id: string;
        init_point: string;
        sandbox_init_point: string;
        charge_usd: number;
        charge_ars: number;
        new_total_usd: number;
      };
    }
  | {
      // Solo pasa cuando lo único que cambió es gratis -- infantes solos (nunca pagan
      // entrada) y/o activar un traslado INCLUIDO que estaba en 0. No hay nada que
      // cobrar, así que no tiene sentido generar un link de pago por $0. Se aplica
      // directo, sin pasar por MP.
      ok: true;
      appliedImmediately: true;
      dateChange: DateChange;
      orderId: number;
      transferActivated: boolean;
      data: { order_public_id: string; new_total_usd: number };
    }
  // orderId/dateChange vienen cuando la fecha ya se había movido y después falló el link.
  | { ok: false; httpStatus: number; error: string; orderId?: number; dateChange?: DateChange };

// Chequeo temprano (con mensaje claro) de la regla de PendingAddonError. La garantía
// real está en createOrderAddon, que lo vuelve a chequear con la orden lockeada.
async function pendingAddonError(orderId: number): Promise<{ ok: false; httpStatus: number; error: string } | null> {
  try {
    await assertNoPendingAddon(orderId);
    return null;
  } catch (err) {
    if (err instanceof PendingAddonError) return { ok: false, httpStatus: err.status, error: err.message };
    throw err;
  }
}

// Ampliar es modificar: rige la misma anticipación que para reducir (antes solo lo frenaba el
// botón de la pantalla), y el recomendador no toca reservas de shows que ya pasaron.
async function changeWindowError(serviceDate: string, sellerId: number | undefined): Promise<{ ok: false; httpStatus: number; error: string } | null> {
  if (sellerId != null && showAlreadyPassed(serviceDate)) return { ok: false, httpStatus: 409, error: SHOW_PASSED_MESSAGE };
  const check = checkOperationWindow(await getModifyWindow(), serviceDate);
  return check.blocked ? { ok: false, httpStatus: 409, error: check.message ?? 'Fuera de la ventana permitida.' } : null;
}

/**
 * Genera un "addon" (agregado) con su propio link de Mercado Pago por la DIFERENCIA de
 * sumar pasajeros a una reserva ya pagada por MP. Reserva el cupo del pax extra. El link
 * es para que lo pague el PASAJERO; al aprobarse, el webhook fusiona el addon en la orden.
 * Puede lanzar AvailabilityError (→ 409) si no hay cupo para el pax extra.
 */
export async function createAddonForOrder(params: {
  orderPublicId: string;
  adults: number;
  children: number;
  infants?: number;
  restrictSellerId?: number;
  newDate?: string | null;
  // Solo si el traslado se activa por primera vez (la orden tenía transfer_qty = 0)
  // -- si ya tenía traslado, se extiende solo, sin pedir nada de esto.
  addTransfer?: boolean;
  transferZone?: 'centro' | 'palermo';
  transferHotel?: string;
  transferRoom?: string;
}): Promise<AddonLinkResult> {
  const { rows } = await pool.query<{
    order_id: number; status: string; payment_method: string;
    exchange_rate_used: number;
    customer_name: string; customer_email: string; customer_phone: string | null;
    item_id: number; option_id: number; service_date: string;
    default_capacity_per_day: number;
    option_name: string; product_slug: string; product_name: string;
    adults: number; children: number; infants: number;
    unit_price_adult_usd: number; unit_price_child_usd: number | null;
    subtotal_usd: number; transfer_qty: number; infant_transfer_usd: number;
    transfer_mode: 'none' | 'optional' | 'included';
    transfer_price_usd: number; transfer_price_usd_palermo: number | null;
    seller_id: number | null; seller_code: string | null;
  }>(
    `SELECT o.id AS order_id, o.status::text AS status, o.payment_method,
            o.exchange_rate_used::float AS exchange_rate_used,
            o.customer_name, o.customer_email, o.customer_phone,
            oi.id AS item_id, oi.option_id,
            to_char(oi.service_date, 'YYYY-MM-DD') AS service_date,
            po.default_capacity_per_day, po.name_es AS option_name,
            p.slug AS product_slug, p.name AS product_name,
            oi.adults, oi.children, oi.infants,
            oi.unit_price_adult_usd::float AS unit_price_adult_usd,
            oi.unit_price_child_usd::float AS unit_price_child_usd,
            oi.subtotal_usd::float AS subtotal_usd, oi.transfer_qty,
            oi.infant_transfer_usd::float AS infant_transfer_usd,
            po.transfer_mode,
            po.transfer_price_usd::float AS transfer_price_usd,
            po.transfer_price_usd_palermo::float AS transfer_price_usd_palermo,
            a.seller_id, s.code AS seller_code
       FROM orders o
       JOIN order_items oi ON oi.order_id = o.id
       JOIN product_options po ON po.id = oi.option_id
       JOIN products p ON p.id = oi.product_id
       LEFT JOIN order_attributions a ON a.order_id = o.id
       LEFT JOIN sellers s ON s.id = a.seller_id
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
  if (row.payment_method !== 'mercadopago') {
    return { ok: false, httpStatus: 400, error: 'Esta vía es solo para reservas pagadas con tarjeta. En efectivo se cobra en el momento.' };
  }
  if (row.status !== 'paid') {
    return { ok: false, httpStatus: 400, error: `Solo se pueden ampliar reservas pagadas. Estado actual: ${row.status}` };
  }
  // La ampliación genera un cobro NUEVO con Mercado Pago: respeta el interruptor global.
  if (!(await isOnlineMethodEnabled('mercadopago'))) {
    return { ok: false, httpStatus: 403, error: 'El cobro con tarjeta está desactivado en este momento. Probá de nuevo más tarde o coordiná el pago de la ampliación con el administrador.' };
  }
  const windowErr = await changeWindowError(row.service_date, params.restrictSellerId);
  if (windowErr) return windowErr;
  const pendingErr = await pendingAddonError(row.order_id);
  if (pendingErr) return pendingErr;

  const addTransfer = Boolean(params.addTransfer) && row.transfer_qty === 0;
  const zone = zoneOfHotel(params.transferHotel) ?? params.transferZone;
  // Precio ACTUAL por pax para la zona elegida -- solo se usa si se activa el
  // traslado recién ahora (si ya existía, se extiende al precio ya congelado).
  const transferPriceUsd = addTransfer
    ? (zone === 'palermo' && row.transfer_price_usd_palermo != null
        ? row.transfer_price_usd_palermo
        : row.transfer_price_usd)
    : 0;

  const snap: OrderIncreaseSnapshot = {
    origAdults: row.adults,
    origChildren: row.children,
    origInfants: row.infants,
    unitPriceAdultUsd: row.unit_price_adult_usd,
    unitPriceChildUsd: row.unit_price_child_usd,
    subtotalUsd: row.subtotal_usd,
    transferQty: row.transfer_qty,
    infantTransferUsd: row.infant_transfer_usd,
    transferMode: row.transfer_mode,
    transferPriceUsd,
    exchangeRateUsed: row.exchange_rate_used,
  };
  const calc = computeOrderIncrease(snap, {
    adults: params.adults, children: params.children, infants: params.infants ?? row.infants, addTransfer,
  });
  if (!calc.ok) return { ok: false, httpStatus: 400, error: calc.error ?? 'No se puede ampliar' };
  if (calc.transferAdded && missingTransferHotel(calc.newTransferQty, params.transferHotel)) {
    return { ok: false, httpStatus: 400, error: TRANSFER_HOTEL_MESSAGE };
  }

  // Infantes solos y/o traslado incluido activado sin costo → no hay nada que
  // cobrar, no tiene sentido generar un link de MP por $0. Se aplica directo.
  if (calc.chargeUsd === 0) {
    const dateChange = await applyFreeWithDate(params, {
      orderId: row.order_id,
      itemId: row.item_id,
      origAdults: row.adults,
      origChildren: row.children,
      origInfants: row.infants,
      origTransferQty: row.transfer_qty,
      newAdults: params.adults,
      newChildren: params.children,
      newInfants: row.infants + calc.extraInfants,
      newTransferQty: calc.newTransferQty,
      newInfantTransferUsd: calc.newInfantTransferUsd,
      newTransferHotel: calc.transferAdded ? (params.transferHotel ?? null) : null,
      newTransferRoom: calc.transferAdded ? (params.transferRoom ?? null) : null,
    });
    return {
      ok: true,
      appliedImmediately: true,
      dateChange,
      orderId: row.order_id,
      transferActivated: calc.transferAdded,
      data: { order_public_id: params.orderPublicId, new_total_usd: calc.newSubtotalUsd },
    };
  }

  // Reserva de cupo + creación del addon pendiente (puede lanzar AvailabilityError → 409).
  const addon = await createOrderAddon({
    orderId: row.order_id,
    optionId: row.option_id,
    serviceDate: row.service_date,
    defaultCapacityPerDay: row.default_capacity_per_day,
    extraAdults: calc.extraAdults,
    extraChildren: calc.extraChildren,
    extraInfants: calc.extraInfants,
    chargeUsd: calc.chargeUsd,
    chargeArs: calc.chargeArs,
    newSubtotalUsd: calc.newSubtotalUsd,
    newTotalArs: calc.newTotalArs,
    exchangeRateUsed: row.exchange_rate_used,
    paymentMethod: 'mercadopago',
    addTransfer: calc.transferAdded,
    transferZone: calc.transferAdded ? (zone ?? null) : null,
    transferHotel: calc.transferAdded ? (params.transferHotel ?? null) : null,
    transferRoom: calc.transferAdded ? (params.transferRoom ?? null) : null,
    transferUnitPriceUsd: calc.transferAdded ? transferPriceUsd : null,
    reschedule: dateRequest(params),
  });

  // Link de MP por la DIFERENCIA (charge_ars). external_reference = public_id del addon,
  // así el webhook lo reconoce y lo aplica a la orden correcta.
  let pref: Awaited<ReturnType<typeof createPreference>>;
  try {
    pref = await createPreference({
      orderPublicId: addon.public_id,
      title: `Ampliación (${calc.extraAdults + calc.extraChildren} pax) — ${row.option_name}`,
      totalArs: calc.chargeArs,
      quantityAdults: Math.max(1, calc.extraAdults),
      quantityChildren: calc.extraChildren,
      customer: {
        name: row.customer_name,
        email: row.customer_email,
        phone: row.customer_phone ?? undefined,
      },
      metadata: {
        order_id: String(row.order_id),
        seller_ref: row.seller_code,
        option_id: row.option_id,
        product_slug: row.product_slug,
        service_date: addon.dateChange?.newDate ?? row.service_date,
      },
      webOrigin: config.WEB_ORIGIN,
      // Sin vencimiento, el link se podía pagar después de que la ampliación caducara y
      // liberara el cupo: el cliente pagaba y el pax nunca se sumaba.
      expiresInMinutes: ADDON_LINK_EXPIRY_HOURS * 60,
    });
    await setAddonPreferenceId(addon.id, pref.id, pref.init_point);
  } catch (err) {
    // Sin link no hay nada que cobrar: se cancela para no dejar la reserva trabada (no se puede
    // volver a modificar con una ampliación pendiente) ni el cupo tomado.
    await cancelAddon(addon.public_id);
    await logPaymentEvent(row.order_id, 'addon_charge_creation_failed', null, { message: (err as Error).message }).catch(() => {});
    return {
      ok: false, httpStatus: 502, orderId: row.order_id, dateChange: addon.dateChange,
      error: `No se pudo generar el link de pago de la ampliación. Probá de nuevo en un momento.${addon.dateChange ? ' La fecha sí quedó cambiada y se avisó al cliente.' : ''}`,
    };
  }

  // La de efectivo ya quedaba anotada al crearse; la de tarjeta recién aparecía en el historial al pagarse.
  await logPaymentEvent(row.order_id, 'addon_link_created', pref.id, {
    addon_id: addon.id, extra_adults: calc.extraAdults, extra_children: calc.extraChildren, extra_infants: calc.extraInfants,
    transfer_added: calc.transferAdded, charge_usd: calc.chargeUsd, actor: 'admin',
  }).catch((e) => console.error('[addons] no se pudo anotar el link de la ampliación', row.order_id, e));

  return {
    ok: true,
    appliedImmediately: false,
    orderId: row.order_id,
    dateChange: addon.dateChange,
    data: {
      addon_public_id: addon.public_id,
      order_public_id: params.orderPublicId,
      init_point: pref.init_point,
      sandbox_init_point: pref.sandbox_init_point,
      charge_usd: calc.chargeUsd,
      charge_ars: calc.chargeArs,
      new_total_usd: calc.newSubtotalUsd,
    },
  };
}

export type CashAddonResult =
  | {
      ok: true;
      appliedImmediately: false;
      dateChange: DateChange;
      // Contexto para notificar al vendedor cuando quien crea la ampliación es el
      // admin (no expuesto en la respuesta HTTP, solo para uso interno del caller).
      sellerId: number | null;
      orderId: number;
      customerName: string;
      optionName: string;
      serviceDate: string;
      extraAdults: number;
      extraChildren: number;
      extraInfants: number;
      newTransferQty: number;
      data: { addon_public_id: string; charge_usd: number; charge_ars: number; new_total_usd: number };
    }
  | {
      // Infantes solos y/o traslado incluido activado sin costo -- no hay nada que
      // cobrar, se aplica directo (sin pasar por el circuito de ampliación pendiente).
      ok: true;
      appliedImmediately: true;
      dateChange: DateChange;
      orderId: number;
      transferActivated: boolean;
      data: { new_total_usd: number };
    }
  | { ok: false; httpStatus: number; error: string };

/**
 * Crea una ampliación en EFECTIVO en estado PENDIENTE de cobro. Reserva el cupo del pax
 * extra (no cobra todavía): el vendedor/admin confirma el cobro después, igual que la
 * reserva original. Puede lanzar AvailabilityError (→ 409) si no hay cupo.
 */
export async function createCashAddonForOrder(params: {
  orderPublicId: string;
  adults: number;
  children: number;
  infants?: number;
  restrictSellerId?: number;
  newDate?: string | null;
  // Solo si el traslado se activa por primera vez (la orden tenía transfer_qty = 0)
  // -- si ya tenía traslado, se extiende solo, sin pedir nada de esto.
  addTransfer?: boolean;
  transferZone?: 'centro' | 'palermo';
  transferHotel?: string;
  transferRoom?: string;
  // Solo los manda el portal de vendedores — el admin panel no los pasa, así que
  // ahí sigue sin guardarse nada (como hasta ahora).
  actor?: 'admin' | 'seller';
  actorMemberId?: number | null;
  actorMemberName?: string | null;
  // Queda anotado: si no se le avisó que debía pagar, tampoco se le avisa si se anula.
  notifyCustomer?: boolean;
}): Promise<CashAddonResult> {
  const { rows } = await pool.query<{
    order_id: number; status: string; payment_method: string; exchange_rate_used: number;
    item_id: number; option_id: number; service_date: string; default_capacity_per_day: number;
    adults: number; children: number; infants: number;
    unit_price_adult_usd: number; unit_price_child_usd: number | null;
    subtotal_usd: number; transfer_qty: number; infant_transfer_usd: number;
    transfer_mode: 'none' | 'optional' | 'included';
    transfer_price_usd: number; transfer_price_usd_palermo: number | null;
    net_price_currency: string | null; net_transfer_price_usd: string | null; net_transfer_price_usd_palermo: string | null;
    net_transfer_price_ars: string | null; net_transfer_price_ars_palermo: string | null;
    seller_id: number | null; net_settled_at: string | null;
    customer_name: string; option_name: string;
  }>(
    `SELECT o.id AS order_id, o.status::text AS status, o.payment_method,
            o.exchange_rate_used::float AS exchange_rate_used, o.customer_name,
            oi.id AS item_id, oi.option_id,
            to_char(oi.service_date, 'YYYY-MM-DD') AS service_date,
            oi.option_name_snapshot AS option_name,
            po.default_capacity_per_day,
            oi.adults, oi.children, oi.infants,
            oi.unit_price_adult_usd::float AS unit_price_adult_usd,
            oi.unit_price_child_usd::float AS unit_price_child_usd,
            oi.subtotal_usd::float AS subtotal_usd, oi.transfer_qty,
            oi.infant_transfer_usd::float AS infant_transfer_usd,
            po.transfer_mode,
            po.transfer_price_usd::float AS transfer_price_usd,
            po.transfer_price_usd_palermo::float AS transfer_price_usd_palermo,
            po.net_price_currency, po.net_transfer_price_usd, po.net_transfer_price_usd_palermo,
            po.net_transfer_price_ars, po.net_transfer_price_ars_palermo,
            a.seller_id, a.net_settled_at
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
  if (row.payment_method !== 'cash') {
    return { ok: false, httpStatus: 400, error: 'Esta vía es solo para reservas en efectivo.' };
  }
  if (row.status !== 'paid' && row.status !== 'pending') {
    return { ok: false, httpStatus: 400, error: `No se puede ampliar una reserva en estado ${row.status}` };
  }
  // Una vez rendida al operador, la orden queda bloqueada para ampliar (igual que reduce-cash).
  if (row.net_settled_at) {
    return { ok: false, httpStatus: 409, error: 'Esta orden ya fue rendida al operador. No se puede modificar una vez liquidada.' };
  }
  const windowErr = await changeWindowError(row.service_date, params.restrictSellerId);
  if (windowErr) return windowErr;
  const pendingErr = await pendingAddonError(row.order_id);
  if (pendingErr) return pendingErr;

  const addTransfer = Boolean(params.addTransfer) && row.transfer_qty === 0;
  const zone = zoneOfHotel(params.transferHotel) ?? params.transferZone;
  const transferPriceUsd = addTransfer
    ? (zone === 'palermo' && row.transfer_price_usd_palermo != null
        ? row.transfer_price_usd_palermo
        : row.transfer_price_usd)
    : 0;

  const snap: OrderIncreaseSnapshot = {
    origAdults: row.adults,
    origChildren: row.children,
    origInfants: row.infants,
    unitPriceAdultUsd: row.unit_price_adult_usd,
    unitPriceChildUsd: row.unit_price_child_usd,
    subtotalUsd: row.subtotal_usd,
    transferQty: row.transfer_qty,
    infantTransferUsd: row.infant_transfer_usd,
    transferMode: row.transfer_mode,
    transferPriceUsd,
    exchangeRateUsed: row.exchange_rate_used,
  };
  const calc = computeOrderIncrease(snap, {
    adults: params.adults, children: params.children, infants: params.infants ?? row.infants, addTransfer,
  });
  if (!calc.ok) return { ok: false, httpStatus: 400, error: calc.error ?? 'No se puede ampliar' };
  if (calc.transferAdded && missingTransferHotel(calc.newTransferQty, params.transferHotel)) {
    return { ok: false, httpStatus: 400, error: TRANSFER_HOTEL_MESSAGE };
  }

  // Infantes solos y/o traslado incluido activado sin costo → no hay nada que
  // cobrar en efectivo, no tiene sentido crear una ampliación pendiente para $0.
  // Se aplica directo.
  if (calc.chargeUsd === 0) {
    const dateChange = await applyFreeWithDate(params, {
      orderId: row.order_id,
      itemId: row.item_id,
      origAdults: row.adults,
      origChildren: row.children,
      origInfants: row.infants,
      origTransferQty: row.transfer_qty,
      newAdults: params.adults,
      newChildren: params.children,
      newInfants: row.infants + calc.extraInfants,
      newTransferQty: calc.newTransferQty,
      newInfantTransferUsd: calc.newInfantTransferUsd,
      newTransferHotel: calc.transferAdded ? (params.transferHotel ?? null) : null,
      newTransferRoom: calc.transferAdded ? (params.transferRoom ?? null) : null,
    });
    return {
      ok: true,
      appliedImmediately: true,
      dateChange,
      orderId: row.order_id,
      transferActivated: calc.transferAdded,
      data: { new_total_usd: calc.newSubtotalUsd },
    };
  }

  const addon = await createOrderAddon({
    orderId: row.order_id,
    optionId: row.option_id,
    serviceDate: row.service_date,
    defaultCapacityPerDay: row.default_capacity_per_day,
    extraAdults: calc.extraAdults,
    extraChildren: calc.extraChildren,
    extraInfants: calc.extraInfants,
    chargeUsd: calc.chargeUsd,
    chargeArs: calc.chargeArs,
    newSubtotalUsd: calc.newSubtotalUsd,
    newTotalArs: calc.newTotalArs,
    exchangeRateUsed: row.exchange_rate_used,
    paymentMethod: 'cash',
    addTransfer: calc.transferAdded,
    transferZone: calc.transferAdded ? (zone ?? null) : null,
    transferHotel: calc.transferAdded ? (params.transferHotel ?? null) : null,
    transferRoom: calc.transferAdded ? (params.transferRoom ?? null) : null,
    transferUnitPriceUsd: calc.transferAdded ? transferPriceUsd : null,
    // El neto del traslado que se activa se congela ahora, con el dólar de la orden.
    netTransferUnitUsd: calc.transferAdded
      ? netTransferUnitUsd(
          { ...row, price_adult_usd: row.unit_price_adult_usd, price_child_usd: row.unit_price_child_usd },
          zone === 'palermo', row.exchange_rate_used,
        )
      : null,
    reschedule: dateRequest(params),
  });

  await logPaymentEvent(row.order_id, 'addon_cash_created', null, {
    addon_id: addon.id, extra_adults: calc.extraAdults, extra_children: calc.extraChildren, extra_infants: calc.extraInfants,
    transfer_added: calc.transferAdded,
    charge_usd: calc.chargeUsd,
    notify_customer: params.notifyCustomer ?? true,
    ...(params.actor ? { actor: params.actor } : {}),
    ...(params.actorMemberId != null ? { seller_member_id: params.actorMemberId, seller_member_name: params.actorMemberName } : {}),
  });

  return {
    ok: true,
    appliedImmediately: false,
    sellerId: row.seller_id,
    orderId: row.order_id,
    customerName: row.customer_name,
    optionName: row.option_name,
    serviceDate: addon.dateChange?.newDate ?? row.service_date,
    dateChange: addon.dateChange,
    extraAdults: calc.extraAdults,
    extraChildren: calc.extraChildren,
    extraInfants: calc.extraInfants,
    newTransferQty: calc.newTransferQty,
    data: {
      addon_public_id: addon.public_id,
      charge_usd: calc.chargeUsd,
      charge_ars: calc.chargeArs,
      new_total_usd: calc.newSubtotalUsd,
    },
  };
}
