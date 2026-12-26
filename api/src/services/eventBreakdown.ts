// Agrega a los eventos de una orden el desglose de lo cobrado o devuelto en cada modificación y el de la compra
// original (ver eventBreakdownLogic.ts). Lee precios congelados de la orden y los datos de cada ampliación: no escribe nada.
import { pool } from '../db.js';
import {
  addonBreakdown, originalBreakdown, readComposition, reductionBreakdown,
  type Composition, type EventBreakdown,
} from './eventBreakdownLogic.js';

const ADDON_EVENTS = new Set(['addon_cash_created', 'addon_link_created', 'addon_cash_collected', 'addon_paid']);
// Los que de verdad cambian la composición de la reserva (los guardan con su "antes" y su "después").
const CHANGING_EVENTS = new Set(['addon_cash_collected', 'addon_paid', 'order_modified', 'order_increased_free']);
// El primer paso de la orden: ahí se muestra qué incluía la compra original.
const CREATION_EVENTS = new Set([
  'cash_order_created', 'cash_order_created_by_seller', 'cash_order_created_by_admin',
  'preference_created', 'preference_created_by_seller', 'preference_created_by_admin', 'order_paid',
]);

type EventRow = { id?: number; event_type: string; payload?: Record<string, unknown> | null };

export async function attachBreakdowns<T extends EventRow>(orderId: number, events: T[]): Promise<T[]> {
  if (events.length === 0) return events;

  const { rows: items } = await pool.query<{
    adult: number; child: number | null; adults: number; children: number; infants: number; transfer_qty: number;
    infant_transfer_usd: number; subtotal_usd: number; rate: number | null;
  }>(
    `SELECT oi.unit_price_adult_usd::float AS adult, oi.unit_price_child_usd::float AS child,
            oi.adults, oi.children, oi.infants, oi.transfer_qty,
            oi.infant_transfer_usd::float AS infant_transfer_usd, oi.subtotal_usd::float AS subtotal_usd,
            o.exchange_rate_used::float AS rate
       FROM order_items oi JOIN orders o ON o.id = oi.order_id
      WHERE oi.order_id = $1 ORDER BY oi.id LIMIT 1`,
    [orderId],
  );
  const it = items[0];
  if (!it) return events;
  const prices = { adultUsd: it.adult, childUsd: it.child };

  const addons = new Map<number, {
    extra_adults: number; extra_children: number; extra_infants: number; add_transfer: boolean;
    charge_usd: number; charge_ars: number; transfer_unit_price_usd: number | null;
  }>();
  if (events.some((e) => ADDON_EVENTS.has(e.event_type))) {
    const { rows } = await pool.query(
      `SELECT id, extra_adults, extra_children, extra_infants, add_transfer,
              charge_usd::float AS charge_usd, charge_ars::float AS charge_ars,
              transfer_unit_price_usd::float AS transfer_unit_price_usd
         FROM order_addons WHERE order_id = $1`,
      [orderId],
    );
    for (const r of rows) addons.set(r.id, r);
  }

  // Compra original: si la reserva nunca cambió, es la actual; si cambió, es el "antes" del primer cambio (solo lo
  // guardan los eventos nuevos: en una reserva modificada antes de este cambio no se puede saber con certeza).
  const ordered = [...events].sort((a, b) => (a.id ?? 0) - (b.id ?? 0));
  const firstChange = ordered.find((e) => CHANGING_EVENTS.has(e.event_type));
  const current: Composition = {
    adults: it.adults, children: it.children, infants: it.infants, transfer_qty: it.transfer_qty,
    infant_transfer_usd: it.infant_transfer_usd, subtotal_usd: it.subtotal_usd,
  };
  const original = firstChange ? readComposition(firstChange.payload?.before) : current;
  const creation = ordered.find((e) => CREATION_EVENTS.has(e.event_type));

  return events.map((e) => {
    const p = e.payload ?? null;
    let breakdown: EventBreakdown | null = null;
    if (e === creation && original) {
      breakdown = originalBreakdown(original, prices, it.rate);
    } else if (p && ADDON_EVENTS.has(e.event_type)) {
      const a = addons.get(Number(p.addon_id));
      if (a) {
        breakdown = addonBreakdown({
          extraAdults: a.extra_adults, extraChildren: a.extra_children, extraInfants: a.extra_infants,
          addTransfer: a.add_transfer, chargeUsd: a.charge_usd, chargeArs: a.charge_ars,
          transferUnitPriceUsd: a.transfer_unit_price_usd,
        }, prices, { before: readComposition(p.before), after: readComposition(p.after) });
      }
    } else if (p && e.event_type === 'order_modified' && p.refund_usd != null && p.orig_adults != null) {
      breakdown = reductionBreakdown({
        origAdults: Number(p.orig_adults), origChildren: Number(p.orig_children ?? 0), origInfants: Number(p.orig_infants ?? 0),
        newAdults: Number(p.new_adults ?? p.orig_adults), newChildren: Number(p.new_children ?? p.orig_children ?? 0),
        newInfants: Number(p.new_infants ?? p.orig_infants ?? 0),
        newTransferQty: p.new_transfer_qty == null ? null : Number(p.new_transfer_qty),
        refundUsd: Number(p.refund_usd), refundArs: p.refund_ars == null ? null : Number(p.refund_ars),
      }, prices, { before: readComposition(p.before), after: readComposition(p.after) });
    }
    return breakdown ? { ...e, payload: { ...(p ?? {}), breakdown } } : e;
  });
}
