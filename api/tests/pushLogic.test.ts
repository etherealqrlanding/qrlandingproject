import { test } from 'node:test';
import assert from 'node:assert/strict';
import { adminPush, isKnownPushService, isSubscriptionGone, parseSubscription, sellerPush } from '../src/services/pushLogic.js';

test('los avisos al recomendador son cortos, llevan el número de reserva y NO llevan datos del cliente', () => {
  const m = sellerPush('cash_booking_pending', 1042, 'abc-123')!;
  assert.match(m.title, /reserva para cobrar/i);
  assert.match(m.body, /#1042/);
  assert.equal(m.url, '/seller/ventas?highlight=abc-123');
  for (const t of ['order_paid', 'cash_booking_pending', 'order_changed_by_admin', 'order_expired', 'order_expiring', 'net_settled', 'algo_nuevo']) {
    const x = sellerPush(t, 7, 'id-1')!;
    assert.ok(x.title.length < 60 && x.body.length < 80, t);
    assert.doesNotMatch(`${x.title} ${x.body}`, /ARS|USD|\$/, `${t}: sin montos`);
  }
});

test('un tipo de aviso desconocido llega genérico, sin repetir el texto del aviso', () => {
  const m = sellerPush('tipo_que_no_existe', null, null)!;
  assert.equal(m.title, 'Tenés un aviso nuevo');
  assert.equal(m.url, '/seller/notificaciones');
});

test('avisos al admin: cada tipo abre la orden y el urgente va a la lista', () => {
  assert.equal(adminPush('order_paid', 9, 'uuid-9').url, '/admin/orders/uuid-9');
  assert.match(adminPush('cash_booking', 9, 'uuid-9').body, /#9/);
  assert.equal(adminPush('urgent_alert', null, null).url, '/admin/orders');
  assert.match(adminPush('urgent_alert', null, null).title, /URGENTE/);
});

test('404 y 410 del servicio de push significan "ese dispositivo ya no existe"', () => {
  assert.equal(isSubscriptionGone(410), true);
  assert.equal(isSubscriptionGone(404), true);
  assert.equal(isSubscriptionGone(500), false);
  assert.equal(isSubscriptionGone(undefined), false);
});

test('solo se aceptan suscripciones de servicios de push conocidos, por https', () => {
  assert.equal(isKnownPushService('https://fcm.googleapis.com/fcm/send/abc'), true);
  assert.equal(isKnownPushService('https://updates.push.services.mozilla.com/wpush/v2/abc'), true);
  assert.equal(isKnownPushService('https://web.push.apple.com/abc'), true);
  assert.equal(isKnownPushService('https://wns2-par02p.notify.windows.com/?token=1'), true);
  assert.equal(isKnownPushService('http://fcm.googleapis.com/fcm/send/abc'), false);
  assert.equal(isKnownPushService('https://evil.example.com/fcm.googleapis.com'), false);
  assert.equal(isKnownPushService('https://localhost/x'), false);
  assert.equal(isKnownPushService('https://169.254.169.254/latest'), false);
  assert.equal(isKnownPushService('https://fcm.googleapis.com.evil.com/x'), false);
  assert.equal(isKnownPushService('https://user:pw@fcm.googleapis.com/x'), false);
});

test('parseSubscription exige endpoint conocido y las dos claves', () => {
  const ok = { endpoint: 'https://fcm.googleapis.com/fcm/send/abc', keys: { p256dh: 'AAA', auth: 'BBB' } };
  assert.deepEqual(parseSubscription(ok), { endpoint: ok.endpoint, p256dh: 'AAA', auth: 'BBB' });
  assert.equal(parseSubscription({ ...ok, keys: { p256dh: 'AAA' } }), null);
  assert.equal(parseSubscription({ endpoint: 'https://example.com/x', keys: ok.keys }), null);
  assert.equal(parseSubscription(null), null);
  assert.equal(parseSubscription('texto'), null);
});

test('aviso de "reserva por caducar" y de "mail que no llegó": cortos, con número de reserva y sin datos del cliente', () => {
  const por = sellerPush('order_expiring', 1042, 'uuid-1')!;
  assert.match(por.title, /por caducar/i);
  assert.match(por.body, /#1042/);
  assert.equal(por.url, '/seller/ventas?highlight=uuid-1');
  const mail = adminPush('email_undelivered', 1042, 'uuid-1');
  assert.match(mail.title, /mail no lleg/i);
  assert.equal(mail.url, '/admin/orders/uuid-1');
  assert.equal(adminPush('email_undelivered', null, null).url, '/admin/orders');
  assert.doesNotMatch(`${mail.title} ${mail.body} ${por.body}`, /@|ARS|USD/);
});
