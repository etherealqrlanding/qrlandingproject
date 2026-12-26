// Qué hacer con una orden cuando llega un evento de pago (webhook o sync) — lógica pura, sin DB.
//
// Por qué existe: en Mercado Pago cada INTENTO de pago es un pago distinto (su propio id) y todos
// apuntan a la misma orden (external_reference). Antes, cualquier evento pisaba el estado y el
// mp_payment_id de la orden, así que:
//   - un intento RECHAZADO que llegaba tarde (o reintentado por MP) pasaba una orden pagada a 'failed';
//   - un cupón de Rapipago/Pago Fácil que vencía días después la pasaba a 'cancelled';
//   - un SEGUNDO pago aprobado (doble cobro) pisaba el id del primero sin que nadie se enterara.
// Regla central: una orden pagada solo cambia por eventos de SU MISMO pago (reintegro o contracargo).
// Lo mismo aplica a PIX (el "paymentId" es el uuid de la orden de Nautt).

export type OrderStatus = 'pending' | 'paid' | 'failed' | 'cancelled' | 'refunded' | 'expired';
export type GatewayStatus = 'pending' | 'paid' | 'failed' | 'cancelled' | 'refunded';

export type PaymentDecision =
  | { action: 'apply'; status: GatewayStatus; setPaymentId: boolean }
  // Se ignora y queda registrado. `alert` = requiere que el admin intervenga (el cliente pagó).
  | { action: 'ignore'; reason: IgnoreReason; alert: boolean };

export type IgnoreReason =
  | 'otro_pago_sobre_orden_pagada' // otro intento (rechazado/pendiente/cancelado) sobre una orden ya pagada
  | 'pago_duplicado' // un SEGUNDO pago aprobado sobre una orden ya pagada → doble cobro
  | 'sin_cambio_en_orden_pagada' // el mismo pago reporta pending/failed (p. ej. in_mediation) → sigue pagada
  | 'estado_terminal' // orden cancelada/reintegrada/caducada: no se reabre sola
  | 'intento_rechazado_link_vigente' // rechazo en un link de tarjeta que se puede volver a intentar
  | 'pago_aprobado_sobre_orden_cerrada' // pagó una orden cancelada/reintegrada/caducada → revisar
  | 'pago_aprobado_sobre_fallida_sin_cupo' // pagó una fallida cuyo lugar ya se vendió → devolver o reubicar
  | 'devolucion_propia'; // el pago original ya lo devolvimos nosotros (reducciones): la reserva sigue por sus ampliaciones

export function decidePaymentUpdate(
  // linkRetryable: orden con link de tarjeta (portal/panel), donde un intento rechazado no es final.
  // noSeat: orden fallida (no ocupa cupo) cuya fecha ya no tiene lugar.
  // originalReturned: el pago original ya se devolvió entero desde el panel (ver originalPaymentReturned).
  current: { status: OrderStatus; paymentId: string | null; linkRetryable?: boolean; noSeat?: boolean; originalReturned?: boolean },
  incoming: { status: GatewayStatus; paymentId: string | null },
): PaymentDecision {
  const samePayment = current.paymentId == null || incoming.paymentId == null || current.paymentId === incoming.paymentId;

  switch (current.status) {
    case 'pending':
    case 'failed':
      // El link sigue sirviendo y el cliente puede reintentar. Antes la orden pasaba a 'failed',
      // soltaba el cupo y, si el reintento se aprobaba, quedaba pagada sin volver a mirarlo.
      // Tampoco se guarda el id del intento rechazado.
      if (current.status === 'pending' && current.linkRetryable && (incoming.status === 'failed' || incoming.status === 'cancelled')) {
        return { action: 'ignore', reason: 'intento_rechazado_link_vigente', alert: false };
      }
      // Una fallida soltó su cupo: si mientras tanto se vendió, el pago tardío no la reabre (antes sobrevendía sin avisar).
      if (current.status === 'failed' && current.noSeat && incoming.status === 'paid') {
        return { action: 'ignore', reason: 'pago_aprobado_sobre_fallida_sin_cupo', alert: true };
      }
      // Todavía no hay un pago confirmado: el evento manda (un rechazo seguido de un aprobado, un
      // cupón pendiente, etc.). Solo se guarda el id si este evento es del pago que la confirma o
      // si todavía no había ninguno, para no perder la referencia a un pago aprobado.
      return {
        action: 'apply',
        status: incoming.status,
        setPaymentId: incoming.status === 'paid' || current.paymentId == null,
      };

    case 'paid':
      if (!samePayment) {
        return incoming.status === 'paid'
          ? { action: 'ignore', reason: 'pago_duplicado', alert: true }
          : { action: 'ignore', reason: 'otro_pago_sobre_orden_pagada', alert: false };
      }
      // Orden marcada pagada a mano (sin id) y llega el pago real: se guarda el id para poder
      // reintegrarlo después; el estado no cambia (ya está pagada).
      if (current.paymentId == null && incoming.status === 'paid' && incoming.paymentId != null) {
        return { action: 'apply', status: 'paid', setPaymentId: true };
      }
      // Las reducciones devolvieron todo el pago original y la reserva sigue pagada por sus ampliaciones: el aviso de MP
      // es el eco de nuestra devolución. Antes anulaba una reserva vigente.
      if (current.originalReturned && incoming.status === 'refunded') {
        return { action: 'ignore', reason: 'devolucion_propia', alert: false };
      }
      // Mismo pago: solo un reintegro o contracargo real cambia una orden pagada.
      if (incoming.status === 'refunded' || incoming.status === 'cancelled') {
        return { action: 'apply', status: incoming.status, setPaymentId: false };
      }
      return { action: 'ignore', reason: 'sin_cambio_en_orden_pagada', alert: false };

    case 'cancelled':
    case 'refunded':
    case 'expired':
      // Un reintegro/cancelación del MISMO pago sobre una orden ya cerrada no cambia nada útil; un
      // pago aprobado (de cualquier intento) significa que el cliente pagó algo que no tiene reserva.
      if (incoming.status === 'paid') {
        return { action: 'ignore', reason: 'pago_aprobado_sobre_orden_cerrada', alert: true };
      }
      if (current.status !== 'expired' && samePayment && (incoming.status === 'refunded' || incoming.status === 'cancelled')) {
        return { action: 'apply', status: incoming.status, setPaymentId: false };
      }
      return { action: 'ignore', reason: 'estado_terminal', alert: false };
  }
}

/**
 * Hora en que el cliente pagó según el proveedor, solo si es creíble (después de crear la reserva
 * y no en el futuro). Ante la duda, null: se usa la hora de confirmación, que alerta de más.
 */
export function plausiblePaidAt(raw: string | Date | null | undefined, createdAt: Date, now: Date = new Date()): Date | null {
  if (!raw) return null;
  const d = new Date(raw);
  const margin = 5 * 60_000;
  if (Number.isNaN(d.getTime()) || d.getTime() < createdAt.getTime() - margin || d.getTime() > now.getTime() + margin) return null;
  return d;
}
