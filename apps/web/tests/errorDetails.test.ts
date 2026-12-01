import { test } from 'node:test';
import assert from 'node:assert/strict';
import { errorDetails } from '../src/lib/errorDetails.ts';

test('el código del servidor llega a la pantalla', () => {
  const body = { error: 'x', code: 'REFUND_REQUIRED' };
  assert.equal((errorDetails(body) as { code: string }).code, 'REFUND_REQUIRED');
});

test('sin código siguen llegando los detalles', () => {
  assert.deepEqual(errorDetails({ error: 'x', details: { order_count: 3 } }), { order_count: 3 });
  assert.equal(errorDetails({ error: 'x' }), undefined);
  assert.equal(errorDetails(null), undefined);
});
