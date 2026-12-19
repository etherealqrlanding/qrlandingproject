// Desglose de lo que se cobró (ampliación) o se devolvió (reducción) en una modificación, para el histórico de la
// orden. Es lógica pura: arma las líneas a partir de lo que ya está guardado (cantidades, precios congelados de la
// orden y el monto de la operación), sin recalcular ni tocar nada. Así sirve también para los eventos de antes, que
// solo guardaron cantidades y total.
//
// Regla: entradas = cantidad × precio congelado de la orden; todo lo que sobra del monto es TRASLADO (incluye el de
// los infantes, que paga traslado pero no entrada). Las líneas suman exactamente el monto de la operación.

const round2 = (n: number): number => Math.round(n * 100) / 100;

export type BreakdownKey = 'adults' | 'children' | 'infants' | 'transfer';

export interface BreakdownLine {
  key: BreakdownKey;
  qty: number | null;       // null = no se sabe con certeza (traslado en eventos viejos)
  unit_usd: number | null;
  total_usd: number;
  /** Aclaración corta: "todo el grupo", "traslado dado de baja"… */
  note?: string;
}

/** Cómo está compuesta una reserva en un momento dado (lo que se guarda como `before` / `after` en cada modificación). */
export interface Composition {
  adults: number; children: number; infants: number;
  transfer_qty: number;          // pasajeros (adultos + menores) con traslado
  infant_transfer_usd: number;   // lo cobrado por el traslado de los infantes
  subtotal_usd: number;          // composición en USD (no es lo cobrado si hubo un reintegro parcial manual)
}

export interface EventBreakdown {
  /** original = la compra tal como se hizo; charge = lo que se cobró en una ampliación; refund = lo que se quitó. */
  kind: 'original' | 'charge' | 'refund';
  lines: BreakdownLine[];
  total_usd: number;
  total_ars: number | null;
  /** Cómo quedó la reserva después de este movimiento (solo en eventos nuevos, que guardan antes y después). */
  after?: { adults: number; children: number; infants: number; transfer_qty: number };
}

/** Lee un `before` / `after` guardado en el payload de un evento; null si no está o viene incompleto. */
export function readComposition(v: unknown): Composition | null {
  if (!v || typeof v !== 'object') return null;
  const c = v as Record<string, unknown>;
  const n = (x: unknown) => (typeof x === 'number' && Number.isFinite(x) ? x : Number.isFinite(Number(x)) && x != null ? Number(x) : null);
  const adults = n(c.adults), children = n(c.children), infants = n(c.infants), tq = n(c.transfer_qty);
  const itu = n(c.infant_transfer_usd), sub = n(c.subtotal_usd);
  if (adults == null || children == null || infants == null || tq == null || sub == null) return null;
  return { adults, children, infants, transfer_qty: tq, infant_transfer_usd: itu ?? 0, subtotal_usd: sub };
}

// Precio del traslado por pasajero, tal como quedó cobrado en la reserva: lo que sobra del subtotal una vez
// restadas las entradas y el traslado de infantes, dividido por los pasajeros con traslado.
function transferPerPax(c: Composition, prices: UnitPrices): number {
  if (c.transfer_qty <= 0) return 0;
  const tickets = c.adults * prices.adultUsd + c.children * (prices.childUsd ?? 0);
  return Math.max(0, round2(c.subtotal_usd - tickets - c.infant_transfer_usd)) / c.transfer_qty;
}

const shortAfter = (c: Composition | null) => (c
  ? { adults: c.adults, children: c.children, infants: c.infants, transfer_qty: c.transfer_qty }
  : undefined);

/** La compra original: qué incluía y cuánto valía cada parte, con los precios congelados de la reserva. */
export function originalBreakdown(c: Composition, prices: UnitPrices, exchangeRate: number | null): EventBreakdown {
  const lines: BreakdownLine[] = [];
  const unitChild = prices.childUsd ?? 0;
  if (c.adults > 0) lines.push({ key: 'adults', qty: c.adults, unit_usd: prices.adultUsd, total_usd: round2(c.adults * prices.adultUsd) });
  if (c.children > 0) lines.push({ key: 'children', qty: c.children, unit_usd: unitChild, total_usd: round2(c.children * unitChild) });
  if (c.infants > 0) lines.push({ key: 'infants', qty: c.infants, unit_usd: 0, total_usd: 0, note: 'sin costo de entrada' });
  const tickets = round2(c.adults * prices.adultUsd + c.children * unitChild);
  const transfer = Math.max(0, round2(c.subtotal_usd - tickets));
  if (transfer > 0) {
    const paxWith = c.transfer_qty + (c.infant_transfer_usd > 0 ? c.infants : 0);
    const unit = c.transfer_qty > 0 ? round2(transferPerPax(c, prices)) : 0;
    lines.push({
      key: 'transfer', qty: paxWith > 0 ? paxWith : null, unit_usd: unit > 0 ? unit : null, total_usd: transfer,
      note: c.infant_transfer_usd > 0 ? 'incluye el traslado de los infantes' : undefined,
    });
  } else if (c.transfer_qty > 0) {
    lines.push({ key: 'transfer', qty: c.transfer_qty, unit_usd: 0, total_usd: 0, note: 'traslado incluido en el precio' });
  }
  return {
    kind: 'original', lines, total_usd: round2(c.subtotal_usd),
    total_ars: exchangeRate != null ? round2(c.subtotal_usd * exchangeRate) : null,
  };
}

export interface UnitPrices { adultUsd: number; childUsd: number | null }

export interface AddonBreakdownInput {
  extraAdults: number; extraChildren: number; extraInfants: number;
  addTransfer: boolean;
  chargeUsd: number; chargeArs: number | null;
  transferUnitPriceUsd: number | null;
}

export function addonBreakdown(
  input: AddonBreakdownInput, prices: UnitPrices,
  moment?: { before: Composition | null; after: Composition | null },
): EventBreakdown {
  const lines: BreakdownLine[] = [];
  const unitChild = prices.childUsd ?? 0;
  const adults = round2(input.extraAdults * prices.adultUsd);
  const children = round2(input.extraChildren * unitChild);
  if (input.extraAdults > 0) lines.push({ key: 'adults', qty: input.extraAdults, unit_usd: prices.adultUsd, total_usd: adults });
  if (input.extraChildren > 0) lines.push({ key: 'children', qty: input.extraChildren, unit_usd: unitChild, total_usd: children });
  if (input.extraInfants > 0) lines.push({ key: 'infants', qty: input.extraInfants, unit_usd: 0, total_usd: 0, note: 'sin costo de entrada' });

  const transfer = Math.max(0, round2(input.chargeUsd - adults - children));
  if (transfer > 0) {
    // Traslado que se activa ahora: el precio por pasajero quedó guardado en la ampliación. Traslado que ya estaba
    // activo y se extiende a los nuevos: el precio por pasajero es el que ya tenía la reserva (si se guardó el antes).
    let unit = input.addTransfer ? input.transferUnitPriceUsd : null;
    if (!input.addTransfer && moment?.before && moment.before.transfer_qty > 0) unit = round2(transferPerPax(moment.before, prices));
    lines.push({
      key: 'transfer',
      qty: unit && unit > 0 ? Math.round(transfer / unit) : null,
      unit_usd: unit && unit > 0 ? unit : null,
      total_usd: transfer,
      note: input.addTransfer ? 'traslado activado para todo el grupo' : 'traslado de los pasajeros nuevos',
    });
  }
  return { kind: 'charge', lines, total_usd: round2(input.chargeUsd), total_ars: input.chargeArs, after: shortAfter(moment?.after ?? null) };
}

export interface ReductionBreakdownInput {
  origAdults: number; origChildren: number; origInfants: number;
  newAdults: number; newChildren: number; newInfants: number;
  newTransferQty: number | null;
  refundUsd: number; refundArs: number | null;
}

export function reductionBreakdown(
  input: ReductionBreakdownInput, prices: UnitPrices,
  moment?: { before: Composition | null; after: Composition | null },
): EventBreakdown {
  const lines: BreakdownLine[] = [];
  const unitChild = prices.childUsd ?? 0;
  const adultsOut = Math.max(0, input.origAdults - input.newAdults);
  const childrenOut = Math.max(0, input.origChildren - input.newChildren);
  const infantsOut = Math.max(0, input.origInfants - input.newInfants);
  const adults = round2(adultsOut * prices.adultUsd);
  const children = round2(childrenOut * unitChild);
  if (adultsOut > 0) lines.push({ key: 'adults', qty: adultsOut, unit_usd: prices.adultUsd, total_usd: adults });
  if (childrenOut > 0) lines.push({ key: 'children', qty: childrenOut, unit_usd: unitChild, total_usd: children });
  if (infantsOut > 0) lines.push({ key: 'infants', qty: infantsOut, unit_usd: 0, total_usd: 0, note: 'sin costo de entrada' });

  const transfer = Math.max(0, round2(input.refundUsd - adults - children));
  if (transfer > 0) {
    // Con el "antes" guardado se sabe el precio del traslado por pasajero y, entonces, cuántos lo dejan.
    const unit = moment?.before && moment.before.transfer_qty > 0 ? round2(transferPerPax(moment.before, prices)) : 0;
    lines.push({
      key: 'transfer', qty: unit > 0 ? Math.round(transfer / unit) : null, unit_usd: unit > 0 ? unit : null, total_usd: transfer,
      note: input.newTransferQty === 0 ? 'traslado dado de baja' : 'traslado de los pasajeros que salen',
    });
  }
  return { kind: 'refund', lines, total_usd: round2(input.refundUsd), total_ars: input.refundArs, after: shortAfter(moment?.after ?? null) };
}
