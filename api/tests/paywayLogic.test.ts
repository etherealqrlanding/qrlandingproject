import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCheckoutBody, mapPaywayStatus, pickPayment, planPaywayRefund, paywayPaymentRef, parsePaywayPaymentRef, paywayDate,
} from '../src/services/paywayLogic.ts';

const base = { site: '123', templateId: 1, publicKey: 'p', totalArs: 1234.5, description: 'Cena',
  successUrl: 's', cancelUrl: 'c', notificationsUrl: 'n' };

test('el link se crea en PESOS, sin payment_description ni redirect_url (Payway los rechaza juntos)', () => {
  const b = buildCheckoutBody(base);
  assert.equal(b.total_price, 1234.5);
  assert.equal(b.products[0].value, 1234.5);
  assert.ok(!('payment_description' in b) && !('redirect_url' in b));
});

test('estados de Payway', () => {
  assert.equal(mapPaywayStatus('approved'), 'paid');
  assert.equal(mapPaywayStatus('annulled'), 'refunded');
  assert.equal(mapPaywayStatus('rejected'), 'failed');
  assert.equal(mapPaywayStatus('review'), 'pending');
  assert.equal(mapPaywayStatus('algo nuevo'), 'pending');
});

const pago = (o: object) => ({ id: 1, status: 'approved', amount: 123450, currency: 'ars', site_id: '123', ...o });

test('los pagos informan CENTAVOS: 1234,50 pesos son 123450', () => {
  const r = pickPayment([pago({})], { totalArs: 1234.5, site: '123' });
  assert.equal(r.amountMismatch, false);
});

test('🔴 un aprobado por otro monto, otra moneda u otro comercio no confirma la reserva', () => {
  for (const o of [{ amount: 100 }, { currency: 'usd' }, { site_id: '999' }]) {
    assert.equal(pickPayment([pago(o)], { totalArs: 1234.5, site: '123' }).amountMismatch, true);
  }
});

test('entre varios intentos manda el aprobado, aunque no sea el último', () => {
  const r = pickPayment([pago({ id: 1 }), pago({ id: 2, status: 'rejected' })], { totalArs: 1234.5, site: '123' });
  assert.equal(r.payment?.id, 1);
});

test('un pago en revisión se informa como pendiente de resolver', () => {
  assert.equal(pickPayment([pago({ status: 'review' })], { totalArs: 1234.5, site: '123' }).inReview, true);
});

test('el id de Payway no se confunde con uno de Mercado Pago', () => {
  assert.equal(paywayPaymentRef(16218308), 'payway:16218308');
  assert.equal(parsePaywayPaymentRef('payway:16218308'), '16218308');
  assert.equal(parsePaywayPaymentRef('16218308'), null);
});

test('🔴 reintentar un reintegro parcial que ya salió no devuelve la plata dos veces', () => {
  assert.equal(planPaywayRefund({ refundedAtPaywayCents: 0, recordedCents: 0, amountCents: 1000 }), 'refund');
  assert.equal(planPaywayRefund({ refundedAtPaywayCents: 1000, recordedCents: 0, amountCents: 1000 }), 'already_done');
  // Un segundo parcial legítimo del mismo monto sí sale.
  assert.equal(planPaywayRefund({ refundedAtPaywayCents: 1000, recordedCents: 1000, amountCents: 1000 }), 'refund');
  assert.equal(planPaywayRefund({ refundedAtPaywayCents: 5000, recordedCents: 0, amountCents: 1000 }), 'mismatch');
});

test('Payway rotula como UTC la hora de Argentina', () => {
  assert.equal(new Date(paywayDate('2026-11-29T22:32Z')!).toISOString(), '2026-11-30T01:32:00.000Z');
});

test('🔴 el nombre largo de un show se recorta: Payway rechaza descripciones de más de 50', () => {
  const b = buildCheckoutBody({ ...base, description: 'Cena Show VIP con Traslado — Casa de Tango Señor Tango, función única' });
  assert.ok(b.products[0].description.length <= 50);
  assert.ok(b.products[0].description.startsWith('Cena Show VIP'));
});

test('🔴 las direcciones de aviso y cancelación entran en los 100 caracteres de Payway', () => {
  const ref = '123e4567-e89b-12d3-a456-426614174000';
  const b = buildCheckoutBody({ ...base,
    cancelUrl: `https://tangoqr-dev.onrender.com/checkout/failure?order=${ref}`,
    notificationsUrl: `https://ethereal-api-develop.onrender.com/api/checkout/pw?ref=${ref}` });
  assert.ok(b.cancel_url.includes(ref) && b.notifications_url.includes(ref));
  assert.ok(b.cancel_url.length <= 100 && b.notifications_url.length <= 100);
  const largo = buildCheckoutBody({ ...base, notificationsUrl: `https://${'x'.repeat(60)}.com/api/checkout/pw?ref=${ref}` });
  assert.ok(!largo.notifications_url.includes('?'));
});
