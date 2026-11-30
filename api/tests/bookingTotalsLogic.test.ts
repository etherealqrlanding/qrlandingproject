import { test } from 'node:test';
import assert from 'node:assert/strict';
import { computeBookingTotals, type PricedOption } from '../src/services/bookingTotalsLogic.ts';

// Tier típico: adulto 100, menor 60, traslado opcional 20 (Palermo 30), neto adulto 70 /
// menor 40 / traslado 12 (Palermo 18). Los precios llegan de la base como texto.
const tier: PricedOption = {
  price_adult_usd: '100', price_child_usd: '60',
  transfer_mode: 'optional', transfer_price_usd: '20', transfer_price_usd_palermo: '30',
  net_price_currency: 'USD', net_price_adult_usd: '70', net_price_child_usd: '40',
  net_transfer_price_usd: '12', net_transfer_price_usd_palermo: '18',
};
const RATE = 1200;
const ok = (r: ReturnType<typeof computeBookingTotals>) => {
  assert.equal(r.ok, true);
  if (!r.ok) throw new Error('esperaba ok');
  return r;
};

test('entradas sin traslado', () => {
  const r = ok(computeBookingTotals(tier, { adults: 2, children: 1 }, RATE));
  assert.equal(r.subtotalUsd, 260);
  assert.equal(r.transferQty, 0);
  assert.equal(r.netTotalUsd, 180); // 2×70 + 40
});

test('traslado opcional: todo o nada para el grupo (cualquier transfer_qty > 0 es "sí")', () => {
  const r = ok(computeBookingTotals(tier, { adults: 2, children: 1, transfer_qty: 1 }, RATE));
  assert.equal(r.transferQty, 3);
  assert.equal(r.subtotalUsd, 320); // 260 + 3×20
  assert.equal(r.netTotalUsd, 216); // 180 + 3×12
});

test('🔴 traslado a Palermo usa el precio y el neto de Palermo', () => {
  const r = ok(computeBookingTotals(tier, { adults: 2, children: 0, transfer_qty: 2, transfer_zone: 'palermo' }, RATE));
  assert.equal(r.transferPriceUsd, 30);
  assert.equal(r.subtotalUsd, 260); // 200 + 2×30
  assert.equal(r.netTotalUsd, 176); // 140 + 2×18
});

test('Palermo sin precio propio cae al precio general', () => {
  const r = ok(computeBookingTotals({ ...tier, transfer_price_usd_palermo: null, net_transfer_price_usd_palermo: null },
    { adults: 1, children: 0, transfer_qty: 1, transfer_zone: 'palermo' }, RATE));
  assert.equal(r.transferPriceUsd, 20);
  assert.equal(r.netTotalUsd, 82);
});

test('🔴 infantes: no pagan entrada pero sí traslado al precio de un adulto', () => {
  const r = ok(computeBookingTotals(tier, { adults: 2, children: 0, infants: 2, transfer_qty: 2 }, RATE));
  assert.equal(r.infantTransferUsd, 40);
  assert.equal(r.subtotalUsd, 280); // 200 + 2×20 + 2×20
  assert.equal(r.netTotalUsd, 188); // 140 + 24 + 24
});

test('infantes sin traslado no pagan nada', () => {
  const r = ok(computeBookingTotals(tier, { adults: 2, children: 0, infants: 2 }, RATE));
  assert.equal(r.infantTransferUsd, 0);
  assert.equal(r.subtotalUsd, 200);
});

test('traslado incluido: no se cobra aparte; si no viene respuesta se asume que sí', () => {
  const inc = { ...tier, transfer_mode: 'included' as const };
  const sinRespuesta = ok(computeBookingTotals(inc, { adults: 2, children: 0, infants: 1 }, RATE));
  assert.equal(sinRespuesta.transferQty, 2);
  assert.equal(sinRespuesta.subtotalUsd, 200);
  assert.equal(sinRespuesta.infantTransferUsd, 0);
  const rechazado = ok(computeBookingTotals(inc, { adults: 2, children: 0, transfer_qty: 0 }, RATE));
  assert.equal(rechazado.transferQty, 0);
});

test('tier sin traslado ignora lo que pida el cliente', () => {
  const r = ok(computeBookingTotals({ ...tier, transfer_mode: 'none' }, { adults: 1, children: 0, transfer_qty: 1, infants: 1 }, RATE));
  assert.equal(r.transferQty, 0);
  assert.equal(r.subtotalUsd, 100);
});

test('🔴 menores en un tier sin precio de menor: se rechaza', () => {
  const r = computeBookingTotals({ ...tier, price_child_usd: null }, { adults: 1, children: 1 }, RATE);
  assert.deepEqual(r, { ok: false, error: 'children_not_allowed' });
});

test('sin precio de menor pero sin menores: se guarda null como precio de menor', () => {
  const r = ok(computeBookingTotals({ ...tier, price_child_usd: null }, { adults: 1, children: 0 }, RATE));
  assert.equal(r.unitPriceChildUsd, null);
});

test('neto en ARS se convierte con el dólar del día', () => {
  const ars: PricedOption = {
    ...tier, net_price_currency: 'ARS', net_price_adult_ars: '84000', net_price_child_ars: null,
    net_transfer_price_ars: '14400', net_transfer_price_ars_palermo: null,
  };
  const r = ok(computeBookingTotals(ars, { adults: 1, children: 1, transfer_qty: 1 }, RATE));
  // (84000 + 84000 [menor = adulto] + 2×14400) / 1200
  assert.equal(r.netTotalUsd, 164);
});

test('sin neto de adulto cargado, el neto queda null', () => {
  const r = ok(computeBookingTotals({ ...tier, net_price_adult_usd: null }, { adults: 1, children: 0 }, RATE));
  assert.equal(r.netTotalUsd, null);
});

test('el subtotal no arrastra ruido de punto flotante', () => {
  const r = ok(computeBookingTotals({ ...tier, price_adult_usd: '0.1', price_child_usd: '0.2' }, { adults: 1, children: 1 }, RATE));
  assert.equal(r.subtotalUsd, 0.3);
});
