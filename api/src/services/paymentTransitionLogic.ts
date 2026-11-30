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
  | 'pago_aprobado_sobre_orden_cerrada'; // pagó una orden cancelada/reintegrada/caducada → revisar

export function decidePaymentUpdate(
  current: { status: OrderStatus; paymentId: string | null },
  incoming: { status: GatewayStatus; paymentId: string | null },
): PaymentDecision {
  const samePayment = current.paymentId == null || incoming.paymentId == null || current.paymentId === incoming.paymentId;

  switch (current.status) {
    case 'pending':
    case 'failed':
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
