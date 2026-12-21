import { test } from 'node:test';
import assert from 'node:assert/strict';
import { welcomeView } from '../src/lib/sellerWelcome.ts';

test('neutro: sin etiqueta de "Recomendado por…" y sin nombre', () => {
  const v = welcomeView('neutro', 'Hotel Carsson');
  assert.equal(v.badgeKey, null);
  assert.equal(v.name, null);
  assert.equal(v.messageKey, 'seller_welcome.message.neutro');
});
test('hotel: nombra al hotel una sola vez (el nombre solo va al mensaje)', () => {
  const v = welcomeView('hotel', ' Hotel  Carsson ');
  assert.equal(v.name, 'Hotel Carsson');
  assert.equal(v.messageKey, 'seller_welcome.message.hotel');
});
test('conserje: no nombra al hotel aunque haya nombre cargado', () => {
  const v = welcomeView('conserje', 'Hotel Carsson');
  assert.equal(v.name, null);
  assert.equal(v.badgeKey, 'seller_welcome.badge_conserje');
});
test('hotel sin nombre o modo desconocido caen a neutro', () => {
  assert.equal(welcomeView('hotel', '').messageKey, 'seller_welcome.message.neutro');
  assert.equal(welcomeView(undefined, null).badgeKey, null);
  assert.equal(welcomeView('recepcion', 'X').messageKey, 'seller_welcome.message.neutro');
});
