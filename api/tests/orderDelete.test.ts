import { test } from 'node:test';
import assert from 'node:assert/strict';
import { planOrderDeletion, type OrderDeleteInput } from '../src/services/orderDeleteLogic.js';

const base: OrderDeleteInput = {
  status: 'pending', paymentMethod: 'cash', hasPaidOnlineAddon: false,
  netSettledAt: null, paidToSellerAt: null, withoutRefund: false, confirmSettled: false, note: 'orden de prueba',
};

test('una orden de prueba en efectivo sin cobrar se borra con solo el motivo', () => {
  assert.deepEqual(planOrderDeletion(base), { ok: true, paidOnline: false, settled: null });
});
test('sin motivo no se borra', () => {
  const v = planOrderDeletion({ ...base, note: '  ab ' });
  assert.equal(v.ok, false);
  if (!v.ok) assert.equal(v.status, 400);
});
test('pagada con tarjeta pide reintegrar primero', () => {
  const v = planOrderDeletion({ ...base, status: 'paid', paymentMethod: 'mercadopago' });
  assert.equal(v.ok === false && v.code, 'REFUND_REQUIRED');
});
test('pagada con tarjeta se borra si el admin confirma que el dinero ya se devolvió', () => {
  assert.equal(planOrderDeletion({ ...base, status: 'paid', paymentMethod: 'mercadopago', withoutRefund: true }).ok, true);
});
test('reintegrada se borra sin más', () => {
  assert.equal(planOrderDeletion({ ...base, status: 'refunded', paymentMethod: 'mercadopago' }).ok, true);
});
test('ampliación pagada online: reintegrada se borra, cancelada pide reintegro', () => {
  assert.equal(planOrderDeletion({ ...base, status: 'refunded', paymentMethod: 'mercadopago', hasPaidOnlineAddon: true }).ok, true);
  const v = planOrderDeletion({ ...base, status: 'cancelled', paymentMethod: 'mercadopago', hasPaidOnlineAddon: true });
  assert.equal(v.ok === false && v.code, 'REFUND_REQUIRED');
});
test('efectivo cobrado y pagado no pide reintegro', () => {
  assert.equal(planOrderDeletion({ ...base, status: 'paid' }).ok, true);
});
test('venta saldada pide confirmación, en efectivo y online', () => {
  const a = planOrderDeletion({ ...base, status: 'paid', netSettledAt: '2026-12-01' });
  assert.equal(a.ok === false && a.code, 'SETTLED_CONFIRM_REQUIRED');
  const b = planOrderDeletion({ ...base, status: 'paid', paymentMethod: 'mercadopago', withoutRefund: true, paidToSellerAt: '2026-12-01' });
  assert.equal(b.ok === false && b.code, 'SETTLED_CONFIRM_REQUIRED');
  assert.equal(planOrderDeletion({ ...base, status: 'paid', netSettledAt: '2026-12-01', confirmSettled: true }).ok, true);
});
