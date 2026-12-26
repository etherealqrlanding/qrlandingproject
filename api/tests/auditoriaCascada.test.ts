// Reglas puras de la auditoría general del 2026-12-26 (el resto está en el escenario auditoria-cascada).
import test from 'node:test';
import assert from 'node:assert/strict';
import { createdFromSql, createdToSql, orderNumberFromSearch, orderSearchSql } from '../src/services/orderFilterSql.js';
import { passengerSellerLabel } from '../src/services/sellerWelcomeLogic.js';

test('el pasajero lee el nombre visible solo en modo Hotel; si no, un texto neutro', () => {
  assert.equal(passengerSellerLabel('hotel', 'Hotel Carsson'), 'Hotel Carsson');
  assert.equal(passengerSellerLabel('hotel', '  '), 'tu recomendador');
  assert.equal(passengerSellerLabel('conserje', 'Hotel Carsson'), 'tu conserje');
  assert.equal(passengerSellerLabel('neutro', 'Hotel Carsson'), 'tu recomendador');
  assert.equal(passengerSellerLabel(null, null), 'tu recomendador');
});

test('la búsqueda reconoce el número de reserva con o sin #', () => {
  assert.equal(orderNumberFromSearch('#1042'), 1042);
  assert.equal(orderNumberFromSearch(' 1042 '), 1042);
  assert.equal(orderNumberFromSearch('Ana 1042'), null);
  assert.equal(orderNumberFromSearch('12'), null);
});

test('la búsqueda agrega sus parámetros después de los que ya había', () => {
  const p: unknown[] = ['x'];
  assert.match(orderSearchSql('#1042', p), /order_number = \$3 OR .*\$2/);
  assert.deepEqual(p, ['x', '%#1042%', 1042]);
  const q: unknown[] = [];
  assert.doesNotMatch(orderSearchSql('Ana', q), /order_number/);
  assert.deepEqual(q, ['%ana%']);
});

test('el filtro por fecha usa el día de Buenos Aires', () => {
  for (const s of [createdFromSql(1), createdToSql(2)]) assert.match(s, /America\/Argentina\/Buenos_Aires/);
});
