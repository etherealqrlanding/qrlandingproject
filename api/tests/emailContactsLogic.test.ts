import { test } from 'node:test';
import assert from 'node:assert/strict';
import { resolveEmailContacts, cleanEmail } from '../src/services/emailContactsLogic.ts';

const env = { ADMIN_NOTIFICATION_EMAIL: 'render-admin@ejemplo.com', EMAIL_REPLY_TO: undefined };

test('sin nada en el panel: usa el email de Render para admin y también como reply-to (igual que hoy)', () => {
  assert.deepEqual(resolveEmailContacts(null, env), {
    adminEmail: 'render-admin@ejemplo.com', adminSource: 'entorno',
    replyTo: 'render-admin@ejemplo.com', replyToSource: 'email de admin',
  });
});

test('el panel tiene prioridad sobre Render: cambiar el email no requiere deploy', () => {
  const r = resolveEmailContacts({ admin_notification_email: 'nuevo-admin@ejemplo.com' }, env);
  assert.equal(r.adminEmail, 'nuevo-admin@ejemplo.com');
  assert.equal(r.adminSource, 'panel');
  // el reply-to sigue al email de admin si no se configuró uno propio
  assert.equal(r.replyTo, 'nuevo-admin@ejemplo.com');
});

test('reply-to propio en el panel, independiente del de admin', () => {
  const r = resolveEmailContacts({ admin_notification_email: 'admin@ejemplo.com', reply_to: 'soporte@ejemplo.com' }, env);
  assert.equal(r.replyTo, 'soporte@ejemplo.com');
  assert.equal(r.replyToSource, 'panel');
});

test('un campo vacío en el panel vuelve al valor de Render (no deja sin destinatario)', () => {
  const r = resolveEmailContacts({ admin_notification_email: '   ', reply_to: '' }, env);
  assert.equal(r.adminEmail, 'render-admin@ejemplo.com');
  assert.equal(r.adminSource, 'entorno');
});

test('sin panel ni Render: no hay destinatario y se informa como "sin configurar"', () => {
  assert.deepEqual(resolveEmailContacts({}, {}), {
    adminEmail: null, adminSource: 'sin configurar', replyTo: null, replyToSource: 'sin configurar',
  });
});

test('cleanEmail normaliza y descarta valores inválidos', () => {
  assert.equal(cleanEmail('  Admin@Ejemplo.COM '), 'admin@ejemplo.com');
  assert.equal(cleanEmail('no-es-email'), null);
  assert.equal(cleanEmail(42), null);
});
