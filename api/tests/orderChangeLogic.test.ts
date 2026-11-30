import { test } from 'node:test';
import assert from 'node:assert/strict';
import { showAlreadyPassed, missingTransferHotel, cashToReturn } from '../src/services/orderChangeLogic.js';

// 22:30 del 10/12 en Buenos Aires (ya es 11/12 en UTC).
const NOCHE = new Date('2026-12-10T22:30:00-03:00');

test('el show pasa recién cuando termina el día en Buenos Aires', () => {
  assert.equal(showAlreadyPassed('2026-12-10', NOCHE), false);
  assert.equal(showAlreadyPassed('2026-12-09', NOCHE), true);
  assert.equal(showAlreadyPassed('2026-12-11', NOCHE), false);
});

test('acepta la fecha como la devuelve pg (Date a medianoche local)', () => {
  assert.equal(showAlreadyPassed(new Date(2026, 11, 9), NOCHE), true);
  assert.equal(showAlreadyPassed(new Date(2026, 11, 10), NOCHE), false);
});

test('el traslado exige hotel; sin traslado no', () => {
  assert.equal(missingTransferHotel(3, null), true);
  assert.equal(missingTransferHotel(3, '   '), true);
  assert.equal(missingTransferHotel(3, 'Hotel X'), false);
  assert.equal(missingTransferHotel(0, null), false);
});

test('reserva cobrada: se devuelve todo lo que se quita', () => {
  assert.deepEqual(cashToReturn({ status: 'paid', totalUsd: 300, paidAddonsUsd: 0, reductionUsd: 100, reductionArs: 100000 }), { usd: 100, ars: 100000 });
});

test('reserva sin cobrar: no hay nada que devolver', () => {
  assert.deepEqual(cashToReturn({ status: 'pending', totalUsd: 300, paidAddonsUsd: 0, reductionUsd: 100, reductionArs: 100000 }), { usd: 0, ars: 0 });
});

test('sin cobrar pero con una ampliación cobrada: se devuelve solo lo que excede lo pendiente', () => {
  // Total 300, de los cuales 100 ya se cobraron por ampliación: quedan 200 sin cobrar.
  assert.deepEqual(cashToReturn({ status: 'pending', totalUsd: 300, paidAddonsUsd: 100, reductionUsd: 250, reductionArs: 250000 }), { usd: 50, ars: 50000 });
});
