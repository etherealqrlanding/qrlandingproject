import { test } from 'node:test';
import assert from 'node:assert/strict';
import { publicWelcome, welcomeInputError, cleanPublicName, isWelcomeMode } from '../src/services/sellerWelcomeLogic.js';

test('hotel con nombre: muestra el nombre una sola vez', () => {
  assert.deepEqual(publicWelcome('hotel', '  Hotel   Carsson '), { welcome_mode: 'hotel', public_name: 'Hotel Carsson' });
});
test('conserje: nunca manda el nombre (no nombra al hotel) aunque esté cargado', () => {
  assert.deepEqual(publicWelcome('conserje', 'Hotel Carsson'), { welcome_mode: 'conserje', public_name: null });
});
test('neutro: no manda nombre ni afirma nada', () => {
  assert.deepEqual(publicWelcome('neutro', 'Hotel Carsson'), { welcome_mode: 'neutro', public_name: null });
});
test('modo desconocido o hotel sin nombre caen a neutro', () => {
  assert.equal(publicWelcome('recepcion', 'X').welcome_mode, 'neutro');
  assert.equal(publicWelcome(undefined, null).welcome_mode, 'neutro');
  assert.equal(publicWelcome('hotel', '   ').welcome_mode, 'neutro');
});
test('validación: hotel exige nombre y el tope es 40', () => {
  assert.match(welcomeInputError('hotel', null) ?? '', /hace falta el nombre/);
  assert.equal(welcomeInputError('conserje', null), null);
  assert.equal(welcomeInputError('neutro', null), null);
  assert.match(welcomeInputError('hotel', 'x'.repeat(41)) ?? '', /40/);
  assert.equal(welcomeInputError('hotel', 'Hotel Carsson'), null);
});
test('helpers', () => {
  assert.equal(cleanPublicName('  '), null);
  assert.equal(isWelcomeMode('hotel'), true);
  assert.equal(isWelcomeMode('recepcion'), false);
});
