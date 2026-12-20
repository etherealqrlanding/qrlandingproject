import { test } from 'node:test';
import assert from 'node:assert/strict';
import { formatAmount, usd, ars, brl } from '../src/services/moneyFormat.js';
import { formatAmount as webFormatAmount } from '../../apps/web/src/lib/formato.ts';

test('mails y avisos: coma decimal y punto de miles', () => {
  assert.equal(usd(51.5), 'USD 51,50');
  assert.equal(usd(1250), 'USD 1.250');
  assert.equal(usd(1250.5), 'USD 1.250,50');
  assert.equal(ars(85233.4), 'ARS 85.233');
  assert.equal(brl(123.4), 'R$ 123,40');
  assert.equal(formatAmount(null), '0');
});

test('la copia del servidor da lo mismo que la de la web', () => {
  for (const n of [0, 0.5, 9.99, 51.5, 108, 999.999, 1000, 1250.5, 85233, 1234567.891, -1250.5, 0.1 + 0.2]) {
    assert.equal(formatAmount(n), webFormatAmount(n), String(n));
  }
});
