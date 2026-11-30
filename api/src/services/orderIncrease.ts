// Cálculo puro de un AUMENTO de reserva (más pasajeros y/o traslado). Trabaja con
// precios CONGELADOS para tickets: el pasajero que se suma paga lo mismo que los
// originales. Es el espejo de orderReduction.ts: sumar y después quitar los mismos
// pasajeros tiene que dejar la orden exactamente como estaba.
//   - Si la orden YA tenía traslado (transferQty > 0), se EXTIENDE a los pax nuevos
//     (no es opcional) al precio por pax congelado en la orden. El precio sale de lo
//     cobrado, no del transfer_mode actual del tier, que la casa puede haber cambiado.
//   - Si la orden NO tenía traslado y el tier lo permite, se puede activar ahora para
//     TODO el grupo (viejo + nuevo) vía `addTransfer`: 'optional' se cobra al precio
//     ACTUAL de la zona (nunca existió uno congelado); 'included' no genera cargo.
//   - 'none': `addTransfer` no tiene efecto.
// Infantes nunca pagan entrada; su traslado se cobra al mismo precio por pax que el
// resto del grupo y solo si el grupo tiene traslado activo.

const round2 = (n: number): number => Math.round(n * 100) / 100;

export interface OrderIncreaseSnapshot {
  origAdults: number;
  origChildren: number;
  origInfants: number;
  unitPriceAdultUsd: number;
  unitPriceChildUsd: number | null;
  subtotalUsd: number;
  transferQty: number;        // pax (adultos+menores) con traslado ANTES del aumento
  infantTransferUsd: number;  // monto congelado del traslado de infantes ANTES del aumento
  // Modo ACTUAL del tier: solo decide si se puede ACTIVAR un traslado que estaba en 0.
  transferMode: 'none' | 'optional' | 'included';
  // Precio ACTUAL por pax (ya resuelto por zona) -- solo se usa si el traslado se
  // activa por primera vez con esta operación (addTransfer=true y transferQty=0).
  transferPriceUsd: number;
  exchangeRateUsed: number;
}

export interface IncreaseTarget {
  adults: number;
  children: number;
  infants: number;
  // Solo tiene efecto cuando snap.transferMode === 'optional' && snap.transferQty === 0
  // (la orden nunca tuvo traslado): decide si se activa ahora para todo el grupo.
  addTransfer: boolean;
}

export interface IncreaseResult {
  ok: boolean;
  error?: string;
  newSubtotalUsd: number;
  newTotalArs: number;
  chargeUsd: number;   // diferencia a cobrar
  chargeArs: number;
  extraAdults: number;
  extraChildren: number;
  extraInfants: number;
  newTransferQty: number;
  newInfantTransferUsd: number;
  // true si esta operación fue la que activó el traslado por primera vez (para que
  // el caller sepa que debe persistir hotel/habitación nuevos en order_items).
  transferAdded: boolean;
}

const fail = (error: string): IncreaseResult => ({
  ok: false, error,
  newSubtotalUsd: 0, newTotalArs: 0, chargeUsd: 0, chargeArs: 0,
  extraAdults: 0, extraChildren: 0, extraInfants: 0,
  newTransferQty: 0, newInfantTransferUsd: 0, transferAdded: false,
});

export function computeOrderIncrease(
  snap: OrderIncreaseSnapshot,
  target: IncreaseTarget,
): IncreaseResult {
  if (
    !Number.isInteger(target.adults) || !Number.isInteger(target.children) || !Number.isInteger(target.infants)
  ) {
    return fail('Cantidades inválidas.');
  }
  if (target.adults > 20 || target.children > 20 || target.infants > 20) return fail('Cantidad máxima superada.');
  if (target.adults < snap.origAdults || target.children < snap.origChildren || target.infants < snap.origInfants) {
    return fail('Esta operación es solo para AGREGAR. Para reducir pasajeros, usá la modificación con reintegro.');
  }
  if (target.children > snap.origChildren && (snap.unitPriceChildUsd == null)) {
    return fail('Esta opción no tiene precio para menores.');
  }
  const extraAdults = target.adults - snap.origAdults;
  const extraChildren = target.children - snap.origChildren;
  const extraInfants = target.infants - snap.origInfants;
  // 'included' también puede estar en 0 (el pasajero lo rechazó al reservar, o se
  // canceló en una reducción posterior) -- activarlo de nuevo requiere el mismo
  // flag que 'optional', aunque acá nunca genere cargo aparte.
  const activatesTransfer = snap.transferMode !== 'none' && snap.transferQty === 0 && target.addTransfer;
  if (extraAdults === 0 && extraChildren === 0 && extraInfants === 0 && !activatesTransfer) {
    return fail('No hay pasajeros nuevos ni traslado para agregar.');
  }

  const unitAdult = snap.unitPriceAdultUsd;
  const unitChild = snap.unitPriceChildUsd ?? 0;

  const ticketsPortion = round2(snap.origAdults * unitAdult + snap.origChildren * unitChild);
  // Todo lo que no son entradas (traslado de adultos/menores + traslado de infantes),
  // ya cobrado -- se separa igual que en orderReduction.ts para no duplicar cargos.
  const transferAndInfantPortion = Math.max(0, round2(snap.subtotalUsd - ticketsPortion));
  const oldTransferPortion = Math.max(0, round2(transferAndInfantPortion - snap.infantTransferUsd));
  const transferPerPaxFrozen = snap.transferQty > 0 ? oldTransferPortion / snap.transferQty : 0;

  const newAdultsChildrenPax = target.adults + target.children;

  let newTransferQty = 0;
  let transferAdded = false;
  let newTransferPortion = 0;
  let newInfantTransferUsd = 0;
  if (snap.transferQty > 0) {
    // Ya tenía traslado → se extiende a los pax NUEVOS, al precio CONGELADO de la orden.
    // Simetría con orderReduction.ts:
    //  - Se decide con lo que la orden pagó, NO con el transfer_mode actual del tier:
    //    si la casa cambió el tier después ('optional' → 'none' o 'included'), usar el
    //    modo actual borraba en silencio el traslado ya cobrado y cobraba de menos.
    //  - Solo se suman los pax nuevos: los que ya tenían (o no) traslado quedan igual.
    //    Antes se recalculaba todo el grupo y, si una reducción había dejado a alguien
    //    sin traslado, el aumento se lo volvía a cobrar sin que nadie lo pidiera.
    //  - El traslado de infantes ya cobrado queda congelado y se suma solo el de los
    //    infantes nuevos (mismo precio por pax que un adulto, como en el booking).
    newTransferQty = Math.min(snap.transferQty + extraAdults + extraChildren, newAdultsChildrenPax);
    newTransferPortion = round2(oldTransferPortion + transferPerPaxFrozen * (newTransferQty - snap.transferQty));
    newInfantTransferUsd = round2(snap.infantTransferUsd + transferPerPaxFrozen * extraInfants);
  } else if (activatesTransfer) {
    // Se activa por primera vez → cubre TODO el grupo (viejo + nuevo) y necesita
    // hotel/habitación nuevos (transferAdded). 'optional' se cobra al precio ACTUAL de
    // la zona (nunca hubo uno congelado); 'included' ya viene en el ticket, sin cargo.
    newTransferQty = newAdultsChildrenPax;
    transferAdded = true;
    if (snap.transferMode === 'optional') {
      newTransferPortion = round2(snap.transferPriceUsd * newTransferQty);
      newInfantTransferUsd = round2(snap.transferPriceUsd * target.infants);
    }
  }

  const newTickets = round2(target.adults * unitAdult + target.children * unitChild);
  const newSubtotalUsd = round2(newTickets + newTransferPortion + newInfantTransferUsd);

  const chargeUsd = round2(newSubtotalUsd - snap.subtotalUsd);
  // chargeUsd === 0 es válido (y esperado) cuando lo único que pasó fue activar un
  // traslado incluido sin sumar pax -- no genera cobro, pero sí un cambio real que
  // hay que guardar (el caller lo aplica directo, sin pasar por el circuito de
  // ampliación pendiente de cobro). El guard de arriba ya descartó el caso de "no
  // se pidió nada", así que acá chargeUsd nunca puede dar negativo.
  if (chargeUsd < 0) return fail('El aumento no genera ningún cobro adicional.');

  // El delta se cobra al MISMO tipo de cambio congelado, para que la orden quede coherente.
  const newTotalArs = round2(newSubtotalUsd * snap.exchangeRateUsed);
  const origTotalArsCoherent = round2(snap.subtotalUsd * snap.exchangeRateUsed);
  const chargeArs = round2(newTotalArs - origTotalArsCoherent);

  return {
    ok: true,
    newSubtotalUsd,
    newTotalArs,
    chargeUsd,
    chargeArs,
    extraAdults,
    extraChildren,
    extraInfants,
    newTransferQty,
    newInfantTransferUsd,
    transferAdded,
  };
}
