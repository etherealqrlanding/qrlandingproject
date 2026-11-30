import { test } from 'node:test';
import assert from 'node:assert/strict';
import { applyMarkup, baseRateFromPayload, rateAfterMarkupChange, convertUsdToArs } from '../src/services/exchangeRateLogic.ts';

test('el markup se suma al dólar oficial', () => {
  assert.equal(applyMarkup(1000, 5), 1050);
  assert.equal(applyMarkup(1234.56, 0), 1234.56);
});

test('🔴 la comisión usa el dólar SIN markup en modo automático', () => {
  assert.equal(baseRateFromPayload({ mode: 'auto', rate: 1050, raw_rate: 1000, markup_percent: 5 }), 1000);
});

test('en modo manual no hay markup: la comisión usa el mismo dólar que el cliente', () => {
  assert.equal(baseRateFromPayload({ mode: 'manual', rate: 1100, raw_rate: 1000 }), 1100);
});

test('modo automático sin dólar crudo cae al efectivo', () => {
  assert.equal(baseRateFromPayload({ mode: 'auto', rate: 1050 }), 1050);
});

test('sin dólar válido devuelve null (el caller decide el error)', () => {
  assert.equal(baseRateFromPayload(null), null);
  assert.equal(baseRateFromPayload({ rate: 0 }), null);
});

test('cambiar el markup recalcula al instante solo en modo automático', () => {
  assert.equal(rateAfterMarkupChange({ mode: 'auto', rate: 1050, raw_rate: 1000 }, 10), 1100);
  assert.equal(rateAfterMarkupChange({ mode: 'manual', rate: 1100, raw_rate: 1000 }, 10), 1100);
  assert.equal(rateAfterMarkupChange(null, 10), 0);
});

test('conversión USD → ARS a dos decimales', () => {
  assert.equal(convertUsdToArs(123.45, 1050.5), 129684.23);
});
