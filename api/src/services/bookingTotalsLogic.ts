// Lógica pura de los totales de una reserva nueva: entradas, traslado (por zona), infantes y neto.
//
// Antes este cálculo estaba copiado igual en cuatro rutas (checkout online, checkout en efectivo,
// portal del vendedor y carga del admin), sin tests. Una corrección en una copia no llegaba a las
// otras. Ahora las cuatro usan esta función y los tests fijan cada regla.
//
// Reglas:
// - Precios del catálogo en USD. El menor solo si el tier tiene precio de menor.
// - Traslado 'optional': se cobra al precio de la zona (Palermo si la casa lo configuró, si no el
//   general) y es TODO O NADA: cualquier transfer_qty > 0 significa "sí" para todo el grupo.
// - Traslado 'included': ya está en el precio, no se cobra aparte. El cliente puede rechazarlo
//   (transfer_qty = 0); si no manda nada se asume que sí (clientes viejos).
// - Infantes: nunca pagan entrada ni ocupan cupo, pero pagan traslado al precio de un adulto si el
//   grupo tiene traslado con costo (ocupan lugar en el vehículo).
// - Neto (lo que se queda la casa): en USD, o en ARS convertido con el dólar del día. Si el tier no
//   tiene neto de adulto, queda null (la comisión se deriva del %; ver repos/orders.ts).

import { zoneOfHotel } from './transferZoneLogic.js';
import type { NetUnits } from './orderCommission.js';

const round2 = (n: number): number => Math.round(n * 100) / 100;
const num = (v: string | number | null | undefined): number | null =>
  v == null ? null : typeof v === 'number' ? v : Number.parseFloat(v);

export interface PricedOption {
  price_adult_usd: string | number;
  price_child_usd: string | number | null;
  transfer_mode: 'none' | 'optional' | 'included';
  transfer_price_usd: string | number | null;
  transfer_price_usd_palermo: string | number | null;
  net_price_currency?: string | null;
  net_price_adult_usd?: string | number | null;
  net_price_child_usd?: string | number | null;
  net_transfer_price_usd?: string | number | null;
  net_transfer_price_usd_palermo?: string | number | null;
  net_price_adult_ars?: string | number | null;
  net_price_child_ars?: string | number | null;
  net_transfer_price_ars?: string | number | null;
  net_transfer_price_ars_palermo?: string | number | null;
}

export interface BookingRequest {
  adults: number;
  children: number;
  infants?: number;
  transfer_qty?: number | null;
  transfer_zone?: 'centro' | 'palermo';
  transfer_hotel?: string | null; // si está en la lista, manda sobre transfer_zone
}

export type BookingTotals =
  | { ok: false; error: 'children_not_allowed' }
  | {
      ok: true;
      priceAdult: number;
      priceChild: number;               // 0 si el tier no tiene precio de menor
      unitPriceChildUsd: number | null; // lo que se guarda en la orden (null = sin precio de menor)
      transferPriceUsd: number;         // por pax, ya resuelto por zona (0 si no se cobra)
      transferQty: number;
      infants: number;
      infantTransferUsd: number;
      subtotalUsd: number;
      netTotalUsd: number | null;
      netUnits: NetUnits | null;        // neto por persona, para guardarlo en la venta
    };

/** Neto por persona del traslado (en USD) de la zona; 0 si el traslado no se cobra aparte o no tiene neto. */
export function netTransferUnitUsd(option: PricedOption, palermo: boolean, rate: number): number {
  if (option.transfer_mode !== 'optional') return 0;
  const usd = (option.net_price_currency ?? 'USD') === 'USD';
  const general = num(usd ? option.net_transfer_price_usd : option.net_transfer_price_ars);
  const zonal = num(usd ? option.net_transfer_price_usd_palermo : option.net_transfer_price_ars_palermo);
  const value = (palermo && zonal != null ? zonal : general) ?? 0;
  return usd ? value : rate > 0 ? value / rate : 0;
}

/** `rate` = dólar del día CON markup (el mismo con el que se cobra), solo para el neto en ARS. */
export function computeBookingTotals(option: PricedOption, req: BookingRequest, rate: number): BookingTotals {
  const priceAdult = num(option.price_adult_usd) ?? 0;
  const childPrice = num(option.price_child_usd);
  if (req.children > 0 && childPrice == null) return { ok: false, error: 'children_not_allowed' };
  const priceChild = childPrice ?? 0;

  const palermo = (zoneOfHotel(req.transfer_hotel) ?? req.transfer_zone) === 'palermo';
  const transferPriceUsd = option.transfer_mode === 'optional'
    ? (palermo && num(option.transfer_price_usd_palermo) != null
        ? num(option.transfer_price_usd_palermo)!
        : num(option.transfer_price_usd) ?? 0)
    : 0;

  const pax = req.adults + req.children;
  const transferQty = option.transfer_mode === 'included'
    ? ((req.transfer_qty == null || req.transfer_qty > 0) ? pax : 0)
    : option.transfer_mode === 'optional'
      ? ((req.transfer_qty ?? 0) > 0 ? pax : 0)
      : 0;
  const transferSubtotal = option.transfer_mode === 'optional' ? round2(transferPriceUsd * transferQty) : 0;

  const infants = req.infants ?? 0;
  const infantTransferApplies = option.transfer_mode === 'optional' && transferQty > 0;
  const infantTransferUsd = infantTransferApplies ? round2(transferPriceUsd * infants) : 0;
  // round2 final: sumar tres montos ya redondeados puede dejar ruido de punto flotante.
  const subtotalUsd = round2(round2(req.adults * priceAdult + req.children * priceChild) + transferSubtotal + infantTransferUsd);

  let netTotalUsd: number | null = null;
  let netUnits: NetUnits | null = null;
  const sumNet = (adult: number, child: number | null, transfer: number | null) => round2(
    req.adults * adult + req.children * (child ?? adult)
    + (option.transfer_mode === 'optional' && transfer != null ? transfer * transferQty : 0)
    + (infantTransferApplies && transfer != null ? transfer * infants : 0),
  );
  if ((option.net_price_currency ?? 'USD') === 'USD') {
    const netAdult = num(option.net_price_adult_usd);
    const netTransfer = palermo && num(option.net_transfer_price_usd_palermo) != null
      ? num(option.net_transfer_price_usd_palermo) : num(option.net_transfer_price_usd);
    if (netAdult != null) {
      netTotalUsd = sumNet(netAdult, num(option.net_price_child_usd), netTransfer);
      netUnits = { adultUsd: netAdult, childUsd: num(option.net_price_child_usd) ?? netAdult, transferUsd: netTransferUnitUsd(option, palermo, rate) };
    }
  } else {
    const netAdultArs = num(option.net_price_adult_ars);
    const netTransferArs = palermo && num(option.net_transfer_price_ars_palermo) != null
      ? num(option.net_transfer_price_ars_palermo) : num(option.net_transfer_price_ars);
    if (netAdultArs != null && rate > 0) {
      netTotalUsd = round2(sumNet(netAdultArs, num(option.net_price_child_ars), netTransferArs) / rate);
      netUnits = {
        adultUsd: netAdultArs / rate,
        childUsd: (num(option.net_price_child_ars) ?? netAdultArs) / rate,
        transferUsd: netTransferUnitUsd(option, palermo, rate),
      };
    }
  }

  return {
    ok: true,
    priceAdult, priceChild, unitPriceChildUsd: childPrice != null ? priceChild : null,
    transferPriceUsd, transferQty, infants, infantTransferUsd, subtotalUsd, netTotalUsd, netUnits,
  };
}
