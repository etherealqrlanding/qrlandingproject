import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  serviceUsd, onlineCommissionOnService, commissionAfterServiceChange, commissionAfterPartialRefund,
} from '../src/services/commissionBaseLogic.js';
import { computeOrderReduction, type OrderReductionSnapshot } from '../src/services/orderReduction.js';

test('ejemplo del pedido: 2 adultos a 108 con traslado a 12 → 20 % sobre 216, no sobre 240', () => {
  const base = serviceUsd(2, 0, 108, null);
  assert.equal(base, 216);
  assert.equal(onlineCommissionOnService(20, base, 240), 43.2);
});

test('menores cuentan en la base; infantes y traslado no', () => {
  assert.equal(serviceUsd(2, 1, 100, 60), 260);
  assert.equal(serviceUsd(1, 2, 100, null), 100);
});

test('la comisión nunca supera lo cobrado ni baja de cero', () => {
  assert.equal(onlineCommissionOnService(50, 300, 100), 50);
  assert.equal(onlineCommissionOnService(10, -5, 100), 0);
});

test('ampliar y reducir lo mismo deja la comisión igual (simetría)', () => {
  const inicial = onlineCommissionOnService(20, 216, 240); // 43.2
  const ampliada = commissionAfterServiceChange(inicial, 20, serviceUsd(1, 0, 108, null));
  assert.equal(ampliada, 64.8);
  assert.equal(commissionAfterServiceChange(ampliada, 20, -serviceUsd(1, 0, 108, null)), inicial);
});

test('un cambio no deja la comisión en negativo', () => {
  assert.equal(commissionAfterServiceChange(5, 20, -1000), 0);
});

test('reintegro parcial: la comisión baja en la proporción de lo cobrado', () => {
  assert.equal(commissionAfterPartialRefund(43.2, 240, 120), 21.6);
  assert.equal(commissionAfterPartialRefund(43.2, 0, 0), 0);
});

const snap = (extra: Partial<OrderReductionSnapshot> = {}): OrderReductionSnapshot => ({
  origAdults: 2, origChildren: 0, unitPriceAdultUsd: 108, unitPriceChildUsd: null,
  subtotalUsd: 240, transferQty: 2, origInfants: 0, infantTransferUsd: 0,
  totalArs: 240000, totalUsd: 240, exchangeRateUsed: 1000, commissionExchangeRateUsed: 1000,
  commissionPercent: 20, ...extra,
});

test('reducción, regla vieja: % × lo que queda cobrado (incluye traslado)', () => {
  const r = computeOrderReduction(snap(), { adults: 1, children: 0, transferQty: 1, infants: 0 });
  assert.equal(r.ok, true);
  assert.equal(r.newTotalUsd, 120);
  assert.equal(r.newCommissionUsd, 24); // 20 % de 120
});

test('reducción, regla nueva: baja solo el % de lo que se quita del servicio', () => {
  const r = computeOrderReduction(
    snap({ commissionServiceOnly: true, currentCommissionUsd: 43.2 }),
    { adults: 1, children: 0, transferQty: 1, infants: 0 },
  );
  assert.equal(r.ok, true);
  assert.equal(r.newTotalUsd, 120);
  assert.equal(r.newCommissionUsd, 21.6); // 43.2 − 20 % de 108
});

test('reducción, regla nueva: quitar solo el traslado no toca la comisión', () => {
  const r = computeOrderReduction(
    snap({ commissionServiceOnly: true, currentCommissionUsd: 43.2 }),
    { adults: 2, children: 0, transferQty: 0, infants: 0 },
  );
  assert.equal(r.ok, true);
  assert.equal(r.refundUsd, 24);
  assert.equal(r.newCommissionUsd, 43.2);
});
