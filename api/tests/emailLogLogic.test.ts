import { test } from 'node:test';
import assert from 'node:assert/strict';
import { emailLogEvent } from '../src/services/emailLogLogic.ts';

test('un envío exitoso se anota como enviado, con destinatario y asunto', () => {
  const e = emailLogEvent({ sent: true }, { audience: 'CLIENTE', subject: 'Reserva actualizada' });
  assert.equal(e.eventType, 'email_sent');
  assert.deepEqual(e.payload, { audience: 'CLIENTE', subject: 'Reserva actualizada' });
});

test('un envío fallido se anota con el motivo', () => {
  const e = emailLogEvent({ sent: false, error: 'Sin destinatario configurado.' }, { audience: 'ADMIN', subject: '[Caducada] X' });
  assert.equal(e.eventType, 'email_failed');
  assert.equal(e.payload.error, 'Sin destinatario configurado.');
});

test('no se guarda ninguna dirección y los textos largos se recortan', () => {
  const e = emailLogEvent({ sent: false, error: 'x'.repeat(900) }, { subject: 'a'.repeat(900) });
  assert.equal((e.payload.subject as string).length, 200);
  assert.equal((e.payload.error as string).length, 300);
  assert.equal(e.payload.audience, null);
  assert.ok(!('to' in e.payload));
});
