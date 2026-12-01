import { pool } from '../db.js';
import { logPaymentEvent } from '../repos/orders.js';
import { ORDER_LINK_EXPIRY_HOURS, CASH_ORDER_EXPIRY_HOURS } from './paymentWindows.js';
import { createOrderExpiredNotification } from '../repos/notifications.js';
import { sendCashOrderExpiredNotifications } from './email.js';
import { syncOrderWithMp, syncOrderWithNautt, syncAddonWithMp, syncLivePaywayLinks } from '../routes/checkout.js';
import { listStalePendingAddons, expireAddon, expireStaleCashAddons, cancelPendingAddonsForOrder, ADDON_LINK_EXPIRY_HOURS } from '../repos/addons.js';
import { announceAddonClosed } from './addonClosed.js';

const EXPIRY_HOURS = CASH_ORDER_EXPIRY_HOURS;
// MP: abandonos de checkout. Se caducan antes que el efectivo porque el link de pago
// ya venció y la orden pendiente estaría reteniendo cupos sin un pago real detrás.
const MP_EXPIRY_HOURS = ORDER_LINK_EXPIRY_HOURS;
// PIX (Nautt): el "copia e cola" vive ~30 min (verificado en vivo, puede cambiar del
// lado de Nautt). Damos 1 hora de gracia (por si el pasajero tarda o regenera el QR)
// antes de liberar el cupo del abandono. Esto solo aplica a PIX creado por el portal
// del vendedor o la carga manual del admin (createPendingOrder) — el checkout público
// usa el mecanismo de holds (ver services/expireHolds.ts), no este.
const PIX_EXPIRY_HOURS = 1;
// Addons (ampliaciones con link de MP): mismo criterio que las órdenes MP. Es la misma
// vigencia que se le pone al link (orderAddon.ts), así no se cobra uno ya caducado.
const ADDON_EXPIRY_HOURS = ADDON_LINK_EXPIRY_HOURS;
// Ampliaciones en efectivo no cobradas: mismo criterio que las reservas en efectivo.
const CASH_ADDON_EXPIRY_HOURS = CASH_ORDER_EXPIRY_HOURS;
const SWEEP_INTERVAL_MS = 15 * 60_000; // cada 15 minutos

// Una orden caducada ya no existe como reserva: sus ampliaciones sin cobrar no pueden seguir
// reteniendo cupo (ni cobrarse después). Antes quedaban 'pending' hasta su propio vencimiento.
async function releasePendingAddons(orderId: number): Promise<void> {
  await cancelPendingAddonsForOrder(orderId).catch((e) =>
    console.error('[expire] cancelPendingAddonsForOrder failed for order', orderId, e),
  );
}

async function expireOrder(id: number, reason: string): Promise<void> {
  const { rowCount } = await pool.query(
    `UPDATE orders SET status = 'expired', updated_at = NOW() WHERE id = $1 AND status = 'pending'`,
    [id],
  );
  // Si en el medio se pagó o se canceló por otra vía, no se caducó: no hay nada que avisar.
  if (!rowCount) return;
  await releasePendingAddons(id);
  await logPaymentEvent(id, 'order_expired_auto', null, { reason }).catch((e) =>
    console.error('[expire] logPaymentEvent failed for order', id, e),
  );
  await createOrderExpiredNotification(id).catch((e) =>
    console.error('[expire] notification failed for order', id, e),
  );
}

/**
 * Caduca las reservas en EFECTIVO que quedaron en 'pending' y no se marcaron como
 * cobradas dentro de las 24 hs de creadas. Pasan a estado 'expired' ("Caducada").
 * Solo aplica a efectivo (vendedores permanentes); las de Mercado Pago se manejan aparte.
 * Devuelve la cantidad de órdenes caducadas.
 */
export async function expireStaleCashOrders(): Promise<number> {
  const { rows } = await pool.query<{ id: number }>(
    `UPDATE orders
        SET status = 'expired', updated_at = NOW()
      WHERE payment_method = 'cash'
        AND status = 'pending'
        AND created_at < NOW() - make_interval(hours => $1)
        -- Una reserva que el admin reactivó (pasó a Pendiente) tiene otras 24 h desde ese momento:
        -- antes se volvía a caducar en el siguiente barrido porque se medía desde que se creó.
        AND NOT EXISTS (
          SELECT 1 FROM payment_events pe
           WHERE pe.order_id = orders.id AND pe.event_type = 'admin_status_change'
             AND pe.payload->>'status' = 'pending'
             AND pe.created_at > NOW() - make_interval(hours => $1)
        )
      RETURNING id`,
    [EXPIRY_HOURS],
  );

  for (const { id } of rows) {
    await releasePendingAddons(id);
    await logPaymentEvent(id, 'order_expired_auto', null, {
      reason: `Reserva en efectivo no cobrada dentro de las ${EXPIRY_HOURS} hs`,
    }).catch((e) => console.error('[expire] logPaymentEvent failed for order', id, e));
    await createOrderExpiredNotification(id).catch((e) =>
      console.error('[expire] notification failed for order', id, e),
    );
    // Cliente, recomendador y admin se enteran por mail (antes solo había un aviso en el portal).
    await sendCashOrderExpiredNotifications(id).catch((e) =>
      console.error('[expire] email failed for order', id, e),
    );
  }

  if (rows.length > 0) {
    console.log(`[expire] ${rows.length} orden(es) en efectivo caducada(s) por inactividad.`);
  }
  return rows.length;
}

/**
 * Caduca reservas de Mercado Pago abandonadas: 'pending' con más de MP_EXPIRY_HOURS de
 * antigüedad. Antes de caducar consulta MP por la referencia: si hay un pago aprobado lo
 * aplica y si hay uno todavía en revisión no la toca; solo caduca las que MP no conoce o
 * donde todos los intentos fueron rechazados.
 * Así se liberan los cupos retenidos por abandonos sin arriesgar pagos legítimos en curso.
 */
export async function expireStaleMpOrders(): Promise<number> {
  const { rows } = await pool.query<{ id: number; public_id: string }>(
    `SELECT id, public_id
       FROM orders
      WHERE payment_method = 'mercadopago'
        AND status = 'pending'
        AND created_at < NOW() - make_interval(hours => $1)`,
    [MP_EXPIRY_HOURS],
  );

  let expired = 0;
  for (const { id, public_id } of rows) {
    try {
      // syncOrderWithMp consulta MP y, si hay pago, actualiza la orden a su estado real.
      const result = await syncOrderWithMp(public_id);
      const { rows: fresh } = await pool.query<{ status: string }>(
        `SELECT status::text AS status FROM orders WHERE id = $1`,
        [id],
      );
      // Sin ningún intento, o solo rechazados → abandono real, se libera el cupo. Con un pago
      // todavía en revisión se retiene: puede aprobarse.
      if (fresh[0]?.status === 'pending' && !result.inProgress) {
        await expireOrder(id, `Checkout de Mercado Pago abandonado (>${MP_EXPIRY_HOURS} hs sin pago)`);
        expired += 1;
      }
    } catch (e) {
      // Ante un fallo consultando MP, NO caducamos: preferimos retener el cupo un ciclo más
      // antes que caducar una orden que quizá sí tenga un pago aprobado.
      console.error('[expire] sync MP falló para orden', id, e);
    }
  }

  if (expired > 0) {
    console.log(`[expire] ${expired} orden(es) de Mercado Pago caducada(s) por abandono.`);
  }
  return expired;
}

/**
 * Caduca reservas de PIX abandonadas: 'pending', con el último QR vencido y más de
 * PIX_EXPIRY_HOURS de antigüedad. Antes de caducar, re-consulta Nautt por el uuid de
 * la orden: si el PIX se pagó, syncOrderWithNautt la confirma; solo caduca las que siguen
 * 'pending' después de sincronizar. Libera cupos de abandonos sin arriesgar pagos legítimos.
 */
export async function expireStalePixOrders(): Promise<number> {
  const { rows } = await pool.query<{ id: number; public_id: string }>(
    `SELECT id, public_id
       FROM orders
      WHERE payment_method = 'pix'
        AND status = 'pending'
        AND (pix_expires_at IS NULL OR pix_expires_at < NOW())
        AND created_at < NOW() - make_interval(hours => $1)`,
    [PIX_EXPIRY_HOURS],
  );

  let expired = 0;
  for (const { id, public_id } of rows) {
    try {
      await syncOrderWithNautt(public_id);
      const { rows: fresh } = await pool.query<{ status: string }>(
        `SELECT status::text AS status FROM orders WHERE id = $1`,
        [id],
      );
      if (fresh[0]?.status === 'pending') {
        await expireOrder(id, `Checkout de PIX abandonado (>${PIX_EXPIRY_HOURS} h sin pago)`);
        expired += 1;
      }
    } catch (e) {
      // Ante un fallo consultando Nautt, NO caducamos: retenemos el cupo un ciclo más.
      console.error('[expire] sync PIX falló para orden', id, e);
    }
  }

  if (expired > 0) {
    console.log(`[expire] ${expired} orden(es) de PIX caducada(s) por abandono.`);
  }
  return expired;
}

/**
 * Caduca las ampliaciones (addons) con link de MP no pagadas: libera el cupo que reservaban.
 * Igual que las órdenes MP, antes de caducar consulta MP (vía syncAddonWithMp): si hay un
 * pago aprobado lo aplica; solo caduca las que MP no conoce.
 */
export async function expireStaleMpAddons(): Promise<number> {
  const stale = await listStalePendingAddons(ADDON_EXPIRY_HOURS);
  let expired = 0;
  for (const { id, public_id, order_id } of stale) {
    try {
      const result = await syncAddonWithMp(public_id);
      if (result.status !== 'paid' && !result.hasPayment) {
        await expireAddon(id);
        await logPaymentEvent(order_id, 'addon_expired_auto', null, {
          reason: `Ampliación con link de MP no pagada (>${ADDON_EXPIRY_HOURS} hs)`,
        }).catch(() => {});
        await announceAddonClosed({ id }, 'auto').catch((e) => console.error('[addons] aviso de caducidad falló', e));
        expired += 1;
      }
    } catch (e) {
      console.error('[expire] sync addon falló para', id, e);
    }
  }
  if (expired > 0) {
    console.log(`[expire] ${expired} ampliación(es) de MP caducada(s) por abandono.`);
  }
  return expired;
}

/** Caduca las ampliaciones en efectivo no cobradas (>24h) y libera su cupo reservado. */
export async function expireStaleCashAddonsJob(): Promise<number> {
  const expired = await expireStaleCashAddons(CASH_ADDON_EXPIRY_HOURS);
  for (const { id, order_id } of expired) {
    await logPaymentEvent(order_id, 'addon_expired_auto', null, {
      reason: `Ampliación en efectivo no cobrada dentro de las ${CASH_ADDON_EXPIRY_HOURS} hs`, addon_id: id,
    }).catch(() => {});
    await announceAddonClosed({ id }, 'auto').catch((e) => console.error('[addons] aviso de caducidad falló', e));
  }
  if (expired.length > 0) {
    console.log(`[expire] ${expired.length} ampliación(es) en efectivo caducada(s).`);
  }
  return expired.length;
}

async function runSweep(): Promise<void> {
  // Primero Payway: confirma lo pagado antes de que algún barrido lo dé por abandonado.
  await syncLivePaywayLinks().catch((e) => console.error('[expire] sweep Payway falló:', e));
  await expireStaleCashOrders().catch((e) => console.error('[expire] sweep efectivo falló:', e));
  await expireStaleMpOrders().catch((e) => console.error('[expire] sweep MP falló:', e));
  await expireStalePixOrders().catch((e) => console.error('[expire] sweep PIX falló:', e));
  await expireStaleMpAddons().catch((e) => console.error('[expire] sweep addons MP falló:', e));
  await expireStaleCashAddonsJob().catch((e) => console.error('[expire] sweep addons efectivo falló:', e));
}

/** Arranca el barrido periódico de caducidad (más un barrido inicial al iniciar). */
export function startExpiryJob(): void {
  runSweep().catch((e) => console.error('[expire] sweep inicial falló:', e));
  setInterval(() => {
    runSweep().catch((e) => console.error('[expire] sweep falló:', e));
  }, SWEEP_INTERVAL_MS);
}
