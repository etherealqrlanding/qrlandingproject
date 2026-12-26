import { test } from 'node:test';
import assert from 'node:assert/strict';
import { refundIdempotencyKey, planRefund, addonRefundIdempotencyKey, originalPaymentReturned } from '../src/services/refundLogic.ts';

test('🔴 reintegro total de una orden con ampliaciones pagadas por MP: devuelve también cada ampliación', () => {
  assert.deepEqual(
    planRefund({ totalUsd: 300, paidMpAddons: [{ id: 11, chargeUsd: 80 }, { id: 12, chargeUsd: 20 }] }),
    { kind: 'full', addonIds: [11, 12] },
  );
});

test('reintegro total sin ampliaciones: solo el pago original', () => {
  assert.deepEqual(planRefund({ totalUsd: 200, paidMpAddons: [] }), { kind: 'full', addonIds: [] });
});

test('un parcial igual al total se trata como total (y devuelve las ampliaciones)', () => {
  assert.deepEqual(planRefund({ totalUsd: 300, paidMpAddons: [{ id: 11, chargeUsd: 100 }], amountUsd: 300 }), { kind: 'full', addonIds: [11] });
});

test('parcial dentro del pago original: OK', () => {
  assert.deepEqual(planRefund({ totalUsd: 300, paidMpAddons: [{ id: 11, chargeUsd: 100 }], amountUsd: 150 }), { kind: 'partial', amountUsd: 150 });
});

test('parcial que excede el pago original cuando hay ampliaciones: error claro con el tope', () => {
  const p = planRefund({ totalUsd: 300, paidMpAddons: [{ id: 11, chargeUsd: 100 }], amountUsd: 250 });
  assert.equal(p.kind, 'error');
  assert.match(p.kind === 'error' ? p.message : '', /hasta USD 200/);
});

test('monto mayor al total: error', () => {
  assert.equal(planRefund({ totalUsd: 100, paidMpAddons: [], amountUsd: 120 }).kind, 'error');
});

test('cada ampliación tiene su propia clave de idempotencia', () => {
  assert.notEqual(addonRefundIdempotencyKey(11), addonRefundIdempotencyKey(12));
  assert.equal(addonRefundIdempotencyKey(11), addonRefundIdempotencyKey(11));
});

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

test('pago original agotado: solo cuando las reducciones lo devolvieron entero y queda una ampliación pagada', () => {
  // Pagó 210.000, amplió por 210.000 y se redujo por 210.000: lo que queda es de la ampliación.
  assert.equal(originalPaymentReturned({ totalArs: 210000, refundedArs: 210000, paidMpAddonsArs: 210000 }), true);
  assert.equal(originalPaymentReturned({ totalArs: 210000.4, refundedArs: 209999.6, paidMpAddonsArs: 210000 }), true);
  // Todavía queda algo del original: un contracargo de ese resto sí tiene que anular la reserva.
  assert.equal(originalPaymentReturned({ totalArs: 260000, refundedArs: 160000, paidMpAddonsArs: 210000 }), false);
  assert.equal(originalPaymentReturned({ totalArs: 210000, refundedArs: 0, paidMpAddonsArs: 0 }), false);
  assert.equal(originalPaymentReturned({ totalArs: 100000, refundedArs: 50000, paidMpAddonsArs: 0 }), false);
});
