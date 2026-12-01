import { test } from 'node:test';
import assert from 'node:assert/strict';
import { returnTitleVariant } from '../src/lib/checkoutReturnLogic.ts';

const t = (variant: 'success' | 'pending' | 'failure' | 'cash', orderStatus?: string, loading = false) =>
  returnTitleVariant({ variant, orderStatus, loading, hasOrderId: true });

test('"confirmada" solo si la orden está pagada', () => {
  assert.equal(t('success', 'paid'), 'success');
  assert.equal(t('success', 'pending'), 'pending');
  assert.equal(t('success', 'cancelled'), 'failure');
});

test('sin poder comprobar no se promete nada', () => {
  assert.equal(t('success', undefined, true), 'checking');
  assert.equal(t('success'), 'unverified');
  assert.equal(t('cash'), 'unverified');
  assert.equal(returnTitleVariant({ variant: 'success', loading: false, hasOrderId: false }), 'unverified');
  assert.equal(t('failure'), 'failure');
  assert.equal(t('cash', 'pending'), 'cash');
});
