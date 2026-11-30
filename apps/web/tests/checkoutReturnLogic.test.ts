import { test } from 'node:test';
import assert from 'node:assert/strict';
import { shouldOfferMpRefresh, shouldPollReturn, isConfirmingPayment, RETURN_POLL_ATTEMPTS } from '../src/lib/checkoutReturnLogic.ts';

const now = Date.parse('2026-11-28T12:00:00Z');
const future = '2026-11-28T12:20:00Z';
const past = '2026-11-28T11:00:00Z';

test('🔴 éxito con el link todavía vigente y MP sin confirmar: NO ofrecer pagar de nuevo, mostrar "confirmando"', () => {
  const offer = shouldOfferMpRefresh({ variant: 'success', isHold: true, paymentMethod: 'mercadopago', holdExpiresAt: future, now });
  assert.equal(offer, false);
  assert.equal(isConfirmingPayment('success', true, offer), true);
});

test('pendiente (pago en proceso): tampoco se ofrece regenerar mientras el link siga vigente', () => {
  assert.equal(shouldOfferMpRefresh({ variant: 'pending', isHold: true, paymentMethod: 'mercadopago', holdExpiresAt: future, now }), false);
});

test('pago fallido: se ofrece generar un link nuevo para la misma reserva', () => {
  assert.equal(shouldOfferMpRefresh({ variant: 'failure', isHold: true, paymentMethod: 'mercadopago', holdExpiresAt: future, now }), true);
});

test('link vencido: se ofrece regenerar aunque se haya vuelto por éxito/pendiente', () => {
  assert.equal(shouldOfferMpRefresh({ variant: 'success', isHold: true, paymentMethod: 'mercadopago', holdExpiresAt: past, now }), true);
});

test('orden ya confirmada o PIX: nunca se ofrece regenerar el link de MP', () => {
  assert.equal(shouldOfferMpRefresh({ variant: 'failure', isHold: false, paymentMethod: 'mercadopago', holdExpiresAt: past, now }), false);
  assert.equal(shouldOfferMpRefresh({ variant: 'failure', isHold: true, paymentMethod: 'pix', holdExpiresAt: past, now }), false);
});

test('se re-consulta solo en éxito/pendiente, mientras siga sin confirmar, hasta el límite de intentos', () => {
  assert.equal(shouldPollReturn('success', true, 0), true);
  assert.equal(shouldPollReturn('pending', true, RETURN_POLL_ATTEMPTS - 1), true);
  assert.equal(shouldPollReturn('success', true, RETURN_POLL_ATTEMPTS), false);
  assert.equal(shouldPollReturn('success', false, 0), false);
  assert.equal(shouldPollReturn('failure', true, 0), false);
});

test('con Mercado Pago apagado no se ofrece un link nuevo (el servidor lo rechazaría)', () => {
  assert.equal(shouldOfferMpRefresh({ variant: 'failure', isHold: true, paymentMethod: 'mercadopago', holdExpiresAt: future, now, mpAvailable: false }), false);
});
