// Simetría de las modificaciones de reserva: sumar y después quitar los mismos pasajeros
// tiene que dejar la orden igual, y los montos se mueven exactamente con el cambio.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeOrderIncrease, type OrderIncreaseSnapshot } from '../src/services/orderIncrease.ts';
import { computeOrderReduction, type OrderReductionSnapshot } from '../src/services/orderReduction.ts';
import { recomputeCashCommission } from '../src/services/orderCommission.ts';
import { refundIdempotencyKey } from '../src/services/refundLogic.ts';

// Orden base: 2 adultos × 100 + 1 menor × 50, traslado pago para los 3 (20/pax) y
// 1 infante con traslado (20). Subtotal 330 USD, dólar congelado a 1000.
const RATE = 1000;
const base = {
  adults: 2, children: 1, infants: 1, unitAdult: 100, unitChild: 50,
  subtotal: 330, transferQty: 3, infantTransfer: 20,
};

function incSnap(over: Partial<OrderIncreaseSnapshot> = {}): OrderIncreaseSnapshot {
  return {
    origAdults: base.adults, origChildren: base.children, origInfants: base.infants,
    unitPriceAdultUsd: base.unitAdult, unitPriceChildUsd: base.unitChild,
    subtotalUsd: base.subtotal, transferQty: base.transferQty, infantTransferUsd: base.infantTransfer,
    transferMode: 'optional', transferPriceUsd: 0, exchangeRateUsed: RATE,
    ...over,
  };
}

function redSnap(over: Partial<OrderReductionSnapshot> = {}): OrderReductionSnapshot {
  return {
    origAdults: base.adults, origChildren: base.children, origInfants: base.infants,
    unitPriceAdultUsd: base.unitAdult, unitPriceChildUsd: base.unitChild,
    subtotalUsd: base.subtotal, transferQty: base.transferQty, infantTransferUsd: base.infantTransfer,
    totalArs: base.subtotal * RATE, exchangeRateUsed: RATE, commissionExchangeRateUsed: RATE,
    commissionPercent: 10,
    ...over,
  };
}

test('sumar 1 adulto y después quitarlo deja la orden igual (cargo = reintegro)', () => {
  const inc = computeOrderIncrease(incSnap(), { adults: 3, children: 1, infants: 1, addTransfer: false });
  assert.equal(inc.ok, true);
  assert.equal(inc.chargeUsd, 120); // entrada 100 + traslado 20
  assert.equal(inc.chargeArs, 120_000);
  assert.equal(inc.newTransferQty, 4);
  assert.equal(inc.newInfantTransferUsd, 20);

  const red = computeOrderReduction(redSnap({
    origAdults: 3, subtotalUsd: inc.newSubtotalUsd, transferQty: inc.newTransferQty,
    infantTransferUsd: inc.newInfantTransferUsd, totalArs: inc.newTotalArs, totalUsd: inc.newSubtotalUsd,
  }), { adults: 2, children: 1, transferQty: 3, infants: 1 });
  assert.equal(red.ok, true);
  assert.equal(red.refundUsd, inc.chargeUsd);
  assert.equal(red.refundArs, inc.chargeArs);
  assert.equal(red.newSubtotalUsd, base.subtotal);
  assert.equal(red.newTotalUsd, base.subtotal);
  assert.equal(red.newCommissionUsd, 33);
});

test('sumar y quitar un infante con traslado es simétrico', () => {
  const inc = computeOrderIncrease(incSnap(), { adults: 2, children: 1, infants: 2, addTransfer: false });
  assert.equal(inc.chargeUsd, 20);
  assert.equal(inc.newInfantTransferUsd, 40);
  const red = computeOrderReduction(redSnap({
    origInfants: 2, subtotalUsd: inc.newSubtotalUsd, infantTransferUsd: 40, totalArs: inc.newTotalArs,
  }), { adults: 2, children: 1, transferQty: 3, infants: 1 });
  assert.equal(red.refundUsd, 20);
  assert.equal(red.newSubtotalUsd, base.subtotal);
});

test('🔴 si la casa cambió el tier a "sin traslado", ampliar no borra el traslado ya cobrado', () => {
  const inc = computeOrderIncrease(incSnap({ transferMode: 'none' }), { adults: 3, children: 1, infants: 1, addTransfer: false });
  assert.equal(inc.ok, true);
  assert.equal(inc.chargeUsd, 120);
  assert.equal(inc.newTransferQty, 4);
  assert.equal(inc.newInfantTransferUsd, 20);
});

test('🔴 si la casa cambió el tier a "incluido", ampliar sigue cobrando el traslado al precio congelado', () => {
  const inc = computeOrderIncrease(incSnap({ transferMode: 'included' }), { adults: 3, children: 1, infants: 1, addTransfer: false });
  assert.equal(inc.chargeUsd, 120);
  assert.equal(inc.newSubtotalUsd, 450);
});

test('🔴 ampliar no vuelve a cobrar el traslado a quien lo había quitado en una reducción', () => {
  // 3 pax, solo 2 con traslado: subtotal 250 + 40 + 20 (infante) = 310
  const inc = computeOrderIncrease(
    incSnap({ transferQty: 2, subtotalUsd: 310 }),
    { adults: 3, children: 1, infants: 1, addTransfer: false },
  );
  assert.equal(inc.chargeUsd, 120); // solo el adulto nuevo y SU traslado
  assert.equal(inc.newTransferQty, 3);
});

test('ampliar no cobra retroactivo el traslado de un infante que no lo pagó', () => {
  const inc = computeOrderIncrease(
    incSnap({ infantTransferUsd: 0, subtotalUsd: 310 }),
    { adults: 3, children: 1, infants: 1, addTransfer: false },
  );
  assert.equal(inc.chargeUsd, 120);
  assert.equal(inc.newInfantTransferUsd, 0);
});

test('activar el traslado por primera vez cobra a todo el grupo al precio actual de la zona', () => {
  const inc = computeOrderIncrease(
    incSnap({ transferQty: 0, infantTransferUsd: 0, subtotalUsd: 250, transferPriceUsd: 25 }),
    { adults: 2, children: 1, infants: 1, addTransfer: true },
  );
  assert.equal(inc.chargeUsd, 100); // 3 pax × 25 + 1 infante × 25
  assert.equal(inc.transferAdded, true);
  assert.equal(inc.newTransferQty, 3);
});

test('activar un traslado incluido no cobra nada', () => {
  const inc = computeOrderIncrease(
    incSnap({ transferMode: 'included', transferQty: 0, infantTransferUsd: 0, subtotalUsd: 250 }),
    { adults: 2, children: 1, infants: 1, addTransfer: true },
  );
  assert.equal(inc.ok, true);
  assert.equal(inc.chargeUsd, 0);
  assert.equal(inc.transferAdded, true);
});

test('🔴 reducir después de un reintegro parcial manual no "deshace" ese descuento', () => {
  // Se cobraron 330, se devolvieron 50 a mano: quedan 280 cobrados.
  const red = computeOrderReduction(
    redSnap({ totalUsd: 280, totalArs: 280_000 }),
    { adults: 1, children: 1, transferQty: 2, infants: 1 },
  );
  assert.equal(red.ok, true);
  assert.equal(red.refundUsd, 120);
  assert.equal(red.refundArs, 120_000);
  assert.equal(red.newSubtotalUsd, 210);
  assert.equal(red.newTotalUsd, 160); // 280 − 120, no 210
  assert.equal(red.newTotalArs, 160_000);
  assert.equal(red.newCommissionUsd, 16); // 10 % de lo cobrado
});

test('una reducción no puede devolver más de lo que queda cobrado', () => {
  const red = computeOrderReduction(
    redSnap({ totalUsd: 100, totalArs: 100_000 }),
    { adults: 1, children: 1, transferQty: 2, infants: 1 },
  );
  assert.equal(red.ok, false);
});

test('con ampliaciones pagadas aparte, el reintegro no puede superar lo que queda del pago original', () => {
  const red = computeOrderReduction(redSnap({ totalUsd: 330, maxRefundUsd: 80 }), { adults: 1, children: 1, transferQty: 2, infants: 1 });
  assert.equal(red.ok, false);
  const ok = computeOrderReduction(redSnap({ totalUsd: 330, maxRefundUsd: 120 }), { adults: 1, children: 1, transferQty: 2, infants: 1 });
  assert.equal(ok.ok, true);
});

test('efectivo: ampliar y reducir lo mismo devuelve el neto al valor original', () => {
  const up = recomputeCashCommission(231, 330, 450);
  assert.equal(up.newNetTotalUsd, 315);
  assert.equal(up.newCommissionUsd, 135);
  const down = recomputeCashCommission(up.newNetTotalUsd, 450, 330);
  assert.equal(down.newNetTotalUsd, 231);
  assert.equal(down.newCommissionUsd, 99);
});

test('🔴 dos reducciones seguidas del mismo monto (ej. quitar un infante y después otro) no comparten clave de MP', () => {
  const first = refundIdempotencyKey(7, 0, 20_000);
  const retry = refundIdempotencyKey(7, 0, 20_000);
  const second = refundIdempotencyKey(7, 20_000, 20_000);
  assert.equal(first, retry);
  assert.notEqual(first, second);
});

// ── Validaciones: lo que NO se puede hacer en cada sentido ──

test('reducir: cantidades inválidas o que en realidad aumentan se rechazan', () => {
  const bad = [
    { adults: 1.5, children: 1, transferQty: 3, infants: 1 },
    { adults: 0, children: 1, transferQty: 1, infants: 1 },
    { adults: 3, children: 1, transferQty: 3, infants: 1 },
    { adults: 2, children: 1, transferQty: 4, infants: 1 },
    { adults: 2, children: 1, transferQty: 3, infants: 2 },
    { adults: 2, children: 1, transferQty: 3, infants: 1 }, // sin cambios → sin reintegro
  ];
  for (const t of bad) assert.equal(computeOrderReduction(redSnap(), t).ok, false, JSON.stringify(t));
});

test('reducir el traslado por debajo de los pax lo recorta solo', () => {
  const red = computeOrderReduction(redSnap(), { adults: 1, children: 0, transferQty: 3, infants: 1 });
  assert.equal(red.ok, true);
  assert.equal(red.newTransferQty, 1);
});

test('reducir sin atribución no calcula comisión', () => {
  const red = computeOrderReduction(redSnap({ commissionPercent: null }), { adults: 1, children: 1, transferQty: 2, infants: 1 });
  assert.equal(red.newCommissionUsd, null);
});

test('cancelar el traslado cancela también el de los infantes', () => {
  const red = computeOrderReduction(redSnap(), { adults: 2, children: 1, transferQty: 0, infants: 1 });
  assert.equal(red.newInfantTransferUsd, 0);
  assert.equal(red.refundUsd, 80); // 3 × 20 + 20 del infante
});

test('ampliar: cantidades inválidas, de más o que en realidad reducen se rechazan', () => {
  const bad = [
    { adults: 2.5, children: 1, infants: 1, addTransfer: false },
    { adults: 21, children: 1, infants: 1, addTransfer: false },
    { adults: 1, children: 1, infants: 1, addTransfer: false },
    { adults: 2, children: 1, infants: 1, addTransfer: false }, // nada para agregar
  ];
  for (const t of bad) assert.equal(computeOrderIncrease(incSnap(), t).ok, false, JSON.stringify(t));
});

test('ampliar con menores en un tier sin precio de menor se rechaza', () => {
  const inc = computeOrderIncrease(incSnap({ unitPriceChildUsd: null, origChildren: 0, subtotalUsd: 280 }), { adults: 2, children: 1, infants: 1, addTransfer: false });
  assert.equal(inc.ok, false);
});

test('pedir traslado en un tier sin traslado no tiene efecto', () => {
  const inc = computeOrderIncrease(
    incSnap({ transferMode: 'none', transferQty: 0, infantTransferUsd: 0, subtotalUsd: 250 }),
    { adults: 3, children: 1, infants: 1, addTransfer: true },
  );
  assert.equal(inc.chargeUsd, 100);
  assert.equal(inc.transferAdded, false);
});

test('efectivo sin neto cargado no inventa un neto', () => {
  assert.deepEqual(recomputeCashCommission(null, 330, 450), { newNetTotalUsd: null, newCommissionUsd: 0 });
  assert.deepEqual(recomputeCashCommission(100, 0, 450), { newNetTotalUsd: null, newCommissionUsd: 0 });
});

// Márgenes distintos: adulto 100 (neto 80), menor 50 (neto 20), traslado 10 (neto 8).
const units = { adultUsd: 80, childUsd: 20, transferUsd: 8 };
const solo = { adults: 1, children: 0, transferQty: 0, infants: 0 };
const conMenor = { ...solo, children: 1 };

test('neto por pasajero: modificar da lo mismo que reservar de nuevo', () => {
  assert.equal(recomputeCashCommission(100, 150, 100, { units, before: conMenor, after: solo }).newNetTotalUsd, 80);
  assert.equal(recomputeCashCommission(80, 100, 150, { units, before: solo, after: conMenor }).newNetTotalUsd, 100);
});

test('neto por pasajero: activar y quitar el traslado (con infante) es simétrico', () => {
  const sin = { adults: 2, children: 0, transferQty: 0, infants: 1 };
  const con = { ...sin, transferQty: 2 };
  const up = recomputeCashCommission(160, 200, 230, { units, before: sin, after: con });
  assert.equal(up.newNetTotalUsd, 184); // 160 + 3 × 8
  assert.equal(recomputeCashCommission(up.newNetTotalUsd, 230, 200, { units, before: con, after: sin }).newNetTotalUsd, 160);
});

test('venta sin neto por pasajero (anterior): sigue en proporción', () => {
  assert.equal(recomputeCashCommission(100, 150, 100, { units: null, before: conMenor, after: solo }).newNetTotalUsd, 66.67);
});
