import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseResendEvent, deliveryEvent, needsAlert, RESEND_WEBHOOK_EVENTS } from '../src/services/emailDeliveryLogic.js';

test('un rebote se reconoce, sin guardar direcciones', () => {
  const p = parseResendEvent({
    type: 'email.bounced',
    data: { email_id: 're_123', to: ['cliente@mail.com'], subject: 'Tu reserva', bounce: { type: 'Permanent', message: 'The email account cliente@mail.com does not exist' } },
  })!;
  assert.equal(p.kind, 'bounced');
  assert.equal(p.emailId, 're_123');
  assert.match(p.reason!, /Permanent/);
  assert.ok(!JSON.stringify(p).includes('cliente@mail.com'), 'el mail del destinatario no se guarda');
  assert.ok(needsAlert(p));
});

test('entregado no alerta; queja y falla sí', () => {
  const d = parseResendEvent({ type: 'email.delivered', data: { email_id: 'a' } })!;
  assert.equal(d.kind, 'delivered');
  assert.equal(needsAlert(d), false);
  assert.ok(needsAlert(parseResendEvent({ type: 'email.complained', data: { email_id: 'a' } })!));
  assert.ok(needsAlert(parseResendEvent({ type: 'email.failed', data: { email_id: 'a' } })!));
  assert.equal(needsAlert(parseResendEvent({ type: 'email.delivery_delayed', data: { email_id: 'a' } })!), false);
});

test('eventos que no interesan o sin id se ignoran', () => {
  assert.equal(parseResendEvent({ type: 'email.opened', data: { email_id: 'a' } }), null);
  assert.equal(parseResendEvent({ type: 'email.bounced', data: {} }), null);
  assert.equal(parseResendEvent(null), null);
  assert.equal(parseResendEvent('x'), null);
});

test('el evento anotado usa audiencia y asunto del envío original', () => {
  const p = parseResendEvent({ type: 'email.bounced', data: { email_id: 'x', subject: 'otro' } })!;
  const e = deliveryEvent(p, { audience: 'CLIENTE', subject: 'Tu reserva' });
  assert.equal(e.eventType, 'email_bounced');
  assert.equal(e.payload.audience, 'CLIENTE');
  assert.equal(e.payload.subject, 'Tu reserva');
  assert.equal(e.payload.provider_id, 'x');
});

test('el webhook se suscribe solo a entrega, rebote, queja, demora y falla', () => {
  assert.deepEqual([...RESEND_WEBHOOK_EVENTS].sort(), ['email.bounced', 'email.complained', 'email.delivered', 'email.delivery_delayed', 'email.failed']);
});
