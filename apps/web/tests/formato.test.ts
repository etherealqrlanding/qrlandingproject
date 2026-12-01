import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fechaCorta, montoUsd } from '../src/lib/formato.ts';

test('fecha y montos en un solo formato', () => {
  assert.equal(fechaCorta('2026-12-13'), '13/12/2026');
  assert.equal(fechaCorta(null), '');
  assert.equal(montoUsd(12470, 'es'), '12.470');
  assert.equal(montoUsd('12470.5', 'en'), '12,470.5');
});
