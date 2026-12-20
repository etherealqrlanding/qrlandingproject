import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formatAmount, usd, ars, brl, montoUsd } from '../src/lib/formato.ts';

test('USD: coma decimal, punto de miles, dos decimales si no es entero', () => {
  assert.equal(usd(51.5), 'USD 51,50');
  assert.equal(usd('51.5'), 'USD 51,50');
  assert.equal(usd(1250.5), 'USD 1.250,50');
  assert.equal(usd(1250), 'USD 1.250');
  assert.equal(usd(108), 'USD 108');
  assert.equal(usd(0), 'USD 0');
  assert.equal(usd(1234567.891), 'USD 1.234.567,89');
});

test('el punto nunca queda como decimal', () => {
  for (const n of [0.5, 9.99, 51.5, 999.999, 1000.1]) assert.ok(!/\.\d{1,2}$/.test(formatAmount(n)), String(n));
});

test('ARS: al peso entero con punto de miles', () => {
  assert.equal(ars(85233), 'ARS 85.233');
  assert.equal(ars(85233.4), 'ARS 85.233');
  assert.equal(ars(1250), 'ARS 1.250');
  assert.equal(ars(40901600), 'ARS 40.901.600');
});

test('BRL, negativos y datos raros', () => {
  assert.equal(brl(123.4), 'R$ 123,40');
  assert.equal(formatAmount(-1250.5), '-1.250,50');
  assert.equal(formatAmount(null), '0');
  assert.equal(formatAmount('abc'), '0');
  assert.equal(montoUsd(51.5, 'en'), '51,50');
});

test('redondeo a centavos sin errores de coma flotante', () => {
  assert.equal(formatAmount(0.1 + 0.2), '0,30');
  assert.equal(formatAmount(1.005 * 100 / 100), '1');
});
