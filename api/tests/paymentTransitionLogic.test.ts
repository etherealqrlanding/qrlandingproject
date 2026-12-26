import { test } from 'node:test';
import assert from 'node:assert/strict';
import { decidePaymentUpdate, plausiblePaidAt } from '../src/services/paymentTransitionLogic.ts';

const paid = { status: 'paid' as const, paymentId: 'P2' };

test('rechazo y después aprobado: el aprobado confirma la orden y guarda SU id', () => {
  assert.deepEqual(
    decidePaymentUpdate({ status: 'failed', paymentId: 'P1' }, { status: 'paid', paymentId: 'P2' }),
    { action: 'apply', status: 'paid', setPaymentId: true },
  );
});

test('🔴 el webhook del rechazo llega TARDE (o MP lo reintenta): la orden pagada NO pasa a fallida', () => {
  assert.deepEqual(
    decidePaymentUpdate(paid, { status: 'failed', paymentId: 'P1' }),
    { action: 'ignore', reason: 'otro_pago_sobre_orden_pagada', alert: false },
  );
});

test('🔴 un cupón de Rapipago que vence días después NO cancela la orden pagada con tarjeta', () => {
  const d = decidePaymentUpdate(paid, { status: 'cancelled', paymentId: 'CUPON' });
  assert.equal(d.action, 'ignore');
});

test('🔴 doble cobro: un segundo pago aprobado no pisa el primero y avisa al admin', () => {
  assert.deepEqual(
    decidePaymentUpdate(paid, { status: 'paid', paymentId: 'P3' }),
    { action: 'ignore', reason: 'pago_duplicado', alert: true },
  );
});

test('el mismo pago reintegrado o con contracargo sí cierra la orden', () => {
  assert.deepEqual(decidePaymentUpdate(paid, { status: 'refunded', paymentId: 'P2' }), { action: 'apply', status: 'refunded', setPaymentId: false });
  assert.deepEqual(decidePaymentUpdate(paid, { status: 'cancelled', paymentId: 'P2' }), { action: 'apply', status: 'cancelled', setPaymentId: false });
});

test('el mismo pago en mediación (pending) o reportado de nuevo como aprobado: la orden sigue pagada', () => {
  assert.equal(decidePaymentUpdate(paid, { status: 'pending', paymentId: 'P2' }).action, 'ignore');
  assert.equal(decidePaymentUpdate(paid, { status: 'paid', paymentId: 'P2' }).action, 'ignore');
});

test('orden pendiente con un cupón en curso: un rechazo de otro intento no borra la referencia al cupón', () => {
  assert.deepEqual(
    decidePaymentUpdate({ status: 'pending', paymentId: 'CUPON' }, { status: 'failed', paymentId: 'P9' }),
    { action: 'apply', status: 'failed', setPaymentId: false },
  );
});

test('pago aprobado sobre una orden caducada o cancelada: no la reabre sola, pero avisa (el cliente pagó)', () => {
  for (const status of ['expired', 'cancelled', 'refunded'] as const) {
    assert.deepEqual(
      decidePaymentUpdate({ status, paymentId: 'P1' }, { status: 'paid', paymentId: 'P5' }),
      { action: 'ignore', reason: 'pago_aprobado_sobre_orden_cerrada', alert: true },
    );
  }
});

test('una orden cancelada/reintegrada/caducada no vuelve a pending ni a failed', () => {
  assert.equal(decidePaymentUpdate({ status: 'refunded', paymentId: 'P1' }, { status: 'pending', paymentId: 'P1' }).action, 'ignore');
  assert.equal(decidePaymentUpdate({ status: 'expired', paymentId: null }, { status: 'failed', paymentId: 'P1' }).action, 'ignore');
});

test('orden marcada pagada a mano (sin id de pago): el pago real que llega después guarda su id, para poder reintegrar', () => {
  assert.deepEqual(
    decidePaymentUpdate({ status: 'paid', paymentId: null }, { status: 'paid', paymentId: 'P1' }),
    { action: 'apply', status: 'paid', setPaymentId: true },
  );
});

test('orden cancelada a mano: si después MP reporta el reintegro del mismo pago, se registra como reintegrada', () => {
  assert.deepEqual(
    decidePaymentUpdate({ status: 'cancelled', paymentId: 'P1' }, { status: 'refunded', paymentId: 'P1' }),
    { action: 'apply', status: 'refunded', setPaymentId: false },
  );
});

test('🔴 link de tarjeta (portal/panel): un rechazo no saca la orden de pendiente ni suelta el cupo', () => {
  for (const status of ['failed', 'cancelled'] as const) {
    assert.deepEqual(
      decidePaymentUpdate({ status: 'pending', paymentId: null, linkRetryable: true }, { status, paymentId: 'P1' }),
      { action: 'ignore', reason: 'intento_rechazado_link_vigente', alert: false },
    );
  }
});

test('link de tarjeta: el reintento aprobado confirma la orden con SU id', () => {
  assert.deepEqual(
    decidePaymentUpdate({ status: 'pending', paymentId: null, linkRetryable: true }, { status: 'paid', paymentId: 'P2' }),
    { action: 'apply', status: 'paid', setPaymentId: true },
  );
});

test('PIX: un rechazo sí es final (ese QR ya no sirve)', () => {
  const d = decidePaymentUpdate({ status: 'pending', paymentId: null }, { status: 'failed', paymentId: 'N1' });
  assert.equal(d.action, 'apply');
});

test('la hora del pago del proveedor solo se usa si es creíble', () => {
  const created = new Date('2026-11-29T22:00:00Z');
  const now = new Date('2026-11-30T10:00:00Z');
  assert.equal(plausiblePaidAt('2026-11-29T22:10:00Z', created, now)?.toISOString(), '2026-11-29T22:10:00.000Z');
  for (const raw of [null, 'basura', '2026-11-29T18:00:00Z', '2026-12-01T00:00:00Z']) {
    assert.equal(plausiblePaidAt(raw, created, now), null);
  }
});

test('🔴 pago tardío sobre una fallida: con lugar la confirma; si el lugar ya se vendió no la reabre y avisa', () => {
  const fallida = { status: 'failed' as const, paymentId: null };
  assert.deepEqual(decidePaymentUpdate({ ...fallida, noSeat: false }, { status: 'paid', paymentId: 'P1' }), { action: 'apply', status: 'paid', setPaymentId: true });
  assert.deepEqual(
    decidePaymentUpdate({ ...fallida, noSeat: true }, { status: 'paid', paymentId: 'P1' }),
    { action: 'ignore', reason: 'pago_aprobado_sobre_fallida_sin_cupo', alert: true },
  );
});

test('🔴 el aviso de una devolución nuestra que agotó el pago original no anula una reserva vigente por su ampliación', () => {
  assert.deepEqual(
    decidePaymentUpdate({ ...paid, originalReturned: true }, { status: 'refunded', paymentId: 'P2' }),
    { action: 'ignore', reason: 'devolucion_propia', alert: false },
  );
});
