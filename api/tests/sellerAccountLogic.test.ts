import { test } from 'node:test';
import assert from 'node:assert/strict';
import { assistedGainArs, summarizeMonth, type MonthSaleRow } from '../src/services/sellerAccountLogic.js';
import { cashNetArs } from '../src/services/settlementLogic.js';

// USD 100 con neto 60, cobrada a 1050 (oficial 1000 + 5 % de markup).
const efectivo: MonthSaleRow = { payment_method: 'cash', total_ars: 105000, exchange_rate_used: 1050, net_total_usd: 60, commission_ars: 40000, people: 2 };
const tarjeta: MonthSaleRow = { payment_method: 'mercadopago', total_ars: 210000, exchange_rate_used: 1050, net_total_usd: null, commission_ars: 20000.4, people: 3 };
const pix: MonthSaleRow = { ...tarjeta, payment_method: 'pix', commission_ars: 10000.2, people: 1 };

test('ganancia estimada en efectivo = precio sugerido − neto a rendir (el mismo neto que "A rendir")', () => {
  const o = { totalArs: 105000, netTotalUsd: 60, exchangeRate: 1050, commissionArs: 40000 };
  assert.equal(assistedGainArs(o), 42000);
  assert.equal(assistedGainArs(o) + cashNetArs(o), 105000);
});

test('sin neto cargado, la ganancia es la comisión guardada; nunca es negativa', () => {
  assert.equal(assistedGainArs({ totalArs: 105000, netTotalUsd: null, exchangeRate: 1050, commissionArs: 10000 }), 10000);
  assert.equal(assistedGainArs({ totalArs: 50000, netTotalUsd: 60, exchangeRate: 1050, commissionArs: 0 }), 0);
});

test('solo efectivo: la ganancia del mes no es cero', () => {
  const s = summarizeMonth([efectivo, efectivo]);
  assert.equal(s.gain_ars, 84000);
  assert.deepEqual([s.incentives_ars, s.online_orders, s.assisted_orders], [0, 0, 2]);
});

test('ganancia total = incentivos (tarjeta y PIX) + ganancia estimada, y cierra al peso', () => {
  const s = summarizeMonth([efectivo, tarjeta, pix]);
  assert.equal(s.incentives_ars, 30001);
  assert.equal(s.gain_ars, s.incentives_ars + s.assisted_gain_ars);
  assert.deepEqual([s.online_orders, s.assisted_orders, s.confirmed_orders, s.people], [2, 1, 3, 6]);
});

test('mes sin ventas: todo en cero', () => {
  assert.equal(Object.values(summarizeMonth([])).every((n) => n === 0), true);
});
