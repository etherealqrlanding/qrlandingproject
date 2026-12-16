// Borrado definitivo de una orden (solo admin). Se pidió el 2026-12-16 para limpiar las órdenes de prueba de los
// primeros clientes: sin esto no se podía borrar ni un recomendador que tuviera una venta de prueba. Es irreversible,
// así que acá vive la regla pura (sin base) de cuándo se deja y qué hay que confirmar antes.
export interface OrderDeleteInput {
  status: string;
  paymentMethod: string;
  /** Alguna ampliación pagada por link (dinero online que no está en el pago original). */
  hasPaidOnlineAddon: boolean;
  netSettledAt: string | null;
  paidToSellerAt: string | null;
  withoutRefund: boolean;
  confirmSettled: boolean;
  note: string;
}

export type OrderDeleteVerdict =
  | { ok: true; paidOnline: boolean; settled: 'cash' | 'online' | null }
  | { ok: false; status: 400 | 409; code?: 'REFUND_REQUIRED' | 'SETTLED_CONFIRM_REQUIRED'; error: string };

export function planOrderDeletion(i: OrderDeleteInput): OrderDeleteVerdict {
  if (i.note.trim().length < 5) {
    return { ok: false, status: 400, error: 'Anotá el motivo del borrado (al menos 5 letras): queda en el historial del sistema.' };
  }
  // Dinero real online que el cliente todavía no recuperó: se reintegra primero. Solo se salta si el admin confirma
  // que ya se devolvió por fuera (o que nunca hubo cobro real).
  const paidOnline = i.paymentMethod !== 'cash' && (i.status === 'paid' || (i.hasPaidOnlineAddon && i.status !== 'refunded'));
  if (paidOnline && !i.withoutRefund) {
    return {
      ok: false, status: 409, code: 'REFUND_REQUIRED',
      error: i.paymentMethod === 'pix'
        ? 'Esta reserva se pagó por PIX. Antes de borrarla, devolvé el dinero desde el panel de Nautt.'
        : 'Esta reserva tiene un pago con tarjeta. Antes de borrarla usá "Reintegrar" así el cliente recupera su dinero (o confirmá que ya se devolvió por fuera).',
    };
  }
  const settled: 'cash' | 'online' | null = i.netSettledAt ? 'cash' : i.paidToSellerAt ? 'online' : null;
  if (settled && !i.confirmSettled) {
    return {
      ok: false, status: 409, code: 'SETTLED_CONFIRM_REQUIRED',
      error: settled === 'cash'
        ? 'El neto de esta venta ya fue rendido. Si la borrás, ese dinero ya no figura en ninguna liquidación: hay que ajustarlo a mano con el recomendador.'
        : 'La comisión de esta venta ya se le pagó al recomendador. Si la borrás, ya no figura en ninguna liquidación: hay que descontarla a mano.',
    };
  }
  return { ok: true, paidOnline, settled };
}
