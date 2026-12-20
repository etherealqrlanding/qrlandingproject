// Cálculo puro de una REDUCCIÓN de reserva (menos pasajeros y/o quitar traslado).
// Trabaja solo con los precios CONGELADOS en la orden — no depende del precio actual
// de la opción, que pudo haber cambiado desde la compra.
import { usd } from './moneyFormat.js';

import { serviceUsd, commissionAfterServiceChange } from './commissionBaseLogic.js';

const round2 = (n: number): number => Math.round(n * 100) / 100;

export interface OrderReductionSnapshot {
  origAdults: number;
  origChildren: number;
  unitPriceAdultUsd: number;
  unitPriceChildUsd: number | null;
  subtotalUsd: number;         // total congelado del item (entradas + traslado + traslado de infantes)
  transferQty: number;         // cuántos de los orig pax tenían traslado
  origInfants: number;
  infantTransferUsd: number;   // monto congelado (no por-unidad) del traslado de infantes
  totalArs: number;            // ARS realmente cobrado por la orden
  // USD realmente cobrado por la orden (orders.total_usd). Puede ser MENOR que
  // subtotalUsd si hubo un reintegro parcial manual: ese descuento baja el total pero
  // no la composición. Si no viene, se asume igual a subtotalUsd.
  totalUsd?: number;
  // Tope del reintegro por Mercado Pago: lo que queda del pago ORIGINAL (total menos
  // ampliaciones cobradas con su propio pago). El reintegro sale solo de ese pago y MP
  // rechaza uno mayor. No viene en efectivo.
  maxRefundUsd?: number;
  exchangeRateUsed: number;
  // Tipo de cambio SIN el markup del admin, congelado en la orden -- se usa solo
  // para la comisión, nunca para el reintegro al cliente (ver getBaseExchangeRate).
  commissionExchangeRateUsed: number;
  commissionPercent: number | null; // % del vendedor (null si no hay atribución)
  // Regla nueva (migr. 081): la comisión online es % × servicio, sin traslado. Solo las ventas creadas
  // desde esa versión la tienen en TRUE; el resto sigue con % × total cobrado. La reducción mueve la
  // comisión actual por delta (necesita `currentCommissionUsd`, lo guardado en la atribución).
  commissionServiceOnly?: boolean;
  currentCommissionUsd?: number | null;
}

export interface ReductionTarget {
  adults: number;
  children: number;
  transferQty: number;
  infants: number;
}

export interface ReductionResult {
  ok: boolean;
  error?: string;
  newSubtotalUsd: number;   // composición nueva (order_items.subtotal_usd)
  newTotalUsd: number;      // lo cobrado después del reintegro (orders.total_usd)
  newTotalArs: number;
  refundUsd: number;
  refundArs: number;
  newCommissionUsd: number | null;
  newCommissionArs: number | null;
  // Puede venir recortado respecto a target.transferQty si la nueva cantidad de
  // pax quedó por debajo — el caller debe persistir ESTE valor, no target.transferQty.
  newTransferQty: number;
  // Infantes son reduce-only, sin recorte automático (no dependen del total de pax) —
  // el caller persiste target.infants tal cual, pero se expone acá igual para que
  // ningún caller tenga que asumirlo por su cuenta.
  newInfants: number;
  newInfantTransferUsd: number;
}

const fail = (error: string): ReductionResult => ({
  ok: false, error,
  newSubtotalUsd: 0, newTotalUsd: 0, newTotalArs: 0, refundUsd: 0, refundArs: 0,
  newCommissionUsd: null, newCommissionArs: null, newTransferQty: 0,
  newInfants: 0, newInfantTransferUsd: 0,
});

/**
 * Valida y calcula el resultado de reducir una reserva a una nueva composición.
 * Reglas: solo se puede REDUCIR (menos adultos/menores, o quitar traslado); agregar
 * se maneja cancelando y recreando. Devuelve el nuevo subtotal, el delta a reintegrar
 * (USD y ARS proporcional a lo cobrado) y la comisión recalculada.
 */
export function computeOrderReduction(
  snap: OrderReductionSnapshot,
  target: ReductionTarget,
): ReductionResult {
  if (
    !Number.isInteger(target.adults) || !Number.isInteger(target.children)
    || !Number.isInteger(target.transferQty) || !Number.isInteger(target.infants)
  ) {
    return fail('Cantidades inválidas.');
  }
  if (target.adults < 1) return fail('La reserva debe conservar al menos 1 adulto.');
  if (target.adults > snap.origAdults || target.children > snap.origChildren) {
    return fail('No se puede aumentar la reserva. Para agregar pasajeros, cancelá y creá una nueva.');
  }
  if (target.transferQty > snap.transferQty) {
    return fail('No se puede aumentar el traslado. Para sumarlo, cancelá y creá una nueva reserva.');
  }
  if (target.infants > snap.origInfants) {
    return fail('No se pueden aumentar los infantes. Para sumarlos, cancelá y creá una nueva reserva.');
  }

  const unitAdult = snap.unitPriceAdultUsd;
  const unitChild = snap.unitPriceChildUsd ?? 0;

  // Porción de traslado = lo que se cobró de más por encima de las entradas, MENOS
  // la porción de infantes (que se prorratea aparte, no comparte pool con transferQty).
  const ticketsPortion = round2(snap.origAdults * unitAdult + snap.origChildren * unitChild);
  const transferAndInfantPortion = Math.max(0, round2(snap.subtotalUsd - ticketsPortion));
  const transferPortion = Math.max(0, round2(transferAndInfantPortion - snap.infantTransferUsd));
  const transferPerPax = snap.transferQty > 0 ? transferPortion / snap.transferQty : 0;
  const infantTransferPerInfant = snap.origInfants > 0 ? snap.infantTransferUsd / snap.origInfants : 0;

  const newPax = target.adults + target.children;
  // Recorte defensivo: si la nueva cantidad de pax queda por debajo del traslado
  // pedido, el traslado se ajusta solo al nuevo total (no puede haber más pax con
  // traslado que pax totales). Infantes no depende del total de pax, no se recorta acá.
  const clampedTransferQty = Math.min(target.transferQty, newPax);
  const newTickets = round2(target.adults * unitAdult + target.children * unitChild);
  const newTransferPortion = round2(transferPerPax * clampedTransferQty);
  // Si se cancela el traslado del grupo (clampedTransferQty === 0), el de infantes se
  // cancela junto -- reusa el mismo traslado del grupo, no puede quedar huérfano
  // cobrándose por un traslado que ya no existe.
  const newInfantTransferUsd = clampedTransferQty > 0 ? round2(infantTransferPerInfant * target.infants) : 0;
  const newSubtotalUsd = round2(newTickets + newTransferPortion + newInfantTransferUsd);

  const refundUsd = round2(snap.subtotalUsd - newSubtotalUsd);
  // Quitar un infante o dar de baja un traslado incluido no devuelve plata, pero es un cambio real
  // (libera el lugar en el vehículo y corrige lo que figura en el voucher).
  const removesSomething = target.adults < snap.origAdults || target.children < snap.origChildren
    || target.infants < snap.origInfants || clampedTransferQty < snap.transferQty;
  if (refundUsd < 0 || (refundUsd === 0 && !removesSomething)) {
    return fail('No hay cambios que reduzcan la reserva.');
  }

  // El reintegro es lo que vale lo que se quita (a precio congelado) y se descuenta de
  // lo REALMENTE cobrado. Así un reintegro parcial manual previo no se "deshace": antes
  // la orden quedaba con total = nuevo subtotal y el descuento desaparecía.
  const totalUsd = snap.totalUsd ?? snap.subtotalUsd;
  if (refundUsd > round2(totalUsd)) {
    return fail(`El reintegro de esta modificación (${usd(refundUsd)}) supera lo que queda cobrado en la reserva (${usd(round2(totalUsd))}) por un reintegro anterior. Revisalo a mano.`);
  }
  if (snap.maxRefundUsd != null && refundUsd > round2(snap.maxRefundUsd)) {
    return fail(`Esta reserva tiene ampliaciones cobradas con otro pago. El reintegro sale del pago original, al que le quedan ${usd(round2(snap.maxRefundUsd))}, y esta modificación necesita ${usd(refundUsd)}. Usá el reintegro total o resolvelo a mano.`);
  }
  const newTotalUsd = round2(totalUsd - refundUsd);

  // ARS proporcional a lo REALMENTE cobrado → nunca se reintegra más de lo pagado.
  const refundArs = totalUsd > 0
    ? Math.round((refundUsd / totalUsd) * snap.totalArs)
    : 0;
  const newTotalArs = round2(snap.totalArs - refundArs);

  // Online: % congelado × lo que queda cobrado (mismo criterio que el reintegro parcial).
  let newCommissionUsd: number | null = null;
  let newCommissionArs: number | null = null;
  if (snap.commissionPercent != null) {
    newCommissionUsd = snap.commissionServiceOnly && snap.currentCommissionUsd != null
      ? commissionAfterServiceChange(
        snap.currentCommissionUsd, snap.commissionPercent,
        -(serviceUsd(snap.origAdults, snap.origChildren, unitAdult, snap.unitPriceChildUsd)
          - serviceUsd(target.adults, target.children, unitAdult, snap.unitPriceChildUsd)),
      )
      : round2(newTotalUsd * snap.commissionPercent / 100);
    newCommissionArs = round2(newCommissionUsd * snap.commissionExchangeRateUsed);
  }

  return {
    ok: true,
    newSubtotalUsd,
    newTotalUsd,
    newTotalArs,
    refundUsd,
    refundArs,
    newCommissionUsd,
    newCommissionArs,
    newTransferQty: clampedTransferQty,
    newInfants: target.infants,
    newInfantTransferUsd,
  };
}
