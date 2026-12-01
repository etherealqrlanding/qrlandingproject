import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cashNetArs, cashNetUsd, closesSettledSale } from '../src/services/settlementLogic.js';

// Venta de USD 100 con neto 60: dólar oficial 1000, con 5 % de markup se cobra a 1050.
const venta = { netTotalUsd: 60, exchangeRate: 1050, totalArs: 105000, commissionArs: 40000 };

test('el neto en pesos es neto × dólar de la orden, no total − comisión', () => {
  assert.equal(cashNetArs(venta), 63000);
});

test('sin neto cargado: total − comisión', () => {
  assert.equal(cashNetArs({ ...venta, netTotalUsd: null }), 65000);
  assert.equal(cashNetArs({ ...venta, netTotalUsd: null, commissionArs: 0 }), 105000);
  assert.equal(cashNetUsd({ netTotalUsd: null, totalUsd: 100, commissionUsd: 0 }), 100);
  assert.equal(cashNetUsd({ netTotalUsd: 60, totalUsd: 100, commissionUsd: 40 }), 60);
});

test('cerrar una venta rendida o con comisión pagada pide confirmación', () => {
  const base = { previousStatus: 'paid', newStatus: 'cancelled', netSettledAt: null, paidToSellerAt: null };
  assert.equal(closesSettledSale(base), null);
  assert.equal(closesSettledSale({ ...base, netSettledAt: new Date() }), 'cash');
  assert.equal(closesSettledSale({ ...base, paidToSellerAt: new Date() }), 'online');
  assert.equal(closesSettledSale({ ...base, newStatus: 'pending', netSettledAt: new Date() }), 'cash');
  assert.equal(closesSettledSale({ ...base, newStatus: 'paid', netSettledAt: new Date() }), null);
  assert.equal(closesSettledSale({ ...base, previousStatus: 'cancelled', netSettledAt: new Date() }), null);
});
