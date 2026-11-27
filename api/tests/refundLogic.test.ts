import { test } from 'node:test';
import assert from 'node:assert/strict';
import { refundIdempotencyKey } from '../src/services/refundLogic.ts';

test('reintentar el mismo reintegro (nada persistido todavía) da la misma clave → MP no reintegra dos veces', () => {
  assert.equal(refundIdempotencyKey(7, 0, 15000), refundIdempotencyKey(7, 0, 15000));
  assert.equal(refundIdempotencyKey(7, 0), refundIdempotencyKey(7, 0));
});

test('dos reintegros parciales del MISMO monto, el segundo después de persistir el primero, tienen claves distintas', () => {
  const primero = refundIdempotencyKey(7, 0, 15000);
  const segundo = refundIdempotencyKey(7, 15000, 15000);
  assert.notEqual(primero, segundo);
});

test('total vs parcial y distintas órdenes no chocan', () => {
  assert.notEqual(refundIdempotencyKey(7, 0), refundIdempotencyKey(7, 0, 15000));
  assert.notEqual(refundIdempotencyKey(7, 0, 15000), refundIdempotencyKey(8, 0, 15000));
});

test('los decimales de ARS no generan claves distintas por ruido de punto flotante', () => {
  assert.equal(refundIdempotencyKey(7, 0.1 + 0.2, 100.005 - 0.005), refundIdempotencyKey(7, 0.3, 100));
});
