import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CASH_ORDER_EXPIRY_HOURS, CASH_ORDER_LEGACY_EXPIRY_HOURS, CASH_ORDER_REMINDER_BEFORE_HOURS, cashExpiryHours } from '../src/services/paymentWindows.js';

const since = new Date('2026-12-19T06:00:00Z');

test('desde el 19/12/2026 una reserva en efectivo sin cobrar caduca a las 12 h', () => {
  assert.equal(CASH_ORDER_EXPIRY_HOURS, 12);
  assert.equal(CASH_ORDER_LEGACY_EXPIRY_HOURS, 24);
});

test('las reservas creadas desde el cambio tienen 12 h y las que ya estaban pendientes conservan 24 h', () => {
  assert.equal(cashExpiryHours(new Date('2026-12-19T06:00:01Z'), since), 12);
  assert.equal(cashExpiryHours(new Date('2026-12-19T05:59:59Z'), since), 24);
  assert.equal(cashExpiryHours(new Date('2026-12-10T00:00:00Z'), since), 24);
});

test('sin momento de cambio guardado rige el plazo nuevo', () => {
  assert.equal(cashExpiryHours(new Date('2026-01-01T00:00:00Z'), null), 12);
});

test('el aviso de "por caducar" llega con tiempo de sobra dentro del plazo de 12 h', () => {
  assert.ok(CASH_ORDER_REMINDER_BEFORE_HOURS > 0 && CASH_ORDER_REMINDER_BEFORE_HOURS < CASH_ORDER_EXPIRY_HOURS / 2);
});
